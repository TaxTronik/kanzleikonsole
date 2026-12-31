// =============================================================================
// Rücknahme der Zugriffsregeln (docs/operations/disaster-recovery.md, Abschnitt 9.3)
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Die Dateien unter prisma/rollback stellen den Stand davor her, die Migrationen führen
// wieder vorwärts. Der Test geht den Weg der Anleitung: von oben bis zu jeder Zeile der
// Tabelle zurück und wieder vorwärts. Alles läuft in Transaktionen, die zurückgerollt werden.
// =============================================================================

import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { TxClient } from '../tenant-context';
import { mitAdminVerbindung } from '../testing/admin-verbindung';

const PRISMA = new URL('../../prisma/', import.meta.url);
const RUECKNAHMEN = readdirSync(new URL('rollback/', PRISMA))
  .map((datei) => datei.replace('.sql', ''))
  .sort()
  .reverse();
const MIGRATIONEN = readdirSync(new URL('migrations/', PRISMA)).sort();
const ANLEITUNG = readFileSync(
  new URL('../../../../docs/operations/disaster-recovery.md', import.meta.url),
  'utf8',
)
  .split('### 9.3')[1]!
  .split('### 9.4')[0]!;

/** Spätere Migrationen, die eine Regel der genannten noch einmal ändern (Anleitung 9.3). */
const SPAETER: Record<string, string[]> = {
  '20261229100100_mandantengrenze_akte': ['20261231220300_vollmacht_ohne_kontaktzugriff'],
  '20261229100400_mandantengrenze_steuern_rechnungen': ['20261231600000_portaltexte_begrenzt'],
  '20261230234900_kontakt_nur_eigene_angaben': [
    '20261231610000_portal_widerruft_nur',
    '20261231620000_portal_fassungen_begrenzt',
  ],
};

/** Eine Rücknahme gilt für die gleichnamige Migration, die letzte für alle ihres Blocks. */
const vorwaerts = (name: string): string[] => {
  if (name === '20261229200000_personal_und_kanzlei')
    return MIGRATIONEN.filter((m) => m >= '20261229200000' && m < '20261229200500');
  return [name, ...(SPAETER[name] ?? [])];
};

const sql = (pfad: string) =>
  readFileSync(new URL(pfad, PRISMA), 'utf8').replace(/^(BEGIN|COMMIT);$/gm, '');

/** Alles, was die Dateien anfassen: Policies, Trigger, RLS, Funktionen, Indizes, Rechte. */
async function katalog(tx: TxClient): Promise<Map<string, string>> {
  const zeilen = await tx.$queryRaw<Array<{ name: string; inhalt: string }>>`
    SELECT 'policy ' || tablename || '.' || policyname AS name,
           concat_ws('|', permissive, cmd, roles::text, qual, with_check) AS inhalt
      FROM pg_policies WHERE schemaname = 'public'
    UNION ALL
    SELECT 'tabelle ' || relname,
           concat_ws('|', relrowsecurity, relforcerowsecurity,
             (SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(relacl) a))
      FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v')
    UNION ALL
    SELECT 'trigger ' || c.relname || '.' || t.tgname,
           t.tgenabled::text || ' ' || pg_get_triggerdef(t.oid)
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
    UNION ALL
    SELECT 'funktion ' || oid::regprocedure,
           proowner::regrole || ' ' || pg_get_functiondef(oid) ||
             coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(proacl) a), '')
      FROM pg_proc WHERE pronamespace = 'app'::regnamespace AND prokind = 'f'
    UNION ALL
    SELECT 'index ' || indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'
    UNION ALL
    SELECT 'bedingung ' || conrelid::regclass || '.' || conname, pg_get_constraintdef(oid)
      FROM pg_constraint WHERE connamespace = 'public'::regnamespace`;
  return new Map(zeilen.map(({ name, inhalt }) => [name, inhalt]));
}

/** Funktionen in Policies, deren Aufruf eine Rolle mit Leserecht an der Tabelle verweigert bekäme. */
const verweigert = (tx: TxClient) =>
  tx.$queryRaw<Array<{ rolle: string; policy: string; funktion: string }>>`
    SELECT rolle, polrelid::regclass || '.' || polname AS policy,
           d.refobjid::regprocedure::text AS funktion
      FROM pg_policy p
      JOIN pg_depend d ON d.classid = 'pg_policy'::regclass AND d.objid = p.oid
       AND d.refclassid = 'pg_proc'::regclass
     CROSS JOIN unnest(ARRAY['taxtronik_app', 'taxtronik_portal']) rolle
     WHERE has_any_column_privilege(rolle, polrelid, 'SELECT')
       AND NOT has_function_privilege(rolle, d.refobjid, 'EXECUTE')
     ORDER BY 1, 2, 3`;

const abweichend = (a: Map<string, string>, b: Map<string, string>) =>
  [...new Set([...a.keys(), ...b.keys()])].filter((name) => a.get(name) !== b.get(name)).sort();

class Zuruecksetzen extends Error {}

/** Nimmt `namen` in dieser Reihenfolge zurück und spielt sie in der umgekehrten wieder ein. */
async function zurueckUndVor(namen: string[]) {
  const stand: Array<Map<string, string>> = [];
  let ohneRecht: Awaited<ReturnType<typeof verweigert>> = [];
  await mitAdminVerbindung((admin) =>
    admin.$transaction(
      async (tx) => {
        stand.push(await katalog(tx));
        for (const name of namen) await tx.$executeRawUnsafe(sql(`rollback/${name}.sql`));
        stand.push(await katalog(tx));
        ohneRecht = await verweigert(tx);
        for (const name of [...namen].reverse().flatMap(vorwaerts))
          await tx.$executeRawUnsafe(sql(`migrations/${name}/migration.sql`));
        stand.push(await katalog(tx));
        throw new Zuruecksetzen();
      },
      { timeout: 60_000 },
    ),
  ).catch((fehler: unknown) => {
    if (!(fehler instanceof Zuruecksetzen)) throw fehler;
  });
  const [vorher, zurueck, wieder] = stand;
  return { vorher: vorher!, zurueck: zurueck!, wieder: wieder!, ohneRecht };
}

it('die Anleitung nennt jede Rücknahme, die jüngste zuerst', () => {
  const tabelle = [...ANLEITUNG.matchAll(/^\| `(\d{14}_\w+)`/gm)].map((zeile) => zeile[1]);
  expect(tabelle).toEqual(RUECKNAHMEN);
});

it.each(RUECKNAHMEN)(
  'von oben bis %s zurück und wieder vorwärts: derselbe Katalog',
  async (name) => {
    const { vorher, zurueck, wieder, ohneRecht } = await zurueckUndVor(
      RUECKNAHMEN.slice(0, RUECKNAHMEN.indexOf(name) + 1),
    );
    expect(abweichend(vorher, zurueck)).not.toEqual([]);
    // Ohne die Mandantengrenze bleibt das Portal nach der Anleitung aus.
    const laufend = name < '20261230' ? ['taxtronik_app'] : ['taxtronik_app', 'taxtronik_portal'];
    expect(ohneRecht.filter(({ rolle }) => laufend.includes(rolle))).toEqual([]);
    expect(abweichend(vorher, wieder)).toEqual([]);
  },
  90_000,
);

it('nach allen Rücknahmen trennt die Datenbank wieder nur die Kanzleien', async () => {
  const { zurueck } = await zurueckUndVor(RUECKNAHMEN);
  const namen = [...zurueck.keys()];
  for (const tabelle of ['client', 'absence'])
    expect(namen.filter((name) => name.startsWith(`policy ${tabelle}.`))).toEqual([
      `policy ${tabelle}.${tabelle}_isolation`,
    ]);
  expect(
    namen.filter((name) => /tenant_setting_key_guard|client_contact_self_update/.test(name)),
  ).toEqual([]);
}, 90_000);
