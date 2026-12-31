// =============================================================================
// Register: Was geschieht mit jeder Spalte, die Angaben zu einem Mandanten oder
// Kontakt aufnehmen kann, wenn das Mandat nach Fristablauf anonymisiert wird?
// Fachkatalog: DSGVO-MANDATE-ANONYMIZATION-001
//
// client-data-register-db.test.ts leitet alle Tabellen mit (auch mittelbarem)
// Mandanten- oder Kontaktbezug aus dem Datenbankschema ab und schlägt fehl, wenn
//   - eine Tabelle mit Text-, JSON- oder Netzwerkspalten hier fehlt,
//   - eine Spalte einer anonymisierten oder wegen ihres Inhalts ausgenommenen
//     Tabelle keine Entscheidung hat oder
//   - ein Eintrag keine Entsprechung im Schema mehr hat.
// Neue Freitextspalten brauchen dort eine Entscheidung, bevor CI grün wird. Ist
// eine Tabelle als Ganzes ausgenommen, gilt ihr Grund auch für neue Spalten.
// anonymisierung-db.test.ts belegt für jede Spalte unter `redacted` und jede
// Tabelle unter `deleted`, dass ein eingetragener Name danach verschwunden ist.
//
// Dieselben Gruppen beschreibt das DSGVO-Konzept, Abschnitt 4.3.
// =============================================================================

/** Zeilen bleiben; `redacted` wird ersetzt oder geleert, `neutral` bleibt stehen. */
interface RedactedTable {
  handling: 'redacted';
  redacted: readonly string[];
  /** Kennungen, Status, Vorlagen- und Katalogwerte ohne eigene Angaben zur Person. */
  neutral?: readonly string[];
}

/** Zeilen werden gelöscht. */
interface DeletedTable {
  handling: 'deleted';
}

/** Bewusst unverändert; der Grund gilt für alle Spalten der Tabelle. */
interface ExemptTable {
  handling: 'exempt';
  reason: Exclude<ExemptionReason, ContentReason>;
}

/** Bewusst unverändert, weil genau diese Spalten keine Angaben zum Mandanten aufnehmen. */
interface ExemptByContentTable {
  handling: 'exempt';
  reason: ContentReason;
  columns: readonly string[];
}

export type ClientDataHandling = RedactedTable | DeletedTable | ExemptTable | ExemptByContentTable;

export const EXEMPTION_REASONS = {
  STATUTORY_RECORDS:
    'Dokumente, Rechnungen, Steuer-, BWA-, ELSTER- und Zeitdaten haben eigene Aufbewahrungsfristen; ein automatischer Löschlauf nach deren Ablauf fehlt noch.',
  GWG_DESTRUCTION:
    'GwG-Aufzeichnungen vernichtet vorher die GwG-Queue; ohne deren Abschluss ist die Anonymisierung gesperrt.',
  WORKER_RETENTION:
    'Der Worker löscht diese Zeilen nach einer kürzeren eigenen Frist (DSGVO-Konzept 2.2).',
  FIXED_EVIDENCE:
    'Feste Nachweisfassung ohne festgelegte Löschfrist; über Nachweis und zugehörigen Vorgang entscheidet ein geprüfter Fachfallprozess gemeinsam.',
  INBOUND_MAIL:
    'Zugeordnete Anlagen folgen der Frist des übernommenen Dokuments; für importierte E-Mails ist noch keine Löschfrist festgelegt.',
  STAFF_DATA: 'Angaben zu Mitarbeitenden oder zur Kanzlei, nicht zum Mandanten.',
  TECHNICAL: 'Nur Kennungen, Prüfsummen, Status oder technische Fehlertexte.',
  MODULE_RULES: 'Eigenes Fachmodul mit eigenem Zugriffsschutz und eigenen Aufbewahrungsregeln.',
} as const;
type ExemptionReason = keyof typeof EXEMPTION_REASONS;
/** Gründe, die eine Aussage über den Inhalt treffen und deshalb je Spalte gelten. */
type ContentReason = 'STAFF_DATA' | 'TECHNICAL';

const exempt = (reason: ExemptTable['reason']): ExemptTable => ({ handling: 'exempt', reason });
const exemptColumns = (
  reason: ContentReason,
  columns: readonly string[],
): ExemptByContentTable => ({ handling: 'exempt', reason, columns });
const DELETED: DeletedTable = { handling: 'deleted' };

export const CLIENT_DATA_REGISTER: Readonly<Record<string, ClientDataHandling>> = {
  // --- Stammdaten und Kontakte ---------------------------------------------
  client: {
    handling: 'redacted',
    redacted: [
      'name',
      'datev_no',
      'street',
      'postal_code',
      'city',
      'country_iso',
      'vat_id',
      'invoice_email',
      'addison_no',
      'internal_notes',
      'steuernummer',
    ],
  },
  client_contact: {
    handling: 'redacted',
    redacted: ['email', 'full_name', 'phone', 'role'],
    neutral: [
      'accessible_display_font_size',
      'accessible_display_spacing',
      'accessible_display_contrast',
      'ical_token_hash',
    ],
  },
  client_tax_registration: {
    handling: 'redacted',
    redacted: ['label', 'state_code', 'number_elster', 'tax_office_name', 'tax_office_code'],
  },
  client_custom_field_value: DELETED,
  client_master_change_request: DELETED,
  client_consent: {
    handling: 'redacted',
    // consents: Dritte und Spezialisten; Umfang der Einwilligung bleibt.
    redacted: ['signed_by_name', 'consents', 'note'],
    neutral: ['notice_snapshot', 'source'],
  },
  power_of_attorney: {
    handling: 'redacted',
    redacted: [
      'signer_email',
      'signer_name',
      'subject',
      'scope',
      'signing_token_hash',
      'signing_otp_hash',
      'signed_by_ip',
      'signed_by_user_agent',
      'revoked_reason',
      'signed_content_sha256',
      'signing_content_snapshot',
      'signing_content_sha256',
    ],
  },

  // --- Organisation --------------------------------------------------------
  appointment: { handling: 'redacted', redacted: ['title', 'notes', 'location'] },
  appointment_request: DELETED,
  client_reminder: { handling: 'redacted', redacted: ['subject', 'notes'] },
  client_reminder_note: { handling: 'redacted', redacted: ['body'] },
  pending_binder: { handling: 'redacted', redacted: ['label', 'contents'] },
  client_handover: {
    handling: 'redacted',
    redacted: ['label', 'contents', 'notified_contact_email'],
  },

  // --- Formulare und Anforderungen -----------------------------------------
  form_submission: {
    handling: 'redacted',
    redacted: ['name', 'answers', 'review_notes'],
    neutral: ['schema_snapshot'],
  },
  form_submission_revision: {
    handling: 'redacted',
    redacted: ['answers'],
    neutral: ['schema_snapshot'],
  },
  form_submission_revision_file: exemptColumns('TECHNICAL', ['field_key', 'sha256']),
  // Nur nie abgeschlossene Anforderungen; abgeschlossene löscht der Worker.
  request: {
    handling: 'redacted',
    redacted: ['title', 'description'],
    neutral: ['wiki_article_ids'],
  },
  request_response: { handling: 'redacted', redacted: ['message'] },
  request_internal_comment: {
    handling: 'redacted',
    redacted: ['body'],
    neutral: ['author_name'],
  },

  // --- Workflows -----------------------------------------------------------
  workflow_instance: { handling: 'redacted', redacted: ['name', 'notes'] },
  workflow_instance_member: exemptColumns('STAFF_DATA', ['role']),
  workflow_item: {
    handling: 'redacted',
    redacted: ['title', 'description', 'notes', 'config'],
    neutral: ['n8n_event', 'wiki_article_ids'],
  },
  workflow_item_comment: { handling: 'redacted', redacted: ['body'], neutral: ['author_name'] },
  workflow_email_recipient: DELETED,
  workflow_n8n_dispatch: DELETED,

  // --- Subsumtion ----------------------------------------------------------
  risk_analysis: {
    handling: 'redacted',
    redacted: ['source_text', 'source_doc', 'title'],
    // Rohergebnis und Archivfassung im Object Store zitieren den Sachverhalt; beide
    // bleiben dort bis zum Ablauf ihrer Speichersperre (DSGVO-Konzept 4.3).
    neutral: [
      'text_hash',
      'katalog_version',
      'engine_version',
      'raw_result_bucket',
      'raw_result_key',
      'archive_bucket',
      'archive_key',
    ],
  },
  risk_marking: {
    handling: 'redacted',
    // begriff nur bei Markierungen der Kanzlei; sonst Katalogbegriff.
    redacted: ['matched_text', 'notiz', 'kontrolle', 'label', 'begriff'],
    neutral: ['begriff_id', 'norm_anker', 'norm_refs', 'normketten', 'engine_status', 'farbe'],
  },
  risk_research_request: {
    handling: 'redacted',
    redacted: ['title', 'prompt', 'anonymized_payload', 'mapping'],
  },
  risk_research_result: { handling: 'redacted', redacted: ['title', 'body', 'source'] },

  // --- GwG -----------------------------------------------------------------
  gwg_onboarding_invite: DELETED,
  gwg_onboarding_draft: DELETED,
  gwg_beneficial_owner: exempt('GWG_DESTRUCTION'),
  gwg_check: exempt('GWG_DESTRUCTION'),
  gwg_id_document: exempt('GWG_DESTRUCTION'),
  gwg_object_lock_extension: exemptColumns('TECHNICAL', ['last_error']),
  gwg_representative: exempt('GWG_DESTRUCTION'),
  gwg_structure_binding: exempt('GWG_DESTRUCTION'),

  // --- Eigene gesetzliche Fristen ------------------------------------------
  bwa_period: exempt('STATUTORY_RECORDS'),
  bwa_plan: exempt('STATUTORY_RECORDS'),
  bwa_plan_line: exempt('STATUTORY_RECORDS'),
  bwa_position: exempt('STATUTORY_RECORDS'),
  document: exempt('STATUTORY_RECORDS'),
  document_folder: exempt('STATUTORY_RECORDS'),
  document_version: exempt('STATUTORY_RECORDS'),
  elster_kontoabfrage: exempt('STATUTORY_RECORDS'),
  elster_uebermittlung: exempt('STATUTORY_RECORDS'),
  elster_uebermittlung_ereignis: exempt('STATUTORY_RECORDS'),
  invoice: exempt('STATUTORY_RECORDS'),
  invoice_position: exempt('STATUTORY_RECORDS'),
  tax_deadline: exempt('STATUTORY_RECORDS'),
  tax_filing: exempt('STATUTORY_RECORDS'),
  tax_notice: exempt('STATUTORY_RECORDS'),
  tax_schedule_config: exempt('STATUTORY_RECORDS'),
  time_entry: exempt('STATUTORY_RECORDS'),

  // --- Kürzere Fristen im Worker -------------------------------------------
  login_link_request: exempt('WORKER_RETENTION'),
  magic_link: exempt('WORKER_RETENTION'),
  mail_outbox: exempt('WORKER_RETENTION'),
  notification: exempt('WORKER_RETENTION'),
  phone_note: exempt('WORKER_RETENTION'),
  tax_deadline_notification_history: exempt('WORKER_RETENTION'),
  tcms_portal_report: exempt('WORKER_RETENTION'),

  // --- Feste Nachweisfassungen ---------------------------------------------
  client_assistance_case: exempt('FIXED_EVIDENCE'),
  client_assistance_output: exempt('FIXED_EVIDENCE'),
  client_assistance_revision: exempt('FIXED_EVIDENCE'),
  client_interaction: exempt('FIXED_EVIDENCE'),
  // Verweist auf das zuletzt erzeugte Auskunftspaket mit allen Angaben des Kontakts.
  dsgvo_export: exempt('FIXED_EVIDENCE'),
  // Rechenschaftsnachweis über Betroffenenanfragen; Name und E-Mail gehören zum Nachweis.
  dsgvo_request: exempt('FIXED_EVIDENCE'),
  mandate_artifact: exempt('FIXED_EVIDENCE'),
  mandate_artifact_source: exemptColumns('TECHNICAL', ['source_hash']),
  mandate_offboarding: exempt('FIXED_EVIDENCE'),
  mandate_structure_edge: exempt('FIXED_EVIDENCE'),
  mandate_structure_node: exempt('FIXED_EVIDENCE'),
  mandate_structure_version: exempt('FIXED_EVIDENCE'),
  payroll_attachment: exempt('FIXED_EVIDENCE'),
  payroll_employee_data: exempt('FIXED_EVIDENCE'),
  payroll_employee_invite: exempt('FIXED_EVIDENCE'),
  payroll_export: exempt('FIXED_EVIDENCE'),
  payroll_external_task: exempt('FIXED_EVIDENCE'),
  payroll_guest_session: exemptColumns('TECHNICAL', ['token_hash']),
  payroll_intake: exempt('FIXED_EVIDENCE'),
  payroll_revision: exempt('FIXED_EVIDENCE'),
  portal_inbox_attachment: exempt('FIXED_EVIDENCE'),
  portal_inbox_message: exempt('FIXED_EVIDENCE'),
  portal_inbox_thread: exempt('FIXED_EVIDENCE'),
  portal_inbox_upload_batch: exemptColumns('TECHNICAL', ['manifest_sha256']),
  portal_session: exemptColumns('TECHNICAL', ['secret_hash']),
  screening_review: exempt('FIXED_EVIDENCE'),
  screening_run: exempt('FIXED_EVIDENCE'),
  stbvv_quote: exempt('FIXED_EVIDENCE'),
  vdb_record: exempt('FIXED_EVIDENCE'),

  // --- Nur mittelbar verbunden ---------------------------------------------
  poa_signing_code: exemptColumns('TECHNICAL', [
    'token_hash',
    'attempt_hashes',
    'attempt_transactions',
  ]),
  absence: exemptColumns('STAFF_DATA', ['notes']),
  inbound_attachment: exempt('INBOUND_MAIL'),
  kb_attachment: exemptColumns('STAFF_DATA', ['display_name', 'mime_type']),
  tcms_document_reference: exempt('MODULE_RULES'),
};

/** Tabellenpräfixe ganzer Module, deren Tabellen nicht einzeln aufgeführt werden. */
export const EXEMPT_TABLE_PREFIXES: Readonly<Record<string, ExemptionReason>> = {
  fibu_: 'MODULE_RULES',
};

/**
 * Tabellen ohne Fremdschlüssel zum Mandanten, in deren Freitext oder Nutzdaten
 * trotzdem Angaben zu ihm stehen können. Das Schema verrät diesen Bezug nicht;
 * die Liste wird deshalb von Hand gepflegt und der Test prüft nur, dass die
 * Tabellen noch existieren.
 */
export const UNLINKED_CLIENT_DATA: Readonly<Record<string, string>> = {
  audit_log:
    'Unveränderliche Hash-Chain. before/after können Freitext und Namen aus der Zeit vor der Anonymisierung enthalten.',
  deadline_daily_review:
    'Unveränderlicher Tagesabschluss; die freie Eskalationsnotiz hat noch keine Löschfrist (DSGVO-Konzept 2.2).',
  inbound_message:
    'Importierte E-Mails sind keinem Mandanten fest zugeordnet; eine Löschfrist ist noch nicht festgelegt.',
  n8n_outbox: 'Der Worker löscht Ereignisse und Zustellungen nach 90 oder 180 Tagen.',
  staff_bookmark: 'Persönliche Lesezeichen von Mitarbeitenden; mit dem Konto gelöscht.',
  staff_note: 'Persönliche Notizen von Mitarbeitenden; mit dem Konto gelöscht.',
};
