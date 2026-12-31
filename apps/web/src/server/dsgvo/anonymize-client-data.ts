// =============================================================================
// Personentragende Nebentabellen der Mandanten-Anonymisierung (DSGVO Art. 17)
// — innerhalb der bestehenden Anonymisierungs-Tx von
// /staff/admin/dsgvo-retention (confirmClientAnonymizationAction).
//
// Läuft NUR nach Ablauf ALLER einschlägigen Aufbewahrungsfristen (insbesondere
// Handakte nach § 66 StBerG sowie dokumenttypabhängig 6/8/10 J. nach § 147 AO
// und grundsätzlich 5 J. nach § 8 Abs. 4 GwG) — personenbezogene Reste in
// Nebentabellen haben dann keine Rechtsgrundlage mehr. NOT-NULL-Felder bekommen den Platzhalter
// „Anonymisiert", nullable Felder werden genullt.
//
// Welche Spalten behandelt, gelöscht oder mit Grund ausgenommen sind, steht
// vollständig in client-data-register.ts; ein Test gleicht das Register mit dem
// Datenbankschema ab.
//
// Jede Klasse ändert nur Zeilen, in denen noch etwas steht. Damit ist der Lauf
// wiederholbar, die Zähler nennen echte Änderungen, und dieselben Bedingungen
// finden früher anonymisierte Mandate mit Resten (CLIENT_RESIDUE_WHERE).
// =============================================================================

import { Prisma } from '@taxtronik/db/prisma-client';
import type { Prisma as PrismaTypes } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { lockClientRiskAnalysesTx } from '@taxtronik/db/risk-analysis';

/** Zähler je Datenklasse — landen im Audit-Event `client.anonymize`. */
export interface ClientSideTableAnonymization {
  poaSignersAnonymized: number;
  gwgInvitesDeleted: number;
  /** Name, Antworten oder Prüfnotiz des Formulars. */
  formSubmissionAnswersAnonymized: number;
  formSubmissionRevisionsAnonymized: number;
  consentsAnonymized: number;
  appointmentsAnonymized: number;
  appointmentRequestsDeleted: number;
  remindersAnonymized: number;
  reminderNotesAnonymized: number;
  pendingBindersAnonymized: number;
  handoversAnonymized: number;
  riskAnalysesCleared: number;
  riskMarkingsCleared: number;
  riskResearchRequestsAnonymized: number;
  riskResearchResultsAnonymized: number;
  workflowsAnonymized: number;
  workflowItemsAnonymized: number;
  workflowCommentsAnonymized: number;
  /** Versandzeilen (Empfänger, Inhalt) und n8n-Übergaben. */
  workflowDeliveriesDeleted: number;
  requestsAnonymized: number;
  requestResponsesAnonymized: number;
  requestCommentsAnonymized: number;
}

const PLACEHOLDER = 'Anonymisiert';
const ANONYMIZED_JSON = { anonymized: true };

/** Exaktes Zielbild der PoA-Personendaten-Redaktion nach Fristablauf. */
export const POA_RETENTION_REDACTION: PrismaTypes.PowerOfAttorneyUncheckedUpdateManyInput = {
  signerContactId: null,
  signerName: 'Anonymisiert',
  signerEmail: 'anonymisiert@taxtronik.local',
  subject: 'Anonymisiert',
  scope: 'Anonymisiert',
  signingTokenHash: null,
  signingTokenExpiresAt: null,
  signingOtpHash: null,
  signingOtpExpiresAt: null,
  signingOtpAttempts: 0,
  signingOtpAttemptsTotal: 0,
  signingContentSnapshot: null,
  signingContentSha256: null,
  signingDocumentVersionId: null,
  signedAt: null,
  signedContentSha256: null,
  signedDocumentVersionId: null,
  signedByIp: null,
  signedByUserAgent: null,
  documentId: null,
  revokedReason: null,
};

/** Erkennt PoAs, in denen noch redaktionspflichtige Personen-/Inhaltsdaten liegen. */
export const POA_PERSONAL_DATA_PRESENT_WHERE = {
  OR: [
    { signerContactId: { not: null } },
    { signerName: { not: 'Anonymisiert' } },
    { signerEmail: { not: 'anonymisiert@taxtronik.local' } },
    { subject: { not: 'Anonymisiert' } },
    { scope: { not: 'Anonymisiert' } },
    { signingTokenHash: { not: null } },
    { signingTokenExpiresAt: { not: null } },
    { signingOtpHash: { not: null } },
    { signingOtpExpiresAt: { not: null } },
    { signingOtpAttempts: { not: 0 } },
    { signingOtpAttemptsTotal: { not: 0 } },
    { signingContentSnapshot: { not: null } },
    { signingContentSha256: { not: null } },
    { signingDocumentVersionId: { not: null } },
    { signedAt: { not: null } },
    { signedContentSha256: { not: null } },
    { signedDocumentVersionId: { not: null } },
    { signedByIp: { not: null } },
    { signedByUserAgent: { not: null } },
    { documentId: { not: null } },
    { revokedReason: { not: null } },
  ],
} satisfies PrismaTypes.PowerOfAttorneyWhereInput;

/**
 * Redigiert ausschließlich noch vorhandene PoA-Personendaten. Wird sowohl von
 * der NATPERS-Gesamtanonymisierung als auch vom separaten Signer-Pfad für
 * JURPERS/PERSGES verwendet.
 */
export async function redactClientPoaPersonalDataInTx(
  tx: TxClient,
  clientId: string,
): Promise<number> {
  const poa = await tx.powerOfAttorney.updateMany({
    where: { clientId, AND: [POA_PERSONAL_DATA_PRESENT_WHERE] },
    data: POA_RETENTION_REDACTION,
  });
  return poa.count;
}

// --- Restdaten je Tabelle --------------------------------------------------

/** Der Name kommt bei Workflow-Schritten vom Typ „Anforderung“ aus deren freiem Titel. */
const FORM_SUBMISSION_PRESENT = {
  OR: [
    { name: { not: PLACEHOLDER } },
    { answers: { not: ANONYMIZED_JSON } },
    { reviewNotes: { not: null } },
  ],
} satisfies PrismaTypes.FormSubmissionWhereInput;

const FORM_REVISION_PRESENT = {
  answers: { not: ANONYMIZED_JSON },
} satisfies PrismaTypes.FormSubmissionRevisionWhereInput;

/** signedByName wird zuletzt ersetzt und zeigt deshalb an, ob ein Stand offen ist. */
const CONSENT_PRESENT = {
  OR: [{ signedByName: { not: PLACEHOLDER } }, { note: { not: null } }],
} satisfies PrismaTypes.ClientConsentWhereInput;

const APPOINTMENT_PRESENT = {
  OR: [{ title: { not: PLACEHOLDER } }, { notes: { not: null } }, { location: { not: null } }],
} satisfies PrismaTypes.AppointmentWhereInput;

const REMINDER_PRESENT = {
  OR: [{ subject: { not: PLACEHOLDER } }, { notes: { not: null } }],
} satisfies PrismaTypes.ClientReminderWhereInput;

const REMINDER_NOTE_PRESENT = {
  body: { not: PLACEHOLDER },
} satisfies PrismaTypes.ClientReminderNoteWhereInput;

const PENDING_BINDER_PRESENT = {
  OR: [{ label: { not: PLACEHOLDER } }, { contents: { not: null } }],
} satisfies PrismaTypes.PendingBinderWhereInput;

const HANDOVER_PRESENT = {
  OR: [
    { label: { not: PLACEHOLDER } },
    { contents: { not: null } },
    { notifiedContactEmail: { not: null } },
  ],
} satisfies PrismaTypes.ClientHandoverWhereInput;

const RISK_ANALYSIS_PRESENT = {
  OR: [
    { sourceText: { not: '' } },
    { sourceDoc: { not: Prisma.DbNull } },
    { title: { not: null } },
  ],
} satisfies PrismaTypes.RiskAnalysisWhereInput;

/** Der Begriff ist nur bei Markierungen der Kanzlei Freitext, sonst Katalogbegriff. */
const ADVISOR_TERM_PRESENT = {
  herkunft: 'BERATER',
  begriff: { not: PLACEHOLDER },
} satisfies PrismaTypes.RiskMarkingWhereInput;

const RISK_MARKING_PRESENT = {
  OR: [
    { matchedText: { not: '' } },
    { notiz: { not: null } },
    { kontrolle: { not: null } },
    { label: { not: null } },
    ADVISOR_TERM_PRESENT,
  ],
} satisfies PrismaTypes.RiskMarkingWhereInput;

const RESEARCH_REQUEST_PRESENT = {
  OR: [
    { title: { not: null } },
    { prompt: { not: null } },
    { anonymizedPayload: { not: ANONYMIZED_JSON } },
    { mapping: { not: {} } },
  ],
} satisfies PrismaTypes.RiskResearchRequestWhereInput;

const RESEARCH_RESULT_PRESENT = {
  OR: [{ title: { not: null } }, { body: { not: PLACEHOLDER } }, { source: { not: null } }],
} satisfies PrismaTypes.RiskResearchResultWhereInput;

const WORKFLOW_PRESENT = {
  OR: [{ name: { not: PLACEHOLDER } }, { notes: { not: null } }],
} satisfies PrismaTypes.WorkflowInstanceWhereInput;

const WORKFLOW_ITEM_PRESENT = {
  OR: [
    { title: { not: PLACEHOLDER } },
    { description: { not: null } },
    { notes: { not: null } },
    { config: { not: {} } },
  ],
} satisfies PrismaTypes.WorkflowItemWhereInput;

const WORKFLOW_COMMENT_PRESENT = {
  body: { not: PLACEHOLDER },
} satisfies PrismaTypes.WorkflowItemCommentWhereInput;

/**
 * Offene Anforderungen erreicht die Löschklasse des Workers nie
 * (DSGVO-OPERATIONAL-RETENTION-001 löscht nur terminale). Abgeschlossene bleiben
 * bis zu ihrem eigenen Stichtag unverändert und werden dann ganz gelöscht.
 * Anforderungen zu einer persönlichen Rückmeldung oder Jahreskampagne sind Teil
 * eines festen Nachweises und bleiben mit ihm einer Fachentscheidung vorbehalten.
 */
const REQUEST_IN_SCOPE = {
  status: { notIn: ['CLOSED', 'CANCELLED'] },
  clientInteraction: { is: null },
  yearEndCampaignEntry: { is: null },
} satisfies PrismaTypes.RequestWhereInput;

const REQUEST_PRESENT = {
  OR: [{ title: { not: PLACEHOLDER } }, { description: { not: PLACEHOLDER } }],
} satisfies PrismaTypes.RequestWhereInput;

const REQUEST_RESPONSE_PRESENT = {
  message: { not: PLACEHOLDER },
} satisfies PrismaTypes.RequestResponseWhereInput;

const REQUEST_COMMENT_PRESENT = {
  body: { not: PLACEHOLDER },
} satisfies PrismaTypes.RequestInternalCommentWhereInput;

/**
 * Mandate, in deren behandelten Nebentabellen noch Freitext oder Personendaten
 * stehen: Die Feldliste war beim damaligen Lauf kleiner, oder es kam danach etwas
 * hinzu. Ein vollständig anonymisiertes Mandat erfüllt keine der Bedingungen.
 */
export const CLIENT_RESIDUE_WHERE = {
  OR: [
    { poas: { some: POA_PERSONAL_DATA_PRESENT_WHERE } },
    { gwgInvites: { some: {} } },
    { formSubmissions: { some: FORM_SUBMISSION_PRESENT } },
    { formSubmissions: { some: { revisions: { some: FORM_REVISION_PRESENT } } } },
    { clientConsents: { some: CONSENT_PRESENT } },
    { appointments: { some: APPOINTMENT_PRESENT } },
    { appointmentRequests: { some: {} } },
    { reminders: { some: REMINDER_PRESENT } },
    { reminders: { some: { discussion: { some: REMINDER_NOTE_PRESENT } } } },
    { pendingBinders: { some: PENDING_BINDER_PRESENT } },
    { handovers: { some: HANDOVER_PRESENT } },
    { riskAnalyses: { some: RISK_ANALYSIS_PRESENT } },
    { riskAnalyses: { some: { markings: { some: RISK_MARKING_PRESENT } } } },
    {
      riskAnalyses: {
        some: { markings: { some: { researchResults: { some: RESEARCH_RESULT_PRESENT } } } },
      },
    },
    { riskAnalyses: { some: { researchRequests: { some: RESEARCH_REQUEST_PRESENT } } } },
    {
      riskAnalyses: {
        some: { researchRequests: { some: { results: { some: RESEARCH_RESULT_PRESENT } } } },
      },
    },
    { workflowInstances: { some: WORKFLOW_PRESENT } },
    { workflowInstances: { some: { items: { some: WORKFLOW_ITEM_PRESENT } } } },
    {
      workflowInstances: {
        some: { items: { some: { comments: { some: WORKFLOW_COMMENT_PRESENT } } } },
      },
    },
    { workflowInstances: { some: { items: { some: { emailRecipients: { some: {} } } } } } },
    { workflowInstances: { some: { items: { some: { n8nDispatch: { isNot: null } } } } } },
    { requests: { some: { AND: [REQUEST_IN_SCOPE, REQUEST_PRESENT] } } },
    {
      requests: { some: { ...REQUEST_IN_SCOPE, responses: { some: REQUEST_RESPONSE_PRESENT } } },
    },
    {
      requests: {
        some: { ...REQUEST_IN_SCOPE, internalComments: { some: REQUEST_COMMENT_PRESENT } },
      },
    },
  ],
} satisfies PrismaTypes.ClientWhereInput;

// --- Redaktion -------------------------------------------------------------

/**
 * Formulare: Name, Antworten und Prüfnotiz sowie jede eingereichte Fassung. Die
 * Fassungen sind für die App-Rolle unveränderlich; app.anonymize_client_form_
 * revisions prüft Rolle, Anonymisierungsvermerk und Frist selbst noch einmal.
 */
async function anonymizeForms(
  tx: TxClient,
  clientId: string,
  contactIds: string[],
): Promise<
  Pick<
    ClientSideTableAnonymization,
    'formSubmissionAnswersAnonymized' | 'formSubmissionRevisionsAnonymized'
  >
> {
  // Metadaten (Template, Status, Zeitstempel) bleiben. Über clientId ODER über
  // die Kontakte des Mandanten eingereicht.
  const submissions = await tx.formSubmission.updateMany({
    where: {
      AND: [
        { OR: [{ clientId }, { submittedByContact: { in: contactIds } }] },
        FORM_SUBMISSION_PRESENT,
      ],
    },
    data: { name: PLACEHOLDER, answers: ANONYMIZED_JSON, reviewNotes: null },
  });
  const [revisions] = await tx.$queryRaw<{ count: number }[]>`
    SELECT app.anonymize_client_form_revisions(${clientId}::uuid) AS "count"`;
  return {
    formSubmissionAnswersAnonymized: submissions.count,
    formSubmissionRevisionsAnonymized: revisions?.count ?? 0,
  };
}

/** Ersetzt je Eintrag das Kennfeld und leert die übrigen Angaben. */
function redactConsentEntries(entries: unknown, keyField: string): PrismaTypes.InputJsonValue {
  if (!Array.isArray(entries)) return [];
  return entries.map((entry: unknown) => {
    const fields = typeof entry === 'object' && entry !== null ? Object.keys(entry) : [];
    return {
      ...Object.fromEntries(fields.map((field) => [field, ''])),
      [keyField]: PLACEHOLDER,
    };
  });
}

/**
 * Einwilligungen: Name, Notiz und die frei benannten Dritten und Spezialisten.
 * Umfang, Zeitpunkt, Hinweisversion und Kanzleitext bleiben als Nachweis stehen.
 */
async function anonymizeConsents(tx: TxClient, clientId: string): Promise<number> {
  const rows = await tx.clientConsent.findMany({
    where: { clientId, ...CONSENT_PRESENT },
    select: { id: true, consents: true },
  });
  for (const row of rows) {
    const consents =
      typeof row.consents === 'object' && row.consents !== null && !Array.isArray(row.consents)
        ? row.consents
        : {};
    await tx.clientConsent.update({
      where: { id: row.id },
      data: {
        signedByName: PLACEHOLDER,
        note: null,
        consents: {
          ...consents,
          thirdParties: redactConsentEntries(consents['thirdParties'], 'recipient'),
          specialists: redactConsentEntries(consents['specialists'], 'entity'),
        },
      },
    });
  }
  return rows.length;
}

/** Wiedervorlagen samt Diskussion, Termine, Pendelordner und Übergaben. */
async function anonymizeOrganization(
  tx: TxClient,
  clientId: string,
): Promise<
  Pick<
    ClientSideTableAnonymization,
    | 'appointmentsAnonymized'
    | 'appointmentRequestsDeleted'
    | 'remindersAnonymized'
    | 'reminderNotesAnonymized'
    | 'pendingBindersAnonymized'
    | 'handoversAnonymized'
  >
> {
  // notes/location können z. B. die Privatadresse als Treffpunkt nennen.
  // Zeiträume bleiben.
  const appointments = await tx.appointment.updateMany({
    where: { clientId, ...APPOINTMENT_PRESENT },
    data: { title: PLACEHOLDER, notes: null, location: null },
  });
  // Terminanfragen kommen vom Portal-Kontakt (subject/notes/proposedSlots)
  // und sind nach der Anonymisierung zwecklos → löschen.
  // appointment.from_request_id hat ON DELETE SET NULL — daraus entstandene
  // Termine bleiben (oben anonymisiert), verlieren nur die Referenz.
  const appointmentRequests = await tx.appointmentRequest.deleteMany({ where: { clientId } });
  const reminders = await tx.clientReminder.updateMany({
    where: { clientId, ...REMINDER_PRESENT },
    data: { subject: PLACEHOLDER, notes: null },
  });
  const reminderNotes = await tx.clientReminderNote.updateMany({
    where: { reminder: { clientId }, ...REMINDER_NOTE_PRESENT },
    data: { body: PLACEHOLDER },
  });
  const pendingBinders = await tx.pendingBinder.updateMany({
    where: { clientId, ...PENDING_BINDER_PRESENT },
    data: { label: PLACEHOLDER, contents: null },
  });
  // notifiedContactEmail ist eine Klartext-Kopie der Kontakt-E-Mail.
  const handovers = await tx.clientHandover.updateMany({
    where: { clientId, ...HANDOVER_PRESENT },
    data: { label: PLACEHOLDER, contents: null, notifiedContactEmail: null },
  });
  return {
    appointmentsAnonymized: appointments.count,
    appointmentRequestsDeleted: appointmentRequests.count,
    remindersAnonymized: reminders.count,
    reminderNotesAnonymized: reminderNotes.count,
    pendingBindersAnonymized: pendingBinders.count,
    handoversAnonymized: handovers.count,
  };
}

/**
 * Subsumtion: Sachverhalt, Titel, Markierungen sowie Rechercheauftrag, Ersetzungs-
 * tabelle und Ergebnis. Analyse-Metadaten (Hash, Engine-/Katalog-Version,
 * Archiv-Referenzen) und der Status bleiben als Nachweis bestehen.
 *
 * RISK-ARCHIVE-SNAPSHOT-001 / DSGVO-MANDATE-ANONYMIZATION-001: exact live-data
 * redaction exception of the archive guards, serialized with snapshots.
 */
async function anonymizeRiskAnalyses(
  tx: TxClient,
  clientId: string,
): Promise<
  Pick<
    ClientSideTableAnonymization,
    | 'riskAnalysesCleared'
    | 'riskMarkingsCleared'
    | 'riskResearchRequestsAnonymized'
    | 'riskResearchResultsAnonymized'
  >
> {
  await lockClientRiskAnalysesTx(tx, clientId);
  const analyses = await tx.riskAnalysis.updateMany({
    where: { clientId, ...RISK_ANALYSIS_PRESENT },
    data: { sourceText: '', sourceDoc: Prisma.DbNull, title: null },
  });
  // Markierungen zitieren den Sachverhalt wörtlich (matchedText) bzw. tragen
  // Freitext — sie würden das Leeren von sourceText sonst unterlaufen.
  const cleared = { matchedText: '', notiz: null, kontrolle: null, label: null };
  const advisorMarkings = await tx.riskMarking.updateMany({
    where: { analysis: { clientId }, ...ADVISOR_TERM_PRESENT },
    data: { ...cleared, begriff: PLACEHOLDER },
  });
  const markings = await tx.riskMarking.updateMany({
    where: { analysis: { clientId }, ...RISK_MARKING_PRESENT },
    data: cleared,
  });
  const researchRequests = await tx.riskResearchRequest.updateMany({
    where: { analysis: { clientId }, ...RESEARCH_REQUEST_PRESENT },
    data: { title: null, prompt: null, anonymizedPayload: ANONYMIZED_JSON, mapping: {} },
  });
  // Ergebnisse hängen an der Anfrage oder, bei Zuarbeit aus der Kanzlei, nur an
  // der Markierung.
  const researchResults = await tx.riskResearchResult.updateMany({
    where: {
      AND: [
        {
          OR: [{ request: { analysis: { clientId } } }, { marking: { analysis: { clientId } } }],
        },
        RESEARCH_RESULT_PRESENT,
      ],
    },
    data: { title: null, body: PLACEHOLDER, source: null },
  });
  return {
    riskAnalysesCleared: analyses.count,
    riskMarkingsCleared: advisorMarkings.count + markings.count,
    riskResearchRequestsAnonymized: researchRequests.count,
    riskResearchResultsAnonymized: researchResults.count,
  };
}

/** Workflows: Namen, Schritte, Kommentare; Versandzeilen haben keinen Zweck mehr. */
async function anonymizeWorkflows(
  tx: TxClient,
  clientId: string,
): Promise<
  Pick<
    ClientSideTableAnonymization,
    | 'workflowsAnonymized'
    | 'workflowItemsAnonymized'
    | 'workflowCommentsAnonymized'
    | 'workflowDeliveriesDeleted'
  >
> {
  const workflows = await tx.workflowInstance.updateMany({
    where: { clientId, ...WORKFLOW_PRESENT },
    data: { name: PLACEHOLDER, notes: null },
  });
  const items = await tx.workflowItem.updateMany({
    where: { instance: { clientId }, ...WORKFLOW_ITEM_PRESENT },
    data: { title: PLACEHOLDER, description: null, notes: null, config: {} },
  });
  const comments = await tx.workflowItemComment.updateMany({
    where: { item: { instance: { clientId } }, ...WORKFLOW_COMMENT_PRESENT },
    data: { body: PLACEHOLDER },
  });
  const deliveries = { item: { instance: { clientId } } };
  const emails = await tx.workflowEmailRecipient.deleteMany({ where: deliveries });
  const dispatches = await tx.workflowN8nDispatch.deleteMany({ where: deliveries });
  return {
    workflowsAnonymized: workflows.count,
    workflowItemsAnonymized: items.count,
    workflowCommentsAnonymized: comments.count,
    workflowDeliveriesDeleted: emails.count + dispatches.count,
  };
}

/** Nie abgeschlossene Anforderungen samt Antworten und internen Kommentaren. */
async function anonymizeOpenRequests(
  tx: TxClient,
  clientId: string,
): Promise<
  Pick<
    ClientSideTableAnonymization,
    'requestsAnonymized' | 'requestResponsesAnonymized' | 'requestCommentsAnonymized'
  >
> {
  const request = { clientId, ...REQUEST_IN_SCOPE };
  const requests = await tx.request.updateMany({
    where: { ...request, ...REQUEST_PRESENT },
    data: { title: PLACEHOLDER, description: PLACEHOLDER },
  });
  const responses = await tx.requestResponse.updateMany({
    where: { request, ...REQUEST_RESPONSE_PRESENT },
    data: { message: PLACEHOLDER },
  });
  const comments = await tx.requestInternalComment.updateMany({
    where: { request, ...REQUEST_COMMENT_PRESENT },
    data: { body: PLACEHOLDER },
  });
  return {
    requestsAnonymized: requests.count,
    requestResponsesAnonymized: responses.count,
    requestCommentsAnonymized: comments.count,
  };
}

/**
 * Anonymisiert/löscht die personentragenden Nebentabellen eines Mandanten.
 * `contactIds`: die (mit-anonymisierten) Kontakte des Mandanten — für
 * Submissions, die über `submittedByContact` statt `clientId` hängen.
 *
 * Voraussetzung: `client.anonymizedAt` ist in derselben Transaktion gesetzt. Die
 * Schutz-Ausnahmen der Datenbank verlangen diesen Vermerk.
 */
export async function anonymizeClientSideTablesInTx(
  tx: TxClient,
  opts: { clientId: string; contactIds: string[] },
): Promise<ClientSideTableAnonymization> {
  const { clientId, contactIds } = opts;

  // Vollmachten: Nach Ablauf aller Retentionfristen wird auch der beim Versand
  // gebundene Personen-/Inhaltssnapshot redigiert. Die Dokumentobjekte selbst
  // durchlaufen vorher ihren eigenen Retentionpfad; die verbliebene Referenz
  // wird hier nur gelöst. NOT-NULL-Textfelder bekommen einen Platzhalter.
  // Das exakte Gesamtmuster ist zugleich die eng begrenzte DB-Trigger-Ausnahme
  // von der ansonsten dauerhaften PoA-Immutability.
  const poaSignersAnonymized = await redactClientPoaPersonalDataInTx(tx, clientId);

  // GwG-Onboarding-Invites: tragen inviteEmail/-Name + Submit-IP/UA und haben
  // nach Mandatsende + Fristablauf keinen Zweck mehr → löschen (keine
  // eingehenden FKs auf gwg_onboarding_invite; die GwG-Aufzeichnungen selbst
  // sind laut Vorbedingung bereits über die GwG-Queue vernichtet).
  const gwgInvites = await tx.gwgOnboardingInvite.deleteMany({ where: { clientId } });

  return {
    poaSignersAnonymized,
    gwgInvitesDeleted: gwgInvites.count,
    ...(await anonymizeForms(tx, clientId, contactIds)),
    consentsAnonymized: await anonymizeConsents(tx, clientId),
    ...(await anonymizeOrganization(tx, clientId)),
    ...(await anonymizeRiskAnalyses(tx, clientId)),
    ...(await anonymizeWorkflows(tx, clientId)),
    ...(await anonymizeOpenRequests(tx, clientId)),
  };
}
