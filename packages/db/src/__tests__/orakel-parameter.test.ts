// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// wie angriff-orakel.test.ts, aber die übrigen Parameter tragen ebenfalls die
// Kennungen des verborgenen Vorgangs (Dokument samt Version, Thema samt Anlage, Status, Text)
// statt NULL, und weitere Personen fragen.
import { describe, expect, it } from 'vitest';
import { angriff, RESTRICTED } from '../testing/angriff';
import { PORTALROLLE, probesitzungSql } from '../testing/portalanmeldung';
import { KONTEXT, LEITUNG, speicherort, text, uuid, type Person } from '../testing/probewelt';

const APP = 'taxtronik_app';
type Rolle = typeof APP | typeof PORTALROLLE;

/** Ohne Zugriff auf den Mandanten oder nur auf einen Teil seiner Vorgänge. */
const PERSONAL: Record<string, readonly string[]> = Object.fromEntries([
  ...(['fremd', 'fachlich', 'zustaendig', 'ohneEinzelrecht'] as const).map((person) => [
    person,
    KONTEXT[person],
  ]),
  ['Leitung einer anderen Kanzlei', KONTEXT.andereKanzlei],
  ['System einer anderen Kanzlei', [KONTEXT.andereKanzlei[0], '', 'SYSTEM']],
]);
const KONTAKTE: Record<string, readonly string[]> = Object.fromEntries(
  (['kontakt', 'kontaktFremd', 'kontaktZweitprofil', 'ohneKontext'] as Person[]).map((person) => [
    person,
    KONTEXT[person],
  ]),
);

/** Wer den Unterschied sehen darf, und warum. Schlüssel: `funktion.parameter > tabelle`. */
const BEKANNT: Record<string, { personen: string[]; grund: string }> = {
  'fibu_auditor_clients.p_client_ids > client': {
    personen: ['pruefer'],
    grund: 'Das Prüferkonto liest die freigegebenen Mandanten über diese Funktion.',
  },
  'fibu_auditor_documents.p_document_ids > document': {
    personen: ['pruefer'],
    grund: 'Das Prüferkonto liest die Belege der Freigabe über diese Funktion.',
  },
  'portal_profile_switch.p_contact_id > client_contact': {
    personen: ['kontaktZweitprofil'],
    grund: 'Eigenes zweites Profil derselben Adresse.',
  },
  'portal_request_profile.p_request_id > request': {
    personen: ['kontaktZweitprofil'],
    grund: 'Nennt zu einer Anforderung das eigene Profil derselben Adresse, dem sie gehört.',
  },
  'notify_portal_inbox_activity.p_staff_id > staff_user': {
    personen: ['kontakt'],
    grund: 'Eigenes Thema; der Kontakt braucht die Kennung einer Person mit Zugriff.',
  },
  'login_link_request_status.p_request_id > login_link_request': {
    personen: ['ohneEinzelrecht', 'zustaendig'],
    grund: 'Wer den Mandanten bearbeitet, erfährt den Ausgang der Einladung, nicht die Adresse.',
  },
  'client_event_recipients.p_client_id > client': {
    personen: ['kontaktGesperrt'],
    grund: 'Der eigene Mandant: Auch nach Mandatsende meldet der Portalprozess der Kanzlei.',
  },
  'client_event_recipients.p_preferred_staff_id > staff_user': {
    personen: ['kontakt', 'kontaktGesperrt'],
    grund: 'Empfänger zum eigenen Mandanten; der Portalprozess adressiert damit den Hinweis.',
  },
  'portal_staff_names.p_staff_ids > staff_user': {
    personen: ['kontakt', 'kontaktFremd', 'kontaktZweitprofil'],
    grund: 'Namen zu Nachrichten und Terminen; ob sie das Portal nennt, entscheidet die Kanzlei.',
  },
};

const ANDERE_LEITUNG = `INSERT INTO staff_role (staff_user_id, role)
  VALUES (${text(KONTEXT.andereKanzlei[1])}, 'ADMIN') ON CONFLICT DO NOTHING`;
const zeileVon = (tabelle: string) => text(uuid('vertraulich', tabelle));
/** Der Mandant steht allen offen; verborgen ist nur, was die Lage nennt. */
const MANDANT_OFFEN = 'UPDATE client SET vertraulich = false';
const DOKUMENT = ['document', 'document_version', 'mandate_artifact'];
const ANALYSE = [
  ...['risk_analysis', 'risk_marking', 'risk_research_request', 'risk_research_result'],
];
const VORGAENGE = [
  ...[...DOKUMENT, ...ANALYSE, 'client', 'client_contact', 'client_reminder', 'request'],
  ...['form_submission', 'invoice', 'tax_notice', 'tax_deadline', 'appointment', 'gwg_check'],
  ...['power_of_attorney', 'portal_inbox_thread', 'login_link_request', 'mail_outbox'],
];
/** Vorbereitung und die Tabellen, um die es geht; ohne Angabe alle. */
const LAGEN: Record<string, { vorher: string[]; tabellen?: string[] }> = {
  'vertraulicher Mandant': { vorher: [] },
  'Zugriff nur für Zuständige': { vorher: [RESTRICTED, MANDANT_OFFEN], tabellen: VORGAENGE },
  'vertrauliche Analyse': {
    vorher: [
      MANDANT_OFFEN,
      `UPDATE risk_analysis SET vertraulich = true`,
      `UPDATE document SET analysis_id = ${zeileVon('risk_analysis')}, requires_payroll_access = false,
         vertraulich = false, has_mandate_artifact = false WHERE id = ${zeileVon('document')}`,
    ],
    tabellen: [...DOKUMENT, ...ANALYSE],
  },
  'Lohn und Übergabe': {
    vorher: [
      MANDANT_OFFEN,
      `UPDATE document SET analysis_id = NULL, requires_payroll_access = true,
         has_mandate_artifact = true WHERE id = ${zeileVon('document')}`,
      `DELETE FROM staff_permission WHERE permission = 'PAYROLL_MANAGE'`,
    ],
    tabellen: [...DOKUMENT, 'payroll_intake', 'payroll_attachment', 'mandate_offboarding'],
  },
  'Vorgänge der Kanzlei': {
    vorher: [
      `UPDATE client_reminder SET client_id = NULL, created_by_staff = ${text(LEITUNG)}`,
      'DELETE FROM client_reminder_assignee',
      'UPDATE risk_analysis SET client_id = NULL, vertraulich = false',
      `UPDATE document SET client_id = NULL, analysis_id = NULL, vertraulich = true
        WHERE id = ${zeileVon('document')}`,
    ],
    tabellen: [...DOKUMENT, ...ANALYSE, 'client_reminder', 'client_reminder_note'],
  },
};

interface Stelle {
  name: string;
  parameter: string;
  /** Aufruf mit der gesuchten Kennung als $1 und der Tabelle als $2. */
  aufruf: string;
}

const PASSEND: Record<string, string> = {
  document_id: 'document',
  document: 'document',
  did: 'document',
  document_ids: 'document',
  version_id: 'document_version',
  structure_version_id: 'mandate_structure_version',
  svid: 'mandate_structure_version',
  thread_id: 'portal_inbox_thread',
  attachment_id: 'portal_inbox_attachment',
  batch_id: 'portal_inbox_upload_batch',
  contact_id: 'client_contact',
  request_id: 'request',
  submission_id: 'form_submission',
  sid: 'form_submission',
  check: 'gwg_check',
  check_id: 'gwg_check',
  checkid: 'gwg_check',
  alt: 'gwg_check',
  neu: 'gwg_check',
  analysis_id: 'risk_analysis',
  folder_id: 'document_folder',
  interaction_id: 'client_interaction',
  outbox_id: 'mail_outbox',
  intent_id: 'storage_intent',
  abholung_ids: 'fibu_abholung',
  offboarding: 'mandate_offboarding',
  predecessor_id: 'workflow_item',
  successor_id: 'workflow_item',
  item_id: 'workflow_item',
  vorleistung: 'workflow_item',
  folge: 'workflow_item',
  invite: 'gwg_onboarding_invite',
  set: 'gwg_id_document',
  aid: 'mandate_artifact',
  pid: 'payroll_intake',
};

const FUNKTIONEN = (rolle: Rolle) => `
  SELECT p.proname::text AS name, coalesce(p.proargnames[1:p.pronargs], '{}')::text[] AS namen,
         ARRAY(SELECT format_type(t, NULL) FROM unnest(p.proargtypes::oid[]) t)::text[] AS typen
    FROM pg_proc p
   WHERE p.pronamespace = 'app'::regnamespace AND p.prosecdef
     AND p.prorettype <> 'trigger'::regtype AND has_function_privilege('${rolle}', p.oid, 'execute')
   ORDER BY 1`;

interface Uebrige {
  kanzlei: string;
  person: string;
  mandant: string | null;
}

const JE_TYP: Record<string, string> = {
  uuid: 'NULL::uuid',
  integer: '1',
  bigint: '1',
  boolean: 'true',
  date: 'now()::date',
  jsonb: `'{}'::jsonb`,
  inet: `'192.0.2.1'::inet`,
  text: `'probe'`,
};
const MELDUNG = `(CASE $2 WHEN 'appointment_request' THEN 'APPOINTMENT_REQUESTED'
  WHEN 'request' THEN 'REQUEST_RESPONDED' WHEN 'form_submission' THEN 'REQUEST_RESPONDED'
  WHEN 'client_master_change_request' THEN 'CLIENT_MASTER_CHANGE_REQUEST'
  ELSE 'SYSTEM_MAIL_FAILED' END)::notification_kind`;

/** Werte des verborgenen Vorgangs, sofern der Parameter nach einem fragt. */
function vorgangswert(name: string, typ: string): string | null {
  const passend = PASSEND[name.replace(/^p_/, '')];
  if (passend && /^uuid/.test(typ))
    return typ === 'uuid' ? `${zeileVon(passend)}::uuid` : `ARRAY[${zeileVon(passend)}]::uuid[]`;
  if (passend && typ === 'text') return zeileVon(passend);
  if (name === 'p_storage_key') return text(speicherort('vertraulich', 'document_version', 'gobd'));
  if (name === 'p_storage_bucket' || name === 'p_bucket') return text('gobd');
  return typ === 'mail_outbox_status' ? `'FAILED'::mail_outbox_status` : null;
}

/** Werte der übrigen Parameter: So weit wie möglich gültig, damit die Funktion bis zur Zeile kommt. */
function fuellwert(name: string, typ: string, { kanzlei, person, mandant }: Uebrige): string {
  if (/tenant|^tid$/.test(name)) return `${text(kanzlei)}::${typ}`;
  const vorgang = vorgangswert(name, typ);
  if (vorgang) return vorgang;
  if (/staff|viewer|^sid$|actor/.test(name) && /^uuid/.test(typ))
    return typ === 'uuid' ? `nullif(${text(person)}, '')::uuid` : `ARRAY[${text(LEITUNG)}]::uuid[]`;
  if (/client|^cid$/.test(name) && typ === 'uuid' && mandant) return `${text(mandant)}::uuid`;
  if (/resource_type/.test(name)) return typ.endsWith('[]') ? 'ARRAY[$2]' : '$2';
  if (typ.endsWith('[]')) return `'{}'::${typ}`;
  if (/href/.test(name)) return `'/staff/probe'`;
  if (typ.startsWith('timestamp')) return `now()::${typ}`;
  if (typ.endsWith('notification_kind')) return MELDUNG;
  return JE_TYP[typ] ?? `NULL::${typ}`;
}

/** Je Parameter, der eine Kennung aufnimmt, ein Aufruf. Text zählt, wenn er so heißt. */
const stellen = (
  { name, namen, typen }: { name: string; namen: string[]; typen: string[] },
  uebrige: Uebrige,
): Stelle[] =>
  typen.flatMap((typ, i) => {
    const parameter = namen[i] ?? `$${i + 1}`;
    const kennung =
      (/^uuid(\[\])?$/.test(typ) && !/tenant|^tid$/.test(parameter)) ||
      (/^text(\[\])?$/.test(typ) && /(_ids?|^did)$/.test(parameter));
    if (!kennung) return [];
    const gesucht = typ.endsWith('[]') ? `ARRAY[$1]::${typ}` : `$1::${typ}`;
    const werte = typen.map((t, j) => (i === j ? gesucht : fuellwert(namen[j] ?? '', t, uebrige)));
    return [{ name, parameter, aufruf: `app.${name}(${werte.join(', ')})` }];
  });

/** Was die Person auf den Aufruf mit einer Kennung zu sehen bekommt, ohne die Kennung selbst. */
const ORAKEL = `
  CREATE FUNCTION pg_temp.auskunft(aufruf text, id uuid, tabelle text, kontext text[], rolle text)
  RETURNS text LANGUAGE plpgsql AS $f$
  DECLARE antwort text; einzelheit text;
  BEGIN
    PERFORM set_config('app.current_tenant_id', kontext[1], true),
            set_config('app.current_actor_id', kontext[2], true),
            set_config('app.current_actor_type', kontext[3], true),
            set_config('app.portal_session', CASE kontext[3] WHEN 'CLIENT_CONTACT'
              THEN ${probesitzungSql('kontext[2]')} ELSE '' END, true),
            set_config('session_authorization', rolle, true);
    EXECUTE 'SELECT coalesce(string_agg(x::text, chr(10) ORDER BY x::text), ''nichts'') FROM '
      || aufruf || ' x WHERE $1 IS NOT NULL AND $2 IS NOT NULL' INTO antwort USING id, tabelle;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = coalesce(antwort, 'NULL');
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN RETURN replace(SQLERRM, id::text, '…');
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS einzelheit = PG_EXCEPTION_DETAIL;
      RETURN replace(concat_ws(' ', SQLSTATE, SQLERRM, einzelheit), id::text, '…');
  END $f$;
  CREATE FUNCTION pg_temp.sichtbar(id uuid, tabelle text, kontext text[], rolle text)
  RETURNS boolean LANGUAGE sql AS $f$
    SELECT pg_temp.auskunft(format('(SELECT 1 FROM public.%I WHERE id = $1)', tabelle),
                            id, tabelle, kontext, rolle) = '(1)' $f$`;

async function orakel(
  { vorher, tabellen: nur }: { vorher: string[]; tabellen?: string[] },
  rolle: Rolle,
  personen: Record<string, readonly string[]>,
) {
  return angriff(
    [ANDERE_LEITUNG, ...vorher],
    async ({ tx, sql, tabellen }) => {
      for (const befehl of ORAKEL.split(/;\n(?=\s*CREATE)/)) await sql(befehl);
      const funktionen = await tx.$queryRawUnsafe<
        Array<{ name: string; namen: string[]; typen: string[] }>
      >(FUNKTIONEN(rolle));
      const ziele = [...tabellen]
        .filter(
          ([tabelle, s]) =>
            s.some((c) => c.spalte === 'id' && c.typ === 'uuid') &&
            (nur?.includes(tabelle) ?? true),
        )
        .map(([tabelle]) => `(${text(tabelle)}, ${zeileVon(tabelle)}::uuid)`);
      const verraten: Record<string, string[]> = {};
      const beispiele: string[] = [];
      let aufrufe = 0;
      for (const [person, kontext] of Object.entries(personen)) {
        const feld = `ARRAY[${kontext.map(text).join(', ')}], ${text(rolle)}`;
        const fragen = funktionen
          .flatMap((f) =>
            [
              { person: kontext[1]!, mandant: null },
              // Eine fremde Person im Parameter darf niemandem deren Sicht leihen.
              { person: LEITUNG, mandant: uuid('vertraulich', 'client') },
            ].flatMap((uebrige) =>
              stellen(f, { kanzlei: kontext[0] || KONTEXT.leitung[0], ...uebrige }),
            ),
          )
          .filter((s, i, alle) => alle.findIndex((t) => t.aufruf === s.aufruf) === i)
          .map((s) => `(${[s.name, s.parameter, s.aufruf].map(text).join(', ')})`);
        const funde = await tx.$queryRawUnsafe<
          Array<{ stelle: string; da: string; leer: string; anzahl: number }>
        >(`
          WITH ziel AS MATERIALIZED (
            SELECT z.* FROM (VALUES ${ziele.join(', ')}) z(tabelle, id)
             WHERE pg_temp.sichtbar(z.id, z.tabelle, ${feld}) IS NOT TRUE),
          frage AS MATERIALIZED (
            SELECT f.*, CASE WHEN f.aufruf LIKE '%$2%' THEN z.tabelle END AS art, z.tabelle, z.id
              FROM (VALUES ${fragen.join(', ')}) f(name, parameter, aufruf), ziel z),
          unbekannt AS MATERIALIZED (
            SELECT aufruf, art, pg_temp.auskunft(aufruf, ${text(uuid('unbekannt', 'zeile'))}::uuid,
                     coalesce(art, ''), ${feld}) AS leer
              FROM (SELECT DISTINCT aufruf, art FROM frage) je),
          antwort AS MATERIALIZED (
            SELECT name || '.' || parameter || ' > ' || tabelle AS stelle,
                   pg_temp.auskunft(f.aufruf, f.id, f.tabelle, ${feld}) AS da, u.leer
              FROM frage f JOIN unbekannt u ON u.aufruf = f.aufruf
               AND u.art IS NOT DISTINCT FROM f.art)
          SELECT stelle, da, leer, (SELECT count(*)::int FROM antwort) AS anzahl
            FROM antwort ORDER BY da = leer, stelle LIMIT 400`);
        aufrufe += funde[0]?.anzahl ?? 0;
        for (const { stelle, da, leer } of funde.filter((f) => f.da !== f.leer)) {
          (verraten[stelle] ??= []).push(person);
          beispiele.push(`${person} ${stelle}: ${leer.slice(0, 90)} => ${da.slice(0, 120)}`);
        }
      }
      return { verraten, beispiele, aufrufe };
    },
    { timeout: 580_000 },
  );
}

const unerwartet = (verraten: Record<string, string[]>) =>
  Object.fromEntries(
    Object.entries(verraten).filter(
      ([stelle, personen]) => !personen.every((p) => BEKANNT[stelle]?.personen.includes(p)),
    ),
  );

describe('mehrere Parameter zugleich', () => {
  describe.each(Object.entries(LAGEN))('%s', (_, lage) => {
    it.each<[string, Rolle, Record<string, readonly string[]>]>([
      ['Personal', APP, PERSONAL],
      ['Kontakte und leerer Kontext', APP, KONTAKTE],
      ['Portalrolle', PORTALROLLE, KONTAKTE],
    ])(
      '%s',
      async (_wer, rolle, personen) => {
        const { verraten, beispiele, aufrufe } = await orakel(lage, rolle, personen);
        expect(unerwartet(verraten), beispiele.join('\n')).toEqual({});
        expect(aufrufe).toBeGreaterThan(100);
      },
      600_000,
    );
  });
});
