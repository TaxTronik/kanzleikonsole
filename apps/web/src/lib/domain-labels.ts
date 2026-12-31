/**
 * Client- und serverseitig nutzbare Fachlabels.
 *
 * Abweichende Portal-/Export-Texte werden an der jeweiligen Stelle bewusst
 * per Spread überschrieben. Dadurch bleibt die Abweichung sichtbar, während
 * neue Enum-Werte nur an einer Stelle ergänzt werden müssen.
 */
import type {
  AuditActorType,
  BackupStatus,
  ClientKind,
  DsgvoRequestStatus,
  DsgvoRequestType,
  HandoverStatus,
  PoaStatus,
  RequestPriority,
  RequestStatus,
  StaffRoleName,
  TaxNoticeKind,
} from '@prisma/client';
import { TAX_NOTICE_KIND_LABELS } from '@taxtronik/tax';

// R-14: vorher je Seite kopiert (Status 6×, Priorität 5×, Mandantentyp 5×).
export const REQUEST_STATUS_LABELS: Readonly<Record<RequestStatus, string>> = {
  OPEN: 'Offen',
  IN_PROGRESS: 'In Bearbeitung',
  RESPONDED: 'Beantwortet',
  CLOSED: 'Geschlossen',
  CANCELLED: 'Abgebrochen',
};

/** Prioritätsskala von Anforderungen — Wiedervorlagen nutzen dieselbe Skala. */
export const PRIORITY_LABELS: Readonly<Record<RequestPriority, string>> = {
  LOW: 'Niedrig',
  NORMAL: 'Normal',
  HIGH: 'Hoch',
  URGENT: 'Dringend',
};

export const CLIENT_KIND_LABELS: Readonly<Record<ClientKind, string>> = {
  NATPERS: 'Natürliche Person',
  JURPERS: 'Juristische Person',
  PERSGES: 'Personengesellschaft',
};

/**
 * Einstiegsebenen der Dokumentablage (/staff/documents): je Mandantentyp eine
 * Gruppe (Plural) und die kanzleiinternen Dokumente ohne Mandantenbezug.
 * R-14: vorher als eigene KIND_LABEL-Tabelle in der Seite.
 */
export const DOCUMENT_SCOPE_LABELS: Readonly<Record<ClientKind | 'INTERNAL', string>> = {
  NATPERS: 'Natürliche Personen',
  JURPERS: 'Juristische Personen',
  PERSGES: 'Personengesellschaften',
  INTERNAL: 'Kanzlei-intern',
};

/** Label zu einem rohen Enum-Wert (z. B. aus Query-Strings), sonst der Wert selbst. */
export function domainLabel(labels: Readonly<Record<string, string>>, value: string): string {
  return labels[value] ?? value;
}

/** Meldung zu einem abgewiesenen Statuswechsel, mit Bezeichnungen statt Codes. */
export function statusChangeError(
  labels: Readonly<Record<string, string>>,
  from: string,
  to: string,
): string {
  return `Statuswechsel „${domainLabel(labels, from)}“ → „${domainLabel(labels, to)}“ ist nicht zulässig.`;
}

export const DOCUMENT_CLASSIFICATION_LABELS: Readonly<Record<string, string>> = {
  GOBD_INVOICE: 'GoBD Rechnung',
  GOBD_CONTRACT: 'GoBD Vertrag',
  GOBD_TAX: 'GoBD Steuer',
  GWG_EVIDENCE: 'GwG-Nachweis',
  PERSONNEL: 'Personal',
  STAFF_PRIVATE: 'Intern',
  GENERAL: 'Allgemein',
};

const NOTICE_LABEL_BY_KIND: Readonly<Record<TaxNoticeKind, string>> = TAX_NOTICE_KIND_LABELS;

export const NOTICE_KIND_LABELS: Readonly<Record<string, string>> = NOTICE_LABEL_BY_KIND;

/** Alle Bescheidarten in Anzeigereihenfolge. */
export const NOTICE_KINDS = Object.keys(NOTICE_LABEL_BY_KIND) as readonly TaxNoticeKind[];

export const NOTICE_STATUS_LABELS: Readonly<Record<string, string>> = {
  NEU: 'Neu',
  GEPRUEFT: 'Geprüft',
  EINSPRUCH: 'Einspruch eingelegt',
  ABGEHOLFEN: 'Einspruch abgeholfen',
  TEILABHILFE: 'Teilweise abgeholfen',
  TEILEINSPRUCHSENTSCHEIDUNG: 'Teil-Einspruchsentscheidung',
  ZURUECKGEWIESEN: 'Einspruch zurückgewiesen',
  KLAGE: 'Klage beim Finanzgericht',
  BESTANDSKRAEFTIG: 'Bestandskräftig',
};

/** Nachrichten im internen Posteingang (CHECK `inbound_message_status_check`). */
export const INBOUND_MESSAGE_STATUS_LABELS: Readonly<Record<string, string>> = {
  PENDING: 'Wird verarbeitet',
  BLOCKED: 'Gesperrt',
  COMPLETE: 'Abgerufen',
};

/** Anhänge im internen Posteingang (CHECK `inbound_attachment_status_check`). */
export const INBOUND_ATTACHMENT_STATUS_LABELS: Readonly<Record<string, string>> = {
  PENDING: 'Prüfung ausstehend',
  SCAN_ERROR: 'Prüfung fehlgeschlagen',
  BLOCKED: 'Gesperrt',
  CLEAN: 'Geprüft',
  IMPORTING: 'Übernahme läuft',
  IMPORTED: 'Übernommen',
};

// Vollständig über alle NotificationKind-Werte — abgesichert durch den
// Completeness-Test in __tests__/domain-labels.test.ts. Fehlende Einträge
// fielen in der UI sonst auf den rohen Enum-Namen zurück.
export const NOTIFICATION_KIND_LABELS: Readonly<Record<string, string>> = {
  PORTAL_INBOX_ACTIVITY: 'Neue Mandantenpost',
  UPLOAD_REJECTED: 'Datei aus dem Portal abgewiesen',
  SCREENING_REVIEW: 'Sanktionsprüfung bearbeiten',
  WORKFLOW_PREREQUISITE_REOPENED: 'Workflow-Vorleistung erneut offen',
  REQUEST_RESPONDED: 'Anforderung beantwortet',
  POA_SIGNED: 'Vollmacht unterschrieben',
  POA_EXPIRY_SOON: 'Vollmacht läuft bald aus',
  POA_EXPIRED: 'Vollmacht abgelaufen',
  GWG_EXPIRY_SOON: 'GwG läuft bald aus',
  GWG_EXPIRY_90D: 'GwG-Prüfung läuft in 90 Tagen ab',
  GWG_EXPIRY_30D: 'GwG-Prüfung läuft in 30 Tagen ab',
  GWG_EXPIRED: 'GwG-Prüfung abgelaufen',
  GWG_ID_EXPIRY_SOON: 'Ausweisdokument läuft bald ab',
  GWG_ID_EXPIRED: 'Ausweisdokument abgelaufen',
  GWG_ONBOARDING_SUBMITTED: 'GwG-Onboarding eingereicht',
  GWG_DELETION_DUE: 'GwG-Löschprüfung fällig',
  SYSTEM_MAIL_FAILED: 'Mailversand fehlgeschlagen',
  INVOICE_OVERDUE: 'Rechnung überfällig',
  PHONE_NOTE_FORWARDED: 'Telefonzettel weitergeleitet',
  RISK_MARKING_ASSIGNED: 'Begriff zur Recherche zugewiesen',
  VACATION_DECISION: 'Urlaubsentscheidung',
  VACATION_REQUESTED: 'Urlaubsantrag',
  ABSENCE_REPORTED: 'Abwesenheitsmeldung',
  CLIENT_MASTER_CHANGE_REQUEST: 'Mandanten-Stammdaten-Änderung',
  TAX_NEWS_NEW: 'Neue BMF/BFH-News',
  TAX_NOTICE_APPEAL_REMINDER: 'Bescheidfrist-Erinnerung',
  TAX_DEADLINE_REQUEST_PENDING: 'Auto-Anforderung angekündigt',
  TAX_DEADLINE_NOTIFICATION_FAILED: 'Auto-Anforderung: Benachrichtigung prüfen',
  CLIENT_REMINDER_DUE: 'Wiedervorlage fällig',
  CLIENT_REMINDER_DONE: 'Wiedervorlage erledigt',
  CLIENT_REMINDER_ASSIGNED: 'Wiedervorlage zugewiesen',
  CLIENT_REMINDER_NOTE: 'Wortmeldung zur Wiedervorlage',
  CLIENT_REMINDER_FOLLOWUP: 'Nachfrage zur Wiedervorlage',
  CLIENT_REMINDER_ATTACHMENT: 'Anhang zur Wiedervorlage',
  CLIENT_REMINDER_MENTION: 'Erwähnung in Wiedervorlage',
  PENDING_BINDER_OVERDUE: 'Pendelordner überfällig',
  APPOINTMENT_REQUESTED: 'Neue Terminanfrage',
  APPOINTMENT_DECIDED: 'Terminanfrage entschieden',
  SYSTEM_BACKUP_FAILED: 'Backup fehlgeschlagen',
  SYSTEM_AUDIT_BREAK: 'Audit-Chain-Bruch',
  SYSTEM_AUDIT_OK: 'Audit-Chain intakt',
  SYSTEM_AUDIT_ARCHIVE_BACKLOG: 'Rückstand Audit-Archivierung',
  SYSTEM_STORAGE_CLEANUP_BACKLOG: 'Rückstand Speicherbereinigung',
  SYSTEM_GWG_OBJECT_LOCK_BACKLOG: 'Rückstand Object-Lock gebundener GwG-Belege',
  TCMS_EREIGNIS_GEMELDET: 'Tax-CMS: Ereignis gemeldet',
  TCMS_ZUSTELLUNG_GESCHEITERT: 'Tax-CMS: Mitteilung nicht zustellbar',
};

export const INVOICE_STATUS_LABELS: Readonly<Record<string, string>> = {
  DRAFT: 'Entwurf',
  SENT: 'Versendet',
  PAID: 'Bezahlt',
  OVERDUE: 'Überfällig',
  CANCELLED: 'Storniert',
};

export const TAX_DEADLINE_STATUS_LABELS: Readonly<Record<string, string>> = {
  PLANNED: 'Geplant',
  REMINDED: 'Anforderung versendet',
  IN_PROGRESS: 'In Bearbeitung',
  SUBMITTED: 'Übermittelt',
  DONE: 'Erledigt',
  OVERDUE: 'Überfällig',
  SKIPPED: 'Übersprungen',
};

export const GWG_CHECK_STATUS_LABELS: Readonly<Record<string, string>> = {
  DRAFT: 'Entwurf',
  IN_REVIEW: 'In Prüfung',
  VERIFIED: 'Verifiziert',
  REJECTED: 'Abgelehnt',
  EXPIRED: 'Abgelaufen',
};

export const GWG_INVITE_STATUS_LABELS: Readonly<Record<string, string>> = {
  PENDING: 'Versendet',
  STARTED: 'In Bearbeitung',
  SUBMITTED: 'Übermittelt',
  EXPIRED: 'Abgelaufen',
  CANCELLED: 'Abgebrochen',
};

/**
 * GWG-SELF-ONBOARDING-001: Wirksamer Status einer Einladung. Der gespeicherte
 * Status wechselt erst beim nächsten Aufruf des Links auf EXPIRED; eine nie
 * geöffnete oder nie abgeschlossene Einladung ist nach Ablauf trotzdem
 * abgelaufen und wird so angezeigt. Daten bleiben unverändert.
 */
export function effectiveGwgInviteStatus(
  status: string,
  expiresAt: Date | string,
  now: Date = new Date(),
): string {
  const open = status === 'PENDING' || status === 'STARTED';
  return open && new Date(expiresAt).getTime() <= now.getTime() ? 'EXPIRED' : status;
}

// N123: vorher je Seite kopiert (DSGVO, Vollmachten, Personal, Audit, Übergaben).
export const DSGVO_REQUEST_TYPE_LABELS: Readonly<Record<DsgvoRequestType, string>> = {
  ACCESS: 'Auskunft (Art. 15)',
  RECTIFICATION: 'Berichtigung (Art. 16)',
  ERASURE: 'Löschung (Art. 17)',
  RESTRICTION: 'Einschränkung (Art. 18)',
  PORTABILITY: 'Datenübertragbarkeit (Art. 20)',
  OBJECTION: 'Widerspruch (Art. 21)',
};

export const DSGVO_REQUEST_STATUS_LABELS: Readonly<Record<DsgvoRequestStatus, string>> = {
  RECEIVED: 'Eingegangen',
  IN_PROGRESS: 'In Bearbeitung',
  COMPLETED: 'Erledigt',
  REJECTED: 'Abgelehnt',
};

export const POA_STATUS_LABELS: Readonly<Record<PoaStatus, string>> = {
  DRAFT: 'Entwurf',
  SENT: 'Wartet auf Unterschrift',
  SIGNED: 'Unterschrieben',
  REVOKED: 'Widerrufen',
  EXPIRED: 'Abgelaufen',
};

export const STAFF_ROLE_LABELS: Readonly<Record<StaffRoleName, string>> = {
  ADMIN: 'Admin',
  PARTNER: 'Partner',
  EMPLOYEE: 'Mitarbeiter',
};

export const AUDIT_ACTOR_TYPE_LABELS: Readonly<Record<AuditActorType, string>> = {
  STAFF: 'Mitarbeiter',
  CLIENT_CONTACT: 'Mandant',
  SYSTEM: 'System',
};

/** Knoten und Verbindungen der Mandatsstruktur. */
export const STRUCTURE_NODE_LABELS = {
  CLIENT: 'Mandant',
  PERSON: 'Person',
  ORGANIZATION: 'Gesellschaft',
} as const;
export const STRUCTURE_EDGE_LABELS = {
  CAPITAL: 'Kapitalanteil',
  VOTING: 'Stimmrechte',
  CONTROL: 'Sonstige Kontrolle',
} as const;

/** Dokumentiertes Ergebnis einer Sanktions- oder PEP-Prüfung (GWG-SCREENING-001). */
export const SCREENING_OUTCOME_LABELS = {
  UNRESOLVED: 'Offen / weitere Prüfung nötig',
  PEP_FOUND: 'PEP-Hinweis gefunden',
  PEP_NOT_FOUND: 'Bei dieser Recherche kein PEP-Hinweis gefunden',
  FALSE_POSITIVE: 'Namensähnlichkeit geklärt: andere Person',
  CONFIRMED: 'Übereinstimmung bestätigt – weitere Maßnahmen prüfen',
} as const;

export const BACKUP_STATUS_LABELS: Readonly<Record<BackupStatus, string>> = {
  RUNNING: 'läuft',
  SUCCESS: 'erfolgreich',
  FAILED: 'fehlgeschlagen',
};

export const HANDOVER_STATUS_LABELS: Readonly<Record<HandoverStatus, string>> = {
  RECEIVED: 'Eingegangen',
  IN_PROGRESS: 'In Bearbeitung',
  READY: 'Abholbereit',
  PICKED_UP: 'Abgeholt',
};

export const FORM_SUBMISSION_STATUS_LABELS: Readonly<Record<string, string>> = {
  PENDING: 'Ausstehend',
  DRAFT: 'Entwurf',
  SUBMITTED: 'Eingegangen',
  REVIEWED: 'Geprüft',
};

export type RiskHerkunft = 'WOERTLICH' | 'MUSTER' | 'TRIGGER' | 'EMBEDDING' | 'LLM' | 'BERATER';
export type RiskGovernanceTyp = 'FP' | 'FF' | 'IN';
export type RiskStufe = 'NIEDRIG' | 'MITTEL' | 'HOCH';
export type RiskWahrscheinlichkeit = 'SELTEN' | 'MOEGLICH' | 'WAHRSCHEINLICH' | 'HAEUFIG';
export type RiskStatus = 'OFFEN' | 'IN_PRUEFUNG' | 'KONTROLLIERT' | 'AKZEPTIERT';

export const RISK_HERKUNFT_LABELS: Readonly<Record<RiskHerkunft, string>> = {
  WOERTLICH: 'wörtlich',
  MUSTER: 'Muster',
  TRIGGER: 'Trigger',
  EMBEDDING: 'Heuristik',
  LLM: 'LLM',
  BERATER: 'Berater',
};

export const RISK_STATUS_LABELS: Readonly<Record<RiskStatus, string>> = {
  OFFEN: 'Offen',
  IN_PRUEFUNG: 'In Prüfung',
  KONTROLLIERT: 'Kontrolliert',
  AKZEPTIERT: 'Akzeptiert',
};

export const RISK_GOVERNANCE_LABELS: Readonly<Record<RiskGovernanceTyp, string>> = {
  FP: 'Festsetzung (FP)',
  FF: 'Feststellung (FF)',
  IN: 'Information (IN)',
};

export const RISK_STUFE_LABELS: Readonly<Record<RiskStufe, string>> = {
  NIEDRIG: 'Niedrig',
  MITTEL: 'Mittel',
  HOCH: 'Hoch',
};

export const RISK_WAHRSCHEINLICHKEIT_LABELS: Readonly<Record<RiskWahrscheinlichkeit, string>> = {
  SELTEN: 'Selten',
  MOEGLICH: 'Möglich',
  WAHRSCHEINLICH: 'Wahrscheinlich',
  HAEUFIG: 'Häufig',
};

export const RISK_ENGINE_STATUS_LABELS: Readonly<Record<string, string>> = {
  treffer: 'Treffer',
  luecke: 'Lücke',
  kandidat: 'Kandidat',
  unknown_risiko: 'Unknown-Risiko',
  berater: 'Berater-Definition',
};
