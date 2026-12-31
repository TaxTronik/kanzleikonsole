// =============================================================================
// Angriff als Kontakt über die Portal-Actions und -Routen.
//
// Je Einstieg mit einer Kennung: Kontakte eines anderen Mandanten und einer anderen
// Kanzlei nennen die Kennung eines Datensatzes am vertraulichen Mandanten. Verlangt sind
// Abweisung, keine festgeschriebene Zeile, keine Wirkung nach außen und kein Name des
// Mandanten in der Antwort. Die Gegenprobe mit denselben Angaben gelingt dem Kontakt, dem
// der Datensatz gehört.
//
// Fachkatalog: ACCESS-TENANT-RLS-001, DOC-PORTAL-SHARING-001, PORTAL-INBOX-SUBMISSION-001,
// REQ-LIFECYCLE-001, PAYROLL-INTAKE-001, CLIENT-ASSISTANCE-001
// =============================================================================

import { ABWEISUNG, ausgang, formular, nachlauf } from './zugriffsfaelle/pruefe';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { schreibprotokoll, type Schreibprotokoll } from '@taxtronik/db/testing/schreibprotokoll';
import { GET as hilfeLaden } from '@/app/api/portal/client-assistance/[id]/route';
import { GET as dokumentLaden } from '@/app/api/portal/documents/[id]/download/route';
import { GET as vorschau } from '@/app/api/portal/documents/[id]/preview-url/route';
import { POST as dokumentHochladen } from '@/app/api/portal/documents/commit/route';
import { GET as fassungLaden } from '@/app/api/portal/form-revision-files/[id]/route';
import { GET as postanlageLaden } from '@/app/api/portal/inbox/attachments/[id]/route';
import { POST as postanlageHochladen } from '@/app/api/portal/inbox/batches/[id]/files/route';
import { GET as bescheidLaden } from '@/app/api/portal/interactions/[id]/document/route';
import { GET as lohnanlageLaden } from '@/app/api/portal/payroll/[id]/attachments/[attachmentId]/route';
import { GET as belegdatei } from '@/app/api/portal/taxone/[mandantId]/belege/[id]/[kind]/route';
import { GET as logo } from '@/app/api/portal/taxone/[mandantId]/design/logo/route';
import { GET as entwurf } from '@/app/api/portal/taxone/[mandantId]/design/vorschau/route';
import { GET as eingangsdatei } from '@/app/api/portal/taxone/[mandantId]/eingang/[id]/[fileId]/route';
import { GET as lesestand } from '@/app/api/portal/taxone/[mandantId]/eingang/[id]/stand/route';
import { POST as eingang } from '@/app/api/portal/taxone/[mandantId]/eingang/route';
import { GET as kontenExport } from '@/app/api/portal/taxone/[mandantId]/konten/export/route';
import {
  cancelAppointmentRequestAction,
  createAppointmentRequestAction,
} from '@/app/portal/(protected)/appointments/actions';
import {
  createPlanAction,
  deletePlanAction,
  updatePlanAction,
} from '@/app/portal/(protected)/bwa/plan/actions';
import {
  archiveAction,
  reimportAction,
  saveAction,
} from '@/app/portal/(protected)/client-assistance/actions';
import {
  discardFormFileAction,
  saveSubmissionDraftAction,
  submitSubmissionAction,
  uploadFormFileAction,
} from '@/app/portal/(protected)/forms/[id]/actions';
import {
  addInboxMessageAction,
  createInboxThreadAction,
  createInboxUploadBatchAction,
  discardInboxUploadBatchAction,
  markInboxThreadReadAction,
} from '@/app/portal/(protected)/inbox/actions';
import { respondInteractionAction } from '@/app/portal/(protected)/interactions/actions';
import {
  issueEmployeeInviteAction,
  saveEmployerAction,
  uploadEmployerPayrollAction,
} from '@/app/portal/(protected)/payroll/actions';
import { switchPortalProfileAction } from '@/app/portal/(protected)/profile-actions';
import { addPortalResponseAction } from '@/app/portal/(protected)/requests/[id]/actions';
import { submitMasterChangeAction } from '@/app/portal/(protected)/stammdaten/actions';
import { SHOWN_CLIENT_FIELD } from '@/lib/shown-client';
import { formRevision } from '@/server/actions/form-revision';
import { bwaPlanState } from '@/server/actions/record-states';
import type { PortalSession } from '@/server/auth/portal';
import { PAYROLL_SCHEMA } from '@/server/payroll/definition';
import { anfrage, dokument, PDF, pfad, workerPrueftUploads } from './zugriffsfaelle/bausteine';
import { GEHEIM, neueKanzlei, type Kanzlei, type Mandant } from './zugriffsfaelle/kanzlei';
import { welt } from './zugriffsfaelle/welt';

/** Ein angemeldeter Kontakt. */
interface Kontakt extends Mandant {
  k: Kanzlei;
  email: string;
}

type Angreifer = 'anderer Mandant' | 'andere Kanzlei' | 'anderer Kontakt' | 'eigener Kontakt';

interface Portalfall<V = unknown, W = unknown> {
  name: string;
  /** Legt den Datensatz an; `ich` ist der Kontakt des vertraulichen Mandanten. */
  vorbereiten: (ich: Kontakt) => Promise<V>;
  /** Eigener Datensatz des Aufrufers, an den er den fremden hängt. */
  eigenes?: (ich: Kontakt) => Promise<W>;
  aufruf: (v: V, ich: Kontakt, w: W) => unknown;
  /** Ohne Angabe: Kontakte eines anderen Mandanten und einer anderen Kanzlei. */
  angreifer?: readonly Angreifer[];
  /** Abweichende Abweisung. */
  abweisung?: RegExp;
  /** `false`, wenn die Angaben niemandem gelingen dürfen. */
  gegenprobe?: boolean;
  /** Liest nur; die Gegenprobe verlangt eine Annahme, aber keine Wirkung. */
  liest?: boolean;
  /** Dienst fibu: Es genügt, dass die Gegenprobe ihn erreicht. */
  dienst?: boolean;
}

const fall = <V, W = undefined>(f: Portalfall<V, W>): Portalfall => f as unknown as Portalfall;
const FREMDE = ['anderer Mandant', 'andere Kanzlei'] as const;
const ALLE = [...FREMDE, 'anderer Kontakt'] as const;

const sitzung = ({ k, id, kontaktId, email }: Kontakt) =>
  ({
    user: {
      tenantId: k.tenantId,
      clientId: id,
      contactId: kontaktId,
      fullName: 'Erika Muster',
      email,
    },
    expires: new Date(Date.now() + 3_600_000).toISOString(),
  }) as unknown as PortalSession;

/** Ruft als dieser Kontakt auf und erwartet Erfolg; für das Vorbereiten über Portalwege. */
async function als<T>(ich: Kontakt, tun: () => Promise<T>): Promise<T> {
  welt.portalsitzung = sitzung(ich);
  const antwort = await tun();
  if (antwort instanceof Response) expect(antwort.status, await antwort.clone().text()).toBe(200);
  else expect(antwort, welt.fehler.join('\n')).toMatchObject({ ok: true });
  return antwort;
}

const amMandanten = ({ k, id }: Kontakt) => ({ tenantId: k.tenantId, clientId: id });
const pdf = () => new File([PDF], 'beleg.pdf', { type: 'application/pdf' });
const post = (ziel: string, werte: Record<string, string> = {}) =>
  anfrage(`/api/portal/${ziel}`, {
    method: 'POST',
    headers: { origin: 'http://localhost:3000' },
    body: formular({ file: pdf(), ...werte }),
  });
const inTagen = (tage: number) => new Date(Date.now() + tage * 86_400_000);

// --- Datensätze --------------------------------------------------------------

const freigegeben = (ich: Kontakt, daten: Parameters<typeof dokument>[1] = {}) =>
  dokument(ich.k, {
    clientId: ich.id,
    sharedWithClientAt: new Date(),
    sharedByStaff: ich.k.personen.zustaendig,
    ...daten,
  });

const anforderung = (ich: Kontakt) =>
  ich.k.owner.request.create({
    data: {
      ...amMandanten(ich),
      title: `Belege ${GEHEIM}`,
      description: 'Bitte Belege einreichen.',
      createdByStaff: ich.k.personen.zustaendig,
    },
  });

async function formularVorgang(ich: Kontakt) {
  const { owner, personen, tenantId } = ich.k;
  const vorlage = await owner.formTemplate.create({
    data: {
      tenantId,
      name: `Fragebogen ${randomUUID()}`,
      createdByStaff: personen.leitung,
      fields: { create: { position: 0, key: 'beleg', label: 'Beleg', type: 'FILE' } },
    },
  });
  return owner.formSubmission.create({
    data: {
      ...amMandanten(ich),
      templateId: vorlage.id,
      name: `Fragebogen ${GEHEIM}`,
      createdByStaff: personen.zustaendig,
    },
  });
}

async function formularMitDatei(ich: Kontakt) {
  const { id: submissionId } = await formularVorgang(ich);
  const antwort = await als(ich, () =>
    uploadFormFileAction({ submissionId, fieldKey: 'beleg' }, formular({ file: pdf() })),
  );
  const documentId = (antwort as { documentId: string }).documentId;
  return { submissionId, fieldKey: 'beleg', documentId };
}

async function eingereichteFassung(ich: Kontakt) {
  const { owner, personen, tenantId } = ich.k;
  const { id: submissionId } = await formularVorgang(ich);
  const { id: documentId, fassungId } = await freigegeben(ich, {
    formSubmissionId: submissionId,
    formFieldKey: 'beleg',
  });
  const answers = { beleg: { documentId, fileName: `${GEHEIM}.pdf` } };
  const eingereicht = await owner.formSubmission.update({
    where: { id: submissionId },
    data: {
      status: 'SUBMITTED',
      answers,
      submittedAt: new Date(),
      submittedByContact: ich.kontaktId,
    },
  });
  const { id: revisionId } = await owner.formSubmissionRevision.create({
    data: {
      tenantId,
      submissionId,
      sequence: 1,
      schemaSnapshot: eingereicht.schemaSnapshot ?? [],
      answers,
      submittedAt: eingereicht.submittedAt!,
      submittedByContact: ich.kontaktId,
      capturedByStaff: personen.zustaendig,
    },
  });
  const sha256 = createHash('sha256').update(PDF).digest('hex');
  return owner.formSubmissionRevisionFile.create({
    data: { revisionId, fieldKey: 'beleg', documentVersionId: fassungId, sha256 },
  });
}

/** Rückfrage an diesen Kontakt, mit `bescheid` zu einem freigegebenen Bescheid. */
async function rueckfrage(ich: Kontakt, bescheid = false) {
  const { owner, personen } = ich.k;
  const { id: requestId } = await anforderung(ich);
  const { id: documentId, fassungId } = await freigegeben(ich);
  const { id: sourceId } = bescheid
    ? await owner.taxNotice.create({
        data: {
          ...amMandanten(ich),
          kind: 'EST',
          period: '2025',
          noticeDate: inTagen(-20),
          documentId,
          createdByStaff: personen.zustaendig,
        },
      })
    : await owner.workflowInstance.create({
        data: {
          ...amMandanten(ich),
          name: `Jahresabschluss ${GEHEIM}`,
          startedByStaff: personen.zustaendig,
          status: 'COMPLETED',
          completedAt: new Date(),
        },
      });
  return owner.clientInteraction.create({
    data: {
      ...amMandanten(ich),
      contactId: ich.kontaktId,
      kind: bescheid ? 'NOTICE' : 'FEEDBACK',
      sourceId,
      requestId,
      snapshot: bescheid
        ? {
            version: 1,
            title: 'Bescheid',
            explanation: 'Bitte prüfen.',
            noticeUpdatedAt: new Date().toISOString(),
            documentId,
            documentVersionId: fassungId,
            documentSha256: createHash('sha256').update(PDF).digest('hex'),
            assessedAmount: null,
            appealDeadline: inTagen(10).toISOString(),
          }
        : {},
      expiresAt: inTagen(10),
      createdByStaff: personen.zustaendig,
    },
  });
}

/** Personalvorgang, den dieser Kontakt als Arbeitgeber bearbeitet. */
async function lohnvorgang(ich: Kontakt) {
  const { owner, personen, tenantId } = ich.k;
  const { id: intakeId } = await owner.payrollIntake.create({
    data: {
      ...amMandanten(ich),
      employeeLabel: `Anna ${GEHEIM}`,
      schemaSnapshot: PAYROLL_SCHEMA,
      expiresAt: inTagen(30),
      createdByStaff: personen.zustaendig,
    },
  });
  await owner.payrollEmployeeData.create({ data: { tenantId, intakeId } });
  await owner.payrollExternalTask.create({ data: { tenantId, intakeId } });
  await owner.payrollEmployerGrant.create({
    data: { tenantId, intakeId, contactId: ich.kontaktId },
  });
  return { id: intakeId };
}

async function lohnanlage(ich: Kontakt) {
  const { id } = await lohnvorgang(ich);
  await als(ich, () => uploadEmployerPayrollAction(formular({ id, file: pdf() })));
  await workerPrueftUploads(ich.k);
  const { id: attachmentId } = await ich.k.owner.payrollAttachment.findFirstOrThrow({
    where: { intakeId: id },
  });
  return { id, attachmentId };
}

const uploadentwurf = async (ich: Kontakt) => {
  const antwort = await als(ich, () =>
    createInboxUploadBatchAction(formular({ purpose: 'NEW_THREAD', [SHOWN_CLIENT_FIELD]: ich.id })),
  );
  return (antwort as { batchId: string }).batchId;
};

const anliegen = (ich: Kontakt, batchId = '') =>
  formular({
    subject: `Rückfrage ${GEHEIM}`,
    topic: 'GENERAL',
    body: 'Anbei die Unterlagen.',
    clientMutationId: randomUUID(),
    batchId,
    [SHOWN_CLIENT_FIELD]: ich.id,
  });

const entwurfMitAnlage = async (ich: Kontakt) => {
  const batchId = await uploadentwurf(ich);
  await als(ich, () =>
    postanlageHochladen(post(`inbox/batches/${batchId}/files`), pfad({ id: batchId })),
  );
  return batchId;
};

async function verlauf(ich: Kontakt, mitAnlage = false) {
  const batchId = mitAnlage ? await entwurfMitAnlage(ich) : '';
  const antwort = await als(ich, () => createInboxThreadAction(anliegen(ich, batchId)));
  const { threadId } = antwort as { threadId: string };
  await workerPrueftUploads(ich.k);
  const anlage = await ich.k.owner.portalInboxAttachment.findFirst({
    where: { message: { threadId } },
  });
  return { threadId, anlageId: anlage?.id ?? '' };
}

const nachricht = (threadId: string, batchId = '') =>
  formular({ threadId, body: 'Nachtrag', clientMutationId: randomUUID(), batchId });

const BEWIRTUNG = {
  kind: 'BEWIRTUNG',
  'answer.date': '2026-01-15',
  'answer.place': 'Gasthaus Muster',
  'answer.host': 'Max Muster',
  'answer.participants': `Erika ${GEHEIM}`,
  'answer.occasion': 'Projektbesprechung',
  'answer.amount': '100,00',
};
const EINGEREICHT = { intent: 'submit', confirmed: 'on' };

async function hilfe(ich: Kontakt, werte: Record<string, string> = {}) {
  const { fassungId: sourceVersionId } = await freigegeben(ich);
  const antwort = await als(ich, () =>
    saveAction(null, formular({ clientId: ich.id, ...BEWIRTUNG, sourceVersionId, ...werte })),
  );
  return { id: (antwort as { id: string }).id, sourceVersionId, clientId: ich.id };
}
const eingereichteHilfe = (ich: Kontakt) => hilfe(ich, EINGEREICHT);
const hilfeUrl = (id: string, clientId: string) =>
  anfrage(
    `/api/portal/client-assistance/${id}?${new URLSearchParams({
      clientId,
      kind: 'BEWIRTUNG',
      revision: '1',
      format: 'original',
    })}`,
  );

const planung = (ich: Kontakt) =>
  ich.k.owner.bwaPlan.create({
    data: {
      ...amMandanten(ich),
      name: `Planung ${GEHEIM}`,
      year: 2027,
      createdBy: ich.kontaktId,
      createdByType: 'CLIENT_CONTACT',
    },
  });
const auswertung = (ich: Kontakt) =>
  ich.k.owner.bwaPeriod.create({
    data: {
      ...amMandanten(ich),
      periodType: 'YEAR',
      periodKey: '2024',
      fromDate: new Date('2024-01-01'),
      toDate: new Date('2024-12-31'),
      source: 'ADDISON',
      importedById: ich.k.personen.zustaendig,
    },
  });
const PLAN = { name: 'Planung', status: 'FINAL', lines: [] } as const;

const terminwunsch = (ich: Kontakt, preferredStaffId = '') => {
  const tag = inTagen(14).toISOString().slice(0, 10);
  return formular({
    subject: 'Besprechung',
    preferredStaffId,
    slot0_starts: `${tag}T10:00`,
    slot0_ends: `${tag}T11:00`,
    [SHOWN_CLIENT_FIELD]: ich.id,
  });
};

// --- Fälle -------------------------------------------------------------------

const ROUTEN = [
  fall({
    name: 'documents/[id]/download',
    vorbereiten: (ich) => freigegeben(ich),
    aufruf: ({ id }) =>
      dokumentLaden(anfrage(`/api/portal/documents/${id}/download`), pfad({ id })),
  }),
  fall({
    name: 'documents/[id]/preview-url',
    vorbereiten: (ich) => freigegeben(ich),
    aufruf: ({ id }) => vorschau(anfrage(`/api/portal/documents/${id}/preview-url`), pfad({ id })),
    liest: true,
  }),
  fall({
    name: 'documents/[id]/preview-url?stream=1',
    vorbereiten: (ich) => freigegeben(ich),
    aufruf: ({ id }) =>
      vorschau(anfrage(`/api/portal/documents/${id}/preview-url?stream=1`), pfad({ id })),
  }),
  ...(
    [
      ['ohne Freigabe', { sharedWithClientAt: null, sharedByStaff: null }],
      ['gelöscht', { deletedAt: new Date() }],
    ] as const
  ).map(([zustand, daten]) =>
    fall({
      name: `documents/[id]/download, eigenes Dokument ${zustand}`,
      vorbereiten: (ich) => freigegeben(ich, daten),
      aufruf: ({ id }) =>
        dokumentLaden(anfrage(`/api/portal/documents/${id}/download`), pfad({ id })),
      angreifer: ['eigener Kontakt'],
      gegenprobe: false,
    }),
  ),
  fall({
    name: 'documents/commit für einen anderen angezeigten Mandanten',
    vorbereiten: async (ich) => ich.id,
    aufruf: (clientId) =>
      dokumentHochladen(
        post('documents/commit', { title: 'Beleg', [SHOWN_CLIENT_FIELD]: clientId }),
      ),
    abweisung: /profile_switched/,
  }),
  fall({
    name: 'form-revision-files/[id]',
    vorbereiten: eingereichteFassung,
    aufruf: ({ id }) =>
      fassungLaden(anfrage(`/api/portal/form-revision-files/${id}`), pfad({ id })),
  }),
  fall({
    name: 'client-assistance/[id] mit fremdem Mandanten',
    vorbereiten: eingereichteHilfe,
    aufruf: ({ id, clientId }) => hilfeLaden(hilfeUrl(id, clientId), pfad({ id })),
  }),
  fall({
    name: 'client-assistance/[id] mit eigenem Mandanten',
    vorbereiten: eingereichteHilfe,
    aufruf: ({ id }, ich) => hilfeLaden(hilfeUrl(id, ich.id), pfad({ id })),
  }),
  fall({
    name: 'inbox/attachments/[id]',
    vorbereiten: (ich) => verlauf(ich, true),
    aufruf: ({ anlageId: id }) =>
      postanlageLaden(anfrage(`/api/portal/inbox/attachments/${id}`), pfad({ id })),
  }),
  fall({
    name: 'inbox/attachments/[id], noch nicht gesendet',
    vorbereiten: async (ich) => {
      const batchId = await entwurfMitAnlage(ich);
      return ich.k.owner.portalInboxAttachment.findFirstOrThrow({ where: { batchId } });
    },
    aufruf: ({ id }) =>
      postanlageLaden(anfrage(`/api/portal/inbox/attachments/${id}`), pfad({ id })),
    angreifer: ALLE,
    gegenprobe: false,
  }),
  fall({
    name: 'inbox/batches/[id]/files',
    vorbereiten: uploadentwurf,
    aufruf: (id) => postanlageHochladen(post(`inbox/batches/${id}/files`), pfad({ id })),
    angreifer: ALLE,
    abweisung: /batch_unavailable/,
  }),
  fall({
    name: 'interactions/[id]/document',
    vorbereiten: (ich) => rueckfrage(ich, true),
    aufruf: ({ id }) =>
      bescheidLaden(anfrage(`/api/portal/interactions/${id}/document`), pfad({ id })),
    angreifer: ALLE,
  }),
  fall({
    name: 'payroll/[id]/attachments/[attachmentId]',
    vorbereiten: lohnanlage,
    aufruf: ({ id, attachmentId }) =>
      lohnanlageLaden(
        anfrage(`/api/portal/payroll/${id}/attachments/${attachmentId}`),
        pfad({ id, attachmentId }),
      ),
    angreifer: ALLE,
  }),
  fall({
    name: 'payroll/[id]/attachments/[attachmentId] mit eigenem Vorgang',
    vorbereiten: lohnanlage,
    eigenes: lohnvorgang,
    aufruf: ({ attachmentId }, _ich, { id }) =>
      lohnanlageLaden(
        anfrage(`/api/portal/payroll/${id}/attachments/${attachmentId}`),
        pfad({ id, attachmentId }),
      ),
    angreifer: ALLE,
    gegenprobe: false,
  }),
];

const NACHRICHTEN = [
  fall({
    name: 'createInboxUploadBatchAction',
    vorbereiten: (ich) => verlauf(ich),
    aufruf: ({ threadId }, ich) =>
      createInboxUploadBatchAction(
        formular({ purpose: 'REPLY', targetThreadId: threadId, [SHOWN_CLIENT_FIELD]: ich.id }),
      ),
    abweisung: /Verlauf ist nicht beschreibbar/,
  }),
  fall({
    name: 'discardInboxUploadBatchAction',
    vorbereiten: entwurfMitAnlage,
    aufruf: (id) => discardInboxUploadBatchAction(formular({ id })),
    angreifer: ALLE,
  }),
  fall({
    name: 'createInboxThreadAction mit fremdem Entwurf',
    vorbereiten: entwurfMitAnlage,
    aufruf: (batchId, ich) => createInboxThreadAction(anliegen(ich, batchId)),
    angreifer: ALLE,
    abweisung: /Upload ist abgelaufen oder wurde ersetzt/,
  }),
  fall({
    name: 'addInboxMessageAction',
    vorbereiten: (ich) => verlauf(ich),
    aufruf: ({ threadId }) => addInboxMessageAction(nachricht(threadId)),
  }),
  fall({
    name: 'addInboxMessageAction mit fremdem Entwurf im eigenen Verlauf',
    vorbereiten: entwurfMitAnlage,
    eigenes: (ich) => verlauf(ich),
    aufruf: (batchId, _ich, { threadId }) => addInboxMessageAction(nachricht(threadId, batchId)),
    angreifer: ALLE,
    abweisung: /Upload ist abgelaufen oder wurde ersetzt/,
    gegenprobe: false,
  }),
  fall({
    name: 'markInboxThreadReadAction',
    vorbereiten: async (ich) => {
      const v = await verlauf(ich);
      await ich.k.owner.portalInboxRead.deleteMany({ where: { threadId: v.threadId } });
      return v;
    },
    aufruf: ({ threadId: id }) =>
      markInboxThreadReadAction(formular({ id, lastMessageAt: new Date().toISOString() })),
  }),
];

const VORGAENGE = [
  fall({
    name: 'cancelAppointmentRequestAction',
    vorbereiten: async (ich) => {
      const antwort = await als(ich, () => createAppointmentRequestAction(null, terminwunsch(ich)));
      return (antwort as { id: string }).id;
    },
    aufruf: (id) => cancelAppointmentRequestAction({ id }),
  }),
  fall({
    name: 'createAppointmentRequestAction mit Wunschperson einer anderen Kanzlei',
    vorbereiten: async (ich) => ich.k.personen.zustaendig,
    aufruf: (person, ich) => createAppointmentRequestAction(null, terminwunsch(ich, person)),
    angreifer: ['andere Kanzlei'],
  }),
  fall({
    name: 'addPortalResponseAction',
    vorbereiten: anforderung,
    aufruf: ({ id }) => addPortalResponseAction(formular({ requestId: id, message: 'Anbei.' })),
  }),
  fall({
    name: 'addPortalResponseAction mit fremdem Dokument',
    vorbereiten: (ich) => freigegeben(ich),
    eigenes: anforderung,
    aufruf: ({ id: documentId }, _ich, { id: requestId }) =>
      addPortalResponseAction(formular({ requestId, message: 'Anbei.', documentId })),
  }),
  fall({
    name: 'addPortalResponseAction mit nicht freigegebenem Dokument',
    vorbereiten: (ich) => freigegeben(ich, { sharedWithClientAt: null, sharedByStaff: null }),
    eigenes: anforderung,
    aufruf: ({ id: documentId }, _ich, { id: requestId }) =>
      addPortalResponseAction(formular({ requestId, message: 'Anbei.', documentId })),
    angreifer: ['eigener Kontakt'],
    gegenprobe: false,
  }),
  fall({
    name: 'respondInteractionAction',
    vorbereiten: (ich) => rueckfrage(ich),
    aufruf: ({ id }) => respondInteractionAction(formular({ id, response: '5' })),
    angreifer: ALLE,
  }),
  fall({
    name: 'saveSubmissionDraftAction',
    vorbereiten: formularVorgang,
    aufruf: ({ id }) => saveSubmissionDraftAction({ submissionId: id, answers: {} }),
  }),
  fall({
    name: 'submitSubmissionAction',
    vorbereiten: formularVorgang,
    aufruf: ({ id }) => submitSubmissionAction({ submissionId: id, answers: {} }),
  }),
  fall({
    name: 'uploadFormFileAction',
    vorbereiten: formularVorgang,
    aufruf: ({ id: submissionId }) =>
      uploadFormFileAction({ submissionId, fieldKey: 'beleg' }, formular({ file: pdf() })),
  }),
  fall({
    name: 'discardFormFileAction',
    vorbereiten: formularMitDatei,
    aufruf: (v) => discardFormFileAction(v),
  }),
  fall({
    name: 'submitMasterChangeAction',
    vorbereiten: async (ich) => ich.id,
    aufruf: (clientId) => submitMasterChangeAction({ clientId, fields: { city: 'Musterstadt' } }),
  }),
];

const PLANUNG_LOHN_HILFE = [
  fall({
    name: 'createPlanAction mit fremder Auswertung',
    vorbereiten: auswertung,
    aufruf: ({ id: basePeriodId }, ich) =>
      createPlanAction(ich.id, { ...PLAN, lines: [], year: 2026, basePeriodId }),
  }),
  fall({
    name: 'updatePlanAction',
    vorbereiten: planung,
    aufruf: ({ id: planId, ...plan }) =>
      updatePlanAction({
        ...PLAN,
        lines: [],
        planId,
        expectedRevision: formRevision(bwaPlanState({ ...plan, lines: [] })),
      }),
  }),
  fall({
    name: 'deletePlanAction',
    vorbereiten: planung,
    aufruf: ({ id: planId }) => deletePlanAction({ planId }),
  }),
  fall({
    name: 'saveEmployerAction',
    vorbereiten: lohnvorgang,
    aufruf: ({ id }) =>
      saveEmployerAction(formular({ id, revision: '0', submit: '0', jobTitle: 'Buchhaltung' })),
    angreifer: ALLE,
  }),
  fall({
    name: 'issueEmployeeInviteAction',
    vorbereiten: lohnvorgang,
    aufruf: ({ id }) => issueEmployeeInviteAction(formular({ id })),
    angreifer: ALLE,
  }),
  fall({
    name: 'uploadEmployerPayrollAction',
    vorbereiten: lohnvorgang,
    aufruf: ({ id }) => uploadEmployerPayrollAction(formular({ id, file: pdf() })),
    angreifer: ALLE,
  }),
  ...(['fremdem', 'eigenem'] as const).map((wessen) =>
    fall({
      name: `saveAction der Mandantenhilfe mit ${wessen} Mandanten`,
      vorbereiten: (ich) => hilfe(ich),
      aufruf: (v, ich) =>
        saveAction(
          null,
          formular({
            id: v.id,
            clientId: wessen === 'fremdem' ? v.clientId : ich.id,
            revision: '1',
            ...BEWIRTUNG,
          }),
        ),
    }),
  ),
  fall({
    name: 'saveAction der Mandantenhilfe mit fremdem Originalbeleg',
    vorbereiten: (ich) => freigegeben(ich),
    aufruf: ({ fassungId }, ich) =>
      saveAction(null, formular({ clientId: ich.id, ...BEWIRTUNG, sourceVersionId: fassungId })),
  }),
  fall({
    name: 'archiveAction der Mandantenhilfe',
    vorbereiten: eingereichteHilfe,
    aufruf: ({ id }, ich) =>
      archiveAction(
        formular({ id, clientId: ich.id, kind: 'BEWIRTUNG', revision: '1', format: 'pdf' }),
      ),
    abweisung: /kein vollständiger Ausgabesnapshot/,
  }),
  fall({
    name: 'reimportAction der Mandantenhilfe',
    vorbereiten: eingereichteHilfe,
    aufruf: ({ id, sourceVersionId }, ich) =>
      reimportAction(
        formular({
          id,
          clientId: ich.id,
          kind: 'BEWIRTUNG',
          revision: '1',
          documentVersionId: sourceVersionId,
          confirmed: 'on',
        }),
      ),
    // Der Beleg ist ein PDF; übernommen würde nur eine Word-Fassung.
    gegenprobe: false,
    abweisung: /./,
  }),
];

const taxone = (weg: string, aufruf: (mandantId: string) => unknown) =>
  fall({
    name: `taxone/[mandantId]/${weg} mit fremdem Mandanten`,
    vorbereiten: async (ich) => ich.id,
    aufruf: (mandantId) => aufruf(mandantId),
    dienst: true,
    abweisung: /anderes Profil|Profil gewechselt|Mandant.*gewechselt|gewechselt/i,
  });
const taxoneUrl = (mandantId: string, weg: string) =>
  anfrage(`/api/portal/taxone/${mandantId}/${weg}`);
const KENNUNG = randomUUID();
const TAXONE = [
  taxone('belege/[id]/[kind]', (mandantId) =>
    belegdatei(
      taxoneUrl(mandantId, `belege/${KENNUNG}/pdf`),
      pfad({ mandantId, id: KENNUNG, kind: 'pdf' }),
    ),
  ),
  taxone('design/logo', (mandantId) =>
    logo(taxoneUrl(mandantId, 'design/logo'), pfad({ mandantId })),
  ),
  taxone('design/vorschau', (mandantId) =>
    entwurf(taxoneUrl(mandantId, 'design/vorschau'), pfad({ mandantId })),
  ),
  taxone('eingang/[id]/[fileId]', (mandantId) =>
    eingangsdatei(
      taxoneUrl(mandantId, `eingang/${KENNUNG}/${KENNUNG}`),
      pfad({ mandantId, id: KENNUNG, fileId: KENNUNG }),
    ),
  ),
  taxone('eingang/[id]/stand', (mandantId) =>
    lesestand(taxoneUrl(mandantId, `eingang/${KENNUNG}/stand`), pfad({ mandantId, id: KENNUNG })),
  ),
  taxone('eingang', (mandantId) =>
    eingang(post(`taxone/${mandantId}/eingang`), pfad({ mandantId })),
  ),
  taxone('konten/export', (mandantId) =>
    kontenExport(taxoneUrl(mandantId, 'konten/export?jahr=2026'), pfad({ mandantId })),
  ),
];

dbSuite('Angriff als Kontakt über das Portal (ACCESS-TENANT-RLS-001)', () => {
  let ziel: Kontakt;
  let protokoll: Schreibprotokoll;
  const wer = {} as Record<Angreifer, Kontakt>;

  beforeAll(async () => {
    const k = await neueKanzlei();
    const andere = await neueKanzlei();
    for (const { owner, tenantId } of [k, andere]) {
      await owner.tenantSetting.create({
        data: { tenantId, key: 'portal.features', value: { clientInbox: true } },
      });
    }
    const kontakt = async (kanzlei: Kanzlei, mandant: Mandant): Promise<Kontakt> => {
      const { email } = await kanzlei.owner.clientContact.findUniqueOrThrow({
        where: { id: mandant.kontaktId },
      });
      return { k: kanzlei, ...mandant, email };
    };
    ziel = await kontakt(k, k.vertraulich);
    const { id: zweiter } = await k.owner.clientContact.create({
      data: {
        ...amMandanten(ziel),
        fullName: 'Max Muster',
        email: `kontakt-${randomUUID()}@example.test`,
      },
    });
    wer['eigener Kontakt'] = ziel;
    wer['anderer Kontakt'] = await kontakt(k, { ...k.vertraulich, kontaktId: zweiter });
    wer['anderer Mandant'] = await kontakt(k, k.offen);
    wer['andere Kanzlei'] = await kontakt(andere, andere.offen);
    protokoll = await schreibprotokoll(k.owner);
  });
  afterAll(async () => {
    try {
      await protokoll?.entfernen();
    } finally {
      await ziel?.k.owner.$disconnect();
    }
  });

  const rufe = async (ich: Kontakt, tun: () => unknown) => {
    welt.portalsitzung = sitzung(ich);
    await nachlauf();
    welt.wirkungen.length = 0;
    welt.fehler.length = 0;
    await protokoll.beginnen();
    const ergebnis = await ausgang(async () => tun());
    await nachlauf();
    const geschrieben = (await protokoll.seitBeginn()).map((z) => `${z.art} ${z.tabelle}`);
    return {
      ...ergebnis,
      geschrieben,
      nachAussen: welt.wirkungen.map((w) => `${w.art} ${w.ziel}`),
    };
  };

  it.each(
    [...ROUTEN, ...NACHRICHTEN, ...VORGAENGE, ...PLANUNG_LOHN_HILFE, ...TAXONE].map(
      (f) => [f.name, f] as const,
    ),
  )('%s', async (_, f) => {
    const v = await f.vorbereiten(ziel);
    for (const name of f.angreifer ?? FREMDE) {
      const w = await f.eigenes?.(wer[name]);
      const r = await rufe(wer[name], () => f.aufruf(v, wer[name], w));
      expect(r.abgewiesen ?? 'angenommen', `${name}: ${r.text}`).toMatch(f.abweisung ?? ABWEISUNG);
      expect(r.geschrieben, `Schreibzugriffe: ${name}`).toEqual([]);
      expect(r.nachAussen, `Wirkungen: ${name}`).toEqual([]);
      expect(r.text, `Antwort: ${name}`).not.toContain(GEHEIM);
    }
    if (f.gegenprobe === false) return;
    const w = await f.eigenes?.(ziel);
    const r = await rufe(ziel, () => f.aufruf(v, ziel, w));
    if (f.dienst) {
      expect(r.nachAussen, `Gegenprobe: ${r.text}`).toContainEqual(expect.stringMatching(/^http /));
      return;
    }
    expect(r.abgewiesen, `Gegenprobe: ${r.text} ${welt.fehler.join('\n')}`).toBeNull();
    if (f.liest) return;
    expect([...r.geschrieben, ...r.nachAussen], `Gegenprobe ohne Wirkung: ${r.text}`).not.toEqual(
      [],
    );
  });

  it('switchPortalProfileAction wechselt nicht zu einem Kontakt mit anderer Adresse', async () => {
    for (const name of ALLE) {
      const r = await rufe(wer[name], () =>
        switchPortalProfileAction(formular({ contactId: ziel.kontaktId })),
      );
      expect(r.text).toMatch(/NEXT_REDIRECT.*\/portal\/dashboard/);
      expect(r.geschrieben).toEqual([]);
      expect(r.text).not.toContain(GEHEIM);
    }
  });
});
