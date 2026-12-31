// =============================================================================
// Was sieht jede Person einer Installation, und was sollte sie sehen?
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Je Konto der Kanzlei, je Kontakt und für den Systemprozess werden an jeder Tabelle mit
// Mandantenbezug die sichtbaren Kennungen dreimal ermittelt: mit den Policies vor einer
// Änderung (alt), mit denen danach (neu) und nach der Regel der Anwendung (Soll,
// filterStaffAccessClientsTx). Nichts schreibt; ausgegeben werden Zahlen und Kennungen.
//
// Befehl und Ablauf: verify-client-access.ts, docs/operations/day-2-operations.md.
// =============================================================================

import type { Client } from 'pg';
import type { TxClient } from '../src/tenant-context';
import { filterStaffAccessClientsTx, readAccessPolicyTx } from '../src/staff-client-access';
import { mandantentabellen, ziel } from '../src/testing/schutzziel';

export type Konto = 'STAFF' | 'FIBU_AUDITOR' | 'CLIENT_CONTACT' | 'SYSTEM';

interface Person {
  id: string;
  konto: Konto;
  /** Mandanten, an die sie nach der Regel der Anwendung herankommt; null: alle. */
  erlaubt: readonly string[] | null;
}

export interface Bestand {
  anzahl: number;
  /** MD5 der sortierten Kennungen. */
  hash: string;
}

export interface Messwert {
  person: string;
  konto: Konto;
  tabelle: string;
  alt?: Bestand;
  neu: Bestand;
  soll?: Bestand;
}

/**
 * `zu weit`: sichtbar, obwohl kein Mandant der Zeile zugänglich ist. `zu eng`: vorher
 * sichtbar, Mandant zugänglich, jetzt verborgen. Beides ist ein Fehler der Policies.
 */
export interface Befund {
  art: 'zu weit' | 'zu eng';
  person: string;
  konto: Konto;
  tabelle: string;
  anzahl: number;
  /** Höchstens zehn. */
  kennungen: string[];
}

/** Eine Zeile, die der Person zugewiesen ist und deren Mandanten sie nicht sieht. */
export interface Zuweisung {
  person: string;
  /** Tabelle und Spalte, an Mandanten die Art der Zuständigkeit. */
  bezug: string;
  kennung: string;
  mandanten: string[];
}

export interface Vergleich {
  kanzlei: string;
  modus: string;
  personen: number;
  tabellen: number;
  messwerte: Messwert[];
  befunde: Befund[];
  zugewiesen: Zuweisung[];
  /** Zeilen ohne Mandant: andere Regeln, deshalb nur die Zahl je Person und Tabelle. */
  ohneMandant: Array<{ person: string; tabelle: string; alt?: number; neu: number }>;
}

export interface Verbindungen {
  /** Als taxtronik_app an der Datenbank mit den neuen Policies. */
  neu: Client;
  /** Als taxtronik_app an der Kopie von vor der Änderung. */
  alt?: Client;
  /** Als taxtronik_owner an derselben Datenbank wie `neu`. */
  owner: Client;
  /** Derselbe Bestand über Prisma, für die Regel der Anwendung. */
  ownerTx: TxClient;
}

/** Fristen und Aufgaben: Verschwindet hier eine Zeile, bleibt sie womöglich liegen. */
export const FRISTEN_UND_AUFGABEN: readonly string[] = [
  'appointment',
  'client_reminder',
  'request',
  'tax_deadline',
  'tax_notice',
  'workflow_item',
];

/** Spalten, die eine Person für die Zeile verantwortlich machen, nicht bloß Verfasserin. */
export const ZUGEWIESEN: ReadonlyArray<readonly [tabelle: string, spalte: string]> = [
  ['appointment', 'owner_staff_id'],
  ['appointment_request', 'preferred_staff_id'],
  ['client_reminder_assignee', 'staff_id'],
  ['document', 'owner_staff_id'],
  ['phone_note', 'forward_to_staff'],
  ['portal_inbox_thread', 'assigned_staff_id'],
  ['workflow_instance_member', 'staff_id'],
  ['workflow_item', 'assignee_staff_id'],
];

// -----------------------------------------------------------------------------
// Mandant einer Zeile
// -----------------------------------------------------------------------------

type Verweis = readonly [spalte: string, ziel: string];

/** Wo der Fremdschlüssel fehlt oder eine Zeile zu mehreren Mandanten gehören kann. */
const VERWEISE: Record<string, readonly Verweis[]> = {
  client_reminder_reference: [
    ['source_reminder_id', 'client_reminder'],
    ['target_reminder_id', 'client_reminder'],
  ],
  dsgvo_export: [['contact_id', 'client_contact']],
  risk_research_result: [
    ['research_request_id', 'risk_research_request'],
    ['marking_id', 'risk_marking'],
    ['shelf_document_id', 'document'],
  ],
  workflow_dependency: [
    ['predecessor_item_id', 'workflow_item'],
    ['successor_item_id', 'workflow_item'],
  ],
};

interface Tabelle {
  name: string;
  /** Kennung als Ausdruck über die Zeile `t`. */
  kennung: string;
  /** Mandanten der Zeile `t` als uuid[]. */
  mandanten: string;
}

const SPALTEN = `
  SELECT c.relname AS tabelle,
         bool_or(a.attname = 'client_id') AS direkt,
         (SELECT array_agg(p.attname::text ORDER BY array_position(i.indkey::int2[], p.attnum))
            FROM pg_index i JOIN pg_attribute p ON p.attrelid = c.oid AND p.attnum = ANY (i.indkey)
           WHERE i.indrelid = c.oid AND i.indisprimary) AS schluessel
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
   GROUP BY c.oid, c.relname`;

/** Verweise auf die `id` einer anderen Tabelle, Pflichtspalten zuerst. */
const FREMDSCHLUESSEL = `
  SELECT k.conrelid::regclass::text AS tabelle, a.attname::text AS spalte, z.relname::text AS ziel
    FROM pg_constraint k
    JOIN pg_class z ON z.oid = k.confrelid
    JOIN pg_attribute za ON za.attrelid = z.oid AND za.attname = 'id'
    JOIN pg_attribute a ON a.attrelid = k.conrelid
     AND a.attnum = k.conkey[array_position(k.confkey, za.attnum)]
   WHERE k.contype = 'f' AND k.connamespace = 'public'::regnamespace AND k.conrelid <> k.confrelid
   ORDER BY NOT a.attnotnull, a.attname`;

/** Leitet je Tabelle her, wie man von einer Zeile zu ihren Mandanten kommt. */
export async function tabellenMitMandant(db: Client): Promise<Tabelle[]> {
  const spalten = (
    await db.query<{ tabelle: string; direkt: boolean; schluessel: string[] }>(SPALTEN)
  ).rows;
  const fremd = (await db.query<{ tabelle: string; spalte: string; ziel: string }>(FREMDSCHLUESSEL))
    .rows;
  const wege = new Map<string, (zeile: string, tiefe: number) => string>([
    ['client', (z) => `ARRAY[${z}.id]`],
    // Eine Nachricht gehört zu den Mandanten, denen ihre Anlagen zugeordnet sind.
    [
      'inbound_message',
      (z) =>
        `ARRAY(SELECT x.client_id FROM public.inbound_attachment x WHERE x.message_id = ${z}.id)`,
    ],
  ]);
  for (const s of spalten.filter((x) => x.direkt)) {
    wege.set(s.tabelle, (z) => `ARRAY[${z}.client_id]`);
  }
  const ueber =
    (verweise: readonly Verweis[]) =>
    (z: string, tiefe: number): string =>
      verweise
        .map(([spalte, zielTabelle]) => {
          const p = `p${tiefe}`;
          const weiter = wege.get(zielTabelle)!(p, tiefe + 1);
          return `(SELECT ${weiter} FROM public."${zielTabelle}" ${p} WHERE ${p}.id = ${z}."${spalte}")`;
        })
        .join(' || ');
  const offen = new Set(mandantentabellen().filter((t) => !wege.has(t)));
  for (let gefunden = true; gefunden;) {
    gefunden = false;
    // Je Runde nur Wege einer Länge, damit der kürzeste gewinnt.
    const runde = new Map([...wege]);
    for (const tabelle of offen) {
      const verweise =
        VERWEISE[tabelle] ??
        fremd
          .filter((f) => f.tabelle === tabelle && runde.has(f.ziel))
          .slice(0, 1)
          .map((f) => [f.spalte, f.ziel] as const);
      if (verweise.length === 0 || !verweise.every(([, z]) => runde.has(z))) continue;
      wege.set(tabelle, ueber(verweise));
      offen.delete(tabelle);
      gefunden = true;
    }
  }
  if (offen.size > 0) throw new Error(`Ohne Weg zum Mandanten: ${[...offen].join(', ')}`);
  return mandantentabellen().map((name) => ({
    name,
    kennung: `concat_ws(':', ${spalten
      .find((s) => s.tabelle === name)!
      .schluessel.map((s) => `t."${s}"`)
      .join(', ')})`,
    mandanten: `array_remove(${wege.get(name)!('t', 1)}, NULL)`,
  }));
}

// -----------------------------------------------------------------------------
// Messen
// -----------------------------------------------------------------------------

const bestandVon = (aus: string) =>
  `SELECT count(*)::int AS anzahl, md5(coalesce(string_agg(k, ',' ORDER BY k), '')) AS hash
     FROM (${aus}) kennungen(k)`;

const sichtbar = (t: Tabelle) => `SELECT ${t.kennung} FROM public."${t.name}" t`;

class Messung {
  private readonly zuordnung = new Map<string, Map<string, string[]>>();
  private readonly soll = new Map<string, Bestand>();

  constructor(
    private readonly v: Verbindungen,
    private readonly kanzlei: string,
  ) {}

  async als(person: Person): Promise<void> {
    const art = person.konto === 'FIBU_AUDITOR' ? 'STAFF' : person.konto;
    for (const db of this.sichten()) {
      await db.query(
        `SELECT set_config('app.current_tenant_id', $1, true),
                set_config('app.current_actor_type', $2, true),
                set_config('app.current_actor_id', $3, true)`,
        [this.kanzlei, art, person.id],
      );
    }
  }

  sichten = () => (this.v.alt ? [this.v.neu, this.v.alt] : [this.v.neu]);

  async bestand(db: Client, tabelle: Tabelle): Promise<Bestand> {
    return (await db.query<Bestand>(bestandVon(sichtbar(tabelle)))).rows[0]!;
  }

  async kennungen(db: Client, tabelle: Tabelle): Promise<string[]> {
    return (await db.query<{ k: string }>(`SELECT k FROM (${sichtbar(tabelle)}) z(k)`)).rows.map(
      (z) => z.k,
    );
  }

  /** Zeilen der erlaubten Mandanten; viele Personen teilen dieselbe Menge. */
  async sollbestand(tabelle: Tabelle, erlaubt: readonly string[]): Promise<Bestand> {
    const merkmal = `${tabelle.name}|${[...erlaubt].sort().join()}`;
    const vorhanden = this.soll.get(merkmal);
    if (vorhanden) return vorhanden;
    const { rows } = await this.v.owner.query<Bestand>(
      bestandVon(`${sichtbar(tabelle)} WHERE ${tabelle.mandanten} && $1::uuid[]`),
      [erlaubt],
    );
    this.soll.set(merkmal, rows[0]!);
    return rows[0]!;
  }

  async mandantenJeKennung(tabelle: Tabelle): Promise<Map<string, string[]>> {
    const vorhanden = this.zuordnung.get(tabelle.name);
    if (vorhanden) return vorhanden;
    const { rows } = await this.v.owner.query<{ k: string; m: string[] | null }>(
      `SELECT ${tabelle.kennung} AS k, ${tabelle.mandanten} AS m FROM public."${tabelle.name}" t`,
    );
    const zuordnung = new Map(rows.map(({ k, m }) => [k, m ?? []]));
    this.zuordnung.set(tabelle.name, zuordnung);
    return zuordnung;
  }
}

async function personen(v: Verbindungen, kanzlei: string): Promise<Person[]> {
  const kennungen = async (sql: string) =>
    (await v.owner.query<{ id: string }>(sql, [kanzlei])).rows.map((zeile) => zeile.id);
  const mandanten = await kennungen('SELECT id FROM client WHERE tenant_id = $1 ORDER BY id');
  const konten = (
    await v.owner.query<{ id: string; konto: 'STAFF' | 'FIBU_AUDITOR' }>(
      `SELECT id, account_kind::text AS konto FROM staff_user
        WHERE tenant_id = $1 AND active ORDER BY id`,
      [kanzlei],
    )
  ).rows;
  // Die Prüfung antwortet nur im Kontext der Kanzlei, die sie nennt.
  await v.ownerTx.$queryRaw`SELECT set_config('app.current_tenant_id', ${kanzlei}, true),
    set_config('app.current_actor_id', '', true), set_config('app.current_actor_type', 'SYSTEM', true)`;
  const berechtigt = await filterStaffAccessClientsTx(
    v.ownerTx,
    kanzlei,
    new Map(mandanten.map((id) => [id, konten.map((k) => k.id)])),
  );
  const kontakte = await v.owner.query<{ id: string; client_id: string }>(
    'SELECT id, client_id FROM client_contact WHERE tenant_id = $1 AND active ORDER BY id',
    [kanzlei],
  );
  return [
    ...konten.map((k) => ({
      ...k,
      erlaubt: mandanten.filter((mandant) => berechtigt.get(mandant)!.has(k.id)),
    })),
    ...kontakte.rows.map(({ id, client_id }) => ({
      id,
      konto: 'CLIENT_CONTACT' as const,
      erlaubt: [client_id],
    })),
    { id: '', konto: 'SYSTEM', erlaubt: null },
  ];
}

/** Was die Person nach der Zieltabelle (schutzklassen.ts) an dieser Tabelle nie liest. */
function ohneLeserecht(konto: Konto, tabelle: string): boolean {
  const soll = ziel(tabelle);
  if (konto === 'CLIENT_CONTACT') return !soll.kontakt.includes('r');
  return konto === 'SYSTEM' && !soll.system.includes('r');
}

interface Abgleich {
  zuWeit: string[];
  zuEng: string[];
  ohneMandant: { alt?: number; neu: number };
}

/** Nur nötig, wenn neu und Soll verschieden sind: vergleicht Zeile für Zeile. */
async function abgleich(
  messung: Messung,
  v: Verbindungen,
  person: Person,
  tabelle: Tabelle,
): Promise<Abgleich> {
  const mandanten = await messung.mandantenJeKennung(tabelle);
  const neu = await messung.kennungen(v.neu, tabelle);
  const alt = v.alt ? await messung.kennungen(v.alt, tabelle) : [];
  const erlaubt = new Set(person.erlaubt);
  const zugaenglich = (k: string) =>
    person.erlaubt === null || (mandanten.get(k) ?? []).some((mandant) => erlaubt.has(mandant));
  const intern = (k: string) => mandanten.get(k)?.length === 0;
  const jetzt = new Set(neu);
  return {
    zuWeit: neu.filter((k) => !intern(k) && !zugaenglich(k)),
    zuEng: ohneLeserecht(person.konto, tabelle.name)
      ? []
      : alt.filter((k) => !jetzt.has(k) && mandanten.has(k) && !intern(k) && zugaenglich(k)),
    ohneMandant: {
      ...(v.alt ? { alt: alt.filter(intern).length } : {}),
      neu: neu.filter(intern).length,
    },
  };
}

async function zuweisungen(
  v: Verbindungen,
  tabellen: readonly Tabelle[],
  person: Person,
): Promise<Zuweisung[]> {
  const gefunden: Zuweisung[] = [];
  const lesen = async (bezug: string, sql: string) => {
    const { rows } = await v.owner.query<{ kennung: string; mandanten: string[] }>(sql, [
      person.id,
      person.erlaubt,
    ]);
    gefunden.push(...rows.map((zeile) => ({ person: person.id, bezug, ...zeile })));
  };
  // Vertretung und fachliche Zuordnung geben nach ACCESS-CLIENT-MODE-001 keinen Zugriff.
  await lesen(
    'client_responsibility.role',
    `SELECT role || ' ' || client_id AS kennung, ARRAY[client_id] AS mandanten
       FROM client_responsibility WHERE staff_id = $1 AND client_id <> ALL ($2::uuid[]) ORDER BY 1`,
  );
  for (const [name, spalte] of ZUGEWIESEN) {
    const t = tabellen.find((tabelle) => tabelle.name === name)!;
    await lesen(
      `${name}.${spalte}`,
      `SELECT ${t.kennung} AS kennung, ${t.mandanten} AS mandanten FROM public."${name}" t
        WHERE t."${spalte}" = $1 AND cardinality(${t.mandanten}) > 0
          AND NOT ${t.mandanten} && $2::uuid[] ORDER BY 1`,
    );
  }
  return gefunden;
}

/** Vergleicht eine Kanzlei. Alle Verbindungen stehen in einer lesenden Transaktion. */
export async function vergleiche(v: Verbindungen, kanzlei: string): Promise<Vergleich> {
  const tabellen = await tabellenMitMandant(v.owner);
  const alle = await personen(v, kanzlei);
  const messung = new Messung(v, kanzlei);
  const ergebnis: Vergleich = {
    kanzlei,
    modus: (await readAccessPolicyTx(v.ownerTx, kanzlei)).clientAccessMode,
    personen: alle.length,
    tabellen: tabellen.length,
    messwerte: [],
    befunde: [],
    zugewiesen: [],
    ohneMandant: [],
  };
  for (const person of alle) {
    await messung.als(person);
    for (const tabelle of tabellen) {
      await vergleicheTabelle(ergebnis, messung, v, person, tabelle);
    }
    if (person.konto === 'STAFF') {
      ergebnis.zugewiesen.push(...(await zuweisungen(v, tabellen, person)));
    }
  }
  return ergebnis;
}

async function vergleicheTabelle(
  ergebnis: Vergleich,
  messung: Messung,
  v: Verbindungen,
  person: Person,
  tabelle: Tabelle,
): Promise<void> {
  const neu = await messung.bestand(v.neu, tabelle);
  const alt = v.alt ? await messung.bestand(v.alt, tabelle) : undefined;
  // Der Systemprozess kennt keine Mandantengrenze: Maßstab ist, was er vorher sah.
  const soll = person.erlaubt ? await messung.sollbestand(tabelle, person.erlaubt) : alt;
  const wer = { person: person.id, konto: person.konto, tabelle: tabelle.name };
  ergebnis.messwerte.push({ ...wer, neu, ...(alt ? { alt } : {}), ...(soll ? { soll } : {}) });
  if (!soll || neu.hash === soll.hash) return;

  const { zuWeit, zuEng, ohneMandant } = await abgleich(messung, v, person, tabelle);
  for (const [art, zeilen] of [
    ['zu weit', zuWeit],
    ['zu eng', zuEng],
  ] as const) {
    if (zeilen.length === 0) continue;
    const kennungen = zeilen.sort().slice(0, 10);
    ergebnis.befunde.push({ art, ...wer, anzahl: zeilen.length, kennungen });
  }
  if (ohneMandant.neu + (ohneMandant.alt ?? 0) > 0) {
    ergebnis.ohneMandant.push({ person: person.id, tabelle: tabelle.name, ...ohneMandant });
  }
}
