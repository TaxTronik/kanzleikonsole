// =============================================================================
// Von der Zeile zu ihren Mandanten und den Regeln, die an ihr zutreffen.
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Eine Zeile gehört dem Mandanten in `client_id` oder dem ihrer Elternzeile; den Weg
// liefern die Fremdschlüssel. Regeln (client-access-rules.ts) erben Kinder von ihr. Der
// Eigentümer zählt damit je Tabelle gleichartige Zeilen einmal für alle Personen aus.
// =============================================================================

import type { Client } from 'pg';
import { mandantentabellen } from '../src/testing/schutzziel';
import {
  EIGENE_ZEILEN,
  OHNE_MANDANT_FUER_ALLE,
  REGELN,
  type Treffer,
  type Zeilenart,
} from './client-access-rules';

/** Zahl und Prüfsumme einer Menge von Zeilen; die Reihenfolge spielt keine Rolle. */
export interface Bestand {
  anzahl: number;
  pruefsumme: string;
}

export interface Gruppe extends Zeilenart, Bestand {
  schluessel: string;
}

export interface Tabelle {
  name: string;
  /** Ausdrücke über die Zeile `t`. */
  kennung: string;
  streuwert: string;
  kanzlei: string;
  eine: string;
  alle: string;
  treffer: string;
  /** FROM-Liste mit `t` und den Elternzeilen. */
  von: string;
}

type Verweis = readonly [spalte: string, ziel: string];

interface Weg {
  /** `und`: jede Elternzeile muss zugänglich sein, `oder`: eine genügt. */
  art: 'und' | 'oder';
  eltern: readonly Verweis[];
}

/** Wo der Fremdschlüssel nicht genügt oder eine Zeile zu mehreren Mandanten gehört. */
const WEGE: Record<string, Weg> = {
  client_reminder_reference: {
    art: 'und',
    eltern: [
      ['source_reminder_id', 'client_reminder'],
      ['target_reminder_id', 'client_reminder'],
    ],
  },
  gwg_person_link: {
    art: 'und',
    eltern: [
      ['from_anchor_id', 'gwg_person_anchor'],
      ['to_anchor_id', 'gwg_person_anchor'],
    ],
  },
  form_submission_revision_file: {
    art: 'und',
    eltern: [['revision_id', 'form_submission_revision']],
  },
  // Wer die Nachricht nicht öffnen darf, sieht auch ihre Anlagen nicht, gleich wem sie gehören.
  inbound_attachment: { art: 'und', eltern: [['message_id', 'inbound_message']] },
  mandate_structure_edge: {
    art: 'und',
    eltern: [
      ['from_node_id', 'mandate_structure_node'],
      ['to_node_id', 'mandate_structure_node'],
    ],
  },
  mandate_structure_node: { art: 'und', eltern: [['version_id', 'mandate_structure_version']] },
  payroll_employer_grant: { art: 'und', eltern: [['intake_id', 'payroll_intake']] },
  risk_research_result: {
    art: 'und',
    eltern: [
      ['research_request_id', 'risk_research_request'],
      ['marking_id', 'risk_marking'],
    ],
  },
  stbvv_quote_export: {
    art: 'und',
    eltern: [
      ['quote_id', 'stbvv_quote'],
      ['invoice_id', 'invoice'],
    ],
  },
  // WORKFLOW-DEPENDENCY-001: Lesen darf, wer eine Seite sieht.
  workflow_dependency: {
    art: 'oder',
    eltern: [
      ['predecessor_item_id', 'workflow_item'],
      ['successor_item_id', 'workflow_item'],
    ],
  },
};

const STRUKTUR = (
  z: string,
) => `ARRAY(SELECT n.linked_client_id FROM public.mandate_structure_node n
  WHERE n.version_id = ${z}.structure_version_id)`;

/** Weitere Mandanten der Zeile, die alle zugänglich sein müssen (uuid[]). */
const DAZU: Record<string, (z: string) => string> = {
  // MANDATE-STRUCTURE-001: Eine Struktur sieht nur, wer jeden verbundenen Mandanten öffnen darf.
  mandate_artifact: STRUKTUR,
  gwg_structure_binding: STRUKTUR,
  mandate_structure_node: (z) => `ARRAY[${z}.linked_client_id]`,
  // RISK-CONFIDENTIAL-ANALYSIS-001: Eine Unterlage folgt ihrer Subsumtion.
  document: (z) =>
    `ARRAY(SELECT a.client_id FROM public.risk_analysis a WHERE a.id = ${z}.analysis_id)`,
  // MAIL-INBOX-001: Eine Nachricht gehört zu allen Mandanten, denen ihre Anlagen zugeordnet sind.
  inbound_message: (z) =>
    `ARRAY(SELECT x.client_id FROM public.inbound_attachment x WHERE x.message_id = ${z}.id)`,
};

const KATALOG = `
  SELECT c.relname AS tabelle,
         coalesce(bool_or(a.attname = 'tenant_id'), false) AS kanzlei,
         max(CASE WHEN a.attname = 'client_id' THEN CASE WHEN a.attnotnull THEN 'pflicht' ELSE 'leer' END END)
           AS mandant,
         (SELECT array_agg(quote_ident(p.attname) ORDER BY array_position(i.indkey::int2[], p.attnum))
            FROM pg_index i JOIN pg_attribute p ON p.attrelid = c.oid AND p.attnum = ANY (i.indkey)
           WHERE i.indrelid = c.oid AND i.indisprimary) AS schluessel
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
   GROUP BY c.oid, c.relname`;

/** Verweise auf die `id` einer anderen Tabelle, Pflichtspalten zuerst. */
const FREMDSCHLUESSEL = `
  SELECT k.conrelid::regclass::text AS tabelle, a.attname::text AS spalte, z.relname::text AS ziel,
         a.attnotnull AS pflicht
    FROM pg_constraint k
    JOIN pg_class z ON z.oid = k.confrelid
    JOIN pg_attribute za ON za.attrelid = z.oid AND za.attname = 'id'
    JOIN pg_attribute a ON a.attrelid = k.conrelid
     AND a.attnum = k.conkey[array_position(k.confkey, za.attnum)]
   WHERE k.contype = 'f' AND k.connamespace = 'public'::regnamespace AND k.conrelid <> k.confrelid
   ORDER BY NOT a.attnotnull, a.attname`;

interface Spalten {
  tabelle: string;
  kanzlei: boolean;
  mandant: 'pflicht' | 'leer' | null;
  schluessel: string[] | null;
}

export type Katalog = ReadonlyMap<string, Spalten>;

export async function katalogLesen(db: Client): Promise<Katalog> {
  const { rows } = await db.query<Spalten>(KATALOG);
  return new Map(rows.map((zeile) => [zeile.tabelle, zeile]));
}

/** Primärschlüssel über die Zeile `t`, als Text und als Streuwert. */
export function schluessel(
  katalog: Katalog,
  tabelle: string,
): { kennung: string; streuwert: string } {
  const spalten = katalog
    .get(tabelle)
    ?.schluessel?.map((s) => `t.${s}`)
    .join(', ');
  if (!spalten) throw new Error(`Ohne Primärschlüssel: ${tabelle}`);
  return {
    kennung: `concat_ws(':', ${spalten})`,
    streuwert: `hash_record_extended(ROW(${spalten}), 0)`,
  };
}

interface Fremdschluessel {
  tabelle: string;
  spalte: string;
  ziel: string;
  pflicht: boolean;
}

/** Kürzester Weg über Fremdschlüssel für Tabellen ohne eigenen Mandanten. */
function wegeSuchen(katalog: Katalog, fremd: readonly Fremdschluessel[]): Map<string, Weg | null> {
  const wege = new Map<string, Weg | null>();
  for (const { tabelle, mandant } of katalog.values()) {
    if (mandant && !WEGE[tabelle]) wege.set(tabelle, null);
  }
  for (const tabelle of ['client', 'inbound_message']) wege.set(tabelle, null);
  const offen = new Set(mandantentabellen().filter((t) => !wege.has(t)));
  const mehrdeutig = [...offen].filter(
    (t) =>
      !WEGE[t] &&
      fremd.filter((f) => f.tabelle === t && f.pflicht && mandantentabellen().includes(f.ziel))
        .length > 1,
  );
  if (mehrdeutig.length > 0)
    throw new Error(`Weg zum Mandanten festlegen: ${mehrdeutig.join(', ')}`);
  for (let gefunden = true; gefunden;) {
    gefunden = false;
    // Je Runde nur Wege einer Länge, damit der kürzeste gewinnt.
    const runde = new Set(wege.keys());
    for (const tabelle of offen) {
      const eltern =
        WEGE[tabelle]?.eltern ??
        fremd
          .filter((f) => f.tabelle === tabelle && runde.has(f.ziel))
          .slice(0, 1)
          .map((f) => [f.spalte, f.ziel] as const);
      if (eltern.length === 0 || !eltern.every(([, ziel]) => runde.has(ziel))) continue;
      wege.set(tabelle, WEGE[tabelle] ?? { art: 'und', eltern });
      offen.delete(tabelle);
      gefunden = true;
    }
  }
  if (offen.size > 0) throw new Error(`Ohne Weg zum Mandanten: ${[...offen].join(', ')}`);
  return wege;
}

interface Teile {
  kanzlei: string | null;
  eine: string[];
  alle: string[];
  treffer: string[];
}

const LEER = `'{}'::uuid[]`;
const verkettet = (teile: readonly string[]) => (teile.length ? teile.join(' || ') : LEER);

function trefferDer(tabelle: string, z: string): string[] {
  // Eine Elternzeile kann fehlen, etwa bei einem Dokument ohne Dossier.
  const vorhanden = z === 't' ? '' : `${z}.id IS NOT NULL AND `;
  const angabe = (id: string, wenn: string, personen?: string) =>
    `CASE WHEN ${vorhanden}(${wenn}) THEN '${id}:'${personen ? ` || array_to_string(${personen}, ',')` : ''} END`;
  return [
    ...REGELN.filter((r) => r.tabellen.includes(tabelle)).map((r) => {
      const personen = r.ausserPersonen && `coalesce(${r.ausserPersonen(z)}, ${LEER})`;
      return angabe(r.id, r.wenn?.(z) ?? 'true', personen);
    }),
    ...EIGENE_ZEILEN.filter((e) => e.tabelle === tabelle).map((e) =>
      angabe(e.id, 'true', `ARRAY[${e.person(z)}]`),
    ),
  ];
}

/** Leitet je Tabelle her, wem eine Zeile gehört und welche Regeln an ihr zutreffen. */
export async function tabellenMitMandant(db: Client, katalog: Katalog): Promise<Tabelle[]> {
  const fremd = (await db.query<Fremdschluessel>(FREMDSCHLUESSEL)).rows;
  const wege = wegeSuchen(katalog, fremd);
  const ohneRegel = mandantentabellen().filter(
    (t) =>
      katalog.get(t)?.mandant === 'leer' &&
      !OHNE_MANDANT_FUER_ALLE.includes(t) &&
      !REGELN.some((r) => r.tabellen.includes(t) && r.wenn?.('z').includes('client_id IS NULL')),
  );
  if (ohneRegel.length > 0) {
    throw new Error(`Regel für Zeilen ohne Mandant fehlt: ${ohneRegel.join(', ')}`);
  }

  const teile = (tabelle: string, z: string, verbund: string[]): Teile => {
    const anhaengen = (ziel: string, bedingung: (p: string) => string): Teile => {
      const p = `p${verbund.length + 1}`;
      verbund.push(`LEFT JOIN public."${ziel}" ${p} ON ${bedingung(p)}`);
      return teile(ziel, p, verbund);
    };
    const weg = wege.get(tabelle);
    const eltern = (weg?.eltern ?? []).map(([spalte, ziel]) =>
      anhaengen(ziel, (p) => `${p}.id = ${z}."${spalte}"`),
    );
    // Für das Dokument eines Dossiers gilt zusätzlich, was für das Dossier gilt.
    const dossier =
      tabelle === 'document'
        ? [anhaengen('mandate_artifact', (p) => `${p}.document_id = ${z}.id`)]
        : [];
    const eigene = tabelle === 'client' ? [`ARRAY[${z}.id]`] : [`ARRAY[${z}.client_id]`];
    const direkt = weg === null && tabelle !== 'inbound_message' ? eigene : [];
    const eine = eltern.flatMap((e) => e.eine);
    const mehrere = weg?.art === 'und' && eltern.length > 1;
    return {
      kanzlei:
        tabelle === 'inbound_message'
          ? `(SELECT b.tenant_id FROM public.inbound_mailbox b WHERE b.id = ${z}.mailbox_id)`
          : katalog.get(tabelle)!.kanzlei
            ? `${z}.tenant_id`
            : (eltern[0]?.kanzlei ?? null),
      eine: [...direkt, ...(mehrere ? [] : eine)],
      alle: [
        ...(mehrere ? eine : []),
        ...eltern.flatMap((e) => e.alle),
        ...dossier.flatMap((d) => [...d.eine, ...d.alle]),
        ...(DAZU[tabelle] ? [DAZU[tabelle](z)] : []),
      ],
      treffer: [...trefferDer(tabelle, z), ...[...eltern, ...dossier].flatMap((e) => e.treffer)],
    };
  };

  const sortiert = (felder: readonly string[]) =>
    felder.length === 1 && !felder[0]!.includes('SELECT')
      ? `array_remove(${felder[0]}, NULL)`
      : felder.length === 0
        ? LEER
        : `ARRAY(SELECT DISTINCT u FROM unnest(${verkettet(felder)}) u WHERE u IS NOT NULL ORDER BY u)`;
  return mandantentabellen().map((name) => {
    const verbund: string[] = [];
    const { kanzlei, eine, alle, treffer } = teile(name, 't', verbund);
    if (!kanzlei) throw new Error(`Ohne Weg zur Kanzlei: ${name}`);
    return {
      name,
      ...schluessel(katalog, name),
      kanzlei,
      eine: sortiert(eine),
      alle: sortiert(alle),
      treffer: treffer.length ? `array_remove(ARRAY[${treffer.join(', ')}], NULL)` : `'{}'::text[]`,
      von: [`public."${name}" t`, ...verbund].join(' '),
    };
  });
}

export const LEERER_BESTAND: Bestand = { anzahl: 0, pruefsumme: '0' };

export const vereint = (a: Bestand, b: Bestand): Bestand => ({
  anzahl: a.anzahl + b.anzahl,
  pruefsumme: (BigInt(a.pruefsumme) ^ BigInt(b.pruefsumme)).toString(),
});

export const gleich = (a: Bestand, b: Bestand): boolean =>
  a.anzahl === b.anzahl && a.pruefsumme === b.pruefsumme;

const schluesselDer = (eine: string[], alle: string[], treffer: string[]) =>
  `${eine.join()}|${alle.join()}|${treffer.join(' ')}`;

function alsTreffer(angabe: string): Treffer {
  const trenner = angabe.indexOf(':');
  const personen = angabe.slice(trenner + 1);
  return { id: angabe.slice(0, trenner), personen: new Set(personen ? personen.split(',') : []) };
}

/** Alle Zeilen einer Kanzlei, nach Mandanten und zutreffenden Regeln zusammengefasst. */
export async function gruppenLesen(
  owner: Client,
  t: Tabelle,
  kanzlei: string,
): Promise<Map<string, Gruppe>> {
  const { rows } = await owner.query<{
    eine: string[];
    alle: string[];
    treffer: string[];
    anzahl: number;
    pruefsumme: string;
  }>(
    `SELECT eine::text[], alle::text[], treffer, count(*)::int AS anzahl, bit_xor(h)::text AS pruefsumme
       FROM (SELECT ${t.streuwert} AS h, ${t.eine} AS eine, ${t.alle} AS alle, ${t.treffer} AS treffer
               FROM ${t.von} WHERE ${t.kanzlei} = $1) zeile
      GROUP BY zeile.eine, zeile.alle, zeile.treffer`,
    [kanzlei],
  );
  return new Map(
    rows.map(({ eine, alle, treffer, anzahl, pruefsumme }) => {
      const k = schluesselDer(eine, alle, treffer);
      return [
        k,
        { schluessel: k, eine, alle, treffer: treffer.map(alsTreffer), anzahl, pruefsumme },
      ];
    }),
  );
}

/** Kennung und Gruppe jeder Zeile einer Kanzlei; nur nötig, wo Sicht und Soll abweichen. */
export async function zuordnungLesen(
  owner: Client,
  t: Tabelle,
  kanzlei: string,
): Promise<Map<string, string>> {
  const { rows } = await owner.query<{
    k: string;
    eine: string[];
    alle: string[];
    treffer: string[];
  }>(
    `SELECT ${t.kennung} AS k, (${t.eine})::text[] AS eine, (${t.alle})::text[] AS alle, ${t.treffer} AS treffer
       FROM ${t.von} WHERE ${t.kanzlei} = $1`,
    [kanzlei],
  );
  // Gleiche Schlüssel nur einmal im Speicher halten.
  const einmal = new Map<string, string>();
  return new Map(
    rows.map(({ k, eine, alle, treffer }) => {
      const s = schluesselDer(eine, alle, treffer);
      if (!einmal.has(s)) einmal.set(s, s);
      return [k, einmal.get(s)!];
    }),
  );
}
