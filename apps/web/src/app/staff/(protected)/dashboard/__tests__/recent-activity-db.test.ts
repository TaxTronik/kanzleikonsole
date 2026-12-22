// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Das Widget „Letzte Aktivitäten“ zeigt nur Ereignisse, deren Mandant bzw. Kontakt
// die Person sehen darf. audit_log trennt per RLS nur nach Kanzlei; die Regel für
// vertrauliche Mandanten muss das Widget selbst anwenden. Gegen echtes PostgreSQL
// über die App-Rolle; läuft nur mit DB_TESTS=1.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AuditEventInput } from '@taxtronik/evidence';
import type { StaffSession } from '@/server/auth/staff';
import type { RenderCtx } from '../widgets/_shared';

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('../phone-note-check', () => ({ PhoneNoteRow: () => null }));

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const VERTRAULICH = 'Vera Beispiel';
const OFFEN = 'Otto Beispiel';

(enabled ? describe : describe.skip)('Widget „Letzte Aktivitäten“ gegen PostgreSQL', () => {
  let db: typeof import('@taxtronik/db');
  let evidenceService: (typeof import('@/server/container'))['evidenceService'];
  let tenantId = '';
  let adminId = '';
  let employeeId = '';
  let zugeordnetId = '';
  const id = { vertraulich: '', offen: '', kontaktVertraulich: '', kontaktOffen: '' };

  const person = async (role: 'ADMIN' | 'EMPLOYEE', fullName: string) =>
    (
      await db.prismaOwner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName,
          passwordHash: 'unused',
          roles: { create: { role } },
        },
      })
    ).id;

  const ereignis = (event: Omit<AuditEventInput, 'tenantId'>) =>
    db.withTenantContext(
      { tenantId, actorId: event.actorId ?? null, actorType: event.actorType },
      (tx) => evidenceService.record(tx, { tenantId, ...event }),
    );

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    ({ evidenceService } = await import('@/server/container'));
    tenantId = (
      await db.prismaOwner.tenant.create({
        data: { slug: `aktivitaet-${randomUUID()}`, name: 'Aktivitäten' },
      })
    ).id;
    adminId = await person('ADMIN', 'Anna Muster');
    employeeId = await person('EMPLOYEE', 'Max Muster');
    zugeordnetId = await person('EMPLOYEE', 'Erika Muster');

    const mandant = async (vertraulich: boolean, kontakt: string) => {
      const client = await db.prismaOwner.client.create({
        data: {
          tenantId,
          kind: 'JURPERS',
          name: `${kontakt} GmbH`,
          vertraulich,
          contacts: {
            create: { tenantId, fullName: kontakt, email: `${randomUUID()}@example.test` },
          },
        },
        include: { contacts: true },
      });
      return { clientId: client.id, contactId: client.contacts[0]!.id };
    };
    const vertraulich = await mandant(true, VERTRAULICH);
    const offen = await mandant(false, OFFEN);
    Object.assign(id, {
      vertraulich: vertraulich.clientId,
      kontaktVertraulich: vertraulich.contactId,
      offen: offen.clientId,
      kontaktOffen: offen.contactId,
    });
    await db.prismaOwner.clientResponsibility.create({
      data: {
        tenantId,
        clientId: id.vertraulich,
        staffId: zugeordnetId,
        role: 'HAUPTBEARBEITER',
      },
    });
    const notiz = async (clientId: string | null) =>
      (
        await db.prismaOwner.phoneNote.create({
          data: {
            tenantId,
            clientId,
            callerName: 'Anruf',
            subject: 'Rückruf',
            body: 'Bitte zurückrufen',
            takenByStaff: adminId,
          },
        })
      ).id;

    // Neutral und älter als alles andere: bleibt für jede Person sichtbar.
    await ereignis({
      actorType: 'STAFF',
      actorId: adminId,
      action: 'kb.article.create',
      resourceType: 'kb_article',
      resourceId: randomUUID(),
    });
    for (const [clientId, contactId] of [
      [id.offen, id.kontaktOffen],
      [id.vertraulich, id.kontaktVertraulich],
    ] as const) {
      // Portal-Ereignis eines Kontakts; die Ressource selbst nennt keinen Mandanten mehr.
      await ereignis({
        actorType: 'CLIENT_CONTACT',
        actorId: contactId,
        action: 'gwg.invite.submitted',
        resourceType: 'gwg_check',
        resourceId: randomUUID(),
        after: { clientId },
      });
      // Kanzlei-Ereignis an Mandant und Telefonzettel.
      await ereignis({
        actorType: 'STAFF',
        actorId: adminId,
        action: clientId === id.vertraulich ? 'client.anonymize' : 'client.created',
        resourceType: 'client',
        resourceId: clientId,
      });
      await ereignis({
        actorType: 'STAFF',
        actorId: adminId,
        action: clientId === id.vertraulich ? 'phone_note.done' : 'phone_note.create',
        resourceType: 'phone_note',
        resourceId: await notiz(clientId),
      });
    }
    // Ohne Mandant: Telefonzettel ohne Bezug bleibt sichtbar, eine gelöschte Ressource
    // ohne bekannten Mandanten nicht.
    await ereignis({
      actorType: 'STAFF',
      actorId: adminId,
      action: 'phone_note.forward',
      resourceType: 'phone_note',
      resourceId: await notiz(null),
    });
    await ereignis({
      actorType: 'STAFF',
      actorId: adminId,
      action: 'client_reminder.delete',
      resourceType: 'client_reminder',
      resourceId: randomUUID(),
    });
  }, 120_000);

  afterAll(async () => {
    // Die Audit-Kette ist unveränderlich; der Tenant bleibt in der Wegwerf-Datenbank.
    await db.prisma.$disconnect();
  });

  async function widget(staffId: string, role: 'ADMIN' | 'EMPLOYEE'): Promise<string> {
    const { accessibleClientsWhereFor } = await import('@/server/auth/rbac');
    const { RecentActivity } = await import('../widgets/list-widgets');
    const session = {
      user: { tenantId, staffId, roles: [role], permissions: [] },
    } as unknown as StaffSession;
    return db.withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, async (tx) =>
      renderToStaticMarkup(
        await RecentActivity({
          tx: tx as RenderCtx['tx'],
          staffId,
          modules: {} as RenderCtx['modules'],
          clientAccess: await accessibleClientsWhereFor(tx, session),
        }),
      ),
    );
  }

  it('zeigt ohne Zuordnung weder Ereignis noch Namen eines vertraulichen Mandanten', async () => {
    const html = await widget(employeeId, 'EMPLOYEE');
    expect(html).not.toContain(VERTRAULICH);
    // Auch Kanzlei-Ereignisse am vertraulichen Mandanten entfallen.
    expect(html).not.toContain('Mandant anonymisiert');
    expect(html).not.toContain('Telefonzettel erledigt');
    // Ohne feststellbaren Mandanten wird nichts gezeigt.
    expect(html).not.toContain('Wiedervorlage gelöscht');
    expect(html).toContain(OFFEN);
    expect(html).toContain('Mandant angelegt');
    expect(html).toContain('Telefonzettel erstellt');
    expect(html).toContain('Telefonzettel übertragen');
    expect(html.match(/<li/g)).toHaveLength(5);
  });

  it.each([
    ['zugeordnete Person', () => zugeordnetId, 'EMPLOYEE' as const, 8],
    ['Kanzleileitung', () => adminId, 'ADMIN' as const, 9],
  ])('%s sieht die Ereignisse des vertraulichen Mandanten', async (_fall, wer, rolle, anzahl) => {
    const html = await widget(wer(), rolle);
    expect(html).toContain(VERTRAULICH);
    expect(html).toContain('Mandant anonymisiert');
    expect(html.match(/<li/g)).toHaveLength(anzahl);
  });

  it('kann jede mandantenbezogene Ressourcenart mit der App-Rolle auflösen', async () => {
    const { MANDANTENBEZOGENE_ARTEN, visibleAuditIdsTx } =
      await import('@/server/audit/client-scope');
    const rows = MANDANTENBEZOGENE_ARTEN.map((resourceType, index) => ({
      id: BigInt(-1 - index),
      actorType: 'STAFF',
      actorId: adminId,
      resourceType,
      resourceId: randomUUID(),
    }));
    const sichtbar = await db.withTenantContext(
      { tenantId, actorId: employeeId, actorType: 'STAFF' },
      (tx) => visibleAuditIdsTx(tx, rows, { vertraulich: false }),
    );
    expect(sichtbar.size).toBe(0);
  });

  it('füllt die Liste mit älteren sichtbaren Ereignissen auf', async () => {
    for (let i = 0; i < 230; i += 1) {
      await ereignis({
        actorType: 'CLIENT_CONTACT',
        actorId: id.kontaktVertraulich,
        action: 'document.download',
        resourceType: 'client',
        resourceId: id.vertraulich,
      });
    }
    const html = await widget(employeeId, 'EMPLOYEE');
    expect(html).not.toContain(VERTRAULICH);
    expect(html.match(/<li/g)).toHaveLength(5);
  }, 120_000);
});
