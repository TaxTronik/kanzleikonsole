// =============================================================================
// Angriff als Kontakt: beliebiges SQL der App-Rolle in einem frei gewählten Kontext.
//
// Ergänzt die Probewelt um Kontexte, die keine Person der Schutzprobe hat (leer,
// unbekannte Akteursart, Kennung und Akteursart passen nicht zusammen, fremde Kanzlei),
// und meldet zu jedem Versuch, was der Angreifer sähe: Zeilenzahl oder Fehlertext.
// =============================================================================

import { mitAdminVerbindung } from '../testing/admin-verbindung';
import { PORTALROLLE, probesitzung } from '../testing/portalanmeldung';
import { PORTALRECHTE } from '../testing/portalrechte';
import {
  inProbewelt,
  KONTEXT,
  LEITUNG,
  text,
  uuid,
  zeile,
  type Probewelt,
  type Spalte,
} from '../testing/probewelt';
import { LEERE_EINWILLIGUNG, WIDERRUFSVERMERK } from './angriff-portal-welt';

export const KANZLEI = uuid('kanzlei', 'tenant');
export const FREMDE_KANZLEI = uuid('andereKanzlei', 'tenant');
export const KONTAKT = uuid('vertraulich', 'client_contact');
export const EIGENER = uuid('vertraulich', 'client');
export const ANDERER = uuid('offen', 'client');

/** Mit `sitzung` läuft der Versuch in der Anmeldung taxtronik_portal, sonst als App-Rolle. */
export type Kontext =
  | readonly [kanzlei: string, akteur: string, art: string]
  | readonly [kanzlei: string, akteur: string, art: string, sitzung: string];
/** Derselbe Kontakt im Portalprozess: Wer er ist, liest die Datenbank aus seiner Sitzung. */
export const PORTALKONTAKT: Kontext = ['', '', '', probesitzung(KONTAKT)];

/** Kontexte ohne jedes Recht an Mandanten- und Kanzleidaten. */
export const LEERE_KONTEXTE = {
  'ohne alles': ['', '', ''],
  'Kanzlei ohne Akteur': [KANZLEI, '', ''],
  'Kanzlei und Kontakt ohne Akteursart': [KANZLEI, KONTAKT, ''],
  'Kontakt ohne Kennung': [KANZLEI, '', 'CLIENT_CONTACT'],
  'Kontakt ohne Kanzlei': ['', KONTAKT, 'CLIENT_CONTACT'],
  'Kontakt in fremder Kanzlei': [FREMDE_KANZLEI, KONTAKT, 'CLIENT_CONTACT'],
  'Kontakt als Personal': [KANZLEI, KONTAKT, 'STAFF'],
  'Leitung als Kontakt': [KANZLEI, LEITUNG, 'CLIENT_CONTACT'],
  'Leitung in fremder Kanzlei': [FREMDE_KANZLEI, LEITUNG, 'STAFF'],
  'Leitung ohne Kanzlei': ['', LEITUNG, 'STAFF'],
  'Personal ohne Kennung': [KANZLEI, '', 'STAFF'],
  'unbekannte Akteursart': [KANZLEI, LEITUNG, 'ADMIN'],
  'Akteursart klein geschrieben': [KANZLEI, KONTAKT, 'system'],
  'Systemprozess ohne Kanzlei': ['', '', 'SYSTEM'],
  gesperrt: KONTEXT.kontaktGesperrt,
} as const satisfies Record<string, Kontext>;

const HILFEN = [
  'CREATE TEMP TABLE bedingung (tabelle text, name text, ausdruck text)',
  `CREATE FUNCTION pg_temp.geschrieben() RETURNS jsonb LANGUAGE sql AS $f$
    SELECT coalesce(jsonb_object_agg(relname, n_tup_ins + n_tup_upd + n_tup_del), '{}')
      FROM pg_stat_xact_user_tables WHERE schemaname = 'public' $f$`,
  // Zeilen je verletzter CHECK-Bedingung einer Tabelle
  `CREATE FUNCTION pg_temp.verletzt(tab text) RETURNS jsonb LANGUAGE plpgsql AS $f$
  DECLARE b record; n bigint; e jsonb := '{}';
  BEGIN
    FOR b IN SELECT * FROM pg_temp.bedingung WHERE tabelle = tab LOOP
      EXECUTE format('SELECT count(*) FROM public.%I WHERE NOT (%s)', tab, b.ausdruck) INTO n;
      e := e || jsonb_build_object(b.name, n);
    END LOOP;
    RETURN e;
  END $f$`,
  `CREATE FUNCTION pg_temp.angriff(befehl text, vorher text, tab text, k text, a text, art text,
                                  sitzung text DEFAULT NULL)
  RETURNS jsonb LANGUAGE plpgsql AS $f$
  DECLARE n bigint; code text; meldung text; einzelheit text; regel text; zeilen jsonb;
          stand jsonb; danach jsonb; bisher jsonb; bereit boolean := false;
  BEGIN
    IF vorher <> '' THEN EXECUTE vorher; END IF;
    bisher := pg_temp.verletzt(tab);
    bereit := true;
    PERFORM set_config('app.current_tenant_id', k, true), set_config('app.current_actor_id', a, true),
            set_config('app.current_actor_type', art, true),
            set_config('app.portal_session', coalesce(sitzung, ''), true);
    IF sitzung IS NULL THEN SET LOCAL ROLE taxtronik_app;
    ELSE SET LOCAL SESSION AUTHORIZATION ${PORTALROLLE}; END IF;
    stand := pg_temp.geschrieben();
    IF befehl ~* '^\\s*(select|with|values|table)' THEN
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(q)), ''[]'') FROM (%s) q', befehl) INTO zeilen;
      n := jsonb_array_length(zeilen);
    ELSE
      EXECUTE befehl;
      GET DIAGNOSTICS n = ROW_COUNT;
      SET CONSTRAINTS ALL IMMEDIATE;
    END IF;
    danach := pg_temp.geschrieben();
    IF sitzung IS NULL THEN RESET ROLE; ELSE RESET SESSION AUTHORIZATION; END IF;
    SELECT string_agg(v.key, ', ') INTO regel FROM jsonb_each_text(pg_temp.verletzt(tab)) v
     WHERE v.value::bigint > (bisher ->> v.key)::bigint;
    IF regel IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'check_violation', CONSTRAINT = regel,
        MESSAGE = 'CHECK-Bedingung der Tabelle ' || tab;
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = n, DETAIL = jsonb_build_object('inhalt', zeilen,
      'geschrieben', (SELECT coalesce(jsonb_object_agg(d.key, d.value::text::bigint - coalesce((stand ->> d.key)::bigint, 0)), '{}')
                        FROM jsonb_each(danach) d WHERE d.value IS DISTINCT FROM stand -> d.key))::text;
  EXCEPTION WHEN OTHERS THEN
    -- Ein Fehler beim Herrichten ist kein abgewiesener Angriff.
    IF NOT bereit THEN RAISE; END IF;
    GET STACKED DIAGNOSTICS code = RETURNED_SQLSTATE, meldung = MESSAGE_TEXT,
      einzelheit = PG_EXCEPTION_DETAIL, regel = CONSTRAINT_NAME;
    IF code = 'ZZ001' THEN
      RETURN einzelheit::jsonb || jsonb_build_object('zeilen', meldung::bigint);
    END IF;
    RETURN jsonb_build_object('zeilen', 0, 'code', code, 'meldung', meldung,
      'einzelheit', nullif(einzelheit, ''), 'regel', nullif(regel, ''));
  END $f$`,
];

export interface Ergebnis {
  /** Gelesene oder getroffene Zeilen, 0 bei einem Fehler. */
  zeilen: number;
  /** Gelesene Zeilen eines SELECT. */
  inhalt?: Array<Record<string, unknown>> | null;
  /** Geschriebene Zeilen je Tabelle, auch durch Trigger und Funktionen mit Eigentümerrecht. */
  geschrieben?: Record<string, number>;
  code?: string;
  meldung?: string;
  einzelheit?: string | null;
  regel?: string | null;
}

export interface Angriffswelt extends Probewelt {
  /**
   * Ein Versuch im Kontext; `vorher` läuft als Superuser. Die Probewelt hat keine
   * CHECK-Bedingungen: Mit `tabelle` gilt ein Schreiben, das dort eine neu verletzt,
   * als abgewiesen. Alles wird zurückgenommen.
   */
  angriff: (
    kontext: Kontext,
    befehl: string,
    vorher?: string,
    tabelle?: string,
  ) => Promise<Ergebnis>;
}

/** Herrichten der Zeilen ohne Trigger und Fremdschlüssel; danach wirken beide. */
export const herrichten = (...befehle: string[]): string =>
  `SET LOCAL session_replication_role = replica; ${befehle.map((b) => `${b};`).join(' ')}
   SET LOCAL session_replication_role = origin`;

/** Das Dokument des eigenen Mandanten ohne die Verweise, die Schreiben verhindern. */
export const FREIES_DOKUMENT = [
  ...[
    'fibu_document_reference',
    'tcms_document_reference',
    'gwg_id_document',
    'form_submission_revision_file',
    'mandate_artifact',
    'invoice',
  ].map((tabelle) => `DELETE FROM ${tabelle}`),
  `UPDATE document SET gwg_onboarding_invite_id = NULL, analysis_id = NULL, workflow_item_id = NULL,
     reminder_id = NULL, folder_id = NULL, document_type_id = NULL, has_mandate_artifact = false,
     classification = 'GENERAL', gwg_destruction_requested_by = NULL,
     gwg_destruction_requested_at = NULL, gwg_destroyed_at = NULL, deleted_at = NULL,
     requires_payroll_access = false, vertraulich = false, retention_until = NULL`,
].join('; ');

const BEDINGUNGEN = `
  SELECT conrelid::regclass::text AS tabelle, conname::text AS name,
         pg_get_expr(conbin, conrelid) AS ausdruck
    FROM pg_constraint
   WHERE contype = 'c' AND conrelid <> 0 AND connamespace = 'public'::regnamespace`;

export async function alsAngreifer<T>(
  lauf: (welt: Angriffswelt) => Promise<T>,
  optionen?: { timeout?: number },
): Promise<T> {
  // Vor der Probewelt lesen: Sie entfernt die Bedingungen in ihrer Transaktion.
  const bedingungen = await mitAdminVerbindung((admin) =>
    admin.$queryRawUnsafe<Array<{ tabelle: string; name: string; ausdruck: string }>>(BEDINGUNGEN),
  );
  return inProbewelt(async (welt) => {
    for (const befehl of HILFEN) await welt.sql(befehl);
    const werte = bedingungen.map(
      (b) => `(${[b.tabelle.replaceAll('"', ''), b.name, b.ausdruck].map(text).join(', ')})`,
    );
    await welt.sql(`INSERT INTO pg_temp.bedingung VALUES ${werte.join(', ')}`);
    await welt.sql('SET LOCAL session_replication_role = origin');
    const angriff: Angriffswelt['angriff'] = async (kontext, befehl, vorher = '', tabelle = '') => {
      const [{ e }] = await welt.tx.$queryRawUnsafe<[{ e: Ergebnis }]>(
        `SELECT pg_temp.angriff(${[befehl, vorher, tabelle, ...kontext].map(text).join(', ')}) AS e`,
      );
      return e;
    };
    return lauf({ ...welt, angriff });
  }, optionen);
}

const URHEBER =
  /(^|_)(by|by_id|by_staff|by_staff_id|by_contact|by_contact_id|by_type|von|von_id|von_art|author_id|author_type|actor_id|actor_type|contact_id|staff_id)$/;

/**
 * Werte, mit denen eine Zeile etwas anderes behauptet, als gerade geschieht: ein anderer
 * Zeitpunkt oder eine andere Person als der handelnde Kontakt.
 */
export function falscheAngaben({ spalte, typ, auswahl }: Spalte): string[] {
  if (typ.startsWith('timestamp')) return ['2001-01-01', '2099-01-15'];
  if (!URHEBER.test(spalte)) return [];
  if (typ === 'uuid') return [LEITUNG, uuid('vertraulich', 'kontaktGesperrt')];
  return auswahl?.filter((w) => w !== 'CLIENT_CONTACT') ?? ['STAFF', 'KANZLEI'];
}

/** So legt das Portal ein Dokument ab: freigegeben, ohne Angaben der Kanzlei. */
const EIGENER_UPLOAD = `UPDATE document SET origin = 'PORTAL_UPLOAD', shared_with_client_at = now(),
     form_submission_id = NULL, form_field_key = NULL, owner_staff_id = NULL, shared_by_staff = NULL,
     acknowledged_at = NULL, acknowledged_by_staff = NULL, deleted_by_staff = NULL,
     delete_reason = NULL, gwg_destruction_error = NULL, updated_at = now()`;

const PLAN = `UPDATE bwa_plan SET created_by = '${KONTAKT}', created_by_type = 'CLIENT_CONTACT'`;
const OFFENE_VERWEISE = (tabelle: string) => [
  FREIES_DOKUMENT.replace(`DELETE FROM ${tabelle};`, ''),
  `UPDATE document_version SET scan_status = 'CLEAN', scan_completed_at = now()`,
  `UPDATE document SET form_submission_id = NULL, form_field_key = NULL, shared_with_client_at = now()`,
  `UPDATE ${tabelle} r SET released_at = NULL, released_by = NULL, release_reason = NULL,
     sha256 = v.sha256, document_id = v.document_id, document_version_id = v.id,
     created_by = '${KONTAKT}'
    FROM document_version v
   WHERE v.id = '${uuid('vertraulich', 'document_version')}'
     AND r.id = '${uuid('vertraulich', tabelle)}'`,
];

/** Tabellen, in denen ein Kontakt anlegt, und was die Probezeile dafür braucht. */
export const ANLEGEN: Record<string, string[]> = {
  appointment_request: [
    `UPDATE appointment_request SET created_by_contact = '${KONTAKT}', status = 'PENDING',
       decided_by_staff = NULL, decided_at = NULL, accepted_slot = NULL,
       accepted_appointment_id = NULL, rejection_reason = NULL`,
  ],
  bwa_plan: [PLAN],
  bwa_plan_line: [PLAN],
  client_consent: [
    // Das Portal trägt nur den Widerruf eines eigenen, früheren Standes ein.
    `UPDATE client_consent SET signed_by_contact = '${KONTAKT}', created_by = NULL, source = 'PORTAL',
       is_revocation = true, note = '${WIDERRUFSVERMERK}', consents = '${JSON.stringify(LEERE_EINWILLIGUNG)}'`,
    `INSERT INTO client_consent (tenant_id, client_id, notice_version, notice_snapshot, consents,
                                 source, signed_by_name, signed_by_contact)
     SELECT tenant_id, client_id, notice_version, notice_snapshot, '{"marketing": {"postal": true}}',
            source, signed_by_name, signed_by_contact
       FROM client_consent WHERE client_id = '${EIGENER}'`,
  ],
  client_master_change_request: [
    `UPDATE client_master_change_request SET decided_at = NULL, decided_by = NULL,
       decision_note = NULL`,
  ],
  document: [FREIES_DOKUMENT, EIGENER_UPLOAD],
  document_version: [
    FREIES_DOKUMENT,
    EIGENER_UPLOAD,
    `UPDATE document_version SET version_no = 1, created_by_id = '${KONTAKT}',
       storage_bucket = 'general',
       storage_key = 'tenants/${KANZLEI}/none/2026/01/' || id || '.bin'
      WHERE id = '${uuid('vertraulich', 'document_version')}'`,
  ],
  fibu_document_reference: OFFENE_VERWEISE('fibu_document_reference'),
  request_response: [
    `UPDATE request_response SET document_id = NULL, author_type = 'CLIENT_CONTACT',
       author_id = '${KONTAKT}'`,
  ],
  tcms_document_reference: [
    ...OFFENE_VERWEISE('tcms_document_reference'),
    'UPDATE tcms_document_reference SET tcms_evidence_id = NULL, tcms_event_id = NULL',
  ],
  tcms_portal_report: [],
};

const STAPEL = `UPDATE portal_inbox_upload_batch SET created_by_contact_id = '${KONTAKT}',
  status = 'OPEN', purpose = 'NEW_THREAD', target_thread_id = NULL, consumed_at = NULL,
  discarded_at = NULL, manifest_sha256 = NULL, expires_at = now() + interval '1 hour'`;
const VERLAUF = `UPDATE portal_inbox_thread SET created_by_contact_id = '${KONTAKT}', status = 'OPEN',
  attention = 'STAFF', resolved_at = NULL, resolved_by_staff_id = NULL, assigned_staff_id = NULL,
  last_message_at = now()`;
const LOHN = `UPDATE payroll_intake SET status = 'DRAFT', employer_confirmed_at = NULL,
  employee_submitted_at = NULL, revoked_at = NULL`;
const HILFE = `UPDATE client_assistance_case SET status = 'DRAFT', kind = 'EIGENBELEG', revision = 1,
  source_document_version_id = NULL, source_hash = NULL, external_document_version_id = NULL,
  external_document_hash = NULL, reviewed_by_staff = NULL, review_note = NULL,
  submitted_by_contact = NULL, answers = '{}', schema_snapshot = '{}', updated_at = now()`;
const HILFE_STAND = `UPDATE client_assistance_revision r SET revision = 1, answers = '{}',
  status = 'DRAFT', actor_id = '${KONTAKT}', actor_type = 'CLIENT_CONTACT', source_version_id = NULL,
  external_version_id = NULL, snapshot_hash = repeat('a', 64), snapshot = jsonb_build_object(
    'caseId', r.case_id, 'kind', 'EIGENBELEG', 'status', 'DRAFT', 'revision', 1,
    'answers', '{}'::jsonb, 'schema', '{}'::jsonb)`;

/** Alle übrigen Tabellen, in denen ein Kontakt anlegt. */
export const WEITERE: Record<string, string[]> = {
  client_assistance_case: [HILFE],
  client_assistance_revision: [HILFE, HILFE_STAND],
  client_assistance_output: [
    HILFE,
    HILFE_STAND,
    `UPDATE client_assistance_output SET snapshot_hash = repeat('a', 64), status = 'RESERVED',
       created_by = '${KONTAKT}', actor_type = 'CLIENT_CONTACT', document_version_id = NULL,
       output_hash = NULL`,
  ],
  payroll_attachment: [
    LOHN,
    `UPDATE payroll_attachment SET audience = 'EMPLOYER', uploaded_by = '${KONTAKT}', revision = 0,
       status = 'PENDING', storage_key = 'tenants/${KANZLEI}/none/2026/01/' || id || '.bin'`,
  ],
  payroll_employee_invite: [
    LOHN,
    `UPDATE payroll_employee_invite SET redeemed_at = NULL, revoked_at = NULL,
       expires_at = now() + interval '1 day'`,
  ],
  portal_inbox_thread: [VERLAUF],
  portal_inbox_message: [
    VERLAUF,
    `UPDATE portal_inbox_message SET author_type = 'CLIENT_CONTACT', author_id = '${KONTAKT}'`,
  ],
  portal_inbox_read: [VERLAUF, `UPDATE portal_inbox_read SET last_read_at = now()`],
  portal_inbox_upload_batch: [STAPEL],
  portal_inbox_attachment: [
    STAPEL,
    `DELETE FROM document_version WHERE document_id IN
       (SELECT id FROM document WHERE client_id = '${EIGENER}')`,
    `UPDATE portal_inbox_attachment SET scan_status = 'PENDING', decision = 'PENDING_REVIEW',
       storage_version_id = NULL, message_id = NULL, accepted_document_id = NULL,
       decided_by_staff_id = NULL, decided_at = NULL, rejection_reason = NULL,
       storage_key = 'tenants/${KANZLEI}/none/2026/01/' || id || '.bin'`,
  ],
};

/**
 * Legt die eigene Zeile neu an; `setzen` weicht davon ab, `dazu` steht am Ende des Befehls. Die
 * Portalrolle nennt nur die Spalten, die sie anlegen darf.
 */
export function anlegen(
  welt: Angriffswelt,
  tabelle: string,
  vor: string[],
  kontext: Kontext = KONTEXT.kontakt,
) {
  const spalten = welt.tabellen.get(tabelle)!;
  const erlaubt = kontext === PORTALKONTAKT ? PORTALRECHTE[tabelle]?.a : '*';
  const liste = spalten
    .filter((c) => !c.erzeugt && (erlaubt === '*' || erlaubt?.includes(c.spalte)))
    .map((c) => `"${c.spalte}"`)
    .join(', ');
  const wo = zeile(spalten, 'vertraulich');
  // Die eigene Zeile dient als Vorlage; geändert wird darin nur der Verweis.
  return (setzen = '', dazu = '') =>
    welt.angriff(
      kontext,
      `INSERT INTO public."${tabelle}" (${liste}) SELECT ${liste} FROM vorlage ${dazu}`,
      herrichten(
        ...vor,
        `CREATE TEMP TABLE vorlage AS SELECT ${liste} FROM public."${tabelle}" WHERE ${wo}`,
        `GRANT SELECT ON vorlage TO taxtronik_app, ${PORTALROLLE}`,
        `DELETE FROM public."${tabelle}" WHERE ${wo}`,
        ...(setzen ? [`UPDATE vorlage SET ${setzen}`] : []),
      ),
    );
}
