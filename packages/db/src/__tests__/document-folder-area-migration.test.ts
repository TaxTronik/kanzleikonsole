// Fachkatalog: ACCESS-TENANT-RLS-001
// Übernahme des Bestands in Migration 20261230230000 gegen PostgreSQL, in einer
// zurückgerollten Transaktion: Ein Unterordner eines anderen Bereichs liegt danach samt
// Inhalt oben in seinem eigenen Bereich, statt beim Löschen des Ordners darüber mit
// gelöscht zu werden.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, expect, it } from 'vitest';

import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';

const hasDatabase = Boolean(process.env['DATABASE_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Der Migrationstest braucht DATABASE_URL in CI.');
}

const db = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
afterAll(async () => {
  await db.$disconnect();
});

/** Anweisungen der Migration ohne ihre eigene Transaktionsklammer. */
function migration(): string {
  const sql = readFileSync(
    new URL(
      '../../prisma/migrations/20261230230000_ordner_im_bereich/migration.sql',
      import.meta.url,
    ),
    'utf8',
  );
  const [, rumpf] = sql.match(/^BEGIN;$(.*)^COMMIT;$/ms) ?? [];
  if (!rumpf) throw new Error('Die Migration braucht BEGIN; und COMMIT;.');
  return rumpf;
}

const ROLLBACK = new Error('rollback');

it.skipIf(!hasDatabase)('löst Unterordner eines anderen Bereichs heraus', async () => {
  const lauf = db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('DROP FUNCTION app.guard_document_folder_area() CASCADE');
      const { id: tenantId } = await tx.tenant.create({
        data: { slug: `ordner-${randomUUID()}`, name: 'Muster Kanzlei' },
      });
      const mandant = async (name: string) =>
        (
          await tx.client.create({
            data: { tenantId, kind: 'JURPERS', name, allowActive: false },
            select: { id: true },
          })
        ).id;
      const a = await mandant('Muster GmbH');
      const b = await mandant('Beispiel GmbH');
      const ordner = async (name: string, clientId: string | null, parentId: string | null) =>
        (
          await tx.documentFolder.create({
            data: { tenantId, clientId, parentId, name },
            select: { id: true },
          })
        ).id;
      const oben = await ordner('Belege', a, null);
      const eigener = await ordner('2025', a, oben);
      const fremder = await ordner('Lohn', b, oben);
      const darunter = await ordner('2025', b, fremder);
      const intern = await ordner('Intern', null, oben);
      // Der Name liegt oben im eigenen Bereich schon, einmal in anderer Schreibweise.
      await ordner('BELEGE', b, null);
      const doppelt = await ordner('Belege', b, eigener);

      await tx.$executeRawUnsafe(migration());

      const zeilen = new Map(
        (await tx.documentFolder.findMany({ where: { tenantId } })).map((z) => [
          z.id,
          [z.name, z.parentId],
        ]),
      );
      expect(zeilen.get(eigener)).toEqual(['2025', oben]);
      expect(zeilen.get(fremder)).toEqual(['Lohn', null]);
      expect(zeilen.get(darunter)).toEqual(['2025', fremder]);
      expect(zeilen.get(intern)).toEqual(['Intern', null]);
      expect(zeilen.get(doppelt)).toEqual([`Belege (${doppelt.slice(0, 8)})`, null]);
      throw ROLLBACK;
    },
    { timeout: 30_000 },
  );
  await expect(lauf).rejects.toBe(ROLLBACK);
});
