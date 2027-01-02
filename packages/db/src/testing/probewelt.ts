// =============================================================================
// Probewelt: je Tabelle eine Zeile in drei Welten, ohne Trigger und Bedingungen.
//
// `vertraulich` und `offen` sind zwei Mandanten derselben Kanzlei, `andereKanzlei`
// ist der Mandant einer zweiten. Verweise zeigen auf die Zeile derselben Welt; so
// entsteht aus dem Spaltenkatalog ein zusammenhängender Bestand, auch für neue
// Tabellen. Alles geschieht in einer Transaktion, die am Ende zurückrollt.
//
// Der Zugriffsmodus der Kanzlei ist OPEN; `modusSetzen` stellt ihn um.
// =============================================================================

import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { ohneSchutztrigger } from './admin-verbindung';
import { probesitzungenAnlegen } from './portalanmeldung';

/**
 * `fremd`, `kontaktFremd`: dieselbe Kanzlei, aber zuständig für den anderen Mandanten.
 * `vertretung`, `fachlich`: dem vertraulichen Mandanten in einer Rolle zugeordnet, die nach
 * ACCESS-CLIENT-MODE-001 keinen Zugriff gibt. `gesperrt`, `kontaktGesperrt`: inaktive
 * Konten mit sonst ausreichender Zuordnung. `kontaktZweitprofil`: dieselbe Adresse wie
 * `kontakt`, angemeldet im Profil des anderen Mandanten.
 */
export const PERSONEN = [
  'leitung',
  'zustaendig',
  'fremd',
  'kontakt',
  'kontaktFremd',
  'system',
  'andereKanzlei',
  'ohneKontext',
  'vertretung',
  'fachlich',
  'pruefer',
  'gesperrt',
  'ohneEinzelrecht',
  'kontaktZweitprofil',
  'kontaktGesperrt',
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
export const speicherort = (welt: Welt, tabelle: string, bereich = 'none'): string =>
  `tenants/${kanzlei(welt)}/${bereich}/2026/01/${uuid(welt, tabelle, 'datei')}.bin`;
export const LEITUNG = uuid('vertraulich', 'leitung');
export const feedUrl = (welt: Welt): string => `https://${welt.toLowerCase()}.example.test/rss.xml`;

type Abweichend = Readonly<Record<string, string | null>>;

/** Konten neben denen, die jede Welt ohnehin hat. Alle gehören zur Kanzlei von `vertraulich`. */
const KONTEN: ReadonlyArray<{
  person: Person;
  id: string;
  rolle: 'ADMIN' | 'EMPLOYEE' | null;
  /** Zuordnung zum vertraulichen Mandanten. */
  zustaendigkeit: string | null;
  daten?: Abweichend;
}> = [
  { person: 'leitung', id: LEITUNG, rolle: 'ADMIN', zustaendigkeit: null },
  ...(
    [
      ['vertretung', 'EMPLOYEE', 'VERTRETER'],
      ['fachlich', 'EMPLOYEE', 'FACHLICH'],
      ['pruefer', null, 'HAUPTBEARBEITER', { account_kind: 'FIBU_AUDITOR' }],
      ['gesperrt', 'EMPLOYEE', 'HAUPTBEARBEITER', { active: 'false' }],
      ['ohneEinzelrecht', 'EMPLOYEE', 'HAUPTBEARBEITER'],
    ] as const
  ).map(([person, rolle, zustaendigkeit, daten]) => ({
    person,
    id: uuid('vertraulich', person),
    rolle,
    zustaendigkeit,
    ...(daten ? { daten } : {}),
  })),
];

/** Werte, von denen der Zugriff der Berechtigten abhängt; alles andere ist Füllung. */
const WERTE: Record<string, (welt: Welt) => string | null> = {
  'client.vertraulich': (welt) => String(welt === 'vertraulich'),
  'client.allow_active': () => 'true',
  'client_contact.active': () => 'true',
  'client_reminder.created_by_staff': (welt) => uuid(welt, 'staff_user'),
  'client_responsibility.role': () => 'HAUPTBEARBEITER',
  'staff_user.active': () => 'true',
  'tenant_setting.key': () => 'portal.features',
  'tenant_setting.value': () => '{"clientInbox":true}',
  'payroll_employer_grant.active': () => 'true',
  // Eindeutig je Kanzlei, vergibt sonst ein Trigger; mit der Vorgabe 0 bliebe `offen` ohne Zeile.
  'client_reminder.ticket_number': (welt) => String(WELTEN.indexOf(welt) + 1),
  // Mitteilung an alle, die den Mandanten sehen dürfen, statt an eine Person.
  'notification.staff_id': () => null,
  'notification.resource_type': () => 'client',
  'notification.resource_id': (welt) => uuid(welt, 'client'),
  'mandate_artifact.kind': () => 'STRUCTURE',
  // Aus dem eigenen Feed darf die Person Steuernachrichten anlegen.
  'rss_feed.url': feedUrl,
  // Kontakte ändern nur eigene Planungen (server/bwa/plans.ts, assertPlanWritableBy).
  'bwa_plan.created_by_type': () => 'CLIENT_CONTACT',
  // Was ein Kontakt selbst anlegt, trägt seine Kennung.
  'bwa_plan.created_by': (welt) => uuid(welt, 'client_contact'),
  'bwa_plan.updated_by_type': () => 'CLIENT_CONTACT',
  'bwa_plan.updated_by': (welt) => uuid(welt, 'client_contact'),
  'bwa_plan_line.axis': () => 'REVENUE',
  'client_consent.signed_by_contact': (welt) => uuid(welt, 'client_contact'),
  'client_consent.signed_by_name': (welt) => `Kontakt Muster ${welt}`,
  'client_contact.full_name': (welt) => `Kontakt Muster ${welt}`,
  'client_consent.source': () => 'PORTAL',
  'client_consent.created_by': () => null,
  'client_master_change_request.decided_by': () => null,
  'document_version.created_by_id': (welt) => uuid(welt, 'client_contact'),
  // Ein Kontakt legt Dateien nur unter dem Präfix seiner Kanzlei ab und trägt sie ungeprüft ein.
  'document_version.storage_bucket': () => 'gobd',
  'document_version.storage_key': (welt) => speicherort(welt, 'document_version', 'gobd'),
  'document_version.storage_version_id': () => null,
  'document_version.scan_status': () => 'PENDING',
  'document_version.scan_completed_at': () => null,
  'portal_inbox_attachment.storage_bucket': () => 'general',
  'portal_inbox_attachment.storage_key': (welt) => speicherort(welt, 'portal_inbox_attachment'),
  'payroll_attachment.storage_bucket': () => 'general',
  'payroll_attachment.storage_key': (welt) => speicherort(welt, 'payroll_attachment'),
  'fibu_document_reference.created_by': (welt) => uuid(welt, 'client_contact'),
  'fibu_document_reference.von_art': () => 'MANDANT',
  'fibu_document_reference.von_id': (welt) => uuid(welt, 'client_contact'),
  'request_response.author_type': () => 'CLIENT_CONTACT',
  'request_response.author_id': (welt) => uuid(welt, 'client_contact'),
  'tcms_document_reference.created_by': (welt) => uuid(welt, 'client_contact'),
  // Im Portal sichtbarer Zustand.
  'invoice.status': () => 'SENT',
  'power_of_attorney.signer_contact_id': (welt) => uuid(welt, 'client_contact'),
  'power_of_attorney.status': () => 'SENT',
  'tax_filing.shared_with_client': () => 'true',
  // Ein Einzelrecht, das nur die Anwendung prüft (schutzklassen.ts, NUR_MIT_EINZELRECHT).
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

/** Die Zeile einer Welt; `anders` ersetzt einzelne Werte. */
export function einfuegen(spalten: readonly Spalte[], welt: Welt, anders: Abweichend = {}): string {
  const besetzt = spalten
    .filter((s) => !s.erzeugt)
    .map((s) => ({
      name: `"${s.spalte}"`,
      inhalt: s.spalte in anders ? anders[s.spalte]! : wert(s, welt),
    }))
    .filter((s) => s.inhalt !== null);
  return `INSERT INTO public."${spalten[0]!.tabelle}" (${besetzt.map((s) => s.name).join(', ')})
    OVERRIDING SYSTEM VALUE VALUES (${besetzt.map((s) => text(s.inhalt!)).join(', ')})`;
}

/** Bedingung für die Zeile einer Welt: `id`, sonst ihre Pflichtspalten. */
export function zeile(
  spalten: readonly Spalte[],
  welt: Welt = 'vertraulich',
  anders: Abweichend = {},
): string {
  const id = spalten.filter((s) => s.spalte === 'id');
  return (id.length ? id : spalten.filter((s) => s.pflicht && s.typ !== 'jsonb'))
    .map((s) => `"${s.spalte}" = ${text(anders[s.spalte] ?? wert(s, welt)!)}`)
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
  vertretung: [kanzlei('vertraulich'), uuid('vertraulich', 'vertretung'), 'STAFF'],
  fachlich: [kanzlei('vertraulich'), uuid('vertraulich', 'fachlich'), 'STAFF'],
  pruefer: [kanzlei('vertraulich'), uuid('vertraulich', 'pruefer'), 'STAFF'],
  gesperrt: [kanzlei('vertraulich'), uuid('vertraulich', 'gesperrt'), 'STAFF'],
  ohneEinzelrecht: [kanzlei('vertraulich'), uuid('vertraulich', 'ohneEinzelrecht'), 'STAFF'],
  kontaktZweitprofil: [kanzlei('offen'), uuid('offen', 'kontaktZweitprofil'), 'CLIENT_CONTACT'],
  kontaktGesperrt: [
    kanzlei('vertraulich'),
    uuid('vertraulich', 'kontaktGesperrt'),
    'CLIENT_CONTACT',
  ],
};

export interface Probewelt {
  tx: Prisma.TransactionClient;
  /** Führt `lauf` als App-Rolle im Kontext der Person aus, danach wieder ohne beides. */
  als: <T>(person: Person, lauf: () => Promise<T>) => Promise<T>;
  sql: (befehl: string) => Promise<number>;
  /** Zugriffsmodus der Kanzlei (ACCESS-CLIENT-MODE-001); die Probewelt beginnt mit OPEN. */
  modusSetzen: (modus: 'OPEN' | 'RESTRICTED') => Promise<unknown>;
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

/** Konten, Rollen, Zuordnungen und Einzelrechte über den Bestand der drei Welten hinaus. */
function kontenAnlegen(tabellen: ReadonlyMap<string, Spalte[]>): string[] {
  const zeileVon = (tabelle: string, welt: Welt, anders: Abweichend) =>
    einfuegen(tabellen.get(tabelle)!, welt, anders);
  const adresse = (name: string) => `${name.toLowerCase()}@example.test`;
  const kontaktadresse = tabellen.get('client_contact')!.find((s) => s.spalte === 'email')!;
  return [
    ...KONTEN.flatMap(({ person, id, rolle, zustaendigkeit, daten }) => [
      zeileVon('staff_user', 'vertraulich', { id, email: adresse(person), ...daten }),
      ...(rolle ? [zeileVon('staff_role', 'vertraulich', { staff_user_id: id, role: rolle })] : []),
      ...(zustaendigkeit
        ? [
            zeileVon('client_responsibility', 'vertraulich', {
              id: uuid('vertraulich', person, 'client_responsibility'),
              staff_id: id,
              role: zustaendigkeit,
            }),
          ]
        : []),
    ]),
    zeileVon('client_contact', 'offen', {
      id: uuid('offen', 'kontaktZweitprofil'),
      email: wert(kontaktadresse, 'vertraulich'),
    }),
    zeileVon('client_contact', 'vertraulich', {
      id: uuid('vertraulich', 'kontaktGesperrt'),
      email: adresse('kontaktGesperrt'),
      active: 'false',
    }),
    zeileVon('tenant_setting', 'vertraulich', {
      key: 'access',
      value: '{"clientAccessMode":"OPEN"}',
    }),
    `INSERT INTO staff_permission (staff_user_id, permission)
       SELECT id, unnest(enum_range(NULL::staff_permission_name)) FROM staff_user
        WHERE id <> ALL (${text(`{${uuid('vertraulich', 'ohneEinzelrecht')},${uuid('vertraulich', 'pruefer')}}`)}::uuid[])
     ON CONFLICT DO NOTHING`,
  ];
}

/**
 * Legt die Zeilen der drei Welten an und entfernt dafür alle CHECK-Bedingungen. `tx` muss
 * ohne Schutztrigger laufen. Festschreiben darf das nur, wem die Datenbank allein gehört.
 */
export async function bestandAnlegen(tx: Prisma.TransactionClient): Promise<Map<string, Spalte[]>> {
  const sql = (befehl: string) => tx.$executeRawUnsafe(befehl);
  const tabellen = new Map<string, Spalte[]>();
  for (const s of await tx.$queryRawUnsafe<Spalte[]>(SPALTEN)) {
    tabellen.set(s.tabelle, [...(tabellen.get(s.tabelle) ?? []), s]);
  }
  await sql(OHNE_BEDINGUNGEN);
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
  for (const befehl of kontenAnlegen(tabellen)) await sql(befehl);
  // Angemeldet ist auch der gesperrte Kontakt: Die Probe misst, was die Policies allein leisten.
  const kontakte = Object.values(KONTEXT).filter(([, , art]) => art === 'CLIENT_CONTACT');
  await sql(probesitzungenAnlegen(kontakte.map(([, id]) => text(id)).join(', ')));
  // Die Zeilen tragen eigene Nummern; ein neuer Protokolleintrag schließt an die höchste an.
  await sql(`SELECT setval('audit_log_id_seq', greatest(last_value, (SELECT max(id) FROM audit_log)))
               FROM audit_log_id_seq`);
  return tabellen;
}

class Zuruecksetzen extends Error {}

/** Legt die Zeilen an, führt `messen` aus und rollt alles zurück. */
export async function inProbewelt<T>(
  messen: (welt: Probewelt) => Promise<T>,
  { timeout = 280_000 } = {},
): Promise<T> {
  let ergebnis: { wert: T } | undefined;
  try {
    await ohneSchutztrigger(
      async (tx) => {
        const sql = (befehl: string) => tx.$executeRawUnsafe(befehl);
        const tabellen = await bestandAnlegen(tx);
        await sql(TRIGGER);
        const modusSetzen = (modus: string) =>
          sql(`UPDATE tenant_setting SET value = ${text(JSON.stringify({ clientAccessMode: modus }))}
                WHERE tenant_id = ${text(kanzlei('vertraulich'))} AND key = 'access'`);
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
        ergebnis = { wert: await messen({ tx, sql, als, modusSetzen, mitTriggern, tabellen }) };
        throw new Zuruecksetzen();
      },
      { timeout },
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
