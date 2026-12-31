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
// ABWEICHUNGEN nennt, was die Datenbank heute darüber hinaus erlaubt und allein die
// Anwendung verhindert. Die Liste darf nur kürzer werden: Etappe 3 des Umbauplans
// trägt jede Zeile aus, die sie schließt. Eine neue Tabelle gehört nicht hinein.
// =============================================================================

import { uuid } from './probewelt';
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
  appointment_request: ['MANDANT', 'rawd', 'r'],
  // Lesen die Leitung und der Prüflauf (admin/audit/audit-page-data.ts:64), Anlegen der Owner.
  audit_anchor: ['LEITUNG', 'r//r'],
  audit_anchor_lease: ['GESPERRT', ''],
  // admin/archive/page.tsx:24; geschrieben vom Owner.
  audit_archive: ['LEITUNG', 'r//'],
  // Im Portal nur eigene Einträge, siehe SONDERZEILEN.
  audit_log: ['KANZLEI', 'ra'],
  // Nur Systemprozesse (worker/src/jobs/evidence-seal.ts:96).
  audit_seal: ['LEITUNG', '//ra'],
  // Kein Leser mit der App-Rolle außerhalb des Prüflaufs (evidence/src/verify-checkpoint.ts).
  audit_verify_checkpoint: ['LEITUNG', 'r//r'],
  // admin/page.tsx:107; geschrieben vom Owner (db/src/pg-tools.ts:365).
  backup_record: ['LEITUNG', 'r//'],
  bwa_period: ['MANDANT', 'rawd', 'r'],
  // Der Mandant führt eigene Planungen (portal/bwa/plan/actions.ts:57,85,110).
  bwa_plan: ['MANDANT', 'rawd', 'rawd'],
  // Speichern löscht die Zeilen und legt sie neu an (server/bwa/plans.ts:170).
  bwa_plan_line: ['MANDANT', 'rawd', 'rad'],
  bwa_position: ['MANDANT', 'rawd', 'r'],
  client: ['MANDANT', 'rawd', 'rw'],
  client_assistance_case: ['MANDANT', 'rawd/rawd/r', 'raw'],
  client_assistance_output: ['MANDANT', 'rawd/rawd/', 'raw'],
  client_assistance_revision: ['MANDANT', 'ra/ra/r', 'ra'],
  client_consent: ['MANDANT', 'rawd', 'ra'],
  client_contact: ['MANDANT', 'rawd', 'rw'],
  client_custom_field_def: ['KANZLEI', 'rawd'],
  client_custom_field_value: ['MANDANT', 'rawd'],
  client_handover: ['MANDANT', 'rawd', 'r'],
  client_interaction: ['MANDANT', 'raw/raw/r', 'rw'],
  client_master_change_request: ['MANDANT', 'rawd', 'ra'],
  client_reminder: ['MANDANT', 'rawd'],
  client_reminder_assignee: ['MANDANT', 'rawd'],
  client_reminder_counter: ['GESPERRT', ''],
  client_reminder_note: ['MANDANT', 'rawd'],
  client_reminder_reference: ['MANDANT', 'ra'],
  client_responsibility: ['MANDANT', 'rawd', 'r'],
  client_tax_registration: ['MANDANT', 'raw/raw/r', 'r'],
  deadline_daily_review: ['LEITUNG', 'r//r'],
  document: ['MANDANT', 'rawd', 'rawd'],
  document_folder: ['MANDANT', 'rawd'],
  document_type: ['KANZLEI', 'rawd'],
  // Eigener Upload: PENDING wird im selben Ablauf CLEAN (server/documents/upload-helpers.ts:165).
  document_version: ['MANDANT', 'raw', 'raw'],
  dsgvo_export: ['MANDANT', 'raw'],
  // admin/dsgvo/actions.ts:101,261; Export im Worker (dsgvo-export.ts:230).
  dsgvo_request: ['LEITUNG', 'raw//rw'],
  elster_kontoabfrage: ['MANDANT', 'rawd'],
  elster_privacy_acknowledgement: ['PERSON', '/ra/'],
  elster_uebermittlung: ['MANDANT', 'ra'],
  elster_uebermittlung_ereignis: ['MANDANT', 'ra'],
  email_template: ['KANZLEI', 'rawd'],
  fibu_abholung: ['GESPERRT', ''],
  fibu_document_reference: ['MANDANT', 'raw', 'ra'],
  fibu_systemakteur: ['GESPERRT', ''],
  fido_mds_trust_state: ['GESPERRT', ''],
  // Das Portal zeigt den eingefrorenen Stand (form_submission.schema_snapshot).
  form_field: ['KANZLEI', 'rawd'],
  form_submission: ['MANDANT', 'raw', 'rw'],
  form_submission_revision: ['MANDANT', 'ra/ra/r', 'r'],
  form_submission_revision_file: ['MANDANT', 'ra/ra/', 'r'],
  // wie form_field
  form_template: ['KANZLEI', 'rawd'],
  gwg_beneficial_owner: ['MANDANT', 'rawd'],
  gwg_check: ['MANDANT', 'rawd', 'r'],
  gwg_id_document: ['MANDANT', 'rawd'],
  gwg_object_lock_extension: ['GESPERRT', ''],
  gwg_onboarding_draft: ['MANDANT', 'rawd'],
  gwg_onboarding_invite: ['MANDANT', 'rawd'],
  gwg_person_anchor: ['MANDANT', 'rawd'],
  gwg_person_link: ['MANDANT', 'rawd'],
  gwg_representative: ['MANDANT', 'rawd'],
  gwg_structure_binding: ['MANDANT', 'r/ra/r'],
  inbound_attachment: ['MANDANT', 'raw'],
  inbound_mailbox: ['KANZLEI', 'raw'],
  inbound_message: ['MANDANT', 'r/r/raw'],
  invoice: ['MANDANT', 'rawd', 'r'],
  invoice_category: ['KANZLEI', 'rawd'],
  invoice_number_seq: ['KANZLEI', 'rawd'],
  invoice_position: ['MANDANT', 'rawd'],
  kb_article: ['KANZLEI', 'rawd'],
  kb_attachment: ['KANZLEI', 'rawd'],
  kb_category: ['KANZLEI', 'rawd'],
  magic_link: ['MANDANT', 'rawd'],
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
  payroll_attachment: ['MANDANT', 'rawd/rawd/'],
  payroll_employee_data: ['MANDANT', 'ra/ra/'],
  payroll_employee_invite: ['MANDANT', 'rawd/rawd/', 'raw'],
  payroll_employer_grant: ['MANDANT', 'rawd/rawd/', 'r'],
  payroll_export: ['MANDANT', 'rawd/rawd/'],
  payroll_external_task: ['MANDANT', 'rawd/rawd/'],
  payroll_guest_session: ['MANDANT', 'rawd/rawd/'],
  payroll_intake: ['MANDANT', 'raw/raw/', 'rw'],
  payroll_revision: ['MANDANT', 'ra/ra/'],
  pending_binder: ['MANDANT', 'rawd'],
  phone_note: ['MANDANT', 'rawd'],
  portal_inbox_attachment: ['MANDANT', 'rw/rw/rawd', 'raw'],
  portal_inbox_message: ['MANDANT', 'r/r/rawd', 'r'],
  portal_inbox_read: ['MANDANT', 'r/r/rawd', 'raw'],
  portal_inbox_thread: ['MANDANT', 'rw/rw/rawd', 'ra'],
  portal_inbox_upload_batch: ['MANDANT', 'r/r/rawd', 'raw'],
  power_of_attorney: ['MANDANT', 'raw', 'rw'],
  request: ['MANDANT', 'rawd', 'rw'],
  request_internal_comment: ['MANDANT', 'rawd'],
  request_response: ['MANDANT', 'rawd', 'ra'],
  request_template: ['KANZLEI', 'rawd'],
  risk_analysis: ['MANDANT', 'rawd'],
  risk_los_ziehung: ['KANZLEI', 'ra'],
  risk_marking: ['MANDANT', 'rawd'],
  risk_prompt_template: ['KANZLEI', 'rawd'],
  risk_research_request: ['MANDANT', 'rawd'],
  risk_research_result: ['MANDANT', 'rawd'],
  // Eigene Feeds; die Leitung legt Startfeeds neuer Personen an (server/rss/defaults.ts:39).
  rss_feed: ['PERSON', 'a/rawd/r'],
  sanctions_snapshot: ['KANZLEI', 'ra/r/ra'],
  sanctions_source_state: ['KANZLEI', 'raw/r/raw'],
  screening_review: ['MANDANT', 'r/ra/r'],
  screening_run: ['MANDANT', 'r/ra/r'],
  service_provider: ['KANZLEI', 'rawd'],
  // Nur die eigene Person (dashboard/bookmark-actions.ts, dashboard/note-actions.ts).
  staff_bookmark: ['PERSON', '/rawd/'],
  staff_note: ['PERSON', '/rawd/'],
  // Vergabe nur mit requireAdmin (admin/users/actions.ts:1148-1241); im Portal nie angezeigt.
  staff_permission: ['KANZLEI', 'rawd/r/r'],
  staff_role: ['KANZLEI', 'rawd/r/r'],
  staff_skill: ['KANZLEI', 'rawd'],
  staff_skill_assignment: ['KANZLEI', 'rawd'],
  staff_step_up_grant: ['PERSON', '/raw/'],
  // Eigene Zeile: Anzeige und Anmeldung (profile/actions.ts:200,634); fremde nur die Leitung.
  staff_user: ['KANZLEI', 'raw/rw/r', '', { fremd: 'r' }],
  staff_webauthn_credential: ['PERSON', 'r/raw/raw'],
  stbvv_quote: ['MANDANT', 'r/ra/r'],
  stbvv_quote_export: ['MANDANT', 'ra/ra/r'],
  storage_orphan: ['KANZLEI', 'rawd'],
  tax_deadline: ['MANDANT', 'rawd', 'r'],
  tax_deadline_notification_history: ['GESPERRT', ''],
  tax_filing: ['MANDANT', 'rawd', 'r'],
  // Bestand aller Kanzleien; ändern und löschen kann die Anwendung nicht.
  tax_news_item: ['GLOBAL', 'r'],
  tax_notice: ['MANDANT', 'raw', 'r'],
  tax_schedule_config: ['MANDANT', 'rawd'],
  tcms_document_reference: ['MANDANT', 'raw', 'raw'],
  tcms_nachricht_zustellung: ['GESPERRT', ''],
  tcms_portal_report: ['MANDANT', 'rawd', 'rawd'],
  tcms_systemakteur: ['GESPERRT', ''],
  tenant: ['KANZLEI', 'r', 'r'],
  // Die Probezeile ist portal.features; andere Schlüssel siehe SONDERZEILEN.
  tenant_setting: ['KANZLEI', 'rawd/r/rawd', 'r'],
  time_entry: ['MANDANT', 'rawd'],
  // Antrag nur für sich selbst; entschieden mit ABSENCE_DECIDE (absences/actions.ts:153-232).
  vacation_request: ['PERSON', 'rw/raw/', '', { fremd: 'rw' }],
  vdb_record: ['MANDANT', 'ra'],
  workflow_dependency: ['MANDANT', 'rawd'],
  workflow_email_recipient: ['MANDANT', 'rawd'],
  workflow_instance: ['MANDANT', 'rawd', 'r'],
  workflow_instance_member: ['MANDANT', 'rawd'],
  workflow_item: ['MANDANT', 'rawd', 'rw'],
  workflow_item_comment: ['MANDANT', 'rawd'],
  workflow_n8n_dispatch: ['MANDANT', 'rawd'],
  workflow_step: ['KANZLEI', 'rawd'],
  workflow_template: ['KANZLEI', 'rawd'],
  year_end_campaign: ['KANZLEI', 'rawd/rawd/'],
  year_end_campaign_entry: ['MANDANT', 'rawd/rawd/'],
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
  payroll_export: 'rawd',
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
 * Rechte über das Ziel hinaus, je Gruppe von Tabellen. `vertretung`, `fachlich`,
 * `pruefer`, `gesperrt` und `ohneEinzelrecht` folgen `fremd`, `kontaktZweitprofil` und
 * `kontaktGesperrt` folgen `kontaktFremd`, solange sie nicht selbst genannt sind.
 */
const UEBERSCHUSS: ReadonlyArray<readonly [Partial<Schutzbild>, readonly string[]]> = [
  [
    { fremd: 'rawd', kontakt: 'rawd', kontaktFremd: 'rawd' },
    [
      'client_custom_field_value',
      'client_reminder',
      'client_reminder_assignee',
      'client_reminder_note',
      'document_folder',
      'elster_kontoabfrage',
      'gwg_beneficial_owner',
      'gwg_id_document',
      'gwg_onboarding_draft',
      'gwg_onboarding_invite',
      'gwg_person_anchor',
      'gwg_person_link',
      'gwg_representative',
      'invoice_position',
      'magic_link',
      'mandate_offboarding_document',
      'pending_binder',
      'phone_note',
      'risk_analysis',
      'risk_marking',
      'risk_research_request',
      'risk_research_result',
      'tax_schedule_config',
      'time_entry',
      'workflow_dependency',
      'workflow_instance_member',
      'workflow_item_comment',
    ],
  ],
  [
    { kontakt: 'rawd', kontaktFremd: 'rawd' },
    [
      'client_custom_field_def',
      'document_type',
      'email_template',
      'form_field',
      'form_template',
      'invoice_category',
      'invoice_number_seq',
      'kb_article',
      'kb_attachment',
      'kb_category',
      'request_template',
      'risk_prompt_template',
      'service_provider',
      'staff_skill',
      'staff_skill_assignment',
      'workflow_step',
      'workflow_template',
    ],
  ],
  [
    { fremd: 'rawd', kontakt: 'awd', kontaktFremd: 'rawd' },
    [
      'bwa_period',
      'bwa_position',
      'client_handover',
      'client_responsibility',
      'gwg_check',
      'invoice',
      'tax_deadline',
      'tax_filing',
      'workflow_instance',
    ],
  ],
  [
    { fremd: 'rawd', kontakt: 'ad', kontaktFremd: 'rawd' },
    ['client', 'client_contact', 'request', 'workflow_item'],
  ],
  [
    { fremd: 'rawd' },
    [
      'appointment',
      'appointment_request',
      'request_internal_comment',
      'workflow_email_recipient',
      'workflow_n8n_dispatch',
    ],
  ],
  [{ kontakt: 'ra', kontaktFremd: 'ra' }, ['audit_log', 'risk_los_ziehung']],
  [
    { fremd: 'ra', kontakt: 'ra', kontaktFremd: 'ra' },
    [
      'mail_outbox',
      'mandate_structure_edge',
      'mandate_structure_node',
      'mandate_structure_version',
      'vdb_record',
    ],
  ],
  [
    { kontakt: 'd' },
    ['client_assistance_case', 'client_assistance_output', 'payroll_employee_invite'],
  ],
  [
    { fremd: 'rawd', kontakt: 'wd', kontaktFremd: 'rawd' },
    ['client_consent', 'client_master_change_request', 'request_response'],
  ],
  [{ fremd: 'rawd', kontaktFremd: 'rawd' }, ['bwa_plan', 'document', 'tcms_portal_report']],
  [{ fremd: 'raw', kontakt: 'w', kontaktFremd: 'raw' }, ['fibu_document_reference']],
  [{ fremd: 'raw', kontakt: 'raw', kontaktFremd: 'raw' }, ['dsgvo_export', 'mandate_offboarding']],
  [{ fremd: 'raw', kontakt: 'aw', kontaktFremd: 'raw' }, ['tax_notice']],
  [{ fremd: 'raw', kontakt: 'a', kontaktFremd: 'raw' }, ['form_submission', 'power_of_attorney']],
  [{ fremd: 'ra' }, ['client_reminder_reference']],
  [{ fremd: 'raw', kontaktFremd: 'raw' }, ['document_version', 'tcms_document_reference']],
  [
    {
      leitung: 'awd',
      system: 'rawd',
      fremd: 'awd',
      ohneEinzelrecht: 'rawd',
      pruefer: 'rawd',
      gesperrt: 'rawd',
      kontakt: 'rawd',
      kontaktFremd: 'rawd',
    },
    ['absence'],
  ],
  [
    { leitung: 'a', zustaendig: 'ra', system: 'a', fremd: 'ra', kontakt: 'ra', kontaktFremd: 'ra' },
    ['audit_anchor'],
  ],
  [
    {
      leitung: 'a',
      zustaendig: 'ra',
      system: 'ra',
      fremd: 'ra',
      kontakt: 'ra',
      kontaktFremd: 'ra',
    },
    ['audit_archive'],
  ],
  [
    { leitung: 'ra', zustaendig: 'ra', fremd: 'ra', kontakt: 'ra', kontaktFremd: 'ra' },
    ['audit_seal'],
  ],
  [{ zustaendig: 'r', fremd: 'r', kontakt: 'r', kontaktFremd: 'r' }, ['audit_verify_checkpoint']],
  [
    {
      leitung: 'awd',
      zustaendig: 'rawd',
      system: 'rawd',
      fremd: 'rawd',
      kontakt: 'rawd',
      kontaktFremd: 'rawd',
    },
    ['backup_record'],
  ],
  [{ fremd: 'rawd', kontakt: 'w', kontaktFremd: 'rawd' }, ['bwa_plan_line']],
  [
    {
      zustaendig: 'raw',
      system: 'a',
      fremd: 'raw',
      kontakt: 'raw',
      kontaktFremd: 'raw',
    },
    ['dsgvo_request'],
  ],
  [{ fremd: 'a', ohneEinzelrecht: '', pruefer: '', gesperrt: '' }, ['inbound_attachment']],
  [
    {
      leitung: 'rawd',
      zustaendig: 'rawd',
      system: 'd',
      fremd: 'rawd',
      kontakt: 'rawd',
      kontaktFremd: 'rawd',
    },
    ['n8n_callback_receipt'],
  ],
  [
    { zustaendig: 'rawd', fremd: 'rawd', kontakt: 'rawd', kontaktFremd: 'rawd' },
    [
      'n8n_connection',
      'n8n_delivery',
      'n8n_event_subscription',
      'n8n_outbox',
      'n8n_webhook_endpoint',
    ],
  ],
  [
    { leitung: 'rwd', system: 'awd', fremd: 'rawd', kontakt: 'rawd', kontaktFremd: 'rawd' },
    ['rss_feed'],
  ],
  [
    { leitung: 'rawd', system: 'rawd', fremd: 'rawd', kontakt: 'rawd', kontaktFremd: 'rawd' },
    ['staff_bookmark', 'staff_note'],
  ],
  [
    { zustaendig: 'awd', system: 'awd', fremd: 'awd', kontakt: 'rawd', kontaktFremd: 'rawd' },
    ['staff_permission', 'staff_role'],
  ],
  [
    {
      leitung: 'd',
      zustaendig: 'ad',
      system: 'awd',
      fremd: 'awd',
      kontakt: 'rawd',
      kontaktFremd: 'rawd',
    },
    ['staff_user'],
  ],
  [
    {
      leitung: 'awd',
      zustaendig: 'awd',
      system: 'awd',
      fremd: 'awd',
      kontakt: 'rawd',
      kontaktFremd: 'rawd',
      andereKanzlei: 'awd',
      ohneKontext: 'awd',
    },
    ['tax_news_item'],
  ],
  [{ zustaendig: 'awd', fremd: 'awd', kontakt: 'awd', kontaktFremd: 'awd' }, ['tenant_setting']],
  [
    {
      leitung: 'ad',
      zustaendig: 'd',
      system: 'rawd',
      fremd: 'ad',
      ohneEinzelrecht: 'rawd',
      pruefer: 'rawd',
      gesperrt: 'rawd',
      kontakt: 'rawd',
      kontaktFremd: 'rawd',
    },
    ['vacation_request'],
  ],
];

export const ABWEICHUNGEN: Record<string, Partial<Schutzbild>> = Object.fromEntries(
  UEBERSCHUSS.flatMap(([mehr, tabellen]) => tabellen.map((tabelle) => [tabelle, mehr])),
);

export interface Sonderzeile extends Probezeile {
  fall: string;
  /** Wer nicht genannt ist, darf nichts; `vertretung` und `fachlich` folgen `fremd`. */
  ziel: Partial<Schutzbild>;
  /** Heute darüber hinaus erlaubt, Bezugspersonen wie bei UEBERSCHUSS. */
  mehr?: Partial<Schutzbild>;
}

const alleMitarbeitenden = (rechte: string): Partial<Schutzbild> => ({
  leitung: rechte,
  zustaendig: rechte,
  fremd: rechte,
  ohneEinzelrecht: rechte,
  system: rechte,
});
const ZUSTAENDIG = uuid('vertraulich', 'staff_user');

/** Zeilen, deren Inhalt das Ziel ändert. */
export const SONDERZEILEN: readonly Sonderzeile[] = [
  // Ohne Mandanten sind diese Zeilen Kanzleiinterna (server/auth/client-access-filter.ts:45).
  ...['appointment', 'document', 'document_folder', 'phone_note'].map((tabelle) => ({
    fall: `${tabelle} ohne Mandant`,
    tabelle,
    werte: { client_id: null },
    ziel: alleMitarbeitenden('rawd'),
    mehr: {
      pruefer: 'rawd',
      gesperrt: 'rawd',
      ...(tabelle === 'appointment' ? {} : { kontakt: 'rawd', kontaktFremd: 'rawd' }),
    },
  })),
  {
    fall: 'interne Aufgabe: nur Anlegende, Zugewiesene und Leitung (server/reminders/access.ts:29)',
    tabelle: 'client_reminder',
    werte: { client_id: null },
    ziel: { leitung: 'rawd', zustaendig: 'rawd', system: 'rawd' },
    mehr: { fremd: 'rawd', kontakt: 'rawd', kontaktFremd: 'rawd' },
  },
  {
    // Die Anwendung kennt diesen Zustand nicht, er entsteht nur durch SET NULL. Das Ziel ist
    // von der Kanzlei noch zu bestätigen.
    fall: 'Risikoanalyse ohne Mandant',
    tabelle: 'risk_analysis',
    werte: { client_id: null },
    ziel: { leitung: 'rawd', system: 'rawd' },
    mehr: { zustaendig: 'rawd', fremd: 'rawd', kontakt: 'rawd', kontaktFremd: 'rawd' },
  },
  {
    fall: 'selbst angeforderter Link vor der Wahl des Profils (server/auth/magic-link.ts:312)',
    tabelle: 'magic_link',
    werte: { contact_id: null },
    ziel: { leitung: 'rawd', system: 'rawd' },
    mehr: { zustaendig: 'rawd', fremd: 'rawd', kontakt: 'rawd', kontaktFremd: 'rawd' },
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
    mehr: { fremd: 'rawd', kontakt: 'rawd', kontaktFremd: 'rawd' },
  },
  {
    // Entfällt der Zugriff, bleibt der eigene Timer sichtbar und beendbar (time/actions.ts).
    fall: 'eigene Zeit am gesperrten Mandanten',
    tabelle: 'time_entry',
    werte: { staff_id: uuid('vertraulich', 'vertretung') },
    ziel: {
      leitung: 'rawd',
      zustaendig: 'rawd',
      ohneEinzelrecht: 'rawd',
      system: 'rawd',
      vertretung: 'rw',
      fachlich: '',
    },
    mehr: { fremd: 'rawd', vertretung: 'ad', kontakt: 'rawd', kontaktFremd: 'rawd' },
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
    mehr: {
      fremd: 'awd',
      pruefer: 'rawd',
      gesperrt: 'rawd',
      kontakt: 'rawd',
      kontaktFremd: 'rawd',
    },
  },
  {
    fall: 'eigener Protokolleintrag eines Kontakts',
    tabelle: 'audit_log',
    werte: { actor_type: 'CLIENT_CONTACT', actor_id: uuid('vertraulich', 'client_contact') },
    ziel: { ...alleMitarbeitenden('ra'), kontakt: 'ra' },
    mehr: { kontaktFremd: 'ra' },
  },
  {
    fall: 'Planung der Kanzlei im Portal (server/bwa/plans.ts:55)',
    tabelle: 'bwa_plan',
    werte: { created_by_type: 'STAFF' },
    ziel: {
      leitung: 'rawd',
      zustaendig: 'rawd',
      ohneEinzelrecht: 'rawd',
      system: 'rawd',
      kontakt: 'r',
    },
    mehr: { fremd: 'rawd', kontakt: 'awd', kontaktFremd: 'rawd' },
  },
  {
    // Das Portal liest branding, modules und portal.features, sonst nichts.
    fall: 'Einstellung mit Zugangsdaten',
    tabelle: 'tenant_setting',
    werte: { key: 'mail.smtp' },
    ziel: { ...alleMitarbeitenden('r'), leitung: 'rawd', system: 'rawd' },
    mehr: { zustaendig: 'awd', fremd: 'awd', kontakt: 'rawd', kontaktFremd: 'rawd' },
  },
  {
    fall: 'eigener Abrufzeitpunkt der Steuernachrichten (server/tax-news/fetcher.ts:83)',
    tabelle: 'tenant_setting',
    werte: { key: `tax-news.last-fetch-at.${ZUSTAENDIG}` },
    ziel: { ...alleMitarbeitenden('r'), leitung: 'rawd', zustaendig: 'raw', system: 'rawd' },
    mehr: { zustaendig: 'd', fremd: 'awd', kontakt: 'rawd', kontaktFremd: 'rawd' },
  },
  {
    // FIBU_AUDITOR_MANAGE legt Prüferkonten an und sperrt sie (server/fibu/prueferkonto.ts:159).
    fall: 'Prüferkonto',
    tabelle: 'staff_user',
    werte: { account_kind: 'FIBU_AUDITOR' },
    ziel: { ...alleMitarbeitenden('raw'), ohneEinzelrecht: 'r', system: 'r' },
    mehr: {
      leitung: 'd',
      zustaendig: 'd',
      fremd: 'd',
      ohneEinzelrecht: 'awd',
      system: 'awd',
      kontakt: 'rawd',
      kontaktFremd: 'rawd',
    },
  },
];
