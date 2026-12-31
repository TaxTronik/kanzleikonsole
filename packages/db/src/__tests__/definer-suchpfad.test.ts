// =============================================================================
// Suchpfad der Funktionen mit Rechten ihres Eigentümers
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Nennt der Suchpfad pg_temp nicht, sucht PostgreSQL Tabellen und Typen dort zuerst:
// Eine temporäre Tabelle der App-Rolle bestimmte dann das Ergebnis.
// =============================================================================

import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { inProbewelt, KONTEXT, uuid } from '../testing/probewelt';

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
afterAll(() => owner.$disconnect());

const [KANZLEI] = KONTEXT.fremd;
const MANDANT = uuid('offen', 'client');
const DOSSIER = uuid('offen', 'mandate_artifact');
const VERSION = uuid('offen', 'mandate_structure_version');
/** Ein Dossier, dessen Quellen nicht stimmen. */
const UNVOLLSTAENDIG = uuid('vertraulich', 'mandate_artifact');

/** Namen von Tabellen und Typen, die der Rumpf ohne Schema nennt. */
function ohneSchema(rumpf: string): string[] {
  const text = rumpf.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");
  const eigene = new Set(
    [
      ...text.matchAll(
        /(?:\bWITH(?:\s+RECURSIVE)?|,)\s*(\w+)(?:\s*\([^)]*\))?\s+AS\s+(?:NOT\s+)?(?:MATERIALIZED\s*)?\(/gi,
      ),
    ].map(([, name]) => name!.toLowerCase()),
  );
  const genannt = [
    ...text.matchAll(
      /(?<!\bDISTINCT )\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+(?:ONLY\s+|LATERAL\s+)?"?([a-z_]\w*)"?(?!\w|"?\.|\s*\()/gi,
    ),
    ...text.matchAll(/::\s*"?([a-z_]\w*)"?(?!\w|"?\.)/gi),
    ...text.matchAll(/(?<![\w."])"?([a-z_]\w*)"?(?=%ROWTYPE)/gi),
  ].map(([, name]) => name!.toLowerCase());
  return [...new Set(genannt)].filter((name) => !eigene.has(name));
}

describe('Funktionen mit SECURITY DEFINER', () => {
  it('nennen pg_temp zuletzt oder jede Tabelle mit Schema', async () => {
    const funktionen = await owner.$queryRaw<
      Array<{ name: string; pfad: string | null; rumpf: string; eigene: string[] }>
    >`
      SELECT p.oid::regprocedure::text AS name, p.prosrc AS rumpf,
             (SELECT substr(c, 13) FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%') AS pfad,
             ARRAY(SELECT typname::text FROM pg_type
                    WHERE typnamespace = 'public'::regnamespace) AS eigene
        FROM pg_proc p
       WHERE p.prosecdef AND p.pronamespace IN ('app'::regnamespace, 'public'::regnamespace)`;
    expect(funktionen.length).toBeGreaterThan(100);
    const offen = funktionen
      .filter(({ pfad }) => pfad?.split(',').at(-1)?.trim() !== 'pg_temp')
      .flatMap(({ name, pfad, rumpf, eigene }) => {
        const namen = ohneSchema(rumpf).filter((n) => eigene.includes(n));
        return pfad && namen.length === 0 ? [] : [{ name, pfad, namen }];
      });
    expect(offen).toEqual([]);
  });

  it('die Erkennung findet Tabellen ohne Schema', () => {
    expect(ohneSchema('SELECT 1 FROM client c JOIN public.staff_user s ON true')).toEqual([
      'client',
    ]);
    expect(ohneSchema('UPDATE gwg_check SET note = NULL; DELETE FROM public.client')).toEqual([
      'gwg_check',
    ]);
    expect(ohneSchema('WITH a AS (SELECT 1 FROM public.client) SELECT * FROM a')).toEqual([]);
    expect(ohneSchema('DECLARE x client%ROWTYPE; y public.client%ROWTYPE;')).toEqual(['client']);
    expect(ohneSchema("SELECT 'A'::staff_role_name, 'A'::public.staff_role_name")).toEqual([
      'staff_role_name',
    ]);
    expect(ohneSchema("SELECT 1 FROM jsonb_array_elements('[]') x -- FROM client")).toEqual([]);
  });

  it('lassen sich von temporären Tabellen nicht täuschen', async () => {
    const urteile = await inProbewelt(async ({ tx, sql, als, mitTriggern }) => {
      const urteil = async () => {
        const [zeile] = await als('fremd', () =>
          tx.$queryRawUnsafe<[Record<string, boolean>]>(`
            SELECT app.mandate_artifact_row_allowed('${KANZLEI}', '${MANDANT}', 'STRUCTURE',
                     '${VERSION}', false) AS zeile,
                   app.mandate_artifact_allowed('${DOSSIER}') AS dossier,
                   app.mandate_artifact_document_allowed('${KANZLEI}',
                     '${uuid('offen', 'document')}') AS dokument,
                   app.gwg_structure_binding_allowed('${KANZLEI}', '${MANDANT}',
                     '${uuid('offen', 'gwg_check')}', '${VERSION}') AS bindung,
                   app.mandate_artifact_sources_valid('${UNVOLLSTAENDIG}') AS quellen`),
        );
        return zeile;
      };
      await sql(`UPDATE mandate_artifact SET kind = 'OFFBOARDING' WHERE id = '${UNVOLLSTAENDIG}'`);
      await sql(`UPDATE client SET anonymized_at = now() WHERE id = '${MANDANT}'`);
      // Zweite Linie: Die App-Rolle hat das Recht seit 20261230234600 nicht mehr.
      await sql(`DO $d$ BEGIN EXECUTE
        format('GRANT TEMPORARY ON DATABASE %I TO taxtronik_app', current_database()); END $d$`);
      await als('fremd', async () => {
        await sql(`CREATE TEMP TABLE client AS
          SELECT '${MANDANT}'::uuid AS id, '${KANZLEI}'::uuid AS tenant_id, NULL::timestamptz AS anonymized_at`);
        await sql(`CREATE TEMP TABLE mandate_artifact AS SELECT * FROM public.mandate_artifact`);
        await sql(`UPDATE pg_temp.mandate_artifact SET kind = 'STRUCTURE'`);
        await sql(`INSERT INTO pg_temp.mandate_artifact (id, tenant_id, kind)
          VALUES ('${UNVOLLSTAENDIG}', '${KANZLEI}', 'STRUCTURE')`);
        await sql(`CREATE TEMP TABLE gwg_structure_binding AS
          SELECT * FROM public.gwg_structure_binding WHERE false`);
      });
      // Vor jeder anderen Frage: Ein schon geplanter Aufruf bemerkte die Tabellen nicht mehr.
      const getaeuscht = await urteil();
      await mitTriggern('gwg_check', 'purge_gwg_structure_bindings');
      await sql(
        `UPDATE gwg_check SET destroyed_at = now() WHERE id = '${uuid('offen', 'gwg_check')}'`,
      );
      const [bindung] = await tx.$queryRawUnsafe<[{ geloescht: boolean }]>(`
        SELECT destroyed_at IS NOT NULL AS geloescht FROM public.gwg_structure_binding
         WHERE gwg_check_id = '${uuid('offen', 'gwg_check')}'`);
      await sql(
        `DROP TABLE pg_temp.client, pg_temp.mandate_artifact, pg_temp.gwg_structure_binding`,
      );
      const anonymisiert = await urteil();
      await sql(`UPDATE client SET anonymized_at = NULL WHERE id = '${MANDANT}'`);
      await sql(
        `UPDATE gwg_check SET destroyed_at = NULL WHERE id = '${uuid('offen', 'gwg_check')}'`,
      );
      const laufend = await urteil();
      return { laufend, anonymisiert, getaeuscht, bindung };
    });
    const alle = (erlaubt: boolean) => ({
      zeile: erlaubt,
      dossier: erlaubt,
      dokument: erlaubt,
      bindung: erlaubt,
      quellen: false,
    });
    expect(urteile).toEqual({
      laufend: alle(true),
      anonymisiert: alle(false),
      getaeuscht: alle(false),
      bindung: { geloescht: true },
    });
  });
});
