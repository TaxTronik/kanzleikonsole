// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-CLIENT-MODE-001,
// ACCESS-TENANT-RLS-001
//
// Hinweise von Person zu Person als Rolle taxtronik_app: anlegen, erneuern und
// schließen, ohne dass die auslösende Person den fremden Hinweis lesen kann.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import type { TxClient } from '../tenant-context';
import {
  insertNotificationsTx,
  resolveNotificationsTx,
  upsertNotificationsTx,
  upsertNotificationTx,
  type NotificationUpsertInput,
} from '../notification';
import { anwendungAbgewiesen, dbAbgewiesen } from '../testing/db-fehler';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Staff-Notification-Test braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_APP_URL'])),
});

type ActorType = 'STAFF' | 'SYSTEM' | 'CLIENT_CONTACT';
type Person =
  'admin' | 'partner' | 'mitarbeit' | 'kollegium' | 'betreuung' | 'inaktiv' | 'pruefkonto';

const persons = {} as Record<Person, string>;
let tenantId: string;
let foreignTenantId: string;
let foreignStaffId: string;
let openClientId: string;
let secretClientId: string;
let contactId: string;
let openReminderId: string;
let secretReminderId: string;
let vacationId: string;

async function as<T>(
  actorType: ActorType,
  actorId: string | null,
  work: (tx: TxClient) => Promise<T>,
  tenant = tenantId,
): Promise<T> {
  return app.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT
        set_config('app.current_tenant_id', ${tenant}, true),
        set_config('app.current_actor_id', ${actorId ?? ''}, true),
        set_config('app.current_actor_type', ${actorType}, true)
    `;
    return work(tx);
  });
}

const asStaff = <T>(person: Person, work: (tx: TxClient) => Promise<T>) =>
  as('STAFF', persons[person], work);

function reminderHint(
  recipient: string | null,
  patch: Partial<NotificationUpsertInput> = {},
): NotificationUpsertInput {
  return {
    tenantId,
    staffId: recipient,
    kind: 'CLIENT_REMINDER_ASSIGNED',
    title: 'Neue Wiedervorlage',
    body: 'Erster Stand',
    href: `/staff/clients/${openClientId}/reminders`,
    resourceType: 'client_reminder',
    resourceId: openReminderId,
    ...patch,
  };
}

const secretHint = (recipient: string | null, patch: Partial<NotificationUpsertInput> = {}) =>
  reminderHint(recipient, {
    href: `/staff/clients/${secretClientId}/reminders`,
    resourceId: secretReminderId,
    ...patch,
  });

const stored = (where: Record<string, unknown> = {}) =>
  owner.notification.findMany({
    where: { tenantId, ...where },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      clientId: true,
      staffId: true,
      title: true,
      body: true,
      href: true,
      readAt: true,
      createdAt: true,
    },
  });

const visibleTitles = async (person: Person) =>
  asStaff(person, async (tx) =>
    (await tx.notification.findMany({ select: { title: true } })).map((row) => row.title).sort(),
  );

async function setMode(mode: 'OPEN' | 'RESTRICTED') {
  await owner.tenantSetting.upsert({
    where: { tenantId_key: { tenantId, key: 'access' } },
    create: { tenantId, key: 'access', value: { clientAccessMode: mode } },
    update: { value: { clientAccessMode: mode } },
  });
}

beforeAll(async () => {
  const suffix = randomUUID();
  tenantId = (
    await owner.tenant.create({
      data: { slug: `staff-hinweis-${suffix}`, name: 'Hinweise von Person zu Person' },
    })
  ).id;
  foreignTenantId = (
    await owner.tenant.create({
      data: { slug: `staff-hinweis-fremd-${suffix}`, name: 'Andere Kanzlei' },
    })
  ).id;
  foreignStaffId = (
    await owner.staffUser.create({
      data: {
        tenantId: foreignTenantId,
        email: `fremd-${suffix}@example.test`,
        fullName: 'Fremde Person',
        passwordHash: 'x',
      },
    })
  ).id;
  const create = async (
    person: Person,
    data: { active?: boolean; accountKind?: 'FIBU_AUDITOR' } = {},
    roles: Array<'ADMIN' | 'PARTNER' | 'EMPLOYEE'> = [],
  ) => {
    persons[person] = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${person}-${suffix}@example.test`,
          fullName: `Person ${person}`,
          passwordHash: 'x',
          ...data,
          ...(roles.length ? { roles: { create: roles.map((role) => ({ role })) } } : {}),
        },
      })
    ).id;
  };
  await create('admin', {}, ['ADMIN']);
  await create('partner', {}, ['PARTNER']);
  await create('mitarbeit', {}, ['EMPLOYEE']);
  await create('kollegium', {}, ['EMPLOYEE']);
  await create('betreuung', {}, ['EMPLOYEE']);
  await create('inaktiv', { active: false }, ['EMPLOYEE']);
  await create('pruefkonto', { accountKind: 'FIBU_AUDITOR' });
  await setMode('OPEN');

  openClientId = (
    await owner.client.create({ data: { tenantId, kind: 'NATPERS', name: 'Anna Muster' } })
  ).id;
  secretClientId = (
    await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH', vertraulich: true },
    })
  ).id;
  await owner.clientResponsibility.create({
    data: {
      tenantId,
      clientId: secretClientId,
      staffId: persons.betreuung,
      role: 'HAUPTBEARBEITER',
    },
  });
  contactId = (
    await owner.clientContact.create({
      data: {
        tenantId,
        clientId: openClientId,
        email: `kontakt-${suffix}@example.test`,
        fullName: 'Anna Muster',
      },
    })
  ).id;
  const reminder = async (clientId: string) =>
    (
      await owner.clientReminder.create({
        data: {
          tenantId,
          clientId,
          subject: 'Unterlagen prüfen',
          dueDate: new Date('2026-12-28T00:00:00.000Z'),
          createdByStaff: persons.admin,
        },
      })
    ).id;
  openReminderId = await reminder(openClientId);
  secretReminderId = await reminder(secretClientId);
  vacationId = (
    await owner.vacationRequest.create({
      data: {
        tenantId,
        staffId: persons.mitarbeit,
        startDate: new Date('2027-01-04T00:00:00.000Z'),
        endDate: new Date('2027-01-08T00:00:00.000Z'),
        workdays: 5,
      },
    })
  ).id;
});

beforeEach(async () => {
  await setMode('OPEN');
  await owner.notification.deleteMany({ where: { tenantId } });
});

afterAll(async () => {
  if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
  if (foreignTenantId) await owner.tenant.delete({ where: { id: foreignTenantId } });
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

describeWithDatabase('Hinweise von Person zu Person (App-Rolle)', () => {
  it('läuft als taxtronik_app ohne BYPASSRLS', async () => {
    const [role] = await asStaff(
      'mitarbeit',
      (tx) => tx.$queryRaw<Array<{ role: string; bypass: boolean; superuser: boolean }>>`
        SELECT current_user::text AS role, rolbypassrls AS bypass, rolsuper AS superuser
          FROM pg_roles WHERE rolname = current_user`,
    );
    expect(role).toEqual({ role: 'taxtronik_app', bypass: false, superuser: false });
  });

  it('meldet an eine andere Person, ohne deren Hinweis lesbar zu machen', async () => {
    await asStaff('mitarbeit', async (tx) => {
      await upsertNotificationTx(tx, reminderHint(persons.kollegium));
      // Auch in derselben Transaktion bleibt die fremde Zeile unsichtbar.
      expect(await tx.notification.count()).toBe(0);
    });

    expect(await stored()).toEqual([
      expect.objectContaining({
        clientId: openClientId,
        staffId: persons.kollegium,
        title: 'Neue Wiedervorlage',
        body: 'Erster Stand',
        href: `/staff/clients/${openClientId}/reminders`,
        readAt: null,
      }),
    ]);
    expect(await visibleTitles('kollegium')).toEqual(['Neue Wiedervorlage']);
    expect(await visibleTitles('mitarbeit')).toEqual([]);
    expect(await visibleTitles('admin')).toEqual([]);
  });

  it('meldet auch ohne Mandantenbezug, etwa zu einem Urlaubsantrag', async () => {
    const hint = (staffId: string | null): NotificationUpsertInput => ({
      tenantId,
      staffId,
      kind: 'VACATION_REQUESTED',
      title: 'Urlaubsantrag',
      href: '/staff/absences',
      resourceType: 'vacation_request',
      resourceId: vacationId,
    });
    await asStaff('mitarbeit', async (tx) => {
      await upsertNotificationTx(tx, hint(persons.admin));
      await upsertNotificationTx(tx, hint(persons.partner));
    });
    expect(await visibleTitles('admin')).toEqual(['Urlaubsantrag']);
    expect(await visibleTitles('partner')).toEqual(['Urlaubsantrag']);
    expect(await visibleTitles('kollegium')).toEqual([]);
  });

  it('erneuert den offenen Hinweis derselben Person statt ihn zu verdoppeln', async () => {
    await asStaff('mitarbeit', (tx) => upsertNotificationTx(tx, reminderHint(persons.kollegium)));
    const [first] = await stored();
    await owner.notification.update({
      where: { id: first!.id },
      data: { createdAt: new Date('2026-12-01T08:00:00.000Z') },
    });
    await asStaff('admin', (tx) =>
      upsertNotificationTx(
        tx,
        reminderHint(persons.kollegium, { title: 'Neuer <Stand>', body: null, href: '/staff' }),
      ),
    );
    const rows = await stored();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: first!.id,
      title: 'Neuer ‹Stand>',
      body: null,
      href: '/staff',
    });
    // Zeitstempel wie bei Prisma in UTC, unabhängig von der Zeitzone der Sitzung.
    expect(Math.abs(rows[0]!.createdAt.getTime() - Date.now())).toBeLessThan(60_000);

    // Ein gelesener Hinweis bleibt stehen, der nächste Anlass meldet sich neu.
    await owner.notification.update({ where: { id: first!.id }, data: { readAt: new Date() } });
    await asStaff('admin', (tx) => upsertNotificationTx(tx, reminderHint(persons.kollegium)));
    expect(await stored()).toHaveLength(2);
  });

  it('legt bei gleichzeitigen Meldungen genau einen offenen Hinweis an', async () => {
    await Promise.all(
      (['mitarbeit', 'admin', 'partner', 'betreuung'] as const).map((person) =>
        asStaff(person, (tx) =>
          upsertNotificationTx(tx, reminderHint(persons.kollegium, { title: `Von ${person}` })),
        ),
      ),
    );
    expect(await stored()).toHaveLength(1);
  });

  it('meldet an sich selbst und kanzleiweit wie bisher', async () => {
    await asStaff('mitarbeit', async (tx) => {
      await upsertNotificationTx(tx, reminderHint(persons.mitarbeit, { title: 'Eigen' }));
      await upsertNotificationTx(tx, reminderHint(null, { title: 'Kanzleiweit' }));
    });
    expect(await visibleTitles('mitarbeit')).toEqual(['Eigen', 'Kanzleiweit']);
    expect(await visibleTitles('kollegium')).toEqual(['Kanzleiweit']);
  });

  it.each(['OPEN', 'RESTRICTED'] as const)(
    'stellt im Modus %s nur an Personen mit aktuellem Mandantenzugriff zu',
    async (mode) => {
      await setMode(mode);
      const recipients = Object.keys(persons).filter(
        (person) => person !== 'pruefkonto',
      ) as Person[];
      const open = mode === 'OPEN';
      for (const sender of ['admin', 'partner', 'mitarbeit', 'betreuung'] as const) {
        await owner.notification.deleteMany({ where: { tenantId } });
        const mayUse = {
          offen: open || sender === 'admin' || sender === 'partner',
          vertraulich: sender !== 'mitarbeit',
        };
        for (const [client, hint] of [
          ['offen', reminderHint],
          ['vertraulich', secretHint],
        ] as const) {
          const deliver = () =>
            asStaff(sender, async (tx) => {
              for (const recipient of recipients) {
                await upsertNotificationTx(tx, hint(persons[recipient], { title: client }));
              }
            });
          if (mayUse[client]) await deliver();
          else await dbAbgewiesen(deliver, { sqlState: '42501' }, `${sender} ${client}`);
        }
        const received = (clientId: string) =>
          stored({ clientId }).then((rows) =>
            rows.map((row) => recipients.find((person) => persons[person] === row.staffId)).sort(),
          );
        expect(await received(openClientId), `${mode} ${sender} offen`).toEqual(
          !mayUse.offen
            ? []
            : open
              ? ['admin', 'betreuung', 'kollegium', 'mitarbeit', 'partner']
              : ['admin', 'partner'],
        );
        expect(await received(secretClientId), `${mode} ${sender} vertraulich`).toEqual(
          mayUse.vertraulich ? ['admin', 'betreuung', 'partner'] : [],
        );
      }
    },
  );

  it('lässt Personen außerhalb der Kanzlei und Prüferkonten nicht als Empfänger zu', async () => {
    for (const recipient of [foreignStaffId, persons.pruefkonto, randomUUID()]) {
      await dbAbgewiesen(
        asStaff('admin', (tx) => upsertNotificationTx(tx, reminderHint(recipient))),
        { sqlState: '42501', meldung: 'Notification-Empfänger gehört nicht zur Kanzlei' },
      );
    }
    expect(await stored()).toEqual([]);
  });

  it('weist fremde, unbekannte und widersprüchliche Ressourcen ab', async () => {
    await dbAbgewiesen(
      asStaff('admin', (tx) =>
        upsertNotificationTx(
          tx,
          reminderHint(persons.kollegium, { resourceType: 'unbekannter_vorgang' }),
        ),
      ),
      { sqlState: '22023', meldung: 'Unklassifizierter Notification-Ressourcentyp' },
    );
    // Unbekannt und ohne Zugriff lauten gleich (ACCESS-CLIENT-MODE-001).
    for (const [patch, sqlState] of [
      [{ resourceId: randomUUID() }, '42501'],
      [{ resourceType: 'client_reminder', resourceId: null }, '42501'],
      [{ clientId: secretClientId }, '23503'],
    ] as const) {
      await dbAbgewiesen(
        asStaff('admin', (tx) => upsertNotificationTx(tx, reminderHint(persons.kollegium, patch))),
        { sqlState },
      );
    }
    // Der Mandantenposteingang hat einen eigenen, inhaltsneutralen Weg.
    await dbAbgewiesen(
      asStaff('admin', (tx) =>
        upsertNotificationTx(tx, reminderHint(persons.admin, { kind: 'PORTAL_INBOX_ACTIVITY' })),
      ),
      { sqlState: '42501' },
    );
    expect(await stored()).toEqual([]);
  });

  it('öffnet den Weg nur für aktive Personen im eigenen Kontext', async () => {
    const call = (tx: TxClient) => tx.$queryRaw`
      SELECT app.upsert_staff_notification(
        ${tenantId}::uuid, NULL, ${persons.kollegium}::uuid,
        'CLIENT_REMINDER_ASSIGNED'::public.notification_kind, 'Direkt', NULL, NULL,
        'client_reminder', ${openReminderId})`;
    const close = (tx: TxClient) => tx.$queryRaw`
      SELECT app.resolve_staff_notifications(
        ${tenantId}::uuid, ARRAY['client_reminder'], ARRAY[${openReminderId}]::text[],
        NULL, NULL, NULL, now())`;
    for (const work of [call, close]) {
      await dbAbgewiesen(as('CLIENT_CONTACT', contactId, work), { sqlState: '42501' });
      await dbAbgewiesen(as('SYSTEM', null, work), { sqlState: '42501' });
      await dbAbgewiesen(as('STAFF', foreignStaffId, work, foreignTenantId), {
        sqlState: '42501',
      });
      await dbAbgewiesen(asStaff('inaktiv', work), { sqlState: '42501' });
      await dbAbgewiesen(asStaff('pruefkonto', work), { sqlState: '42501' });
    }
    const acl = await owner.$queryRaw<
      Array<{ name: string; definer: boolean; app: boolean; public_execute: boolean }>
    >`
      SELECT p.proname::text AS name, p.prosecdef AS definer,
             has_function_privilege('taxtronik_app', p.oid, 'EXECUTE') AS app,
             EXISTS (SELECT FROM aclexplode(p.proacl) acl
                      WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE') AS public_execute
        FROM pg_proc p
       WHERE p.pronamespace = 'app'::regnamespace
         AND p.proname IN ('upsert_staff_notification', 'resolve_staff_notifications')
       ORDER BY 1`;
    expect(acl).toEqual(
      ['resolve_staff_notifications', 'upsert_staff_notification'].map((name) => ({
        name,
        definer: true,
        app: true,
        public_execute: false,
      })),
    );
  });

  it('lässt an der Funktion vorbei nur eigene und kanzleiweite Zeilen anlegen', async () => {
    const raw = (staffId: string | null) => (tx: TxClient) => tx.$executeRaw`
      INSERT INTO public.notification (tenant_id, staff_id, kind, title, resource_type, resource_id)
      VALUES (${tenantId}::uuid, ${staffId}::uuid, 'CLIENT_REMINDER_ASSIGNED', 'Direkt',
              'client_reminder', ${openReminderId})`;
    await dbAbgewiesen(asStaff('mitarbeit', raw(persons.kollegium)), { sqlState: '42501' });
    await dbAbgewiesen(asStaff('mitarbeit', raw(persons.pruefkonto)), { sqlState: '42501' });
    await asStaff('mitarbeit', raw(persons.mitarbeit));
    await asStaff('mitarbeit', raw(null));
    expect(await stored()).toHaveLength(2);

    // Lesen, Ändern und Löschen fremder Hinweise bleiben gesperrt.
    await asStaff('kollegium', async (tx) => {
      expect(
        (await tx.notification.updateMany({ data: { readAt: new Date() } })).count,
        'nur der kanzleiweite Hinweis',
      ).toBe(1);
      expect(await tx.notification.count({ where: { staffId: persons.mitarbeit } })).toBe(0);
      expect(
        (await tx.notification.deleteMany({ where: { staffId: persons.mitarbeit } })).count,
      ).toBe(0);
    });
  });

  it('hält die gebündelten Wege den Hintergrundjobs vor', async () => {
    for (const work of [upsertNotificationsTx, insertNotificationsTx]) {
      await anwendungAbgewiesen(
        asStaff('admin', async (tx) => {
          await work(tx, [reminderHint(persons.kollegium)]);
        }),
        'NOTIFICATION_BATCH_ACTOR',
      );
    }
    await as('SYSTEM', null, async (tx) => {
      await upsertNotificationsTx(tx, [
        reminderHint(persons.kollegium),
        reminderHint(persons.admin),
      ]);
    });
    expect(await stored()).toHaveLength(2);
  });

  it('meldet Rechercheergebnisse nur an Personen, die das Ergebnis sehen dürfen', async () => {
    const analysis = await owner.riskAnalysis.create({
      data: {
        tenantId,
        clientId: openClientId,
        vertraulich: true,
        sourceText: 'Synthetischer Sachverhalt',
        textHash: 'a'.repeat(64),
        katalogVersion: 'synthetic',
        engineVersion: 'synthetic',
        createdById: persons.admin,
      },
    });
    const marking = await owner.riskMarking.create({
      data: {
        tenantId,
        analysisId: analysis.id,
        start: 0,
        end: 5,
        matchedText: 'Synth',
        herkunft: 'BERATER',
        begriff: 'Beispiel',
        normAnker: [],
        verantwortlichId: persons.kollegium,
      },
    });
    const result = await owner.riskResearchResult.create({
      data: { tenantId, markingId: marking.id, body: 'Antwort', status: 'ZUGEORDNET' },
    });
    await asStaff('admin', async (tx) => {
      for (const recipient of ['partner', 'kollegium', 'mitarbeit', 'betreuung'] as const) {
        await upsertNotificationTx(tx, {
          tenantId,
          staffId: persons[recipient],
          kind: 'REQUEST_RESPONDED',
          title: 'Rechercheergebnis eingegangen',
          resourceType: 'risk_research_result',
          resourceId: result.id,
        });
      }
    });
    expect((await stored()).map((row) => row.staffId).sort()).toEqual(
      [persons.partner, persons.kollegium].sort(),
    );
    expect(await visibleTitles('kollegium')).toEqual(['Rechercheergebnis eingegangen']);

    // Wer das Ergebnis selbst nicht sieht, schließt den Hinweis dazu auch nicht.
    const target = {
      tenantId,
      resources: [{ resourceType: 'risk_research_result', resourceId: result.id }],
    };
    expect(await asStaff('mitarbeit', (tx) => resolveNotificationsTx(tx, target))).toBe(0);
    expect(await asStaff('partner', (tx) => resolveNotificationsTx(tx, target))).toBe(2);
    await owner.riskAnalysis.delete({ where: { id: analysis.id } });
  });

  describe('Schließen', () => {
    const resources = () => [{ resourceType: 'client_reminder', resourceId: openReminderId }];

    async function seed() {
      await as('SYSTEM', null, async (tx) => {
        for (const recipient of [
          persons.kollegium,
          persons.admin,
          persons.mitarbeit,
          persons.inaktiv,
          null,
        ]) {
          await upsertNotificationTx(tx, reminderHint(recipient));
        }
        await upsertNotificationTx(tx, secretHint(persons.betreuung));
        await upsertNotificationTx(tx, {
          tenantId,
          staffId: persons.admin,
          kind: 'VACATION_REQUESTED',
          title: 'Urlaubsantrag',
          href: '/staff/absences?tab=urlaub',
          resourceType: 'vacation_request',
          resourceId: vacationId,
        });
      });
    }
    const open = async () =>
      (await stored({ readAt: null })).map((row) => `${row.title}:${row.staffId ?? 'alle'}`).sort();

    it('schließt die Hinweise aller Beteiligten zum erledigten Vorgang', async () => {
      await seed();
      const resolvedAt = new Date('2026-12-22T09:15:00.123Z');
      const count = await asStaff('mitarbeit', (tx) =>
        resolveNotificationsTx(tx, { tenantId, resources: resources(), resolvedAt }),
      );
      expect(count).toBe(5);
      expect(await open()).toEqual(
        [`Neue Wiedervorlage:${persons.betreuung}`, `Urlaubsantrag:${persons.admin}`].sort(),
      );
      // read_at trägt genau den übergebenen Zeitpunkt (UTC).
      const closed = await stored({ readAt: { not: null } });
      expect(closed.map((row) => row.readAt)).toEqual(Array(5).fill(resolvedAt));
    });

    it('beachtet Empfänger, Ereignisart und Ziel', async () => {
      await seed();
      const run = (input: Omit<Parameters<typeof resolveNotificationsTx>[1], 'tenantId'>) =>
        asStaff('mitarbeit', (tx) => resolveNotificationsTx(tx, { tenantId, ...input }));
      expect(await run({ resources: resources(), kinds: ['REQUEST_RESPONDED'] })).toBe(0);
      expect(await run({ resources: resources(), staffIds: [persons.kollegium] })).toBe(1);
      expect(await run({ resources: resources(), kinds: ['CLIENT_REMINDER_ASSIGNED'] })).toBe(4);
      expect(await run({ hrefs: ['/staff/absences?tab=urlaub'] })).toBe(1);
      expect(await run({})).toBe(0);
      expect(await open()).toEqual([`Neue Wiedervorlage:${persons.betreuung}`]);
    });

    it('lässt Hinweise ohne eigenen Mandantenzugriff und anderer Kanzleien offen', async () => {
      await seed();
      const secret = [{ resourceType: 'client_reminder', resourceId: secretReminderId }];
      expect(
        await asStaff('mitarbeit', (tx) =>
          resolveNotificationsTx(tx, { tenantId, resources: secret }),
        ),
      ).toBe(0);
      expect(
        await as(
          'STAFF',
          foreignStaffId,
          (tx) => resolveNotificationsTx(tx, { tenantId: foreignTenantId, resources: secret }),
          foreignTenantId,
        ),
      ).toBe(0);
      expect(await open()).toContain(`Neue Wiedervorlage:${persons.betreuung}`);
      expect(
        await asStaff('partner', (tx) =>
          resolveNotificationsTx(tx, { tenantId, resources: secret }),
        ),
      ).toBe(1);
    });

    it('behält die kanzleiweite Bereinigung den Hintergrundjobs vor', async () => {
      await seed();
      await anwendungAbgewiesen(
        asStaff('admin', (tx) =>
          resolveNotificationsTx(tx, {
            tenantId,
            tenantWide: true,
            kinds: ['CLIENT_REMINDER_ASSIGNED'],
          }),
        ),
        'NOTIFICATION_TENANT_WIDE_ACTOR',
      );
      expect(
        await as('SYSTEM', null, (tx) =>
          resolveNotificationsTx(tx, {
            tenantId,
            tenantWide: true,
            kinds: ['CLIENT_REMINDER_ASSIGNED'],
          }),
        ),
      ).toBe(6);
    });
  });
});
