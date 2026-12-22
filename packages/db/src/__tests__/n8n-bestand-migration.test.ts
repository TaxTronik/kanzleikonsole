// Datenübernahmen der n8n-Migrationen 20261222118000 und 20261222118001 gegen
// PostgreSQL, jeweils in einer zurückgerollten Transaktion:
//  - Prüfergebnisse unklarer Herkunft entfallen, sichere bleiben.
//  - Eine frühere Erneuerung des Rückkanal-Tokens gilt als nicht nachgezogen.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';

import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import type { TxClient } from '../tenant-context';

const hasDatabase = Boolean(process.env['DATABASE_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Der Migrationstest braucht DATABASE_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const db = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});

/** Anweisungen der Migration ohne ihre eigene Transaktionsklammer. */
function migration(name: string): string {
  const sql = readFileSync(
    new URL(`../../prisma/migrations/${name}/migration.sql`, import.meta.url),
    'utf8',
  );
  const [, rumpf] = sql.match(/^BEGIN;$(.*)^COMMIT;$/ms) ?? [];
  if (!rumpf) throw new Error('Die Migration braucht BEGIN; und COMMIT;.');
  return rumpf;
}

const ROLLBACK = new Error('rollback');

/** Kanzlei mit Verbindung; danach wird alles zurückgerollt. */
async function imAltstand(
  pruefe: (tx: TxClient, ids: { tenantId: string; connectionId: string }) => Promise<void>,
): Promise<void> {
  try {
    await db.$transaction(
      async (tx) => {
        const { id: tenantId } = await tx.tenant.create({
          data: { slug: `n8n-bestand-${randomUUID()}`, name: 'n8n-Bestand' },
        });
        const { id: connectionId } = await tx.n8nConnection.create({
          data: { tenantId, name: 'n8n', callbackTokenHash: 'a'.repeat(64) },
        });
        await pruefe(tx, { tenantId, connectionId });
        throw ROLLBACK;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error !== ROLLBACK) throw error;
  }
}

afterAll(async () => {
  await db.$disconnect();
});

describeWithDatabase('n8n-Migrationen: Übernahme des Bestands', () => {
  it('verwirft Prüfergebnisse, die von der Test-URL stammen können', async () => {
    await imAltstand(async (tx, { tenantId, connectionId }) => {
      const route = (
        name: string,
        events: Array<{ event: string; enabled?: boolean }>,
        testUrl: string | null,
        verificationOk: boolean | null,
      ) =>
        tx.n8nWebhookEndpoint.create({
          data: {
            tenantId,
            connectionId,
            name,
            productionUrl: `https://n8n.example.com/webhook/${name}`,
            testUrl,
            verificationOk,
            verifiedAt: verificationOk === null ? null : new Date('2026-12-01T09:00:00Z'),
            verificationError: verificationOk ? null : 'Meldung',
            subscriptions: { create: events },
          },
        });
      const ping = { event: 'taxtronik.ping' };
      const fach = { event: 'client.created' };
      const testUrl = 'https://n8n.example.com/webhook-test/ziel';
      await route('ping', [ping], null, true);
      await route('ping-gestoert', [ping, fach], null, false);
      await route('ping-mit-test-url', [ping], testUrl, true);
      await route('fach-mit-test-url', [fach], testUrl, false);
      await route('fach-ohne-test-url', [fach], null, true);
      await route('ping-abbestellt', [{ ...ping, enabled: false }], null, true);
      await route('secret-gewechselt', [ping], testUrl, null);

      await tx.$executeRawUnsafe(migration('20261222118000_n8n_route_test_url_verification'));

      const routen = await tx.n8nWebhookEndpoint.findMany({ where: { tenantId } });
      const stand = Object.fromEntries(
        routen.map((r) => [r.name, [r.verificationOk, r.verifiedAt !== null, r.verificationError]]),
      );
      expect(stand).toEqual({
        ping: [true, true, null],
        'ping-gestoert': [false, true, 'Meldung'],
        'ping-mit-test-url': [null, false, null],
        'fach-mit-test-url': [null, false, null],
        'fach-ohne-test-url': [null, false, null],
        'ping-abbestellt': [null, false, null],
        // Kein Ergebnis, sondern der Hinweis auf den Wechsel des Signatur-Secrets.
        'secret-gewechselt': [null, false, 'Meldung'],
      });
      expect(routen.every((r) => r.enabled)).toBe(true);
    });
  });

  it('übernimmt die letzte Erneuerung des Rückkanal-Tokens aus dem Protokoll', async () => {
    const erneuert = async (tx: TxClient, resourceId: string, tenantId: string, wann: string) =>
      tx.$executeRaw`
        INSERT INTO public.audit_log
          (tenant_id, occurred_at, actor_type, action, resource_type, resource_id, prev_hash, this_hash)
        VALUES (${tenantId}::uuid, ${wann}::timestamptz, 'SYSTEM',
                'tenant.settings.n8n.callback_token.rotate', 'n8n_connection', ${resourceId},
                decode(md5(${wann}) || md5(${resourceId}), 'hex'), decode(md5(${resourceId}) || md5(${wann}), 'hex'))
      `;
    const nachholen = (tx: TxClient) =>
      tx.$executeRawUnsafe(
        `ALTER TABLE public.n8n_connection DROP COLUMN callback_unsynced_since;
         ${migration('20261222118001_n8n_callback_unsynced_since')}`,
      );
    const seit = async (tx: TxClient, id: string) =>
      (await tx.n8nConnection.findUniqueOrThrow({ where: { id } })).callbackUnsyncedSince;

    await imAltstand(async (tx, { tenantId, connectionId }) => {
      await erneuert(tx, connectionId, tenantId, '2026-11-01T10:00:00Z');
      await erneuert(tx, connectionId, tenantId, '2026-12-01T10:00:00Z');
      await nachholen(tx);
      expect(await seit(tx, connectionId)).toEqual(new Date('2026-12-01T09:59:00Z'));
    });
    await imAltstand(async (tx, { tenantId, connectionId }) => {
      await erneuert(tx, connectionId, tenantId, '2026-12-01T10:00:00Z');
      await tx.n8nConnection.update({
        where: { id: connectionId },
        data: { callbackTokenHash: null },
      });
      await nachholen(tx);
      expect(await seit(tx, connectionId)).toBeNull();
    });
    await imAltstand(async (tx, { connectionId }) => {
      await nachholen(tx);
      expect(await seit(tx, connectionId)).toBeNull();
    });
  });
});
