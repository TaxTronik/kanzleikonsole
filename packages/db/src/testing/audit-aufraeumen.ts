// =============================================================================
// Entfernt committete Fixtures einer DB-Suite samt ihrer Audit-Zeilen.
//
// Suiten, die einen Pfad mit mehreren eigenen Transaktionen prüfen, können ihre
// Audit-, Siegel-, Anker- und Archivzeilen nicht zurückrollen. Blieben sie
// stehen, fände der Schritt `pnpm verify:chain` des db-Jobs die absichtlich
// manipulierten Ketten in derselben Datenbank.
//
// Die Tabellen sind nur anfügbar, auch für taxtronik_owner. Das Löschen läuft
// deshalb über die Admin-Verbindung der Suiten (./admin-verbindung). Dort ruhen
// auch die Fremdschlüssel: Was sonst mit dem Tenant verschwände, muss hier
// ausdrücklich gehen. Verwaiste Zeilen ließen spätere Läufe gegen dieselbe
// Datenbank scheitern.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { ohneSchutztrigger } from './admin-verbindung';

/** Fremdschlüssel von Tabellen ohne tenant_id: Bedingung für Zeilen, deren Ziel fehlt. */
const KINDER_OHNE_TENANT = `
  SELECT k.conrelid::regclass::text AS tabelle,
         format('%s AND NOT EXISTS (SELECT 1 FROM %s z WHERE %s)',
                string_agg(format('t.%I IS NOT NULL', q.attname), ' AND '),
                k.confrelid::regclass,
                string_agg(format('z.%I = t.%I', y.attname, q.attname), ' AND ')) AS verwaist
    FROM pg_constraint k
    CROSS JOIN LATERAL unnest(k.conkey, k.confkey) AS spalte(von, nach)
    JOIN pg_attribute q ON q.attrelid = k.conrelid AND q.attnum = spalte.von
    JOIN pg_attribute y ON y.attrelid = k.confrelid AND y.attnum = spalte.nach
   WHERE k.contype = 'f' AND k.connamespace = 'public'::regnamespace
     AND NOT EXISTS (SELECT 1 FROM pg_attribute a
                      WHERE a.attrelid = k.conrelid AND a.attname = 'tenant_id')
   GROUP BY k.oid, k.conrelid, k.confrelid`;

async function verwaisteEntfernen(tx: Prisma.TransactionClient): Promise<void> {
  const kinder =
    await tx.$queryRawUnsafe<Array<{ tabelle: string; verwaist: string }>>(KINDER_OHNE_TENANT);
  let entfernt: number;
  do {
    entfernt = 0;
    for (const { tabelle, verwaist } of kinder) {
      entfernt += await tx.$executeRawUnsafe(`DELETE FROM ${tabelle} t WHERE ${verwaist}`);
    }
  } while (entfernt > 0);
}

/** Löscht die Tenants samt allen Zeilen, die zu ihnen gehören. */
export async function auditFixturesEntfernen(tenantIds: readonly string[]): Promise<void> {
  if (tenantIds.length === 0) return;
  const tenants = [...tenantIds];
  await ohneSchutztrigger(
    async (tx) => {
      const tabellen = await tx.$queryRaw<Array<{ tabelle: string }>>`
        SELECT c.oid::regclass::text AS tabelle
          FROM pg_class c
          JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id'
         WHERE c.relnamespace = 'public'::regnamespace
           AND c.relkind IN ('r', 'p') AND NOT c.relispartition`;
      for (const { tabelle } of tabellen) {
        await tx.$executeRawUnsafe(
          `DELETE FROM ${tabelle} WHERE tenant_id = ANY($1::uuid[])`,
          tenants,
        );
      }
      await tx.tenant.deleteMany({ where: { id: { in: tenants } } });
      await verwaisteEntfernen(tx);
    },
    { timeout: 30_000 },
  );
}
