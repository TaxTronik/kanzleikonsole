// =============================================================================
// Schutzklasse je Tabelle: Wer soll in der Datenbank was dürfen? (Befund B8)
// Fachkatalog: ACCESS-TENANT-RLS-001, ACCESS-CLIENT-MODE-001
//
// Rechte: r lesen, a anlegen, w ändern, d löschen, gemessen an der Zeile eines
// vertraulichen Mandanten (schutzprobe.ts). Je Tabelle steht
//   [Klasse, Rechte der Kanzlei, Rechte im Portal des eigenen Mandanten, Einzelne].
// Die Rechte der Kanzlei gelten für Leitung, zuständige Person und Systemprozess;
// weichen sie ab, stehen sie in dieser Reihenfolge mit / getrennt. Persönliche Zeilen
// der Probe gehören der zuständigen Person. „Einzelne“ nennt Personen, deren Ziel die
// Klasse nicht trifft; `fremd` hat alle Einzelrechte (staff_permission).
//
// Die Klasse bestimmt das Ziel für alle übrigen (schutzziel.ts):
//   MANDANT   nur Zuständige und Leitung; im Portal nur der eigene Mandant. Am nicht
//             vertraulichen Mandanten im Modus OPEN alle aktiven Mitarbeitenden
//   PERSON    nur die betroffene Person, dazu Leitung und Einzelne laut Angabe
//   LEITUNG   nur die Leitung und Systemprozesse laut Angabe
//   KANZLEI   alle Mitarbeitenden derselben Kanzlei
//   GLOBAL    alle Kanzleien, nur lesen
//   GESPERRT  kein Zugriff für die Anwendung, nur über die Owner-Rolle
//
// Die Portalrechte stammen aus dem Code und aus Zugriffen, die in DB-Tests und
// E2E-Lauf aufgezeichnet wurden. Wo eine Policy zusätzlich den Zustand der Zeile
// verlangt, steht nur, was die Probezeile zeigt (etwa portal_inbox_message: Die
// Nachricht der Kanzlei ist lesbar, anlegen darf der Kontakt nur eigene). Wo eine
// Zeile mit anderem Inhalt ein anderes Ziel hat, steht sie in SONDERZEILEN.
//
// ABWEICHUNGEN nennt, was die Datenbank darüber hinaus erlaubt und allein die Anwendung
// verhindert. Die Liste ist leer und soll es bleiben; eine neue Tabelle bekommt Policies.
// =============================================================================

import { feedUrl, LEITUNG, uuid } from './probewelt';
import type { Probezeile, Schutzbild } from './schutzprobe';

export type Schutzklasse = 'MANDANT' | 'PERSON' | 'LEITUNG' | 'KANZLEI' | 'GLOBAL' | 'GESPERRT';

export const SCHUTZKLASSEN: Record<
  string,
  readonly [klasse: Schutzklasse, kanzlei: string, portal?: string, einzelne?: Partial<Schutzbild>]
> = {
  _prisma_migrations: ['GESPERRT', ''],
  // Meldung nur für sich selbst; wer ABSENCE_DECIDE hat, liest alle
  // (absences/actions.ts:277-373, absences/page.tsx:125, ABSENCE-CALENDAR-001).
  absence: ['PERSON', 'r/rawd/', '', { fremd: 'r' }],
  appointment: ['MANDANT', 'rawd', 'r'],
  // Anlegen und zurückziehen darf der Kontakt nur in bestimmtem Zustand; die Probezeile hat ihn nicht.
  appointment_request: ['MANDANT', 'rawd', 'r'],
  // Lesen die Leitung und der Prüflauf (admin/audit/audit-page-data.ts:64), Anlegen der Owner.
  audit_anchor: ['LEITUNG', 'r//r'],
  audit_anchor_lease: ['GESPERRT', ''],
  // admin/archive/page.tsx:24; geschrieben vom Owner.
  audit_archive: ['LEITUNG', 'r//'],
  // Anhängen nur über app.audit_record; im Portal nur Eigenes lesen, siehe SONDERZEILEN.
  audit_log: ['KANZLEI', 'r'],
  // Nur Systemprozesse (worker/src/jobs/evidence-seal.ts:96).
  audit_seal: ['LEITUNG', '//ra'],
  // Kein Leser mit der App-Rolle außerhalb des Prüflaufs (evidence/src/verify-checkpoint.ts).
  audit_verify_checkpoint: ['LEITUNG', 'r//r'],
  // admin/page.tsx:107; geschrieben vom Owner (db/src/pg-tools.ts:365).
  backup_record: ['LEITUNG', 'r//'],
  bwa_period: ['MANDANT', 'rawd', 'r'],
  // Der Mandant führt eigene Planungen (portal/bwa/plan/actions.ts:57,85,110).
  // Kontakte löschen nirgends selbst, das Portal nutzt Funktionen (portalrechte.ts).
  bwa_plan: ['MANDANT', 'rawd', 'raw'],
  // Speichern löscht die Zeilen und legt sie neu an (server/bwa/plans.ts).
  bwa_plan_line: ['MANDANT', 'rawd', 'ra'],
  bwa_position: ['MANDANT', 'rawd', 'r'],
  client: ['MANDANT', 'raw', 'r'],
  client_assistance_case: ['MANDANT', 'raw/raw/r', 'raw'],
  // Ausgaben aus dem Portal schließt der Worker nach der Virenprüfung ab.
  client_assistance_output: ['MANDANT', 'raw/raw/r', 'raw'],
  client_assistance_revision: ['MANDANT', 'ra/ra/r', 'ra'],
  client_consent: ['MANDANT', 'rawd', 'ra'],
  client_contact: ['MANDANT', 'rawd', 'rw'],
  // Vorlagen, Kategorien und Listen der Kanzlei pflegt überall nur die Leitung (requireAdmin,
  // etwa admin/custom-fields/actions.ts:77, workflows/actions.ts:52, forms/actions.ts:70).
  client_custom_field_def: ['KANZLEI', 'rawd/r/r'],
  client_custom_field_value: ['MANDANT', 'rawd'],
  client_handover: ['MANDANT', 'rawd', 'r'],
  client_interaction: ['MANDANT', 'raw/raw/r', 'rw'],
  client_master_change_request: ['MANDANT', 'rawd', 'ra'],
  client_reminder: ['MANDANT', 'rawd'],
  client_reminder_assignee: ['MANDANT', 'rawd'],
  client_reminder_counter: ['GESPERRT', ''],
  client_reminder_note: ['MANDANT', 'rawd'],
  client_reminder_reference: ['MANDANT', 'ra'],
  // Vergabe nur mit requireAdmin (clients/[id]/edit/actions.ts:295-317); im Portal nie angezeigt.
  client_responsibility: ['MANDANT', 'rawd/r/rawd'],
  client_tax_registration: ['MANDANT', 'raw/raw/r', 'r'],
  deadline_daily_review: ['LEITUNG', 'r//r'],
  // Anlegen kann ein Kontakt nur eigene Uploads, siehe SONDERZEILEN.
  document: ['MANDANT', 'rawd', 'rw'],
  document_folder: ['MANDANT', 'rawd'],
  document_type: ['KANZLEI', 'rawd/r/r'],
  // Der Kontakt trägt seinen Upload als PENDING ein, das Ergebnis setzt der Worker.
  document_version: ['MANDANT', 'raw', 'ra'],
  // admin/dsgvo/actions.ts:354-404 mit requireAdmin; Paket baut der Worker (dsgvo-export.ts:119).
  dsgvo_export: ['LEITUNG', 'raw//raw'],
  // admin/dsgvo/actions.ts:101,261; Export im Worker (dsgvo-export.ts:230).
  dsgvo_request: ['LEITUNG', 'raw//rw'],
  elster_kontoabfrage: ['MANDANT', 'rawd'],
  elster_privacy_acknowledgement: ['PERSON', '/ra/'],
  elster_uebermittlung: ['MANDANT', 'ra'],
  elster_uebermittlung_ereignis: ['MANDANT', 'ra'],
  email_template: ['KANZLEI', 'rawd/r/r'],
  fibu_abholung: ['GESPERRT', ''],
  fibu_document_reference: ['MANDANT', 'raw', 'ra'],
  fibu_systemakteur: ['GESPERRT', ''],
  fido_mds_trust_state: ['GESPERRT', ''],
  // Das Portal zeigt den eingefrorenen Stand (form_submission.schema_snapshot).
  form_field: ['KANZLEI', 'rawd/r/r'],
  form_submission: ['MANDANT', 'raw', 'rw'],
  form_submission_revision: ['MANDANT', 'ra/ra/r', 'r'],
  form_submission_revision_file: ['MANDANT', 'ra/ra/', 'r'],
  // wie form_field
  form_template: ['KANZLEI', 'rawd/r/r'],
  gwg_beneficial_owner: ['MANDANT', 'rawd'],
  gwg_check: ['MANDANT', 'rawd'],
  gwg_id_document: ['MANDANT', 'rawd'],
  gwg_object_lock_extension: ['GESPERRT', ''],
  gwg_onboarding_draft: ['MANDANT', 'rawd'],
  gwg_onboarding_invite: ['MANDANT', 'rawd'],
  gwg_person_anchor: ['MANDANT', 'raw'],
  gwg_person_link: ['MANDANT', 'rawd'],
  gwg_representative: ['MANDANT', 'rawd'],
  gwg_structure_binding: ['MANDANT', 'r/ra/r'],
  inbound_attachment: ['MANDANT', 'raw'],
  inbound_mailbox: ['KANZLEI', 'raw'],
  inbound_message: ['MANDANT', 'r/r/raw'],
  invoice: ['MANDANT', 'rawd', 'r'],
  invoice_category: ['KANZLEI', 'rawd/r/r'],
  // Geschrieben nur von app.invoice_number_allocate().
  invoice_number_seq: ['KANZLEI', 'r'],
  invoice_position: ['MANDANT', 'rawd'],
  // Schreiben alle, löschen die Leitung (knowledge/actions.ts:135,237,321).
  kb_article: ['KANZLEI', 'rawd/raw/r'],
  kb_attachment: ['KANZLEI', 'rawd/raw/r'],
  kb_category: ['KANZLEI', 'rawd/r/r'],
  // Versand im Worker; Portal und Kanzlei legen Aufträge nur über Funktionen an.
  login_link_request: ['LEITUNG', 'rd//rd'],
  // Ausstellen im Worker, Einlösen über Funktionen; die App-Rolle entwertet beim Anonymisieren
  // (server/dsgvo/anonymize-contact.ts:57) und liest für die Auskunft im Worker.
  magic_link: ['LEITUNG', 'rw//rw'],
  // Pflichtspalte client_id; Neuversand verlangt Mandantenzugriff (server/mail/resend.ts:72).
  mail_outbox: ['MANDANT', 'ra'],
  mandate_artifact: ['MANDANT', 'rw/raw/rw'],
  mandate_artifact_source: ['MANDANT', 'ra'],
  mandate_offboarding: ['MANDANT', 'raw'],
  mandate_offboarding_document: ['MANDANT', 'rawd'],
  mandate_structure_edge: ['MANDANT', 'ra'],
  mandate_structure_node: ['MANDANT', 'ra'],
  mandate_structure_version: ['MANDANT', 'ra'],
  // server/n8n/callback-receipts.ts:44-99
  n8n_callback_receipt: ['LEITUNG', '//raw'],
  // n8n-Einstellungen nur mit requireAdmin (admin/settings/n8n-actions.ts:69), sonst Systemprozesse.
  n8n_connection: ['LEITUNG', 'rawd//rawd'],
  n8n_delivery: ['LEITUNG', 'rawd//rawd'],
  n8n_event_subscription: ['LEITUNG', 'rawd//rawd'],
  n8n_outbox: ['LEITUNG', 'rawd//rawd'],
  n8n_webhook_endpoint: ['LEITUNG', 'rawd//rawd'],
  // Die Probezeile ist eine Meldung an alle mit Zugriff auf den Mandanten.
  notification: ['PERSON', 'rawd', '', { ohneEinzelrecht: 'rawd' }],
  notification_read: ['PERSON', '/ra/'],
  // Anlagen aus dem Portal schließt der Worker nach der Virenprüfung ab.
  payroll_attachment: ['MANDANT', 'rawd/rawd/r'],
  payroll_employee_data: ['MANDANT', 'ra/ra/'],
  payroll_employee_invite: ['MANDANT', 'rawd/rawd/', 'raw'],
  payroll_employer_grant: ['MANDANT', 'rawd/rawd/', 'r'],
  payroll_export: ['MANDANT', 'raw/raw/'],
  payroll_external_task: ['MANDANT', 'rawd/rawd/'],
  payroll_guest_session: ['MANDANT', 'rawd/rawd/'],
  payroll_intake: ['MANDANT', 'raw/raw/', 'rw'],
  payroll_revision: ['MANDANT', 'ra/ra/'],
  pending_binder: ['MANDANT', 'rawd'],
  phone_note: ['MANDANT', 'rawd'],
  portal_inbox_attachment: ['MANDANT', 'rw/rw/rawd', 'raw'],
  portal_inbox_message: ['MANDANT', 'r/r/raw', 'r'],
  portal_inbox_read: ['MANDANT', 'r/r/rawd', 'raw'],
  portal_inbox_thread: ['MANDANT', 'rw/rw/raw', 'ra'],
  portal_inbox_upload_batch: ['MANDANT', 'r/r/raw', 'raw'],
  // Geschrieben nur von app.poa_signing_*, gelöscht vom Owner.
  poa_signing_code: ['GESPERRT', ''],
  // Nur über app.portal_session_*: Die Datenbank kennt den Hash, der Prozess das Geheimnis.
  portal_session: ['GESPERRT', ''],
  // Unterschrieben wird über den Signaturlink (app.poa_signing_complete), nie direkt.
  power_of_attorney: ['MANDANT', 'raw'],
  // Ein Kontakt ändert nur den Status auf „beantwortet“; angriff-kontakt-vorgaenge.
  request: ['MANDANT', 'rawd', 'r'],
  request_internal_comment: ['MANDANT', 'rawd'],
  request_response: ['MANDANT', 'rawd', 'ra'],
  request_template: ['KANZLEI', 'rawd/r/r'],
  risk_analysis: ['MANDANT', 'rawd'],
  // Nennt Analysen aller Mandanten; Seite und Ziehung verlangen die Leitung (admin/quantenlos).
  risk_los_ziehung: ['LEITUNG', 'ra//ra'],
  risk_marking: ['MANDANT', 'rawd'],
  // Jede Person legt eigene an, siehe SONDERZEILEN; ändern und löschen kann sonst die Leitung.
  risk_prompt_template: ['KANZLEI', 'rwd/r/r'],
  risk_research_request: ['MANDANT', 'rawd'],
  risk_research_result: ['MANDANT', 'rawd'],
  // Eigene Feeds; die Leitung legt Startfeeds neuer Personen an (server/rss/defaults.ts:39).
  rss_feed: ['PERSON', 'a/rawd/r'],
  sanctions_snapshot: ['KANZLEI', 'ra/r/ra'],
  sanctions_source_state: ['KANZLEI', 'raw/r/raw'],
  screening_review: ['MANDANT', 'r/ra/r'],
  screening_run: ['MANDANT', 'r/ra/r'],
  service_provider: ['KANZLEI', 'rawd/r/r'],
  // Nur die eigene Person (dashboard/bookmark-actions.ts, dashboard/note-actions.ts).
  staff_bookmark: ['PERSON', '/rawd/'],
  staff_note: ['PERSON', '/rawd/'],
  // Vergabe nur mit requireAdmin (admin/users/actions.ts:1148-1241); im Portal nie angezeigt.
  staff_permission: ['KANZLEI', 'rawd/r/r'],
  staff_role: ['KANZLEI', 'rawd/r/r'],
  staff_skill: ['KANZLEI', 'rawd/r/r'],
  staff_skill_assignment: ['KANZLEI', 'rawd/r/r'],
  staff_step_up_grant: ['PERSON', '/raw/'],
  // Eigene Zeile: Anzeige und Anmeldung (profile/actions.ts:200,634); fremde nur die Leitung.
  staff_user: ['KANZLEI', 'raw/rw/r', '', { fremd: 'r' }],
  staff_webauthn_credential: ['PERSON', 'r/raw/raw'],
  stbvv_quote: ['MANDANT', 'r/ra/r'],
  stbvv_quote_export: ['MANDANT', 'ra/ra/r'],
  // Der Worker; Lohnberechtigte merken nur den eigenen offenen Upload vor
  // (server/payroll/service.ts, geprüft in angriff-personal-protokoll.test.ts).
  storage_orphan: ['LEITUNG', '//raw'],
  tax_deadline: ['MANDANT', 'rawd'],
  tax_deadline_notification_history: ['GESPERRT', ''],
  tax_filing: ['MANDANT', 'rawd', 'r'],
  // Bestand aller Kanzleien; anlegen nur aus dem eigenen Feed, siehe SONDERZEILEN.
  tax_news_item: ['GLOBAL', 'r'],
  tax_notice: ['MANDANT', 'raw', 'r'],
  tax_schedule_config: ['MANDANT', 'rawd'],
  tcms_document_reference: ['MANDANT', 'raw', 'raw'],
  tcms_nachricht_zustellung: ['GESPERRT', ''],
  tcms_portal_report: ['MANDANT', 'rawd', 'raw'],
  tcms_systemakteur: ['GESPERRT', ''],
  // Name und Kennung der Kanzlei braucht jede Anmeldung.
  tenant: ['KANZLEI', 'r', 'r', { pruefer: 'r', gesperrt: 'r', kontaktGesperrt: 'r' }],
  // Die Probezeile ist portal.features; andere Schlüssel siehe SONDERZEILEN.
  // Das Portal liest über app.portal_settings().
  tenant_setting: ['KANZLEI', 'rawd/r/rawd'],
  time_entry: ['MANDANT', 'rawd'],
  // Antrag nur für sich selbst; entschieden mit ABSENCE_DECIDE, nie von der Person selbst
  // (absences/actions.ts:153-232). Den eigenen zieht sie zurück, siehe SONDERZEILEN.
  vacation_request: ['PERSON', 'rw/ra/', '', { fremd: 'rw' }],
  vdb_record: ['MANDANT', 'ra'],
  workflow_dependency: ['MANDANT', 'rawd'],
  workflow_email_recipient: ['MANDANT', 'rawd'],
  workflow_instance: ['MANDANT', 'rawd'],
  workflow_instance_member: ['MANDANT', 'rawd'],
  workflow_item: ['MANDANT', 'rawd'],
  workflow_item_comment: ['MANDANT', 'rawd'],
  workflow_n8n_dispatch: ['MANDANT', 'rawd'],
  workflow_step: ['KANZLEI', 'rawd/r/r'],
  workflow_template: ['KANZLEI', 'rawd/r/r'],
  // year-end/actions.ts:60; Systemprozesse haben hier nichts zu tun.
  year_end_campaign: ['KANZLEI', 'raw/r/'],
  year_end_campaign_entry: ['MANDANT', 'raw/raw/'],
};

/**
 * Was eine Person mit Zugriff nur mit einem Einzelrecht (staff_permission) darf. Nicht
 * gemessen: Lohnunterlagen in document und mandate_artifact, denn die Probezeilen
 * dort sind keine. Alle übrigen Einzelrechte prüft allein die Anwendung.
 */
export const NUR_MIT_EINZELRECHT: Record<string, string> = {
  // INBOUND_MAIL_MANAGE
  inbound_attachment: 'raw',
  inbound_mailbox: 'raw',
  inbound_message: 'r',
  // PAYROLL_MANAGE
  payroll_attachment: 'rawd',
  payroll_employee_data: 'ra',
  payroll_employee_invite: 'rawd',
  payroll_employer_grant: 'rawd',
  payroll_export: 'raw',
  payroll_external_task: 'rawd',
  payroll_guest_session: 'rawd',
  payroll_intake: 'raw',
  payroll_revision: 'ra',
  // PORTAL_INBOX_MANAGE
  portal_inbox_attachment: 'rw',
  portal_inbox_message: 'r',
  portal_inbox_read: 'r',
  portal_inbox_thread: 'rw',
  portal_inbox_upload_batch: 'r',
  // INVOICE_MANAGE
  stbvv_quote: 'a',
  stbvv_quote_export: 'a',
};

/**
 * Rechte über das Ziel hinaus, je Tabelle. `vertretung`, `fachlich`, `pruefer`, `gesperrt`
 * und `ohneEinzelrecht` folgen `fremd`, `kontaktZweitprofil` und `kontaktGesperrt` folgen
 * `kontaktFremd`, solange sie nicht selbst genannt sind. Leer heißt: Die Policies setzen
 * das Ziel durch.
 */
export const ABWEICHUNGEN: Record<string, Partial<Schutzbild>> = {};

export interface Sonderzeile extends Probezeile {
  fall: string;
  /** Wer nicht genannt ist, darf nichts; `vertretung` und `fachlich` folgen `fremd`. */
  ziel: Partial<Schutzbild>;
  /** Heute darüber hinaus erlaubt, Bezugspersonen wie bei ABWEICHUNGEN. */
  mehr?: Partial<Schutzbild>;
}

const alleMitarbeitenden = (rechte: string): Partial<Schutzbild> => ({
  leitung: rechte,
  zustaendig: rechte,
  fremd: rechte,
  ohneEinzelrecht: rechte,
  system: rechte,
});
const ZUGEORDNETE = (rechte: string): Partial<Schutzbild> => ({
  ...alleMitarbeitenden(rechte),
  fremd: '',
});
const rechteDerKanzlei = (tabelle: string): string => SCHUTZKLASSEN[tabelle]![1];
const ZUSTAENDIG = uuid('vertraulich', 'staff_user');

/** Zeilen, deren Inhalt das Ziel ändert. */
/** Ein Dokument, wie es das Portal anlegt: freigegeben, ohne Angaben der Kanzlei. */
const EIGENER_UPLOAD = {
  origin: 'PORTAL_UPLOAD',
  classification: 'GENERAL',
  shared_with_client_at: '2099-01-15',
  ...Object.fromEntries(
    [
      'owner_staff_id',
      'shared_by_staff',
      'acknowledged_by_staff',
      'deleted_by_staff',
      'workflow_item_id',
      'analysis_id',
      'reminder_id',
      'folder_id',
      'gwg_onboarding_invite_id',
      'gwg_destruction_requested_by',
    ].map((spalte) => [spalte, null]),
  ),
};

export const SONDERZEILEN: readonly Sonderzeile[] = [
  // Ohne Mandanten sind diese Zeilen Kanzleiinterna (server/auth/client-access-filter.ts:45).
  ...['appointment', 'document', 'document_folder', 'phone_note'].map((tabelle) => ({
    fall: `${tabelle} ohne Mandant`,
    tabelle,
    werte: { client_id: null, ...(tabelle === 'document' ? { analysis_id: null } : {}) },
    ziel: alleMitarbeitenden('rawd'),
  })),
  {
    // Die Anwendung lehnt das ab (ANALYSIS_CLIENT_MISMATCH).
    fall: 'document ohne Mandant an der Subsumtion eines vertraulichen Mandanten',
    tabelle: 'document',
    werte: { client_id: null },
    ziel: ZUGEORDNETE('rawd'),
  },
  {
    fall: 'interne Aufgabe: nur Anlegende, Zugewiesene und Leitung (server/reminders/access.ts:29)',
    tabelle: 'client_reminder',
    werte: { client_id: null },
    ziel: { leitung: 'rawd', zustaendig: 'rawd', system: 'rawd' },
  },
  {
    fall: 'interne Aufgabe einer anderen Person: Zugewiesene bearbeiten sie',
    tabelle: 'client_reminder',
    werte: { client_id: null, created_by_staff: LEITUNG },
    ziel: { leitung: 'rawd', zustaendig: 'rwd', system: 'rawd' },
  },
  {
    // Die Anwendung kennt diesen Zustand nicht, er entsteht nur durch SET NULL. Das Ziel ist
    // von der Kanzlei noch zu bestätigen.
    fall: 'Risikoanalyse ohne Mandant',
    tabelle: 'risk_analysis',
    werte: { client_id: null },
    ziel: { leitung: 'rawd', system: 'rawd' },
  },
  {
    fall: 'noch nicht zugeordnete Anlage im E-Mail-Eingang, mit INBOUND_MAIL_MANAGE',
    tabelle: 'inbound_attachment',
    werte: { client_id: null },
    ziel: { ...alleMitarbeitenden('raw'), ohneEinzelrecht: '' },
  },
  {
    // Interne Zeiten zeigt die Anwendung nur der Person selbst und in Berichten. Das Ziel ist
    // von der Kanzlei noch zu bestätigen.
    fall: 'interne Zeit ohne Mandant',
    tabelle: 'time_entry',
    werte: { client_id: null },
    ziel: { leitung: 'rawd', zustaendig: 'rawd', system: 'rawd' },
  },
  {
    // Entfällt der Zugriff, bleibt der eigene Timer sichtbar; beenden lässt er sich über
    // app.time_entry_stop_own (time/access.ts), sonst wäre die Zeit frei umbuchbar.
    fall: 'eigene Zeit am gesperrten Mandanten',
    tabelle: 'time_entry',
    werte: { staff_id: uuid('vertraulich', 'vertretung') },
    ziel: {
      leitung: 'rawd',
      zustaendig: 'rawd',
      ohneEinzelrecht: 'rawd',
      system: 'rawd',
      vertretung: 'r',
      fachlich: '',
    },
  },
  {
    fall: 'Sanktions-Folgeprüfung des Workers ohne Person (worker/src/jobs/sanctions-refresh.ts:60)',
    tabelle: 'screening_run',
    werte: { created_by: null },
    ziel: { leitung: 'r', zustaendig: 'r', ohneEinzelrecht: 'r', system: 'ra' },
  },
  {
    // WORKFLOW-DEPENDENCY-001: Lesen darf, wer eine Seite sieht, ändern nur, wer beide sieht
    // (server/mandate-expansion/service.ts:330-415).
    fall: 'Abhängigkeit zwischen zwei Mandanten',
    tabelle: 'workflow_dependency',
    werte: { successor_item_id: uuid('offen', 'workflow_item') },
    ziel: { ...alleMitarbeitenden('rawd'), fremd: 'r' },
  },
  {
    fall: 'eigener Protokolleintrag eines Kontakts',
    tabelle: 'audit_log',
    werte: { actor_type: 'CLIENT_CONTACT', actor_id: uuid('vertraulich', 'client_contact') },
    ziel: { ...alleMitarbeitenden('r'), system: 'r', kontakt: 'r' },
  },
  {
    fall: 'Lohnunterlage, mit PAYROLL_MANAGE',
    tabelle: 'document',
    werte: { requires_payroll_access: 'true' },
    ziel: { leitung: 'rawd', zustaendig: 'rawd', system: 'rawd' },
  },
  // Was der Kontakt von der Kanzlei sieht, hängt vom Zustand der Zeile ab.
  ...(
    [
      [
        'Planung der Kanzlei (server/bwa/plans.ts:55)',
        'bwa_plan',
        { created_by_type: 'STAFF' },
        'r',
      ],
      ['Rechnungsentwurf', 'invoice', { status: 'DRAFT' }, ''],
      ['nicht freigegebene Erklärung', 'tax_filing', { shared_with_client: 'false' }, ''],
      ['interner Termin des Mandanten', 'appointment', { kind: 'INTERNAL' }, ''],
      [
        'Dokument der Kanzlei, nicht freigegeben',
        'document',
        { form_submission_id: null, shared_with_client_at: null, origin: 'STAFF_UPLOAD' },
        '',
      ],
      ['eigener Upload zum offenen Formular', 'document', EIGENER_UPLOAD, 'raw'],
      [
        'eigener Upload ohne Formular',
        'document',
        { ...EIGENER_UPLOAD, form_submission_id: null },
        'ra',
      ],
      [
        'Rückfrage der Kanzlei an einer Anforderung',
        'request_response',
        { author_type: 'STAFF', author_id: ZUSTAENDIG },
        'r',
      ],
      [
        'Einwilligung eines anderen Ansprechpartners',
        'client_consent',
        { signed_by_contact: uuid('offen', 'client_contact') },
        'r',
      ],
      [
        'Meldung eines anderen Ansprechpartners',
        'tcms_portal_report',
        { contact_id: uuid('offen', 'client_contact') },
        'r',
      ],
      [
        'Fassung der Kanzlei an einem Dokument',
        'document_version',
        { created_by_id: ZUSTAENDIG },
        'r',
      ],
    ] as const
  ).map(([fall, tabelle, werte, kontakt]) => ({
    fall: `${fall} im Portal`,
    tabelle,
    werte,
    ziel: { ...ZUGEORDNETE(rechteDerKanzlei(tabelle)), kontakt },
  })),
  {
    fall: 'Einstellung mit Zugangsdaten',
    tabelle: 'tenant_setting',
    werte: { key: 'mail.smtp' },
    ziel: { ...alleMitarbeitenden('r'), leitung: 'rawd', system: 'rawd' },
  },
  {
    // Ein Prüferkonto fragt nur, ob die FIBU-Anbindung läuft (server/fibu/akteur.ts).
    fall: 'Einstellung der Module',
    tabelle: 'tenant_setting',
    werte: { key: 'modules' },
    ziel: { ...alleMitarbeitenden('r'), leitung: 'rawd', system: 'rawd', pruefer: 'r' },
  },
  {
    fall: 'eigener Abrufzeitpunkt der Steuernachrichten (server/tax-news/fetcher.ts:83)',
    tabelle: 'tenant_setting',
    werte: { key: `tax-news.last-fetch-at.${ZUSTAENDIG}` },
    ziel: { ...alleMitarbeitenden('r'), leitung: 'rawd', zustaendig: 'raw', system: 'rawd' },
  },
  {
    // FIBU_AUDITOR_MANAGE legt Prüferkonten an und sperrt sie (server/fibu/prueferkonto.ts:159).
    // Die Zeile ist zugleich das Konto der zuständigen Person: Anlegen kann sie es nicht.
    fall: 'Prüferkonto',
    tabelle: 'staff_user',
    werte: { account_kind: 'FIBU_AUDITOR' },
    ziel: { ...alleMitarbeitenden('raw'), zustaendig: 'rw', ohneEinzelrecht: 'r', system: 'r' },
  },
  {
    fall: 'eigener zurückgezogener Urlaubsantrag (absences/actions.ts:238)',
    tabelle: 'vacation_request',
    werte: { status: 'CANCELLED' },
    ziel: { leitung: 'rw', zustaendig: 'rw', fremd: 'rw' },
  },
  {
    fall: 'eigene Promptvorlage (server/risk/prompt-templates.ts:52,75)',
    tabelle: 'risk_prompt_template',
    werte: { created_by_id: ZUSTAENDIG },
    ziel: { ...alleMitarbeitenden('r'), leitung: 'rwd', zustaendig: 'rad' },
  },
  {
    fall: 'Steuernachricht aus dem eigenen Feed (server/tax-news/fetcher.ts:72)',
    tabelle: 'tax_news_item',
    werte: { source: feedUrl('vertraulich') },
    ziel: { ...alleMitarbeitenden('r'), zustaendig: 'ra', andereKanzlei: 'r' },
  },
];
