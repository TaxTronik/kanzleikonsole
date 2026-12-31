// Fachkatalog: ACCESS-TENANT-RLS-001, CLIENT-MANDATE-LIFECYCLE-001,
// APPT-CLIENT-VISIBILITY-001
// =============================================================================
// Kalenderabo mit der Portalrolle.
//
// Die Route läuft als Portalprozess (taxtronik_portal) ohne Sitzung: Den Inhalt nennt ihr
// app.portal_calendar, und nur zu einer Adresse, die der Kontakt in seiner Sitzung gesehen hat.
// Belegt gegen PostgreSQL: der Feed des eigenen Mandanten, kein Weg zu fremden Terminen und keine
// Auskunft über Kontakte, deren Abo nicht gilt.
//
// Nur mit ausdrücklichem Opt-in (DB_TESTS=1); die Tenants behalten ihre
// aufbewahrungspflichtigen GwG-Prüfungen in der Wegwerf-Datenbank.
// =============================================================================

import { mitGesetztemAkteur } from '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { beforeAll, expect, it, vi } from 'vitest';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { NextRequest } from 'next/server';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

vi.mock('@taxtronik/config', () => ({ env: { AUTH_SECRET: 'synthetic-ical-regression-secret' } }));

import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { withEmptyContext, withTenantContext } from '@taxtronik/db/tenant-context';
import { signIcalToken } from '@/server/ical/feed';
import { GET } from '../route';

const fixtures = owner;

dbSuite('portal iCal feed via the portal role', () => {
  type Fixture = {
    tenant: string;
    client: string;
    contact: string;
    deadline: string;
    appt: string;
    hidden: string[];
  };
  const a = {} as Fixture;
  const b = {} as Fixture;
  const soon = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  async function seed(fixture: Fixture, label: string) {
    const suffix = randomUUID();
    fixture.tenant = (
      await fixtures.tenant.create({
        data: { slug: `s01-ical-${label}-${suffix}`, name: `S-01 iCal ${label}` },
      })
    ).id;
    const staff = (
      await fixtures.staffUser.create({
        data: {
          tenantId: fixture.tenant,
          email: `s01-ical-${label}-${suffix}@example.test`,
          fullName: `Synthetic ${label}`,
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    fixture.client = (
      await fixtures.client.create({
        data: { tenantId: fixture.tenant, kind: 'JURPERS', name: `Mandant ${label}` },
      })
    ).id;
    await createVerifiedLegalEntityGwgFixture(fixtures, {
      tenantId: fixture.tenant,
      clientId: fixture.client,
      verifiedBy: staff,
      registerNumber: `HRB-ICAL-${suffix}`,
    });
    await fixtures.client.update({ where: { id: fixture.client }, data: { allowActive: true } });
    fixture.contact = (
      await fixtures.clientContact.create({
        data: {
          tenantId: fixture.tenant,
          clientId: fixture.client,
          email: `s01-ical-contact-${label}-${suffix}@example.test`,
          fullName: `Kontakt ${label}`,
        },
      })
    ).id;
    fixture.deadline = (
      await fixtures.taxDeadline.create({
        data: {
          tenantId: fixture.tenant,
          clientId: fixture.client,
          kind: 'USTA_MONATLICH',
          period: `2026-${label}`,
          dueDate: soon,
        },
      })
    ).id;
    fixture.appt = (
      await fixtures.appointment.create({
        data: {
          tenantId: fixture.tenant,
          clientId: fixture.client,
          ownerStaffId: staff,
          createdByStaff: staff,
          title: `Besprechung ${label}`,
          startsAt: soon,
          endsAt: new Date(soon.getTime() + 60 * 60 * 1000),
        },
      })
    ).id;
    fixture.hidden = [];
    for (const kind of ['INTERNAL', 'PRIVATE'] as const) {
      const { id } = await fixtures.appointment.create({
        data: {
          tenantId: fixture.tenant,
          clientId: fixture.client,
          ownerStaffId: staff,
          createdByStaff: staff,
          kind,
          title: `Honorarstreit ${label}`,
          location: 'Raum 3',
          notes: 'Interne Notiz',
          startsAt: soon,
          endsAt: new Date(soon.getTime() + 60 * 60 * 1000),
        },
      });
      fixture.hidden.push(id);
    }
  }

  beforeAll(async () => {
    await seed(a, 'a');
    await seed(b, 'b');
    const [role] = await withEmptyContext(
      (tx) =>
        tx.$queryRaw<Array<{ role: string; bypass: boolean; superuser: boolean }>>`
        SELECT current_user::text AS role, rolbypassrls AS bypass, rolsuper AS superuser
          FROM pg_roles WHERE rolname = current_user`,
    );
    expect(role).toEqual({ role: 'taxtronik_portal', bypass: false, superuser: false });
    for (const k of [a, b]) await zeigen(k, signIcalToken(k.contact, 1));
  });

  /** Wie die Terminseite: Die Datenbank merkt sich die Adresse, die sie dem Kontakt zeigt. */
  const zeigen = (k: Fixture, token: string) =>
    withTenantContext(
      { tenantId: k.tenant, actorId: k.contact, actorType: 'CLIENT_CONTACT' },
      (tx) => tx.$executeRaw`SELECT app.portal_calendar_register(${token})`,
    );

  const feed = (contactId: string, version = 1) =>
    GET({} as NextRequest, {
      params: Promise.resolve({ token: signIcalToken(contactId, version) }),
    });

  it('liefert Steuertermine und Termine des eigenen Mandanten', async () => {
    const response = await feed(a.contact);

    expect(response.status).toBe(200);
    const ics = await response.text();
    expect(ics).toContain(`UID:dl-${a.deadline}`);
    expect(ics).toContain(`UID:appt-${a.appt}`);
    expect(ics).toContain('S-01 iCal a');
    for (const id of a.hidden) expect(ics).not.toContain(id);
    expect(ics).not.toMatch(/Honorarstreit|Raum 3|Interne Notiz/);
    expect(ics).not.toContain(b.deadline);
    expect(ics).not.toContain(b.appt);
  });

  it('lässt erledigte und übersprungene Steuertermine weg', async () => {
    for (const status of ['DONE', 'SKIPPED'] as const) {
      await fixtures.taxDeadline.update({ where: { id: a.deadline }, data: { status } });
      expect(await (await feed(a.contact)).text()).not.toContain(a.deadline);
    }
    await fixtures.taxDeadline.update({ where: { id: a.deadline }, data: { status: 'PLANNED' } });
  });

  it.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
    [
      'das Abo widerrufen ist',
      () =>
        fixtures.clientContact.update({ where: { id: a.contact }, data: { icalTokenVersion: 2 } }),
      () =>
        fixtures.clientContact.update({ where: { id: a.contact }, data: { icalTokenVersion: 1 } }),
    ],
    [
      'der Kontakt deaktiviert ist',
      () => fixtures.clientContact.update({ where: { id: a.contact }, data: { active: false } }),
      () => fixtures.clientContact.update({ where: { id: a.contact }, data: { active: true } }),
    ],
    [
      'das Mandat beendet ist',
      () =>
        fixtures.client.update({ where: { id: a.client }, data: { mandateEndedAt: new Date() } }),
      () => fixtures.client.update({ where: { id: a.client }, data: { mandateEndedAt: null } }),
    ],
    [
      'die Freigabe entzogen ist',
      () => fixtures.client.update({ where: { id: a.client }, data: { allowActive: false } }),
      () => fixtures.client.update({ where: { id: a.client }, data: { allowActive: true } }),
    ],
  ])('antwortet mit 404, wenn %s', async (_grund, schliessen, oeffnen) => {
    await schliessen();
    try {
      expect((await feed(a.contact)).status).toBe(404);
    } finally {
      await oeffnen();
    }
    expect((await feed(a.contact)).status).toBe(200);
  });

  it('unterscheidet unbekannte Kontakte nicht von widerrufenen Abos', async () => {
    const antworten = await Promise.all([feed(randomUUID()), feed(a.contact, 2)]);
    expect(antworten.map((antwort) => antwort.status)).toEqual([404, 404]);
    const [unbekannt, widerrufen] = await Promise.all(antworten.map((antwort) => antwort.text()));
    expect(unbekannt).toBe(widerrufen);
  });

  // Die Signatur kann der Prozess selbst rechnen; eine Kennung genügt ihm trotzdem nicht.
  it('gibt zu einer richtig signierten Adresse nichts heraus, die niemand gesehen hat', async () => {
    const { id } = await fixtures.clientContact.create({
      data: {
        tenantId: b.tenant,
        clientId: b.client,
        email: `${randomUUID()}@example.test`,
        fullName: 'Max Beispiel',
      },
    });
    const adresse = signIcalToken(id, 1);
    expect((await feed(id)).status).toBe(404);
    // Weder ohne Sitzung noch in der eines anderen lässt sie sich hinterlegen.
    for (const actorType of ['CLIENT_CONTACT', 'STAFF', 'SYSTEM', 'PORTAL_GAST'])
      await mitGesetztemAkteur(
        { tenantId: b.tenant, actorId: id, actorType },
        (tx) => tx.$executeRaw`SELECT app.portal_calendar_register(${adresse})`,
      );
    await zeigen(a, adresse);
    expect((await feed(id)).status).toBe(404);
    await zeigen({ ...b, contact: id }, adresse);
    expect((await feed(id)).status).toBe(200);
    await zeigen(a, signIcalToken(a.contact, 1));
  });

  it('nennt den Inhalt nur zu Kontakt und Adresse zusammen', async () => {
    const inhalt = (contactId: string | null, token: string | null) =>
      withEmptyContext(
        (tx) => tx.$queryRaw<{ name: string }[]>`
          SELECT tenant_name AS name
            FROM app.portal_calendar(${contactId}::uuid, ${token}, '2000-01-01'::date)`,
      );
    const adresse = signIcalToken(a.contact, 1);
    expect(await inhalt(a.contact, adresse)).toEqual([{ name: 'S-01 iCal a' }]);
    for (const [contactId, token] of [
      [a.contact, signIcalToken(a.contact, 2)],
      [a.contact, null],
      [a.contact, ''],
      [b.contact, adresse],
      [null, adresse],
      [a.client, adresse],
      [randomUUID(), adresse],
    ] as const)
      expect(await inhalt(contactId, token)).toEqual([]);
    await dbAbgewiesen(
      withTenantContext(
        { tenantId: a.tenant, actorId: a.contact, actorType: 'CLIENT_CONTACT' },
        (tx) => tx.taxDeadline.findMany({ select: { id: true } }),
      ),
      { sqlState: '42501', meldung: 'permission denied for table tax_deadline' },
    );
  });

  it('zeigt, was die Kanzlei nutzt, und ohne beide Module nichts', async () => {
    const setzeModule = (value: object) =>
      fixtures.tenantSetting.upsert({
        where: { tenantId_key: { tenantId: a.tenant, key: 'modules' } },
        create: { tenantId: a.tenant, key: 'modules', value },
        update: { value },
      });
    try {
      await setzeModule({ taxNotices: false });
      const ohneFristen = await (await feed(a.contact)).text();
      expect(ohneFristen).toContain(a.appt);
      expect(ohneFristen).not.toContain(a.deadline);
      await setzeModule({ appointments: false });
      const ohneTermine = await (await feed(a.contact)).text();
      expect(ohneTermine).toContain(a.deadline);
      expect(ohneTermine).not.toContain(a.appt);
      await setzeModule({ taxNotices: false, appointments: false });
      expect((await feed(a.contact)).status).toBe(404);
    } finally {
      await setzeModule({});
    }
  });

  it('lässt abgesagte und alte Termine weg', async () => {
    for (const data of [
      { status: 'CANCELLED' as const },
      { status: 'CONFIRMED' as const, startsAt: new Date('2026-01-05T09:00:00Z') },
    ]) {
      await fixtures.appointment.update({ where: { id: a.appt }, data });
      expect(await (await feed(a.contact)).text()).not.toContain(a.appt);
    }
  });
});
