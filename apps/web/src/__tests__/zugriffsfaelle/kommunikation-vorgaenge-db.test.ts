// Fachkatalog: ACCESS-CLIENT-MODE-001, TAX-NOTICE-DECISION-001, CLIENT-FEEDBACK-001, MAIL-OUTBOX-001
import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { fall, formular, liefertDatei, nenntDenMandanten, pruefeZugriff } from './pruefe';
import { GET as fassungLaden } from '@/app/api/staff/form-revision-files/[id]/route';
import {
  createSubmissionAction,
  reviewSubmissionAction,
} from '@/app/staff/(protected)/forms/actions';
import {
  configureFeedbackAction,
  inviteNoticeDecisionAction,
  loadInteractionSourcesAction,
  reviewInteractionAction,
} from '@/app/staff/(protected)/interactions/actions';
import { resendMailOutboxAction } from '@/server/mail/resend-actions';
import { anfrage, dokument, PDF, pfad } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';

const tag = (tage: number) =>
  new Date(`${new Date(Date.now() + tage * 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`);
const amMandanten = (k: Kanzlei) => ({ tenantId: k.tenantId, clientId: k.vertraulich.id });

const vorlage = (k: Kanzlei) =>
  k.owner.formTemplate.create({
    data: {
      tenantId: k.tenantId,
      name: `Fragebogen ${randomUUID()}`,
      createdByStaff: k.personen.leitung,
      fields: { create: { position: 0, key: 'beleg', label: 'Beleg', type: 'FILE' } },
    },
  });
const formularVorgang = async (k: Kanzlei) =>
  k.owner.formSubmission.create({
    data: {
      ...amMandanten(k),
      templateId: (await vorlage(k)).id,
      name: `Fragebogen ${GEHEIM}`,
      createdByStaff: k.personen.zustaendig,
    },
  });
const einreichen = (k: Kanzlei, id: string, answers: Prisma.InputJsonObject = {}) =>
  k.owner.formSubmission.update({
    where: { id },
    data: {
      status: 'SUBMITTED',
      answers,
      submittedAt: new Date(),
      submittedByContact: k.vertraulich.kontaktId,
    },
  });

/** Eingereichtes Formular mit der festgehaltenen Fassung seiner Datei. */
async function eingereichteDatei(k: Kanzlei) {
  const { id: submissionId } = await formularVorgang(k);
  const { id: documentId, fassungId } = await dokument(k, {
    formSubmissionId: submissionId,
    formFieldKey: 'beleg',
  });
  const answers = { beleg: { documentId, fileName: `${GEHEIM}.pdf` } };
  const eingereicht = await einreichen(k, submissionId, answers);
  const { id: revisionId } = await k.owner.formSubmissionRevision.create({
    data: {
      tenantId: k.tenantId,
      submissionId,
      sequence: 1,
      schemaSnapshot: eingereicht.schemaSnapshot ?? [],
      answers,
      submittedAt: eingereicht.submittedAt!,
      submittedByContact: eingereicht.submittedByContact,
      capturedByStaff: k.personen.zustaendig,
    },
  });
  const sha256 = createHash('sha256').update(PDF).digest('hex');
  return k.owner.formSubmissionRevisionFile.create({
    data: { revisionId, fieldKey: 'beleg', documentVersionId: fassungId, sha256 },
  });
}

/** Geprüfter Bescheid mit Fristvorschlag und freigegebenem Dokument. */
async function bescheid(k: Kanzlei, clientId = k.vertraulich.id) {
  const { id: documentId } = await dokument(k, {
    clientId,
    title: 'Einkommensteuerbescheid',
    classification: 'GOBD_TAX',
    sharedWithClientAt: new Date(),
    sharedByStaff: k.personen.zustaendig,
  });
  return k.owner.taxNotice.create({
    data: {
      tenantId: k.tenantId,
      clientId,
      kind: 'EST',
      period: '2025',
      noticeDate: tag(-20),
      dateBasis: 'DISPATCH_DATE',
      deliveryEvidenceStatus: 'SUBSTANTIATED',
      deliveryEvidenceNote: 'Ausgangsvorgang anhand der Akte geprüft.',
      legalRemedyInstructionStatus: 'WIRKSAM',
      legalRemedyInstructionNote: 'Pflichtangaben und Einzelfall geprüft.',
      recipientName: 'Muster GmbH',
      recipientCountryCode: 'DE',
      recipientRegion: 'DE-BE',
      recipientLocality: 'Berlin',
      recipientHolidayContextStatus: 'CONFIRMED_FOR_DATE_AND_LOCATION',
      authorityName: 'Finanzamt Berlin',
      authorityCountryCode: 'DE',
      authorityRegion: 'DE-BE',
      authorityLocality: 'Berlin',
      authorityHolidayContextStatus: 'CONFIRMED_FOR_DATE_AND_LOCATION',
      holidayContextNote: 'Örtliche Feiertage für Datum und beide Orte geprüft.',
      calculatedNotificationDate: tag(-16),
      appealDeadline: tag(15),
      deadlineCalculationStatus: 'CALCULATED',
      deadlineCalculationVersion: 'tax-legal-assessment/2026-08-23-v1',
      manualReviewRequired: false,
      status: 'GEPRUEFT',
      reviewedAt: tag(-10),
      reviewedBy: k.personen.zustaendig,
      documentId,
      createdByStaff: k.personen.zustaendig,
    },
  });
}

const workflow = (
  k: Kanzlei,
  daten: { clientId?: string; name?: string; status?: 'COMPLETED'; completedAt?: Date } = {},
) =>
  k.owner.workflowInstance.create({
    data: {
      ...amMandanten(k),
      name: `Jahresabschluss ${GEHEIM}`,
      startedByStaff: k.personen.zustaendig,
      ...daten,
    },
  });

/** Offene Bitte um Rückmeldung an den Kontakt des Mandanten. */
async function rueckfrage(k: Kanzlei) {
  const { id: requestId } = await k.owner.request.create({
    data: {
      ...amMandanten(k),
      title: `Rückmeldung ${GEHEIM}`,
      description: 'Bitte um Rückmeldung.',
      createdByStaff: k.personen.zustaendig,
    },
  });
  return k.owner.clientInteraction.create({
    data: {
      ...amMandanten(k),
      contactId: k.vertraulich.kontaktId,
      kind: 'FEEDBACK',
      sourceId: (await workflow(k, { status: 'COMPLETED', completedAt: new Date() })).id,
      requestId,
      snapshot: {},
      expiresAt: tag(10),
      createdByStaff: k.personen.zustaendig,
    },
  });
}

const einladung = (noticeId: string, contactId: string) =>
  formular({
    noticeId,
    contactId,
    explanation: 'Der Ansatz der Fahrtkosten weicht ab.',
    due: `${tag(10).toISOString().slice(0, 10)}T12:00`,
  });

/** Versandauftrag zu einem Formular des Mandanten. */
async function versandauftrag(k: Kanzlei, status: 'FAILED' | 'PROVIDER_ACCEPTED') {
  const { id: resourceId } = await formularVorgang(k);
  const auftrag = { purpose: 'form-sent' as const, resourceType: 'form_submission', resourceId };
  const { id } = await k.owner.mailOutbox.create({
    data: {
      ...amMandanten(k),
      ...auftrag,
      kind: 'CLIENT_CONTACTS',
      staffHref: `/staff/forms/submissions/${resourceId}`,
      payload: { templateSlug: 'request-opened' },
      status,
      nextAttemptAt: null,
    },
  });
  return { ...auftrag, outboxIds: [id] };
}

pruefeZugriff('Formulare, Rückmeldungen und erneuter Versand', [
  fall(createSubmissionAction)({
    vorbereiten: vorlage,
    angaben: (_k, { id }, clientId) => [{ templateId: id, clientId }],
  }),
  fall(reviewSubmissionAction)({
    vorbereiten: async (k) => einreichen(k, (await formularVorgang(k)).id),
    angaben: (_k, { id, updatedAt }) => [{ id, updatedAt: updatedAt.toISOString() }],
  }),
  fall(fassungLaden)({
    variante: 'form-revision-files/[id]',
    vorbereiten: eingereichteDatei,
    angaben: (_k, { id }) => [anfrage(`/api/staff/form-revision-files/${id}`), pfad({ id })],
    liest: liefertDatei,
  }),
  fall(inviteNoticeDecisionAction)({
    vorbereiten: (k) => bescheid(k),
    angaben: (k, { id }) => [einladung(id, k.vertraulich.kontaktId)],
  }),
  fall(inviteNoticeDecisionAction)({
    variante: 'fremder Kontakt',
    vorbereiten: async (k) => ({
      [k.vertraulich.id]: (await bescheid(k)).id,
      [k.offen.id]: (await bescheid(k, k.offen.id)).id,
    }),
    fremderMandant: true,
    abweisung: /Kein Zugriff auf diesen Mandanten|Aktiver Kontakt dieses Mandanten erforderlich/,
    angaben: (k, bescheide, clientId) => [einladung(bescheide[clientId]!, k.vertraulich.kontaktId)],
  }),
  fall(loadInteractionSourcesAction)({
    variante: 'Bescheide',
    vorbereiten: (k) => bescheid(k),
    angaben: (_k, _v, clientId) => ['notice', clientId],
    liest: nenntDenMandanten,
  }),
  fall(loadInteractionSourcesAction)({
    variante: 'Workflows',
    vorbereiten: (k) => workflow(k),
    angaben: (_k, _v, clientId) => ['workflow', clientId],
    liest: nenntDenMandanten,
  }),
  fall(configureFeedbackAction)({
    vorbereiten: (k) => workflow(k),
    angaben: (k, { id }) => [formular({ instanceId: id, contactId: k.vertraulich.kontaktId })],
  }),
  fall(configureFeedbackAction)({
    variante: 'fremder Kontakt',
    vorbereiten: async (k) => ({
      [k.vertraulich.id]: (await workflow(k)).id,
      [k.offen.id]: (await workflow(k, { clientId: k.offen.id, name: 'Jahresabschluss' })).id,
    }),
    fremderMandant: true,
    abweisung: /Kein Zugriff auf diesen Mandanten|Kontakt gehört nicht zum Mandanten/,
    angaben: (k, workflows, clientId) => [
      formular({ instanceId: workflows[clientId]!, contactId: k.vertraulich.kontaktId }),
    ],
  }),
  fall(reviewInteractionAction)({
    vorbereiten: rueckfrage,
    angaben: (_k, { id }) => [formular({ id, revoke: '1' })],
  }),
  fall(resendMailOutboxAction)({
    vorbereiten: (k) => versandauftrag(k, 'FAILED'),
    angaben: (_k, v) => [v],
  }),
  fall(resendMailOutboxAction)({
    variante: 'bereits versendet',
    vorbereiten: (k) => versandauftrag(k, 'PROVIDER_ACCEPTED'),
    vorGegenprobe: async (k, { outboxIds }) => {
      await k.owner.mailOutbox.updateMany({
        where: { id: { in: outboxIds } },
        data: { status: 'FAILED' },
      });
    },
    angaben: (_k, v) => [v],
  }),
]);
