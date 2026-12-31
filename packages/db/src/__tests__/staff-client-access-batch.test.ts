// Fachkatalog: ACCESS-CLIENT-MODE-001
// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001
//
// P-15: filterStaffAccessClientsTx entscheidet alle Paare in einer Abfrage. Für
// jedes Mitarbeiter/Mandanten-Paar muss sie dieselbe Entscheidung liefern wie
// filterStaffAccessClientTx je Mandant: geprüft über OPEN und RESTRICTED,
// vertrauliche Mandanten, ADMIN/PARTNER, Hauptbearbeiter/Berufsträger, andere
// Zuständigkeitsrollen, inaktive und tenantfremde Mitarbeiter sowie unbekannte
// Mandanten. Personal erhält ein Urteil nur zu Mandanten, die es selbst öffnen darf; dort
// lautet es für alle gleich.
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { filterStaffAccessClientTx, filterStaffAccessClientsTx } from '../staff-client-access';
import type { TxClient } from '../tenant-context';
import { ohneMandantengrenze, setzeMandantengrenze } from '../testing/mandantengrenze';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Zugriffsfilter-Batchtest braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});

const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_APP_URL'])),
});

let tenantId = '';
let foreignTenantId = '';
const staff: Record<string, string> = {};
const clients: Record<string, string> = {};

type Aufrufer = readonly [type: 'STAFF' | 'SYSTEM' | 'CLIENT_CONTACT', id: string];

/** Transaktion der Anwendungsrolle mit Kontext, wie withTenantContext. */
function inTx<T>(
  tenant: string,
  [type, id]: Aufrufer,
  work: (tx: TxClient) => Promise<T>,
): Promise<T> {
  return app.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenant}, true),
      set_config('app.current_actor_id', ${id}, true),
      set_config('app.current_actor_type', ${type}, true)`;
    return work(tx as TxClient);
  });
}

async function createStaff(
  key: string,
  tenant: string,
  roles: Array<'ADMIN' | 'PARTNER' | 'EMPLOYEE'>,
  active = true,
): Promise<void> {
  staff[key] = (
    await owner.staffUser.create({
      data: {
        tenantId: tenant,
        email: `${key}-${randomUUID()}@example.test`,
        fullName: `Synthetic ${key}`,
        passwordHash: 'x',
        active,
        roles: { create: roles.map((role) => ({ role })) },
      },
    })
  ).id;
}

describeWithDatabase('filterStaffAccessClientsTx entspricht der Einzelprüfung', () => {
  beforeAll(async () => {
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `access-batch-${suffix}`, name: 'Access batch' } })
    ).id;
    foreignTenantId = (
      await owner.tenant.create({ data: { slug: `access-foreign-${suffix}`, name: 'Foreign' } })
    ).id;
    await createStaff('admin', tenantId, ['ADMIN']);
    await createStaff('partner', tenantId, ['EMPLOYEE', 'PARTNER']);
    await createStaff('hb', tenantId, ['EMPLOYEE']);
    await createStaff('bt', tenantId, []);
    await createStaff('vertreter', tenantId, ['EMPLOYEE']);
    await createStaff('plain', tenantId, ['EMPLOYEE']);
    await createStaff('inactiveAdmin', tenantId, ['ADMIN'], false);
    await createStaff('inactiveHb', tenantId, ['EMPLOYEE'], false);
    await createStaff('foreignAdmin', foreignTenantId, ['ADMIN']);
    for (const [key, vertraulich] of [
      ['open', false],
      ['secret', true],
      ['assigned', false],
      ['assignedSecret', true],
    ] as const) {
      clients[key] = (
        await owner.client.create({
          data: { tenantId, name: `Synthetic ${key}`, kind: 'JURPERS', vertraulich },
        })
      ).id;
    }
    await owner.clientResponsibility.createMany({
      data: [
        {
          tenantId,
          clientId: clients['assigned']!,
          staffId: staff['hb']!,
          role: 'HAUPTBEARBEITER',
        },
        {
          tenantId,
          clientId: clients['assignedSecret']!,
          staffId: staff['hb']!,
          role: 'HAUPTBEARBEITER',
        },
        {
          tenantId,
          clientId: clients['assignedSecret']!,
          staffId: staff['bt']!,
          role: 'BERUFSTRAEGER',
        },
        { tenantId, clientId: clients['secret']!, staffId: staff['vertreter']!, role: 'VERTRETER' },
        {
          tenantId,
          clientId: clients['secret']!,
          staffId: staff['inactiveHb']!,
          role: 'HAUPTBEARBEITER',
        },
      ],
    });
  });

  afterAll(async () => {
    for (const id of [tenantId, foreignTenantId]) {
      if (id) await owner.tenant.delete({ where: { id } });
    }
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  async function setMode(mode: 'OPEN' | 'RESTRICTED') {
    await owner.tenantSetting.upsert({
      where: { tenantId_key: { tenantId, key: 'access' } },
      create: { tenantId, key: 'access', value: { clientAccessMode: mode } },
      update: { value: { clientAccessMode: mode } },
    });
  }

  async function compare(mode: 'OPEN' | 'RESTRICTED', aufrufer: Aufrufer = ['SYSTEM', '']) {
    await setMode(mode);
    const staffIds = [...Object.values(staff), randomUUID(), ''];
    const clientIds = [...Object.values(clients), randomUUID()];
    return inTx(tenantId, aufrufer, async (tx) => {
      const batch = await filterStaffAccessClientsTx(
        tx,
        tenantId,
        new Map(clientIds.map((clientId) => [clientId, staffIds])),
      );
      const single = new Map<string, Set<string>>();
      for (const clientId of clientIds) {
        single.set(clientId, await filterStaffAccessClientTx(tx, tenantId, staffIds, clientId));
      }
      return { batch, single };
    });
  }

  function names(ids: Set<string> | undefined): string[] {
    const byId = new Map(Object.entries(staff).map(([key, id]) => [id, key]));
    return [...(ids ?? [])].map((id) => byId.get(id) ?? id).sort();
  }

  it.each(['OPEN', 'RESTRICTED'] as const)('liefert im Modus %s dieselben Paare', async (mode) => {
    const { batch, single } = await compare(mode);

    expect(batch.size).toBe(single.size);
    for (const [clientId, allowed] of single) {
      expect(names(batch.get(clientId))).toEqual(names(allowed));
    }
    // Stichprobe der Entscheidungstabelle, unabhängig von der Implementierung.
    const open = mode === 'OPEN';
    expect(names(batch.get(clients['open']!))).toEqual(
      open ? ['admin', 'bt', 'hb', 'partner', 'plain', 'vertreter'] : ['admin', 'partner'],
    );
    expect(names(batch.get(clients['secret']!))).toEqual(['admin', 'partner']);
    expect(names(batch.get(clients['assignedSecret']!))).toEqual(['admin', 'bt', 'hb', 'partner']);
    expect(names(batch.get(clients['assigned']!))).toEqual(
      open ? ['admin', 'bt', 'hb', 'partner', 'plain', 'vertreter'] : ['admin', 'hb', 'partner'],
    );
  });

  /** Wer nach Mandanten gefragt wird, je Aufrufer und Transaktion. */
  const berechtigte = (tenant: string, aufrufer: Aufrufer, fuer = tenant) =>
    inTx(tenant, aufrufer, async (tx) => {
      const ergebnis = await filterStaffAccessClientsTx(
        tx,
        fuer,
        new Map(Object.values(clients).map((clientId) => [clientId, Object.values(staff)])),
      );
      return Object.fromEntries(
        Object.entries(clients).map(([key, id]) => [key, names(ergebnis.get(id))]),
      );
    });

  describe('ohne eigenen Zugriff des Aufrufers', () => {
    it.each(['OPEN', 'RESTRICTED'] as const)(
      'Modus %s: zu gesperrten Mandanten keine Namen, zu eigenen dasselbe Urteil',
      async (mode) => {
        await setMode(mode);
        const soll = await berechtigte(tenantId, ['SYSTEM', '']);
        const plain: Aufrufer = ['STAFF', staff['plain']!];
        await setzeMandantengrenze('client', 'client_responsibility');
        try {
          // Gegenprobe: Den vertraulichen Mandanten sieht die Person hier nicht.
          await expect(
            inTx(tenantId, plain, (tx) => tx.client.count({ where: { id: clients['secret']! } })),
          ).resolves.toBe(0);
          const nurEigene = Object.entries(soll).map(([mandant, personen]) => [
            mandant,
            personen.includes('plain') ? personen : [],
          ]);
          await expect(berechtigte(tenantId, plain)).resolves.toEqual(
            Object.fromEntries(nurEigene),
          );
          const hb: Aufrufer = ['STAFF', staff['hb']!];
          await expect(berechtigte(tenantId, hb)).resolves.toMatchObject({
            assignedSecret: soll['assignedSecret'],
          });
        } finally {
          await ohneMandantengrenze();
        }
      },
    );

    // Seine Empfänger erhält er über app.client_event_recipients.
    it('ein Ansprechpartner erfährt auch zum eigenen Mandanten keine Namen', async () => {
      await setMode('OPEN');
      const { id: kontakt } = await owner.clientContact.create({
        data: {
          tenantId,
          clientId: clients['assignedSecret']!,
          email: `kontakt-${randomUUID()}@example.test`,
          fullName: 'Kontakt Beispiel',
        },
      });
      await expect(berechtigte(tenantId, ['CLIENT_CONTACT', kontakt])).resolves.toEqual({
        open: [],
        secret: [],
        assigned: [],
        assignedSecret: [],
      });
    });

    it('ohne passende Kanzlei und für gesperrte Personen ist niemand berechtigt', async () => {
      await setMode('OPEN');
      const niemand = { open: [], secret: [], assigned: [], assignedSecret: [] };
      await expect(berechtigte('', ['SYSTEM', ''], tenantId)).resolves.toEqual(niemand);
      await expect(berechtigte(foreignTenantId, ['SYSTEM', ''], tenantId)).resolves.toEqual(
        niemand,
      );
      await expect(berechtigte(foreignTenantId, ['SYSTEM', ''])).resolves.toEqual(niemand);
      await expect(berechtigte(tenantId, ['STAFF', staff['inactiveAdmin']!])).resolves.toEqual(
        niemand,
      );
    });
  });

  it('entscheidet alle Paare in einer Abfrage', async () => {
    const queries: string[] = [];
    await inTx(tenantId, ['SYSTEM', ''], async (tx) => {
      const counting = new Proxy(tx, {
        get(target, name: string) {
          const wert = (target as unknown as Record<string, unknown>)[name];
          if (typeof wert !== 'function') return wert;
          return (...args: unknown[]) => {
            queries.push(name);
            return (wert as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      });
      await filterStaffAccessClientsTx(
        counting,
        tenantId,
        new Map(Object.values(clients).map((clientId) => [clientId, Object.values(staff)])),
      );
    });
    expect(queries).toEqual(['$queryRaw']);
  });
});
