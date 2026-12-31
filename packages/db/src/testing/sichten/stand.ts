// =============================================================================
// Zwei Policy-Stände einer Testdatenbank nebeneinander (docs/development/testkonzept.md,
// „Alte und neue Policies vergleichen“).
//
// Ein Stand sind die Policies samt den Funktionen, die sie direkt oder über andere
// Funktionen aufrufen. Aus zwei Ständen entstehen drei Skripte: eines je Stand und
// `vergleich`. Dort steht jede Policy in beiden Fassungen, und welche gilt, bestimmt
// die Sitzungsvariable test.sicht: `neu` zeigt den neuen Stand, alles andere den alten.
//
// Die App-Rolle darf jede solche Variable selbst setzen. In einer Migration wäre der
// Schalter deshalb ein Weg an der Zugriffsgrenze vorbei; er gehört ausschließlich in
// Wegwerf-Datenbanken (Wache: scripts/tests/db-suites-ci.test.mjs).
// =============================================================================

import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Client, escapeIdentifier, escapeLiteral } from 'pg';
import {
  POLICIES_SQL,
  renderPolicy,
  SESSION_SETTINGS_SQL,
  type PolicyRow,
} from '../../../scripts/sql-sources';

interface Funktion {
  /** Name mit Schema und Argumenttypen. */
  signatur: string;
  schema: string;
  name: string;
  definition: string;
  ergebnis: string;
  menge: boolean;
  fluechtig: boolean;
  trigger: boolean;
  argumente: number;
  ausfuehrbar: string[];
}

export interface Stand {
  policies: PolicyRow[];
  funktionen: Funktion[];
  /** Was die Skripte nicht umschalten, etwa Trigger und Tabellenrechte: Name → Fassung. */
  uebriges: Record<string, string>;
}

const FUNKTIONEN = `
  SELECT p.oid::regprocedure::text AS signatur, n.nspname AS schema, p.proname AS name,
         pg_get_functiondef(p.oid) AS definition,
         pg_get_function_result(p.oid) AS ergebnis,
         p.proretset AS menge, p.provolatile = 'v' AS fluechtig,
         p.prorettype = 'trigger'::regtype AS trigger, p.pronargs::int AS argumente,
         ARRAY(SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC'
                           ELSE quote_ident(pg_get_userbyid(a.grantee)) END
                 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                WHERE a.privilege_type = 'EXECUTE' ORDER BY 1)::text[] AS ausfuehrbar
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'app' AND p.prokind = 'f'
   ORDER BY 1`;

const UEBRIGES = `
  SELECT 'Trigger ' || c.relname || '.' || t.tgname AS name,
         pg_get_triggerdef(t.oid) || t.tgenabled::text AS fassung
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
   WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'Tabelle ' || c.relname,
         concat(c.relrowsecurity, c.relforcerowsecurity,
                (SELECT string_agg(r::text, ' ' ORDER BY r::text) FROM unnest(c.relacl) r),
                (SELECT string_agg(a.attname || r::text, ' ' ORDER BY a.attname, r::text)
                   FROM pg_attribute a, unnest(a.attacl) r WHERE a.attrelid = c.oid))
    FROM pg_class c WHERE c.relkind IN ('r', 'p') AND c.relnamespace = 'public'::regnamespace`;

async function gelesen(db: Client): Promise<Stand> {
  await db.query(SESSION_SETTINGS_SQL);
  const zeilen = async <T>(sql: string) => (await db.query(sql)).rows as T[];
  const policies = (await zeilen<PolicyRow>(POLICIES_SQL)).filter((p) => p.schema === 'public');
  const uebriges = await zeilen<{ name: string; fassung: string }>(UEBRIGES);
  const funktionen = await zeilen<Funktion>(FUNKTIONEN);
  await db.query('RESET ALL');
  return {
    policies: policies.sort((a, b) => (a.table_name + a.name < b.table_name + b.name ? -1 : 1)),
    funktionen,
    uebriges: Object.fromEntries(uebriges.map(({ name, fassung }) => [name, fassung])),
  };
}

/** Kanonische Quellen eines Checkouts (packages/db/prisma/sql) als ein Skript. */
function ausQuellen(verzeichnis: string): string {
  const texte = (art: string) =>
    globSync(`${art}/*.sql`, { cwd: verzeichnis })
      .sort()
      .map((datei) => readFileSync(join(verzeichnis, datei), 'utf8'));
  const policies = texte('policies');
  if (policies.length === 0) throw new Error(`Keine Policies unter ${verzeichnis}/policies.`);
  const tabellen = policies.map((sql) => {
    const tabelle = /^CREATE POLICY .+ ON public\.("?)(\w+)\1$/mu.exec(sql)?.[2];
    if (!tabelle) throw new Error(`Policy ohne lesbare Tabelle: ${sql.split('\n')[0]}`);
    return tabelle;
  });
  return [...texte('functions'), policiesEntfernen(tabellen), ...policies].join('\n');
}

/**
 * Liest einen Stand. Ohne Angabe ist es der von `db`. Sonst nennt `quelle` eine andere
 * Datenbank (postgresql://…), eine SQL-Datei, die `db` in den Stand versetzt, oder ein
 * Verzeichnis mit kanonischen Quellen. `db` bleibt in jedem Fall unverändert.
 */
export async function standLesen(db: Client, quelle?: string): Promise<Stand> {
  if (!quelle) return gelesen(db);
  if (/^postgres(ql)?:/u.test(quelle)) {
    const andere = new Client({ connectionString: quelle });
    await andere.connect();
    try {
      return await gelesen(andere);
    } finally {
      await andere.end();
    }
  }
  if (!existsSync(quelle)) throw new Error(`Policy-Stand nicht gefunden: ${quelle}`);
  const sql = statSync(quelle).isDirectory() ? ausQuellen(quelle) : readFileSync(quelle, 'utf8');
  await db.query('BEGIN; SAVEPOINT stand; SET LOCAL check_function_bodies = off');
  try {
    await db.query(sql);
    const stand = await gelesen(db);
    // Scheitert, wenn die Datei die Transaktion selbst beendet hat.
    await db.query('ROLLBACK TO SAVEPOINT stand');
    return stand;
  } finally {
    await db.query('ROLLBACK');
  }
}

// -----------------------------------------------------------------------------
// Unterschied zweier Stände
// -----------------------------------------------------------------------------

const ausdruecke = (stand: Stand) =>
  stand.policies.map((p) => `${p.qual ?? ''} ${p.with_check ?? ''}`).join('\n');

/** Funktionen, die Policies aufrufen, auch über andere Funktionen. */
function gerufen(stand: Stand): Set<string> {
  const gefunden = new Set<string>();
  const offen = [ausdruecke(stand)];
  for (let text = offen.pop(); text !== undefined; text = offen.pop()) {
    for (const [, name] of text.matchAll(/\bapp\."?(\w+)"?\s*\(/gu)) {
      if (gefunden.has(name!)) continue;
      gefunden.add(name!);
      offen.push(...stand.funktionen.filter((f) => f.name === name).map((f) => f.definition));
    }
  }
  return gefunden;
}

const fassung = (f: Funktion | undefined) => (f ? f.definition + f.ausfuehrbar.join() : '');

interface Paar {
  alt: Funktion | undefined;
  neu: Funktion | undefined;
}

function geaenderteFunktionen(alt: Stand, neu: Stand): Paar[] {
  const signaturen = new Set([...alt.funktionen, ...neu.funktionen].map((f) => f.signatur));
  return [...signaturen]
    .map((signatur) => ({
      alt: alt.funktionen.find((f) => f.signatur === signatur),
      neu: neu.funktionen.find((f) => f.signatur === signatur),
    }))
    .filter((paar) => fassung(paar.alt) !== fassung(paar.neu));
}

const jeTabelle = (stand: Stand, tabelle: string) =>
  stand.policies.filter((p) => p.table_name === tabelle);

export interface Sichten {
  /** Je Zustand ein Skript, das ihn aus jedem der drei herstellt. */
  skripte: Record<Zustand, string>;
  tabellen: string[];
  funktionen: string[];
  /** Weicht zwischen den Ständen ab, gilt aber in beiden Sichten in der Fassung der Datenbank. */
  nichtUmgeschaltet: string[];
}

export const ZUSTAENDE = ['alt', 'neu', 'vergleich'] as const;
export type Zustand = (typeof ZUSTAENDE)[number];

export function sichten(alt: Stand, neu: Stand): Sichten {
  const alle = new Set([...alt.policies, ...neu.policies].map((p) => p.table_name));
  const gerendert = (stand: Stand, tabelle: string) =>
    jeTabelle(stand, tabelle).map(renderPolicy).join('\n');
  const tabellen = [...alle].filter((t) => gerendert(alt, t) !== gerendert(neu, t)).sort();

  const vonPolicies = new Set([...gerufen(alt), ...gerufen(neu)]);
  const geaendert = geaenderteFunktionen(alt, neu);
  const istPolicyfunktion = ({ alt: a, neu: n }: Paar) =>
    vonPolicies.has((n ?? a)!.name) && !(n ?? a)!.trigger;
  const paare = geaendert.filter(istPolicyfunktion);

  const namen = new Set([...Object.keys(alt.uebriges), ...Object.keys(neu.uebriges)]);
  return {
    skripte: {
      alt: skript('alt', tabellen, paare.flatMap(einzeln('alt')), policiesVon(alt, tabellen)),
      neu: skript('neu', tabellen, paare.flatMap(einzeln('neu')), policiesVon(neu, tabellen)),
      vergleich: skript(
        'vergleich',
        tabellen,
        paare.flatMap(nebeneinander),
        tabellen.flatMap((t) => beideFassungen(jeTabelle(alt, t), jeTabelle(neu, t))),
      ),
    },
    tabellen,
    funktionen: paare.map((p) => (p.neu ?? p.alt)!.signatur),
    nichtUmgeschaltet: [
      ...geaendert.filter((p) => !istPolicyfunktion(p)).map((p) => (p.neu ?? p.alt)!.signatur),
      ...[...namen].filter((name) => alt.uebriges[name] !== neu.uebriges[name]),
    ].sort(),
  };
}

// -----------------------------------------------------------------------------
// Skripte
// -----------------------------------------------------------------------------

function policiesEntfernen(tabellen: readonly string[]): string {
  return `DO $sichten$
DECLARE p record;
BEGIN
  FOR p IN SELECT tablename, policyname FROM pg_policies
            WHERE schemaname = 'public' AND tablename = ANY (${escapeLiteral(`{${tabellen.join()}}`)}::text[])
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
END $sichten$;`;
}

/** Kennzeichen des Zustands; die Setup-Datei schaltet nur bei Bedarf um. */
export const KENNZEICHEN = 'sichten: ';

const skript = (
  zustand: Zustand,
  tabellen: readonly string[],
  funktionen: readonly string[],
  policies: readonly string[],
) =>
  [
    `BEGIN; SET LOCAL search_path TO ''; SET LOCAL check_function_bodies = off;`,
    policiesEntfernen(tabellen),
    ...funktionen,
    ...policies,
    `COMMENT ON SCHEMA app IS ${escapeLiteral(KENNZEICHEN + zustand)};`,
    'COMMIT;',
  ].join('\n');

const policiesVon = (stand: Stand, tabellen: readonly string[]) =>
  stand.policies.filter((p) => tabellen.includes(p.table_name)).map(renderPolicy);

/** Verbindungsoption, mit der im Zustand `vergleich` von Anfang an der neue Stand gilt. */
export const NEUE_SICHT = '-c test.sicht=neu';

const ALT = `(current_setting('test.sicht', true) IS DISTINCT FROM 'neu')`;

/** Gilt nur in einer der beiden Sichten; in der anderen wirkt die Policy nicht. */
function geschaltet(p: PolicyRow, sicht: 'alt' | 'neu', name: string): string {
  const gilt = sicht === 'alt' ? ALT : `(NOT ${ALT})`;
  const nur = (ausdruck: string | null) =>
    ausdruck === null
      ? null
      : p.permissive === 'PERMISSIVE'
        ? `${gilt} AND (${ausdruck})`
        : `NOT ${gilt} OR (${ausdruck})`;
  return renderPolicy({
    ...p,
    quoted_name: escapeIdentifier(name),
    qual: nur(p.qual),
    with_check: nur(p.with_check),
  });
}

/** Zusatz mit höchstens 63 Bytes Gesamtlänge; „!“ kommt in keinem Namen des Schemas vor. */
const mitZusatz = (name: string, zusatz: string) => `${name.slice(0, 59)}!${zusatz}`;

function beideFassungen(alt: PolicyRow[], neu: PolicyRow[]): string[] {
  const in_ = (liste: PolicyRow[], p: PolicyRow) =>
    liste.some((anderes) => renderPolicy(anderes) === renderPolicy(p));
  return [
    // Fehlermeldungen nennen den Namen der verletzten Policy: Der alte Stand behält ihn.
    ...alt.map((p) => (in_(neu, p) ? renderPolicy(p) : geschaltet(p, 'alt', p.name))),
    ...neu.filter((p) => !in_(alt, p)).map((p) => geschaltet(p, 'neu', mitZusatz(p.name, 'neu'))),
  ];
}

const ausfuehrbarFuer = (signatur: string, rollen: readonly string[]) => [
  `REVOKE ALL ON FUNCTION ${signatur} FROM PUBLIC;`,
  ...rollen.map((rolle) => `GRANT EXECUTE ON FUNCTION ${signatur} TO ${rolle};`),
];

const anlegen = (f: Funktion) => [
  `${f.definition.trimEnd()};`,
  ...ausfuehrbarFuer(f.signatur, f.ausfuehrbar),
];

/** Die Fassung eines Stands unter eigenem Namen, mit Argumenttypen. */
const kopie = (f: Funktion, sicht: 'alt' | 'neu') =>
  `app.${escapeIdentifier(mitZusatz(f.name, sicht))}${f.signatur.slice(f.signatur.indexOf('('))}`;

/** Funktionen, die nur ein Stand kennt, bleiben in beiden: Niemand sonst ruft sie auf. */
const einzeln =
  (sicht: 'alt' | 'neu') =>
  ({ alt, neu }: Paar) => {
    const f = (sicht === 'alt' ? (alt ?? neu) : (neu ?? alt))!;
    const kopien = [kopie(f, 'alt'), kopie(f, 'neu')];
    return [...anlegen(f), `DROP FUNCTION IF EXISTS ${kopien.join(', ')};`];
  };

const KOPF = /^CREATE OR REPLACE FUNCTION app\."?\w+"?\(/u;

/**
 * Beide Fassungen unter eigenem Namen, dazu unter dem bekannten eine, die je Sicht
 * weiterleitet. Sie hat die Rechte des alten Stands, die Fassungen selbst sind frei.
 */
function nebeneinander({ alt, neu }: Paar): string[] {
  if (!alt || !neu) return anlegen((alt ?? neu)!);
  if (alt.ergebnis !== neu.ergebnis || !KOPF.test(neu.definition)) {
    throw new Error(`${alt.signatur} lässt sich nicht in zwei Fassungen nebeneinander anlegen.`);
  }
  const kopien = [kopie(alt, 'alt'), kopie(neu, 'neu')];
  const argumente = Array.from({ length: alt.argumente }, (_, i) => `$${i + 1}`).join();
  const [ruftAlt, ruftNeu] = kopien.map((name) => {
    const aufruf = `${name.slice(0, name.indexOf('('))}(${argumente})`;
    if (alt.menge) return `RETURN QUERY SELECT * FROM ${aufruf}`;
    return alt.ergebnis === 'void' ? `PERFORM ${aufruf}` : `RETURN ${aufruf}`;
  });
  const kopf = alt.definition.slice(0, alt.definition.indexOf('\n LANGUAGE '));
  return [
    ...[alt, neu].flatMap((f, i) => {
      const name = kopien[i]!.slice(0, kopien[i]!.indexOf('('));
      const kopf = `CREATE OR REPLACE FUNCTION ${name}(`;
      return [
        `${f.definition.replace(KOPF, () => kopf).trimEnd()};`,
        `GRANT EXECUTE ON FUNCTION ${kopien[i]} TO PUBLIC;`,
      ];
    }),
    `${kopf}
 LANGUAGE plpgsql ${alt.fluechtig || neu.fluechtig ? 'VOLATILE' : 'STABLE'}
AS $sichten$ BEGIN IF ${ALT} THEN ${ruftAlt}; ELSE ${ruftNeu}; END IF; END $sichten$;`,
    ...ausfuehrbarFuer(alt.signatur, alt.ausfuehrbar),
  ];
}
