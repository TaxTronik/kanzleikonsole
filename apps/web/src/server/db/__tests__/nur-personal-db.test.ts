// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-TENANT-RLS-001
// Fachkatalog: REMINDER-TICKET-001, FIBU-AKTEUR-001
// F6 (offener Punkt „Prüferkonten in Personenlisten“, Berichte
// 2026-12-16-fibu-anbindung.md „Offen aus F5“ und 2026-12-16-fibu-modul.md):
// Prüferkonten (staff_user.account_kind = FIBU_AUDITOR) liegen in staff_user,
// sind aktiv, haben aber keine Rollen und Rechte. Ursache des Befunds: Listen,
// Auswahlen und Empfängermengen fragten nur `active` (und den Tenant) ab, die
// gemeinsame Zugriffsregel ließ im Modus OPEN bei nicht vertraulichen
// Mandanten jedes aktive Konto durch. Gegen echtes PostgreSQL über die
// App-Rolle (RLS): Die Bedingung NUR_PERSONAL schließt Prüferkonten aus der
// gemeinsamen Zugriffsregel (Einzel- und Sammelprüfung), der Auswahlprüfung
// (assertStaffInTenant), den Auswahllisten des Mandanten-Cockpits, der
// Portal-Terminanfrage, des Tax-CMS und den Zuständigen interner
// Wiedervorlagen aus; Personen der Kanzlei bleiben (Gegenprobe).
import { imPortalprozess } from '@taxtronik/db/testing/zwei-prozesse';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { withTenantContext, type PrismaClient, type TxClient } from '@taxtronik/db';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { openPortalFixture } from '@taxtronik/db/testing/gwg-fixture';

vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import {
  canStaffAccessClientTx,
  filterStaffAccessClientTx,
  filterStaffAccessClientsTx,
} from '@taxtronik/db/staff-client-access';
import { portalStaffOptionsTx } from '@/server/portal/staff';
import { loadCockpitStaffTx } from '@/app/staff/(protected)/clients/[id]/_data';
import { ActionError } from '@/server/actions/staff-action';
import type { StaffSession } from '@/server/auth/staff';
import { createReminderTx } from '@/server/reminders/service';
import { kanzleiPersonenAuswahlTx } from '@/server/tcms/bereich-b/personen-auswahl';
import { assertStaffInTenant, TenantScopeError } from '../assert-tenant';

dbSuite('F6: Prüferkonten in keiner Personenliste', () => {
  // Freigegebene Clients aus @taxtronik/db (prisma-client-guard): Owner nur für
  // Fixtures, die App-Rolle (DATABASE_APP_URL, RLS) für alle Prüfungen.
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  const staff: Record<string, string> = {};
  const mandant: Record<string, string> = {};
  let kontakt = '';

  async function person(
    key: string,
    daten: { accountKind?: 'STAFF' | 'FIBU_AUDITOR'; roles?: string[]; active?: boolean } = {},
  ) {
    const roles = daten.roles ?? (daten.accountKind === 'FIBU_AUDITOR' ? [] : ['EMPLOYEE']);
    staff[key] = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${key}-${randomUUID()}@example.test`,
          fullName: `Person ${key}`,
          passwordHash: 'synthetic',
          active: daten.active ?? true,
          accountKind: daten.accountKind ?? 'STAFF',
          ...(roles.length > 0
            ? { roles: { create: roles.map((role) => ({ role: role as 'EMPLOYEE' })) } }
            : {}),
        },
      })
    ).id;
  }

  beforeAll(async () => {
    ({ prisma: app } = await import('@taxtronik/db'));
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    tenantId = (
      await owner.tenant.create({
        data: { slug: `f6-nur-personal-${randomUUID()}`, name: 'F6 Personenlisten' },
      })
    ).id;
    await person('anna');
    await person('leitung', { roles: ['ADMIN'] });
    await person('inaktiv', { active: false });
    await person('pruefer', { accountKind: 'FIBU_AUDITOR' });
    for (const [key, vertraulich] of [
      ['offen', false],
      ['vertraulich', true],
    ] as const) {
      mandant[key] = (
        await owner.client.create({
          data: { tenantId, kind: 'JURPERS', name: `Beispiel GmbH ${key}`, vertraulich },
        })
      ).id;
    }
    await openPortalFixture(owner, {
      tenantId,
      clientId: mandant.offen!,
      verifiedBy: staff.leitung!,
    });
    kontakt = (
      await owner.clientContact.create({
        data: {
          tenantId,
          clientId: mandant.offen!,
          email: `kontakt-${randomUUID()}@example.test`,
          fullName: 'Kontakt Muster',
        },
      })
    ).id;
  });

  afterAll(async () => {
    try {
      if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
    } finally {
      await Promise.all([owner.$disconnect(), app.$disconnect()]);
    }
  }, 60_000);

  function alsAnna<T>(run: (tx: TxClient) => Promise<T>, person = staff.anna!): Promise<T> {
    return app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true),
        set_config('app.current_actor_id', ${person}, true),
        set_config('app.current_actor_type', 'STAFF', true)`;
      return run(tx as TxClient);
    });
  }

  const alle = () => [staff.anna!, staff.leitung!, staff.inaktiv!, staff.pruefer!];

  it('Ursache: das Prüferkonto ist ein aktives Konto im Tenant, ohne Rollen', async () => {
    const aktive = await alsAnna((tx) =>
      tx.staffUser.findMany({
        where: { active: true },
        select: { id: true, accountKind: true, roles: { select: { role: true } } },
      }),
    );
    const pruefer = aktive.find((zeile) => zeile.id === staff.pruefer);
    expect(pruefer).toMatchObject({ accountKind: 'FIBU_AUDITOR', roles: [] });
  });

  it('gemeinsame Zugriffsregel (OPEN, nicht vertraulich): nie das Prüferkonto', async () => {
    const erlaubt = await alsAnna((tx) =>
      filterStaffAccessClientTx(tx, tenantId, alle(), mandant.offen!),
    );
    expect([...erlaubt].sort()).toEqual([staff.anna!, staff.leitung!].sort());
    expect(
      await alsAnna((tx) => canStaffAccessClientTx(tx, tenantId, staff.pruefer!, mandant.offen!)),
    ).toBe(false);
    expect(
      await alsAnna((tx) => canStaffAccessClientTx(tx, tenantId, staff.anna!, mandant.offen!)),
    ).toBe(true);
  });

  it('Sammelprüfung (Worker-Empfänger) entspricht der Einzelprüfung', async () => {
    const je = await alsAnna(
      (tx) =>
        filterStaffAccessClientsTx(
          tx,
          tenantId,
          new Map([
            [mandant.offen!, alle()],
            [mandant.vertraulich!, alle()],
          ]),
        ),
      // Zum vertraulichen Mandanten erfährt nur etwas, wer ihn selbst öffnen darf.
      staff.leitung!,
    );
    expect([...je.get(mandant.offen!)!].sort()).toEqual([staff.anna!, staff.leitung!].sort());
    expect([...je.get(mandant.vertraulich!)!]).toEqual([staff.leitung!]);
  });

  it('Auswahlprüfung (Termine, Workflows, Telefonnotizen, Kompetenzen)', async () => {
    await alsAnna((tx) => assertStaffInTenant(tx, staff.anna!));
    await anwendungAbgewiesen(
      alsAnna((tx) => assertStaffInTenant(tx, staff.pruefer!)),
      { klasse: TenantScopeError },
    );
  });

  it('Auswahllisten: Mandanten-Cockpit, Portal-Terminanfrage, Tax-CMS', async () => {
    const cockpit = await alsAnna((tx) => loadCockpitStaffTx(tx));
    const auswahl = cockpit.staffList.map((p) => p.id);
    expect(auswahl).toEqual(expect.arrayContaining([staff.anna!, staff.leitung!]));
    expect(auswahl).not.toContain(staff.pruefer!);
    expect(auswahl).not.toContain(staff.inaktiv!);
    expect(cockpit.former(Object.values(staff)).map((p) => p.id)).toEqual([staff.inaktiv!]);

    const portal = await imPortalprozess(() =>
      withTenantContext(
        { tenantId, actorId: kontakt, actorType: 'CLIENT_CONTACT' },
        portalStaffOptionsTx,
      ),
    );
    expect(portal.map((p) => p.id).sort()).toEqual([staff.anna!, staff.leitung!].sort());

    const tcms = await alsAnna((tx) =>
      kanzleiPersonenAuswahlTx(tx, { tenantId, mandantId: mandant.offen! }),
    );
    const tcmsIds = JSON.stringify(tcms);
    expect(tcmsIds).toContain(staff.anna!);
    expect(tcmsIds).not.toContain(staff.pruefer!);
  });

  it('interne Wiedervorlage: Prüferkonto nicht als Zuständige wählbar', async () => {
    const session = {
      user: { tenantId, staffId: staff.anna!, roles: ['EMPLOYEE'], permissions: [] },
    } as unknown as StaffSession;
    const eingabe = {
      tenantId,
      createdByStaff: staff.anna!,
      clientId: null,
      subject: 'Interne Aufgabe',
      notes: null,
      priority: 'NORMAL' as const,
      dueDate: new Date('2027-01-15T00:00:00.000Z'),
    };
    await anwendungAbgewiesen(
      alsAnna((tx) =>
        createReminderTx(tx, { ...eingabe, assigneeStaffIds: [staff.pruefer!] }, session),
      ),
      { klasse: ActionError, meldung: /unbekannt oder inaktiv/ },
    );
    const angelegt = await alsAnna((tx) =>
      createReminderTx(tx, { ...eingabe, assigneeStaffIds: [staff.anna!] }, session),
    );
    expect(angelegt.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
