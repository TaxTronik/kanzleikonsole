// =============================================================================
// DSGVO-Auskunft (Art. 15/20) für einen Mandantenkontakt — Paketaufbau.
//
// Fachkatalog: DSGVO-CONTACT-EXPORT-001, DSGVO-REQUEST-EVIDENCE-001
//
// Welle 15 (Folgepunkt P-11): Die Erzeugung lief in einer 15-s-Transaktion des
// Webprozesses und wuchs linear mit dem Audit-Log. Der Paketaufbau liegt jetzt
// hier, unverändert aus der Server-Action übernommen (dieselben Abfragen,
// dieselbe Reihenfolge und Struktur, dieselbe Serialisierung), damit der Worker
// dsgvo-export ihn mit der App-Rolle im SYSTEM-Kontext ausführt. Der
// Gleichheitstest (dsgvo-contact-export.test.ts) vergleicht ihn mit der
// eingefrorenen Fassung vor Welle 15.
//
// Seither ergänzt (loadContactRecords): Mandantenpost, Bekanntgaben/Feedback,
// Formular- und Vorgangsfassungen und weitere eigene Vorgänge. Was das Paket
// bewusst nicht enthält, steht mit Grund in `coverage.notIncluded`.
// CONTACT_DATA_REGISTER ordnet jede Spalte mit Kontaktbezug einer der beiden
// Seiten zu; der Test meldet neue Spalten ohne Zuordnung.
// =============================================================================

import { createHash } from 'node:crypto';
import { equalsIgnoringCase } from './like-pattern';
import { readPrivacyConfigTx, renderPrivacyNotice } from './privacy-notice';
import type { TxClient } from './tenant-context';

export type DsgvoContactExportErrorCode = 'REQUEST_NOT_OPEN' | 'CONTACT_NOT_FOUND';

/** Fachlicher Abbruch des Paketaufbaus (Antrag nicht mehr offen, Kontakt fehlt). */
export class DsgvoContactExportError extends Error {
  constructor(
    readonly code: DsgvoContactExportErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DsgvoContactExportError';
  }
}

export interface DsgvoContactExportInput {
  tenantId: string;
  requestId: string;
  contactId: string;
  /** Staff-ID der Person, die das Paket angefordert hat (`exportedBy`). */
  exportedBy: string;
  /** Erzeugungszeitpunkt (`exportedAt`, resultPreparedAt). */
  generatedAt: Date;
}

export interface DsgvoContactExport {
  request: { id: string; status: string };
  contact: { id: string; email: string };
  /** Das Paket; bestehende Schlüssel bleiben, neue Klassen kommen hinzu. */
  exportData: Record<string, unknown>;
}

/**
 * Daten mit Bezug zum Kontakt, die das Paket bewusst nicht enthält. Jeder Eintrag
 * steht mit Grund in `coverage.notIncluded`, damit die Prüfung vor der Herausgabe
 * ihn sieht.
 */
export const CONTACT_EXPORT_EXCLUSIONS = {
  otherAuthors: {
    data: 'Mandantenpost und Ausfüllhilfen: Nachrichten anderer Kontakte, Antworten der Kanzlei an sie und Bearbeitungsstände, die nicht von diesem Kontakt stammen',
    reason:
      'Angaben anderer Personen in gemeinsamen Vorgängen. Betreffen sie auch diesen Kontakt, gesondert zusammenstellen.',
  },
  formDrafts: {
    data: 'Nicht abgesendete Formularentwürfe',
    reason:
      'Vor dem Absenden ist nicht festgehalten, welcher Kontakt etwas eingetragen hat. Offene Formulare des Mandats gesondert prüfen.',
  },
  readMarkers: {
    data: 'Lesestände der Mandantenpost',
    reason:
      'Nur der Zeitpunkt des letzten Öffnens eines Gesprächs. Die Nachrichten selbst sind enthalten.',
  },
  uploadDrafts: {
    data: 'Uploadentwürfe der Mandantenpost',
    reason:
      'Noch nicht abgesendete Dateien laufen nach 24 Stunden ab. Abgesendete Anhänge stehen bei ihrer Nachricht.',
  },
  tcmsReports: {
    data: 'TCMS-Portalmeldungen',
    reason:
      'Meldungen führt das TCMS. Hier steht nur ein verschlüsselter Zwischenstand der Zustellung; Auskunft zum Inhalt gibt die Kanzlei aus dem TCMS.',
  },
  portalSessions: {
    data: 'Sitzungen am Portal',
    reason:
      'Hash eines Zugangsgeheimnisses, höchstens 24 Stunden gespeichert. Der Zeitpunkt der letzten Anmeldung ist enthalten.',
  },
  payroll: {
    data: 'Lohnerfassung: Arbeitgeberzugänge und Bearbeitungsstände',
    reason:
      'Die Vorgänge enthalten Personaldaten von Beschäftigten. Eigene Angaben des Kontakts dort gesondert zusammenstellen.',
  },
  gwg: {
    data: 'Geldwäscheprüfung: Einladungen, Berechtigte, Vertretung und Ausweise',
    reason:
      'Die Einträge sind keinem Portalkontakt zugeordnet. Zuordnung und Auskunft gesondert prüfen.',
  },
  inboundMail: {
    data: 'E-Mail-Eingang und Versandprotokoll der Benachrichtigungen',
    reason:
      'Absender und Empfänger stehen dort nur als Text. Bei Bedarf nach der E-Mail-Adresse suchen.',
  },
  assistanceFiles: {
    data: 'Erzeugte Dateien der Ausfüllhilfen',
    reason:
      'Technische Ausgabe der enthaltenen Angaben; die Dateien liegen als Dokumente in der Akte.',
  },
  feedbackSelection: {
    data: 'Auswahl als Empfänger einer Feedback-Einladung',
    reason: 'Nur eine Einstellung am Workflow. Die Einladung und die Antwort sind enthalten.',
  },
  exportJobs: {
    data: 'Technische Aufträge dieser Auskunft',
    reason: 'Status, Prüfsumme und Speicherort des erzeugten Pakets, keine weiteren Angaben.',
  },
  calendarFeed: {
    data: 'Zähler des Kalender-Abonnements',
    reason: 'Technische Zahl, die ausgegebene Kalenderadressen ungültig macht.',
  },
  otherContacts: {
    data: 'Kontakte derselben Person bei anderen Mandanten',
    reason: 'Jeder Kontakt gehört zu genau einem Mandanten und braucht einen eigenen Antrag.',
  },
} as const satisfies Record<string, { data: string; reason: string }>;

type ContactDataDecision =
  /** Pfad im Paket, unter dem die Angabe steht. */
  | { included: string }
  /** Ausnahme, die im Paket mit Grund genannt wird. */
  | { excluded: keyof typeof CONTACT_EXPORT_EXCLUSIONS }
  /** Kein Portalkontakt, trotz passendem Spaltennamen. */
  | { noContact: string };

/**
 * Entscheidung je Spalte mit Bezug zu einem Mandantenkontakt: alle Spalten von
 * client_contact, Fremdschlüssel darauf, offene Akteur- und Autorenbezüge sowie
 * E-Mail- und Telefonfelder. Eine neue Spalte ohne Eintrag lässt
 * dsgvo-contact-export.test.ts fehlschlagen.
 */
export const CONTACT_DATA_REGISTER: Record<string, ContactDataDecision> = {
  'appointment_request.created_by_contact': { included: 'interactions.appointmentRequests' },
  'audit_log.actor_type': { included: 'auditTrail' },
  'bwa_plan.created_by_type': { included: 'interactions.bwaPlans' },
  'bwa_plan.updated_by_type': { included: 'interactions.bwaPlans' },
  'client.invoice_email': { noContact: 'Rechnungsadresse des Mandats' },
  'client_assistance_case.submitted_by_contact': { included: 'interactions.assistanceCases' },
  'client_assistance_output.actor_type': { excluded: 'assistanceFiles' },
  'client_assistance_revision.actor_type': { included: 'interactions.assistanceCases' },
  'client_consent.signed_by_contact': { included: 'interactions.consents' },
  'client_contact.accessible_display': { included: 'contact.displaySettings' },
  'client_contact.accessible_display_contrast': { included: 'contact.displaySettings' },
  'client_contact.accessible_display_font_size': { included: 'contact.displaySettings' },
  'client_contact.accessible_display_reduce_motion': { included: 'contact.displaySettings' },
  'client_contact.accessible_display_spacing': { included: 'contact.displaySettings' },
  'client_contact.active': { included: 'contact.active' },
  'client_contact.client_id': { included: 'contact.client' },
  'client_contact.created_at': { included: 'contact.createdAt' },
  'client_contact.email': { included: 'contact.email' },
  'client_contact.full_name': { included: 'contact.fullName' },
  'client_contact.ical_token_hash': { excluded: 'calendarFeed' },
  'client_contact.ical_token_version': { excluded: 'calendarFeed' },
  'client_contact.id': { included: 'contact.id' },
  'client_contact.last_login_at': { included: 'contact.lastLoginAt' },
  'client_contact.notifications_enabled': { included: 'contact.notificationsEnabled' },
  'client_contact.phone': { included: 'contact.phone' },
  'client_contact.role': { included: 'contact.role' },
  'client_contact.tenant_id': { noContact: 'Kennung der Kanzlei' },
  'client_contact.updated_at': { included: 'contact.updatedAt' },
  'client_handover.notified_contact_email': { included: 'interactions.handoverNotices' },
  'client_interaction.contact_id': { included: 'interactions.clientInteractions' },
  'client_master_change_request.contact_id': { included: 'interactions.masterChangeRequests' },
  'dsgvo_export.contact_id': { excluded: 'exportJobs' },
  'dsgvo_request.subject_email': { included: 'request.subjectEmail' },
  'dsgvo_request.subject_type': { included: 'interactions.otherDsgvoRequests' },
  'form_submission.submitted_by_contact': { included: 'interactions.formSubmissions' },
  'form_submission_revision.submitted_by_contact': {
    included: 'interactions.formSubmissionRevisions',
  },
  'gwg_onboarding_invite.invite_email': { excluded: 'gwg' },
  'login_link_request.contact_id': { included: 'interactions.loginLinkRequests' },
  'login_link_request.email': { included: 'interactions.loginLinkRequests' },
  'magic_link.contact_id': { included: 'interactions.magicLinks' },
  'magic_link.email': { included: 'interactions.magicLinks' },
  'payroll_employer_grant.contact_id': { excluded: 'payroll' },
  'payroll_revision.actor_type': { excluded: 'payroll' },
  'phone_note.caller_phone': { included: 'interactions.phoneNotes' },
  'portal_inbox_message.author_type': { included: 'interactions.portalThreads' },
  'portal_inbox_read.contact_id': { excluded: 'readMarkers' },
  'portal_inbox_thread.created_by_contact_id': { included: 'interactions.portalThreads' },
  'portal_inbox_upload_batch.created_by_contact_id': { excluded: 'uploadDrafts' },
  'portal_session.contact_id': { excluded: 'portalSessions' },
  'portal_session.origin_contact_id': { excluded: 'portalSessions' },
  'power_of_attorney.signer_contact_id': { included: 'interactions.powersOfAttorney' },
  'power_of_attorney.signer_email': { included: 'interactions.powersOfAttorney' },
  'request_response.author_type': { included: 'interactions.requestResponses' },
  'service_provider.contact_email': { noContact: 'Ansprechperson eines Dienstleisters' },
  'tcms_portal_report.contact_id': { excluded: 'tcmsReports' },
  'workflow_email_recipient.recipient_email': { included: 'interactions.workflowEmails' },
  'workflow_instance.feedback_contact_id': { excluded: 'feedbackSelection' },
};

/** Serialisiert und hasht exakt dieselben Download-Bytes. */
export function serializeDsgvoExport(value: unknown): {
  serialized: string;
  sha256: Buffer;
} {
  const serialized = JSON.stringify(value, null, 2);
  return {
    serialized,
    sha256: createHash('sha256').update(serialized, 'utf8').digest(),
  };
}

type ExportContact = { id: string; tenantId: string; clientId: string; email: string };

/**
 * Mandantenpost: eigene Nachrichten samt abgesendeten Anhängen, dazu die Antworten
 * der Kanzlei in selbst begonnenen Gesprächen. Nachrichten anderer Kontakte und
 * Antworten an sie bleiben draußen.
 */
async function loadPortalThreads(tx: TxClient, contact: ExportContact) {
  const ownMessage = { authorType: 'CLIENT_CONTACT', authorId: contact.id } as const;
  const threads = await tx.portalInboxThread.findMany({
    where: {
      tenantId: contact.tenantId,
      clientId: contact.clientId,
      OR: [{ createdByContactId: contact.id }, { messages: { some: ownMessage } }],
    },
    select: {
      id: true,
      subject: true,
      topic: true,
      status: true,
      createdByContactId: true,
      createdAt: true,
      lastMessageAt: true,
      resolvedAt: true,
      messages: {
        where: {
          OR: [
            ownMessage,
            { authorType: 'STAFF', thread: { is: { createdByContactId: contact.id } } },
          ],
        },
        select: {
          id: true,
          authorType: true,
          body: true,
          createdAt: true,
          attachments: {
            select: {
              id: true,
              originalName: true,
              mimeType: true,
              sizeBytes: true,
              decision: true,
              decidedAt: true,
              rejectionReason: true,
              createdAt: true,
            },
            orderBy: { position: 'asc' },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return threads.map(({ createdByContactId, messages, ...thread }) => ({
    ...thread,
    startedByContact: createdByContactId === contact.id,
    messages: messages.map(({ authorType, attachments, ...message }) => ({
      ...message,
      author: authorType,
      attachments: attachments.map((attachment) => ({
        ...attachment,
        sizeBytes: Number(attachment.sizeBytes),
      })),
    })),
  }));
}

/**
 * Vorgänge der Ausfüllhilfen, die der Kontakt eingereicht oder bearbeitet hat. Den
 * aktuellen Stand kann jemand anderes gespeichert haben; Angaben liefern deshalb nur
 * die eigenen Fassungen. Jedes Speichern legt eine Fassung an.
 */
async function loadAssistanceCases(tx: TxClient, contact: ExportContact) {
  const ownRevision = { actorType: 'CLIENT_CONTACT', actorId: contact.id };
  const cases = await tx.clientAssistanceCase.findMany({
    where: {
      tenantId: contact.tenantId,
      clientId: contact.clientId,
      OR: [{ submittedByContact: contact.id }, { history: { some: ownRevision } }],
    },
    select: {
      id: true,
      kind: true,
      title: true,
      status: true,
      confirmedAt: true,
      createdAt: true,
      history: {
        where: ownRevision,
        select: { revision: true, status: true, answers: true, occurredAt: true },
        orderBy: { revision: 'asc' },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return cases.map(({ history, ...item }) => ({ ...item, ownRevisions: history }));
}

/** Seit Welle 15 ergänzte Klassen mit eigenen Angaben des Kontakts. */
async function loadContactRecords(tx: TxClient, contact: ExportContact, requestId: string) {
  const { tenantId, clientId } = contact;
  return {
    portalThreads: await loadPortalThreads(tx, contact),
    // Bekanntgaben und Feedback-Einladungen samt Antwort.
    clientInteractions: await tx.clientInteraction.findMany({
      where: { tenantId, contactId: contact.id },
      select: {
        id: true,
        kind: true,
        revision: true,
        status: true,
        snapshot: true,
        response: true,
        message: true,
        respondedAt: true,
        reviewedAt: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    // Frühere Fassungen eigener Formularantworten.
    formSubmissionRevisions: await tx.formSubmissionRevision.findMany({
      where: { tenantId, submittedByContact: contact.id },
      select: { id: true, submissionId: true, sequence: true, answers: true, submittedAt: true },
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
    }),
    assistanceCases: await loadAssistanceCases(tx, contact),
    // Weitere Datenschutzanfragen derselben Person; die laufende steht unter `request`.
    otherDsgvoRequests: await tx.dsgvoRequest.findMany({
      where: {
        tenantId,
        subjectType: 'CLIENT_CONTACT',
        subjectRefId: contact.id,
        id: { not: requestId },
      },
      select: {
        id: true,
        type: true,
        status: true,
        subjectName: true,
        subjectEmail: true,
        description: true,
        receivedAt: true,
        responseSentAt: true,
        responseMethod: true,
        rejectionReason: true,
      },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
    }),
    // Kein Kontakt-FK: Zuordnung über Mandant und E-Mail-Adresse.
    handoverNotices: await tx.clientHandover.findMany({
      where: {
        tenantId,
        clientId,
        notifiedContactEmail: equalsIgnoringCase(contact.email),
      },
      select: {
        id: true,
        label: true,
        notifiedContactEmail: true,
        readyAt: true,
        pickedUpAt: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    bwaPlans: await tx.bwaPlan.findMany({
      where: {
        tenantId,
        clientId,
        OR: [
          { createdByType: 'CLIENT_CONTACT', createdBy: contact.id },
          { updatedByType: 'CLIENT_CONTACT', updatedBy: contact.id },
        ],
      },
      select: {
        id: true,
        name: true,
        year: true,
        status: true,
        notes: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    workflowEmails: await tx.workflowEmailRecipient.findMany({
      where: {
        recipientEmail: contact.email,
        item: { is: { instance: { is: { tenantId, clientId } } } },
      },
      select: {
        id: true,
        recipientName: true,
        recipientEmail: true,
        subject: true,
        bodyText: true,
        sentAt: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  };
}

/**
 * Sammelt die Datenklassen des Kontakts in der übergebenen Tenant-Transaktion
 * (RLS des Aufrufers). Verlangt einen offenen ACCESS-/PORTABILITY-Antrag für
 * genau diesen Kontakt.
 */
export async function buildDsgvoContactExport(
  tx: TxClient,
  input: DsgvoContactExportInput,
): Promise<DsgvoContactExport> {
  const { tenantId } = input;
  const request = await tx.dsgvoRequest.findFirst({
    where: {
      id: input.requestId,
      tenantId,
      subjectType: 'CLIENT_CONTACT',
      subjectRefId: input.contactId,
      type: { in: ['ACCESS', 'PORTABILITY'] },
      status: { in: ['RECEIVED', 'IN_PROGRESS'] },
    },
  });
  if (!request)
    throw new DsgvoContactExportError(
      'REQUEST_NOT_OPEN',
      'Passender offener DSGVO-Antrag nicht gefunden.',
    );

  const contact = await tx.clientContact.findUnique({
    where: { id: input.contactId },
    include: { client: { select: { id: true, name: true } } },
  });
  if (!contact) throw new DsgvoContactExportError('CONTACT_NOT_FOUND', 'Kontakt nicht gefunden.');

  // Alle Vorgänge dieser Person sammeln
  const responses = await tx.requestResponse.findMany({
    where: { authorType: 'CLIENT_CONTACT', authorId: input.contactId },
    select: {
      id: true,
      requestId: true,
      message: true,
      createdAt: true,
      request: { select: { title: true } },
    },
  });
  // N-7: Auskunftsanspruch nach Art. 15 DSGVO bezieht sich auf
  // personenbezogene Daten DES ANTRAGSTELLERS — nicht auf alle Dokumente
  // seines Mandanten. Bei einem Mandanten mit mehreren Kontakten bekäme
  // sonst jeder Kontakt im Export Metadaten von Dokumenten anderer
  // Personen.
  //
  // Wir filtern auf Dokumente, die im Audit-Trail eine Aktion DIESES
  // Kontakts haben (Upload via Portal, Antwort mit Anhang etc.) — das
  // ist die einzige zuverlässige Verknüpfung „Kontakt ↔ Dokument" im
  // Schema (Document.ownerStaffId zeigt auf Staff, nicht Contact).
  //
  // Ein Ereignis ist aber kein Beleg für Zugriff: Es nennt nur eine Kennung und entsteht
  // unter der Kennung der handelnden Person. Titel gibt es deshalb nur zu Dokumenten des
  // eigenen Mandanten, die dieser Kontakt selbst öffnen darf (Policies document_contact_select
  // und document_mandate_artifact_scope).
  const auditDocs = await tx.auditLog.findMany({
    where: {
      tenantId,
      actorType: 'CLIENT_CONTACT',
      actorId: input.contactId,
      resourceType: 'document',
    },
    select: { resourceId: true },
    distinct: ['resourceId'],
  });
  // Verglichen wird hier, nicht in der Abfrage: Die Ressource wählt das Portal frei. Ein Eintrag
  // ohne UUID oder sehr viele Einträge ließen sie abbrechen, und löschen lässt sich keiner.
  const acted = new Set(auditDocs.map((entry) => entry.resourceId));
  const visible = await tx.document.findMany({
    where: {
      clientId: contact.clientId,
      requiresPayrollAccess: false,
      hasMandateArtifact: false,
      OR: [
        { sharedWithClientAt: { not: null } },
        { formSubmissionId: { not: null } },
        { origin: 'PORTAL_ASSISTANCE' },
      ],
    },
    select: { id: true, title: true, classification: true, createdAt: true },
  });
  const documents = visible.filter(({ id }) => acted.has(id));
  const magicLinks = await tx.magicLink.findMany({
    where: {
      tenantId,
      OR: [{ contactId: input.contactId }, { contactId: null, email: contact.email }],
    },
    select: {
      id: true,
      email: true,
      expiresAt: true,
      consumedAt: true,
      createdAt: true,
    },
  });
  // Höchstens die Anforderung der letzten Minuten; der Worker löscht erledigte Aufträge.
  const loginLinkRequests = await tx.loginLinkRequest.findMany({
    where: { tenantId, OR: [{ contactId: input.contactId }, { email: contact.email }] },
    select: { id: true, email: true, status: true, createdAt: true },
  });

  // Art. 15/20: weitere Datenklassen mit Personenbezug des Antragstellers.
  // Verknüpfungs-Heuristiken (kommentiert, weil das Schema nicht überall
  // einen Kontakt-FK hat):
  //  - power_of_attorney: signerContactId (FK) ODER signerEmail-Match
  //    (citext → case-insensitiv) — Vollmachten tragen Name/E-Mail/IP
  //    des Unterzeichners.
  //  - appointment_request: createdByContact (FK).
  //  - form_submission: submittedByContact (FK); answers sind die von der
  //    Person selbst eingegebenen Daten (Art.-20-relevant).
  //  - phone_note: KEIN Kontakt-FK im Schema → Heuristik „gleicher Mandant
  //    + Anrufername == Kontaktname (case-insensitiv)". Kann Namens-
  //    gleiche Dritte treffen bzw. abweichende Schreibweisen verfehlen —
  //    der Sachbearbeiter prüft den Export vor Herausgabe ohnehin.
  const [
    powersOfAttorney,
    appointmentRequests,
    formSubmissions,
    phoneNotes,
    consents,
    masterChangeRequests,
    auditEntries,
    providers,
    tenant,
    privacyConfig,
  ] = await Promise.all([
    tx.powerOfAttorney.findMany({
      where: {
        OR: [{ signerContactId: input.contactId }, { signerEmail: contact.email }],
      },
      select: {
        id: true,
        subject: true,
        scope: true,
        status: true,
        signerName: true,
        signerEmail: true,
        signedAt: true,
        signedByIp: true,
        validFrom: true,
        validUntil: true,
      },
    }),
    tx.appointmentRequest.findMany({
      where: { createdByContact: input.contactId },
      select: {
        id: true,
        subject: true,
        notes: true,
        status: true,
        createdAt: true,
        decidedAt: true,
      },
    }),
    tx.formSubmission.findMany({
      where: { submittedByContact: input.contactId },
      select: {
        id: true,
        name: true,
        status: true,
        answers: true,
        submittedAt: true,
      },
    }),
    tx.phoneNote.findMany({
      where: {
        clientId: contact.clientId,
        callerName: equalsIgnoringCase(contact.fullName),
      },
      select: {
        id: true,
        subject: true,
        body: true,
        callerName: true,
        callerPhone: true,
        createdAt: true,
      },
    }),
    tx.clientConsent.findMany({
      where: { signedByContact: input.contactId },
      select: {
        id: true,
        noticeVersion: true,
        noticeSnapshot: true,
        consents: true,
        source: true,
        signedByName: true,
        isRevocation: true,
        note: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    tx.clientMasterChangeRequest.findMany({
      where: { contactId: input.contactId },
      select: {
        id: true,
        fields: true,
        note: true,
        status: true,
        createdAt: true,
        decidedAt: true,
        decisionNote: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    tx.auditLog.findMany({
      where: {
        tenantId,
        OR: [
          { actorType: 'CLIENT_CONTACT', actorId: input.contactId },
          { resourceType: 'client_contact', resourceId: input.contactId },
        ],
      },
      select: {
        id: true,
        occurredAt: true,
        actorType: true,
        actorId: true,
        action: true,
        resourceType: true,
        resourceId: true,
        before: true,
        after: true,
        ip: true,
        userAgent: true,
      },
      orderBy: { id: 'asc' },
    }),
    tx.serviceProvider.findMany({
      where: { tenantId, hasDataAccess: true },
      select: { name: true, category: true },
      orderBy: { name: 'asc' },
    }),
    tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    readPrivacyConfigTx(tx, tenantId),
  ]);

  const addedRecords = await loadContactRecords(tx, contact, request.id);

  const privacyNotice = renderPrivacyNotice({
    kanzleiName: tenant?.name ?? 'Kanzlei',
    config: privacyConfig,
    providers,
  });
  const generatedAt = input.generatedAt;
  const exportData = {
    request: {
      id: request.id,
      type: request.type,
      receivedAt: request.receivedAt,
      subjectName: request.subjectName,
      subjectEmail: request.subjectEmail,
    },
    contact: {
      id: contact.id,
      email: contact.email,
      fullName: contact.fullName,
      phone: contact.phone,
      role: contact.role,
      notificationsEnabled: contact.notificationsEnabled,
      client: { id: contact.client.id, name: contact.client.name },
      createdAt: contact.createdAt,
      updatedAt: contact.updatedAt,
      lastLoginAt: contact.lastLoginAt,
      active: contact.active,
      displaySettings: {
        accessibleDisplay: contact.accessibleDisplay,
        fontSize: contact.accessibleDisplayFontSize,
        spacing: contact.accessibleDisplaySpacing,
        contrast: contact.accessibleDisplayContrast,
        reduceMotion: contact.accessibleDisplayReduceMotion,
      },
    },
    interactions: {
      requestResponses: responses,
      // Nur Dokumente, die über einen personenbezogenen Audit-Akteur
      // direkt mit diesem Kontakt verbunden sind — nie pauschal die ganze
      // Mandantenakte mit Daten Dritter.
      documentsActedOnByContact: documents,
      magicLinks,
      loginLinkRequests,
      powersOfAttorney,
      appointmentRequests,
      formSubmissions,
      consents,
      masterChangeRequests,
      // Heuristik: gleicher Mandant + Anrufername == Kontaktname. Muss vor
      // Herausgabe personell auf Fehlzuordnungen geprüft werden.
      phoneNotes,
      ...addedRecords,
    },
    // Unverändert aus dem Audit-Log, auch Einträge von Mitarbeitenden zu diesem
    // Kontakt. Der Prüfhinweis dazu steht in `coverage.manualReviewRequired`.
    auditTrail: auditEntries.map((entry) => ({
      ...entry,
      id: entry.id.toString(),
    })),
    processingInformation: {
      purposes: [
        'Mandatsanbahnung und -bearbeitung',
        'Kommunikation und Dokumentenaustausch',
        'Erfüllung steuer-, berufs- und geldwäscherechtlicher Pflichten',
        'Abrechnung, Forderungsmanagement, IT-Sicherheit und Rechtsverteidigung',
      ],
      dataCategories: [
        'Stamm-, Identifikations- und Kontaktdaten',
        'Kommunikations-, Formular- und Portaldaten',
        'Mandats-, Vollmachts-, Dokument- und Abrechnungsmetadaten',
        'Technische Nachweisdaten wie Zeitstempel, IP-Adresse und User-Agent',
      ],
      recipientCategories: [
        'Finanzbehörden, Sozialversicherungsträger, Gerichte und sonstige mandatsbezogene Stellen',
        'Zur Verschwiegenheit verpflichtete Kanzleimitarbeiter und Berufsträger',
        ...providers.map((provider) => `${provider.name} (${provider.category})`),
      ],
      source:
        'Direkt von der betroffenen Person, vom vertretenen Mandanten sowie aus mandatsbezogenen Vorgängen und gesetzlichen Quellen.',
      retention:
        'Je Datenklasse nach Mandats-, Steuer-, Handels-, Berufs- und GwG-Aufbewahrung; Einschränkung oder Löschung nach Wegfall sämtlicher Zwecke und Pflichten.',
      automatedDecisionMaking: false,
      privacyNoticeSnapshot: privacyNotice,
      privacyContact: privacyConfig.privacyContact,
      supervisoryAuthority: privacyConfig.supervisoryAuthority,
    },
    coverage: {
      automaticLinks:
        'Der Export enthält sicher bzw. heuristisch mit diesem Kontakt verknüpfte Systemdaten.',
      manualReviewRequired: [
        'Telefonnotizen auf Namensgleichheit und mögliche Daten Dritter prüfen.',
        'Dokumentinhalte, Freitexte und Alt-/Importdaten auf weitere personenbezogene Angaben prüfen.',
        'Rechtsgrundlagen, Empfänger und konkrete Aufbewahrungsfristen fallbezogen ergänzen.',
        'Vor Herausgabe Daten Dritter schwärzen und Identität des Antragstellers prüfen.',
        'auditTrail: IP-Adressen, User-Agent und Akteur-IDs können Mitarbeitende betreffen; ' +
          'before und after können Angaben anderer Personen enthalten. Prüfen und bei Bedarf schwärzen.',
        'Mandantenpost, Bekanntgaben, Ausfüllhilfen und Planungen auf Angaben zu Beschäftigten, ' +
          'Angehörigen und anderen Dritten prüfen.',
      ],
      notIncluded: Object.values(CONTACT_EXPORT_EXCLUSIONS).map(({ data, reason }) => ({
        data,
        reason,
      })),
    },
    exportedAt: generatedAt.toISOString(),
    exportedBy: input.exportedBy,
  };

  return {
    request: { id: request.id, status: request.status },
    contact: { id: contact.id, email: contact.email },
    exportData,
  };
}
