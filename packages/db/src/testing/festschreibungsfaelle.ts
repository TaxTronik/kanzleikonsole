// =============================================================================
// Welche Spalten einer festgeschriebenen Zeile die Anwendung noch ändern darf.
//
// Zwei Arten von Fällen:
// - `aenderbar` zählt alle Spalten auf, die offen bleiben sollen. Jede andere muss die
//   Datenbank ablehnen, auch eine, die erst eine spätere Migration ergänzt.
//   `spalte (nachtragbar)` lässt sich genau einmal setzen, solange sie leer ist.
// - `fest` nennt nur die Spalten einer Tabelle, die sich nach dem Setzen nicht mehr
//   ändern; die übrigen sind Arbeitsdaten.
//
// `luecken` hält fest, was heute offen ist und geschlossen werden soll. Die Liste darf
// nur kürzer werden; der Test meldet auch eine Lücke, die es nicht mehr gibt.
// =============================================================================

import type { Festschreibungsfall } from './festschreibungsprobe';

export type Einordnung = Festschreibungsfall & {
  /** Trigger lehnt jedes UPDATE mit dieser Meldung ab, auch eines ohne Änderung. */
  jedesUpdate?: string;
} & (
    | { aenderbar: readonly string[]; luecken?: Record<string, string>; fest?: undefined }
    | { fest: readonly string[]; aenderbar?: undefined; luecken?: undefined }
  );

const FREIGEGEBEN = {
  'gwg_check.status': 'VERIFIED',
  'gwg_check.verified_at': '2026-01-15',
  'gwg_check.destroyed_at': null,
  'document.gwg_destruction_requested_at': null,
  'document.gwg_destroyed_at': null,
};
/** Kein GwG-Beleg, damit die allgemeine Regel greift und nicht die strengere. */
const OHNE_GWG_BELEG = {
  'gwg_id_document.document_id': null,
  'document.gwg_destruction_requested_at': null,
  'document.gwg_destroyed_at': null,
};
const OHNE_SIGNATUR = {
  signed_at: null,
  signed_by_ip: null,
  signed_by_user_agent: null,
  signed_content_sha256: null,
  signed_document_version_id: null,
};
const OHNE_WIDERRUF = { revoked_at: null, revoked_reason: null };

const RECHNUNGSLUECKEN = {
  id: 'SP-02: Die Kennung einer versendeten Rechnung ist änderbar.',
  document_id: 'SP-02: Das archivierte PDF lässt sich austauschen.',
  xrechnung_document_id: 'SP-02: Die archivierte XRechnung lässt sich austauschen.',
  sent_at: 'SP-02: Der Versandzeitpunkt lässt sich nachträglich ändern.',
};
const GWG_LUECKEN = Object.fromEntries(
  [
    'id',
    'notes',
    'rejected_reason',
    'review_submitted_at',
    'review_submitted_by',
    'risk_answers',
    'risk_breakdown',
    'risk_level',
    'risk_score',
    'valid_until',
    'verified_at',
    'verified_by',
  ].map((spalte) => [spalte, 'SP-08: Die Datenbank hält nur Rechtsträger und Vertreter fest.']),
);
const SIGNATURWEG = [
  'signing_otp_attempts',
  'signing_otp_attempts_total',
  'signing_otp_expires_at',
  'signing_otp_hash',
  'signing_token_expires_at',
  'signing_token_hash',
  'updated_at',
];

export const FESTSCHREIBUNG: Record<string, Einordnung> = {
  // ── Rechnungen ────────────────────────────────────────────────────────────
  'Rechnung SENT': {
    tabelle: 'invoice',
    zustand: { status: 'SENT' },
    aenderbar: ['paid_at', 'status → PAID, OVERDUE, CANCELLED', 'updated_at'],
    luecken: RECHNUNGSLUECKEN,
  },
  'Rechnung OVERDUE': {
    tabelle: 'invoice',
    zustand: { status: 'OVERDUE' },
    aenderbar: ['paid_at', 'status → PAID, CANCELLED', 'updated_at'],
    luecken: RECHNUNGSLUECKEN,
  },
  'Rechnung PAID': {
    tabelle: 'invoice',
    zustand: { status: 'PAID' },
    aenderbar: ['paid_at', 'status → CANCELLED', 'updated_at'],
    luecken: RECHNUNGSLUECKEN,
  },
  'Rechnung CANCELLED': {
    tabelle: 'invoice',
    zustand: { status: 'CANCELLED' },
    aenderbar: ['paid_at', 'updated_at'],
    luecken: RECHNUNGSLUECKEN,
  },
  'Position einer versendeten Rechnung': {
    tabelle: 'invoice_position',
    zustand: { 'invoice.status': 'SENT' },
    jedesUpdate: 'Positionen einer versendeten Rechnung sind unveränderlich',
    aenderbar: [],
  },

  // ── Vollmacht ─────────────────────────────────────────────────────────────
  'Vollmacht SENT': {
    tabelle: 'power_of_attorney',
    zustand: { status: 'SENT', ...OHNE_SIGNATUR, ...OHNE_WIDERRUF },
    aenderbar: [...SIGNATURWEG, 'status → EXPIRED'],
  },
  'Vollmacht SIGNED': {
    tabelle: 'power_of_attorney',
    zustand: { status: 'SIGNED', ...OHNE_WIDERRUF },
    aenderbar: [...SIGNATURWEG, 'status → EXPIRED'],
  },
  'Vollmacht REVOKED': {
    tabelle: 'power_of_attorney',
    zustand: { status: 'REVOKED' },
    aenderbar: SIGNATURWEG,
  },

  // ── Datenschutz ───────────────────────────────────────────────────────────
  'DSGVO-Antrag COMPLETED': {
    tabelle: 'dsgvo_request',
    zustand: { status: 'COMPLETED', result_document_id: '@document', 'document.deleted_at': null },
    aenderbar: ['updated_at'],
    luecken: { id: 'SP-02: Die Kennung eines abgeschlossenen Antrags ist änderbar.' },
  },
  'DSGVO-Antrag REJECTED': {
    tabelle: 'dsgvo_request',
    zustand: { status: 'REJECTED', result_document_id: '@document', 'document.deleted_at': null },
    aenderbar: ['updated_at'],
    luecken: { id: 'SP-02: Die Kennung eines abgeschlossenen Antrags ist änderbar.' },
  },
  'DSGVO-Export DONE': {
    tabelle: 'dsgvo_export',
    zustand: { status: 'DONE' },
    aenderbar: ['attempts', 'created_at', 'object_deleted_at', 'started_at', 'updated_at'],
  },
  'DSGVO-Export FAILED': {
    tabelle: 'dsgvo_export',
    zustand: { status: 'FAILED' },
    aenderbar: ['attempts', 'created_at', 'object_deleted_at', 'started_at', 'updated_at'],
  },

  // ── Dokumente ─────────────────────────────────────────────────────────────
  'Dokumentversion immutable': {
    tabelle: 'document_version',
    zustand: { immutable: 'true', ...OHNE_GWG_BELEG },
    aenderbar: ['pdf_page_count', 'pdf_page_count_checked_at'],
  },

  // ── Geldwäscheprüfung ─────────────────────────────────────────────────────
  'GwG-Prüfung VERIFIED': {
    tabelle: 'gwg_check',
    zustand: {
      status: 'VERIFIED',
      verified_at: '2026-01-15',
      destroyed_at: null,
      'document.gwg_destruction_requested_at': null,
      'document.gwg_destroyed_at': null,
    },
    aenderbar: ['updated_at'],
    luecken: {
      ...GWG_LUECKEN,
      'status → DRAFT, IN_REVIEW, REJECTED, EXPIRED':
        'SP-08: Vorgesehen ist nach der Freigabe nur EXPIRED.',
    },
  },
  'GwG-Prüfung EXPIRED nach Freigabe': {
    tabelle: 'gwg_check',
    zustand: {
      status: 'EXPIRED',
      verified_at: '2026-01-15',
      destroyed_at: null,
      'document.gwg_destruction_requested_at': null,
      'document.gwg_destroyed_at': null,
    },
    aenderbar: ['updated_at'],
    luecken: { ...GWG_LUECKEN },
  },
  'GwG-Prüfung vernichtet': {
    tabelle: 'gwg_check',
    zustand: { destroyed_at: '2026-01-15', predecessor_check_id: null },
    aenderbar: ['updated_at'],
  },
  'Wirtschaftlich Berechtigter VERIFIED': {
    tabelle: 'gwg_beneficial_owner',
    zustand: FREIGEGEBEN,
    jedesUpdate: 'GwG-Berechtigten-Snapshot ist unveränderlich',
    aenderbar: [],
  },
  'Vertreter VERIFIED': {
    tabelle: 'gwg_representative',
    zustand: FREIGEGEBEN,
    jedesUpdate: 'GwG-Vertreter-Snapshot ist unveraenderlich',
    aenderbar: [],
  },
  'Ausweis VERIFIED': {
    tabelle: 'gwg_id_document',
    zustand: FREIGEGEBEN,
    jedesUpdate: 'GwG-Ausweis-Snapshot ist unveränderlich',
    aenderbar: [],
  },
  'Personenanker der GwG-Prüfung': {
    tabelle: 'gwg_person_anchor',
    zustand: {},
    fest: ['client_id', 'natural_client_id'],
  },

  // ── Risikoanalyse ─────────────────────────────────────────────────────────
  'Risikoanalyse archiviert': {
    tabelle: 'risk_analysis',
    zustand: { archived_at: '2026-01-15' },
    aenderbar: ['vertraulich'],
  },
  'Fundstelle einer archivierten Risikoanalyse': {
    tabelle: 'risk_marking',
    zustand: { 'risk_analysis.archived_at': '2026-01-15' },
    aenderbar: [],
  },

  // ── Mandatshilfe, Übergabe, Kampagnen ─────────────────────────────────────
  'Mandatshilfe REVIEWED': {
    tabelle: 'client_assistance_case',
    zustand: {
      status: 'REVIEWED',
      source_document_version_id: null,
      source_hash: null,
      external_document_version_id: null,
      external_document_hash: null,
    },
    mit: { revision: 'revision + 1' },
    fest: ['client_id', 'kind', 'title', 'schema_snapshot', 'answers', 'source_hash'],
  },
  'Verlauf der Mandatshilfe': {
    tabelle: 'client_assistance_revision',
    zustand: {},
    jedesUpdate: 'keine Zeile',
    aenderbar: [],
  },
  'Übergabeunterlage READY': {
    tabelle: 'mandate_artifact',
    zustand: { status: 'READY', offboarding_id: null, structure_version_id: null },
    jedesUpdate: 'invalid artifact transition',
    aenderbar: [],
  },
  'Ausgabe der Mandatshilfe READY': {
    tabelle: 'client_assistance_output',
    zustand: {
      status: 'READY',
      snapshot_hash: 'probe',
      'client_assistance_revision.snapshot_hash': 'probe',
    },
    jedesUpdate: 'invalid output transition',
    aenderbar: [],
  },
  'Rückfrage RESPONDED': {
    tabelle: 'client_interaction',
    zustand: { status: 'RESPONDED' },
    aenderbar: ['reviewed_at', 'reviewed_by_staff'],
    luecken: {
      id: 'SP-02: Die Kennung einer beantworteten Rückfrage ist änderbar.',
      created_at: 'SP-02: Der Anlagezeitpunkt einer beantworteten Rückfrage ist änderbar.',
    },
  },
  'Übergabe abgeschlossen': {
    tabelle: 'mandate_offboarding',
    zustand: { completed_at: '2026-01-15' },
    jedesUpdate: 'handover identity or completed state is immutable',
    aenderbar: [],
  },
  Kampagne: {
    tabelle: 'year_end_campaign',
    zustand: {},
    jedesUpdate: 'Campaign revision is immutable',
    aenderbar: [],
  },
  Kampagnenzuordnung: {
    tabelle: 'year_end_campaign_entry',
    zustand: {},
    jedesUpdate: 'Campaign allocation is immutable',
    aenderbar: [],
  },
  'Eingefrorenes Formular': {
    tabelle: 'form_submission',
    zustand: {},
    fest: ['schema_snapshot', 'template_id'],
  },

  // ── Lohn ──────────────────────────────────────────────────────────────────
  'Lohnfall REVIEWED': {
    tabelle: 'payroll_intake',
    zustand: { status: 'REVIEWED' },
    mit: { revision: 'revision + 1' },
    fest: [
      'client_id',
      'employee_label',
      'schema_snapshot',
      'created_by_staff',
      'employer_answers',
    ],
  },
  'Angaben der beschäftigten Person nach REVIEWED': {
    tabelle: 'payroll_employee_data',
    zustand: { 'payroll_intake.status': 'REVIEWED' },
    aenderbar: [],
    luecken: { answers: 'SP-09: Die Lohn-Rolle der Kanzlei kann die Angaben noch ändern.' },
  },
  'Eingelöster Lohnlink': {
    tabelle: 'payroll_employee_invite',
    zustand: {},
    fest: ['intake_id', 'token_hash', 'expires_at', 'redeemed_at', 'revoked_at'],
  },

  // ── Verweise in fibu und tcms ─────────────────────────────────────────────
  'Beleg in fibu': {
    tabelle: 'fibu_document_reference',
    zustand: {},
    aenderbar: [
      'erledigt_am',
      'erledigt_von',
      'fibu_geprueft_am',
      'released_at (nachtragbar)',
      'uebergabe_abgewiesen',
      'uebergabe_angefordert_am',
      'uebergabe_grund',
      'uebergabe_hinweis',
      'uebergabe_versuche',
      'uebergabe_versucht_am',
      'uebergabe_zweck',
    ],
  },
  'Nachweis in tcms': {
    tabelle: 'tcms_document_reference',
    zustand: {},
    aenderbar: ['released_at (nachtragbar)'],
  },
  'Meldung an tcms': {
    tabelle: 'tcms_portal_report',
    zustand: {},
    aenderbar: [
      'attempts',
      'last_attempt_at',
      'lease_token',
      'lease_until',
      'sent_at (nachtragbar)',
    ],
  },

  // ── Posteingang ───────────────────────────────────────────────────────────
  'Anhang des Postfachs': {
    tabelle: 'inbound_attachment',
    zustand: { status: 'IMPORTED', document_id: null },
    fest: ['message_id', 'part', 'filename', 'mime_type', 'sha256', 'size_bytes', 'storage_key'],
  },
  Postfach: {
    tabelle: 'inbound_mailbox',
    zustand: {},
    fest: ['provider', 'host', 'port', 'username', 'folder', 'entra_tenant_id', 'entra_client_id'],
  },
  'Thema im Portal-Posteingang': {
    tabelle: 'portal_inbox_thread',
    zustand: {},
    fest: ['id', 'client_id', 'created_at', 'created_by_contact_id'],
  },

  'Nachricht im Portal-Posteingang': {
    tabelle: 'portal_inbox_message',
    zustand: {},
    jedesUpdate: 'keine Zeile',
    aenderbar: [],
  },

  // ── Kennungen und Bezüge ──────────────────────────────────────────────────
  Mandant: { tabelle: 'client', zustand: {}, fest: ['id'] },
  Aufgabe: {
    tabelle: 'client_reminder',
    zustand: {},
    fest: ['id', 'ticket_number', 'origin_risk_marking_id'],
  },
  Mitarbeiterkonto: { tabelle: 'staff_user', zustand: {}, fest: ['account_kind'] },
  'Rolle eines Mitarbeiters': { tabelle: 'staff_role', zustand: {}, fest: ['staff_user_id'] },
  'Schritt eines Vorgangs': { tabelle: 'workflow_item', zustand: {}, fest: ['instance_id'] },
  Bescheid: {
    tabelle: 'tax_notice',
    zustand: {},
    fest: [
      'appeal_deadline',
      'calculated_notification_date',
      'deadline_calculation_status',
      'deadline_calculation_version',
      'internal_risk_deadline',
      'manual_review_required',
      'partial_relief_received_at',
      'partial_relief_received_by',
      'retrieval_notification_legacy_fallback',
    ],
  },
  'Eingelöste Freigabe durch zweiten Faktor': {
    tabelle: 'staff_step_up_grant',
    zustand: { consumed_at: '2026-01-15' },
    person: 'zustaendig',
    jedesUpdate: 'step-up grant already consumed',
    aenderbar: [],
  },

  'Schlüssel eines Mitarbeiters': {
    tabelle: 'staff_webauthn_credential',
    zustand: {},
    person: 'zustaendig',
    fest: ['staff_user_id', 'credential_id', 'public_key', 'webauthn_user_id'],
  },
};

/** Tabellen mit werfendem UPDATE-Trigger, aber ohne Fall; mit Grund. */
export const OHNE_FESTSCHREIBUNGSFALL: Record<string, string> = {
  document: 'Schutz hängt an Verweisen: document-mandate-artifact-flag, fibu-document-reference.',
  gwg_onboarding_invite: 'Prüft den Bezug zur Prüfung; gesperrt nur während einer Vernichtung.',
  gwg_person_link: 'Prüft nur, dass beide Anker zur Kanzlei gehören.',
  mandate_offboarding_document: 'Folgt der Übergabe; mandate-handover-checks.',
  notification: 'Leitet den Mandanten ab; notification-client-scope-rls.',
  payroll_attachment: 'Schutz hängt an Lohnfall und Export; payroll-part-guards.',
  payroll_employer_grant: 'Prüft nur den Bezug des Kontakts.',
  payroll_export: 'Schutz hängt an der Anlage; payroll-part-guards.',
  payroll_external_task: 'Prüft nur den Bezug zum Lohnfall.',
  portal_inbox_attachment: 'Entscheidung und Herkunft in einem Schritt; portal-inbox-rls.',
  portal_inbox_read: 'Lesestand, nur der eigene.',
  portal_inbox_upload_batch: 'Verbrauch in einem Schritt; portal-inbox-rls.',
  request: 'Prüft nur die verknüpften Leitfäden.',
  request_template: 'Prüft nur die verknüpften Leitfäden.',
  staff_permission: 'Prüft nur, dass ein Prüferkonto keine Rechte erhält.',
  tax_deadline: 'Schützt den Verlauf verwaister Benachrichtigungen; eigener Test im Worker.',
  workflow_dependency: 'Prüft Bezug, Zeitraum und Kreise.',
  workflow_instance: 'Prüft den Bezug des Kontakts und der Abhängigkeiten.',
  workflow_step: 'Prüft nur die verknüpften Leitfäden.',
};
