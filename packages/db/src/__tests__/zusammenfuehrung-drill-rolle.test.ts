// =============================================================================
// Fachkatalog: BACKUP-DRILL-INTEGRITY-001
//
// Der Restore-Drill spielt die Sicherung als taxtronik_drill ein (CREATEDB, BYPASSRLS, kein
// Superuser). PostgreSQL lässt eine Funktion mit `SET app.… = …` nur anlegen, wer den Parameter
// setzen darf (GRANT SET ON PARAMETER); sonst bricht pg_restore an ihr ab, mit
// --single-transaction bleibt nichts übrig.
// =============================================================================

import { afterAll, expect, it } from 'vitest';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
afterAll(() => owner.$disconnect());

it('die Drill-Rolle darf jede Funktion der Sicherung anlegen', async () => {
  const gesperrt = await owner.$queryRaw<Array<{ funktion: string; parameter: string[] }>>`
    SELECT p.oid::regprocedure::text AS funktion, array_agg(split_part(c, '=', 1)) AS parameter
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname IN ('app', 'public')
     CROSS JOIN unnest(p.proconfig) AS c
     WHERE split_part(c, '=', 1) LIKE '%.%'
       AND NOT has_parameter_privilege('taxtronik_drill', split_part(c, '=', 1), 'SET')
     GROUP BY 1 ORDER BY 1`;
  expect(gesperrt.map(({ funktion }) => funktion)).toEqual([]);
});
