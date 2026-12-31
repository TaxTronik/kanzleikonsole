// =============================================================================
// Probewelt: je Tabelle eine Zeile in drei Welten, ohne Trigger und Bedingungen.
//
// `vertraulich` und `offen` sind zwei Mandanten derselben Kanzlei, `andereKanzlei`
// ist der Mandant einer zweiten. Verweise zeigen auf die Zeile derselben Welt; so
// entsteht aus dem Spaltenkatalog ein zusammenhängender Bestand, auch für neue
// Tabellen. Alles geschieht in einer Transaktion, die am Ende zurückrollt.
// =============================================================================

import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { ohneSchutztrigger } from './admin-verbindung';

/** `fremd`, `kontaktFremd`: dieselbe Kanzlei, aber zuständig für den anderen Mandanten. */
export const PERSONEN = [
  'leitung',
  'zustaendig',
  'fremd',
  'kontakt',
  'kontaktFremd',
  'system',
  'andereKanzlei',
  'ohneKontext',
] as const;
export type Person = (typeof PERSONEN)[number];

export const WELTEN = ['vertraulich', 'offen', 'andereKanzlei'] as const;
export type Welt = (typeof WELTEN)[number];

export interface Spalte {
  tabelle: string;
  spalte: string;
  typ: string;
  pflicht: boolean;
  /** Darf NULL sein. */
  leer: boolean;
  erzeugt: boolean;
  /** Werte eines Aufzählungstyps. */
  auswahl: string[] | null;
  /** Höchstlänge einer Zeichenkette. */
  laenge: number | null;
  /** Tabelle, auf deren `id` die Spalte verweist. */
  ziel: string | null;
  /** Rechte der App-Rolle an der Spalte, einzeln oder über die Tabelle erteilt. */
  anlegbar: boolean;
  aenderbar: boolean;
}

export const uuid = (...teile: string[]): string =>
  createHash('sha256')
    .update(teile.join('/'))
    .digest('hex')
    .replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
const kanzlei = (welt: Welt): string =>
  uuid(welt === 'andereKanzlei' ? 'andereKanzlei' : 'kanzlei', 'tenant');
export const LEITUNG = uuid('vertraulich', 'leitung');

/** Werte, von denen der Zugriff der Berechtigten abhängt; alles andere ist Füllung. */
const WERTE: Record<string, (welt: Welt) => string | null> = {
  'client.vertraulich': (welt) => String(welt === 'vertraulich'),
  'client.allow_active': () => 'true',
  'client_contact.active': () => 'true',
  'client_responsibility.role': () => 'HAUPTBEARBEITER',
  'staff_user.active': () => 'true',
  'tenant_setting.key': () => 'portal.features',
  'tenant_setting.value': () => '{"clientInbox":true}',
  'payroll_employer_grant.active': () => 'true',
  // Mitteilung an alle, die den Mandanten sehen dürfen, statt an eine Person.
  'notification.staff_id': () => null,
  'notification.resource_type': () => 'client',
  'notification.resource_id': (welt) => uuid(welt, 'client'),
  'mandate_artifact.kind': () => 'STRUCTURE',
  // Ein Einzelrecht, das nur die Anwendung prüft (schutzprobe.ts, nurMitEinzelrecht).
  'staff_permission.permission': () => 'INVOICE_SEND',
};

const NAMEN: Record<string, (welt: Welt) => string> = {
  tenant_id: kanzlei,
  client_id: (welt) => uuid(welt, 'client'),
  // Verweise auf Personen ohne Fremdschlüssel.
  created_by: (welt) => uuid(welt, 'staff_user'),
  uploaded_by: (welt) => uuid(welt, 'client_contact'),
};

export function fuellung({ typ, tabelle, spalte, auswahl, laenge }: Spalte, welt: Welt): string {
  const merkmal = createHash('sha256').update(`${welt}/${tabelle}/${spalte}`).digest('hex');
  if (typ.startsWith('_') || typ === 'jsonb') return '{}';
  if (/^(date|timestamp)/.test(typ)) return '2099-01-15';
  if (/^(int|numeric|float)/.test(typ)) return String(WELTEN.indexOf(welt) + 1);
  if (typ === 'uuid') return uuid(welt, tabelle, spalte);
  if (typ === 'bool') return 'false';
  if (typ === 'bytea') return `\\x${merkmal}`;
  if (typ === 'inet') return `192.0.2.${WELTEN.indexOf(welt) + 1}`;
  if (typ === 'tsvector') return 'probe';
  return auswahl?.[0] ?? `${WELTEN.indexOf(welt) + 1}${merkmal}`.slice(0, laenge ?? 12);
}

export function wert(s: Spalte, welt: Welt): string | null {
  const fest = WERTE[`${s.tabelle}.${s.spalte}`];
  if (fest) return fest(welt);
  if (s.tabelle === 'tenant' && s.spalte === 'id') return kanzlei(welt);
  const nachName = NAMEN[s.spalte];
  if (nachName && s.typ === 'uuid') return nachName(welt);
  if (s.typ === 'uuid' && (s.ziel || s.spalte === 'id')) return uuid(welt, s.ziel ?? s.tabelle);
  return s.pflicht || s.ziel || s.spalte === 'id' ? fuellung(s, welt) : null;
}

export const text = (w: string): string => `'${w.replaceAll("'", "''")}'`;

export function einfuegen(spalten: readonly Spalte[], welt: Welt): string {
  const besetzt = spalten
    .filter((s) => !s.erzeugt)
    .map((s) => ({ name: `"${s.spalte}"`, inhalt: wert(s, welt) }))
    .filter((s) => s.inhalt !== null);
  return `INSERT INTO public."${spalten[0]!.tabelle}" (${besetzt.map((s) => s.name).join(', ')})
    OVERRIDING SYSTEM VALUE VALUES (${besetzt.map((s) => text(s.inhalt!)).join(', ')})`;
}

/** Bedingung für die Zeile des vertraulichen Mandanten: `id`, sonst ihre Pflichtspalten. */
export function zeile(spalten: readonly Spalte[]): string {
  const id = spalten.filter((s) => s.spalte === 'id');
  return (id.length ? id : spalten.filter((s) => s.pflicht && s.typ !== 'jsonb'))
    .map((s) => `"${s.spalte}" = ${text(wert(s, 'vertraulich')!)}`)
    .join(' AND ');
}

/** Kanzlei, Akteur und Akteursart je Person. */
export const KONTEXT: Record<Person, readonly [string, string, string]> = {
  leitung: [kanzlei('vertraulich'), LEITUNG, 'STAFF'],
  zustaendig: [kanzlei('vertraulich'), uuid('vertraulich', 'staff_user'), 'STAFF'],
  fremd: [kanzlei('offen'), uuid('offen', 'staff_user'), 'STAFF'],
  kontakt: [kanzlei('vertraulich'), uuid('vertraulich', 'client_contact'), 'CLIENT_CONTACT'],
  kontaktFremd: [kanzlei('offen'), uuid('offen', 'client_contact'), 'CLIENT_CONTACT'],
  system: [kanzlei('vertraulich'), '', 'SYSTEM'],
  andereKanzlei: [kanzlei('andereKanzlei'), uuid('andereKanzlei', 'staff_user'), 'STAFF'],
  ohneKontext: ['', '', ''],
};

export interface Probewelt {
  tx: Prisma.TransactionClient;
  /** Führt `lauf` als App-Rolle im Kontext der Person aus, danach wieder ohne beides. */
  als: <T>(person: Person, lauf: () => Promise<T>) => Promise<T>;
  sql: (befehl: string) => Promise<number>;
  /** Lässt alle Trigger einer Tabelle oder den genannten wirken; sonst sind sie aus. */
  mitTriggern: (tabelle: string, name?: string) => Promise<unknown>;
  tabellen: Map<string, Spalte[]>;
}

/**
 * Schaltet die Trigger einer Tabelle für die Probe ein oder aus. Die Transaktion läuft
 * sonst ohne Trigger; ENABLE ALWAYS wirkt trotzdem und kennt keine Kurzform für alle.
 */
const TRIGGER = `
  CREATE FUNCTION pg_temp.trigger_schalten(tabelle text, an boolean, nur text = NULL)
  RETURNS void
  LANGUAGE plpgsql AS $f$
  DECLARE t name;
  BEGIN
    FOR t IN SELECT tgname FROM pg_trigger WHERE tgrelid = tabelle::regclass AND NOT tgisinternal
              AND (nur IS NULL OR tgname = nur)
    LOOP
      EXECUTE format('ALTER TABLE %s %s TRIGGER %I', tabelle::regclass,
                     CASE WHEN an THEN 'ENABLE ALWAYS' ELSE 'DISABLE' END, t);
    END LOOP;
  END $f$`;

class Zuruecksetzen extends Error {}

/** Legt die Zeilen an, führt `messen` aus und rollt alles zurück. */
export async function inProbewelt<T>(messen: (welt: Probewelt) => Promise<T>): Promise<T> {
  let ergebnis: { wert: T } | undefined;
  try {
    await ohneSchutztrigger(
      async (tx) => {
        const sql = (befehl: string) => tx.$executeRawUnsafe(befehl);
        const spalten = await tx.$queryRawUnsafe<Spalte[]>(SPALTEN);
        const tabellen = new Map<string, Spalte[]>();
        for (const s of spalten) tabellen.set(s.tabelle, [...(tabellen.get(s.tabelle) ?? []), s]);
        await sql(OHNE_BEDINGUNGEN);
        await sql(TRIGGER);
        // Tabellen mit einer Zeile je Kanzlei haben für `offen` keine eigene, solche mit
        // einer Zeile je Installation nur die für `vertraulich`.
        for (const welt of WELTEN) {
          for (const s of tabellen.values()) {
            const angelegt = await sql(`${einfuegen(s, welt)} ON CONFLICT DO NOTHING`);
            if (angelegt === 0 && welt === 'vertraulich') {
              // Eine andere Suite hat die Kennung schon vergeben (audit_log zählt ab 1).
              await sql(`DELETE FROM public."${s[0]!.tabelle}"`);
              await sql(einfuegen(s, welt));
            }
          }
        }
        await sql(`INSERT INTO staff_user SELECT (s).* FROM (
          SELECT jsonb_populate_record(u, jsonb_build_object(
                   'id', ${text(LEITUNG)}, 'email', 'leitung@example.test')) AS s
            FROM staff_user u WHERE id = ${text(uuid('vertraulich', 'staff_user'))}) x`);
        await sql(
          `INSERT INTO staff_role (staff_user_id, role) VALUES (${text(LEITUNG)}, 'ADMIN')`,
        );
        await sql(`INSERT INTO staff_permission (staff_user_id, permission)
          SELECT id, unnest(enum_range(NULL::staff_permission_name)) FROM staff_user
          ON CONFLICT DO NOTHING`);
        const mitTriggern = (tabelle: string, name?: string) =>
          tx.$queryRawUnsafe(
            `SELECT pg_temp.trigger_schalten(${text(`public.${tabelle}`)}, true, ${name ? text(name) : 'NULL'})::text`,
          );
        const als = async <R>(person: Person, lauf: () => Promise<R>): Promise<R> => {
          const [kennung, akteur, art] = KONTEXT[person].map(text);
          const setzen = (rolle: string, k: string, a: string, t: string) =>
            tx.$queryRawUnsafe(`SELECT set_config('app.current_tenant_id', ${k}, true),
              set_config('app.current_actor_id', ${a}, true),
              set_config('app.current_actor_type', ${t}, true), set_config('role', ${rolle}, true)`);
          await setzen("'taxtronik_app'", kennung!, akteur!, art!);
          const wert = await lauf();
          await setzen("'none'", "''", "''", "''");
          return wert;
        };
        ergebnis = { wert: await messen({ tx, sql, als, mitTriggern, tabellen }) };
        throw new Zuruecksetzen();
      },
      { timeout: 60_000 },
    );
  } catch (fehler) {
    if (!(fehler instanceof Zuruecksetzen)) throw fehler;
  }
  return ergebnis!.wert;
}

const SPALTEN = `
  SELECT c.relname AS tabelle, a.attname AS spalte, t.typname AS typ,
         a.attnotnull AND NOT a.atthasdef AS pflicht, NOT a.attnotnull AS leer, a.attgenerated <> '' AS erzeugt,
         (SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) FROM pg_enum e
           WHERE e.enumtypid = t.oid) AS auswahl,
         CASE WHEN t.typname IN ('varchar', 'bpchar') AND a.atttypmod > 4
              THEN a.atttypmod - 4 END AS laenge,
         (SELECT z.relname FROM pg_constraint k
            JOIN pg_class z ON z.oid = k.confrelid
            JOIN pg_attribute za ON za.attrelid = z.oid
             AND za.attnum = k.confkey[array_position(k.conkey, a.attnum)]
           WHERE k.contype = 'f' AND k.conrelid = c.oid AND a.attnum = ANY (k.conkey)
             AND za.attname = 'id'
           ORDER BY cardinality(k.conkey), z.relname LIMIT 1) AS ziel,
         has_column_privilege('taxtronik_app', c.oid, a.attnum, 'INSERT') AS anlegbar,
         has_column_privilege('taxtronik_app', c.oid, a.attnum, 'UPDATE') AS aenderbar
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_type t ON t.oid = a.atttypid
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
     AND NOT c.relispartition AND a.attnum > 0 AND NOT a.attisdropped
   ORDER BY c.relname, a.attnum`;

const OHNE_BEDINGUNGEN = `
  DO $b$
  DECLARE k record;
  BEGIN
    FOR k IN SELECT conrelid::regclass AS tabelle, conname FROM pg_constraint
              WHERE contype = 'c' AND connamespace = 'public'::regnamespace
    LOOP
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', k.tabelle, k.conname);
    END LOOP;
  END $b$`;
