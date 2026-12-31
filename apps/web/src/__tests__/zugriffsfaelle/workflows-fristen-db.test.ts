// Fachkatalog: ACCESS-CLIENT-MODE-001, TAX-CONTROL-STATUS-001, YEAR-END-CAMPAIGN-001
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { fall, formular, pruefeZugriff } from './pruefe';
import { saveScheduleConfigAction } from '@/app/staff/(protected)/clients/[id]/tax-schedule/actions';
import { completeDailyReviewAction } from '@/app/staff/(protected)/fristen/actions';
import {
  markDeadlineDoneAction,
  markDeadlinesDoneAction,
  suppressAutoRequestAction,
  suppressDeadlinesAction,
  unsuppressAutoRequestAction,
} from '@/app/staff/(protected)/tax-deadlines/actions';
import {
  returnCampaignSubmissionAction,
  rolloutCampaignAction,
} from '@/app/staff/(protected)/year-end/actions';
import { formRevision } from '@/server/actions/form-revision';
import { freezeFormSchema } from '@/server/forms/schema-snapshot';
import { GEHEIM, type Kanzlei } from './kanzlei';

const termin = (k: Kanzlei, daten: Partial<Prisma.TaxDeadlineUncheckedCreateInput> = {}) =>
  k.owner.taxDeadline.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      kind: 'USTA_MONATLICH',
      period: `P-${randomUUID().slice(0, 8)}`,
      dueDate: new Date('2027-02-10'),
      ...daten,
    },
  });

const gestoppt = (k: Kanzlei) => ({
  autoRequestSuppressedAt: new Date(),
  autoRequestSuppressedByStaff: k.personen.zustaendig,
});

/**
 * Derselbe Wortlaut wie bei einem gelöschten Termin: Ob er erledigt oder die Anforderung
 * gestoppt ist, erfährt nur, wer auf den Mandanten zugreifen darf.
 */
const NICHT_GEFUNDEN = /^Termin nicht gefunden\.$/;
const NICHT_ALLE_GEFUNDEN = /^Nicht alle ausgewählten Termine wurden gefunden\./;

/** Auswahl aus einem Termin des offenen und einem des vertraulichen Mandanten. */
const gemischteAuswahl = async (k: Kanzlei) => ({
  ids: [(await termin(k, { clientId: k.offen.id })).id, (await termin(k)).id],
});

async function kampagne(k: Kanzlei) {
  const name = `Jahreswechsel ${randomUUID()}`;
  const vorlage = await k.owner.formTemplate.create({
    data: {
      tenantId: k.tenantId,
      name,
      createdByStaff: k.personen.leitung,
      fields: { create: { position: 0, key: 'bestand', label: 'Bestand', type: 'TEXT' } },
    },
    include: { fields: true },
  });
  const schemaSnapshot = freezeFormSchema(vorlage) as object;
  const { id: campaignId } = await k.owner.yearEndCampaign.create({
    data: {
      tenantId: k.tenantId,
      name,
      year: 2026,
      templateId: vorlage.id,
      schemaSnapshot,
      dueAt: new Date('2027-01-31T22:59:00Z'),
      createdByStaff: k.personen.leitung,
    },
  });
  return { campaignId, templateId: vorlage.id, schemaSnapshot };
}

/** Vom Mandanten eingereichtes Formular einer Kampagne. */
async function einreichung(k: Kanzlei) {
  const { campaignId, templateId, schemaSnapshot } = await kampagne(k);
  const gemeinsam = {
    tenantId: k.tenantId,
    clientId: k.vertraulich.id,
    createdByStaff: k.personen.zustaendig,
  };
  const { id: submissionId } = await k.owner.formSubmission.create({
    data: {
      ...gemeinsam,
      templateId,
      schemaSnapshot,
      name: `Jahreswechsel ${GEHEIM}`,
      status: 'SUBMITTED',
      answers: { bestand: 'vorhanden' },
      submittedAt: new Date(),
      submittedByContact: k.vertraulich.kontaktId,
    },
  });
  const { id: requestId } = await k.owner.request.create({
    data: {
      ...gemeinsam,
      formSubmissionId: submissionId,
      title: `Jahreswechsel ${GEHEIM}`,
      description: 'Bitte ausfüllen.',
      status: 'RESPONDED',
    },
  });
  const { updatedAt } = await k.owner.formSubmission.update({
    where: { id: submissionId },
    data: { requestId },
  });
  const { tenantId, clientId } = gemeinsam;
  const { id: entryId } = await k.owner.yearEndCampaignEntry.create({
    data: { tenantId, clientId, campaignId, submissionId, requestId },
  });
  return { entryId, updatedAt: updatedAt.toISOString() };
}

pruefeZugriff('Fristen', [
  fall(markDeadlineDoneAction)({
    vorbereiten: (k) => termin(k),
    angaben: (_k, { id }) => [null, formular({ id })],
  }),
  fall(markDeadlinesDoneAction)({
    vorbereiten: gemischteAuswahl,
    abweisung: NICHT_ALLE_GEFUNDEN,
    angaben: (_k, v) => [null, formular(v)],
  }),
  fall(markDeadlinesDoneAction)({
    variante: 'nur ein schon erledigter Termin',
    vorbereiten: (k) => termin(k, { status: 'DONE', completedAt: new Date() }),
    abweisung: NICHT_GEFUNDEN,
    vorGegenprobe: async (k, { id }) => {
      await k.owner.taxDeadline.update({
        where: { id },
        data: { status: 'PLANNED', completedAt: null },
      });
    },
    angaben: (_k, { id }) => [null, formular({ ids: [id] })],
  }),
  fall(suppressDeadlinesAction)({
    variante: 'nur ein schon gestoppter Termin',
    vorbereiten: (k) => termin(k, gestoppt(k)),
    abweisung: NICHT_GEFUNDEN,
    vorGegenprobe: async (k, { id }) => {
      await k.owner.taxDeadline.update({
        where: { id },
        data: { autoRequestSuppressedAt: null, autoRequestSuppressedByStaff: null },
      });
    },
    angaben: (_k, { id }) => [null, formular({ ids: [id] })],
  }),
  fall(suppressAutoRequestAction)({
    vorbereiten: (k) => termin(k),
    angaben: (_k, { id }) => [null, formular({ id })],
  }),
  fall(suppressDeadlinesAction)({
    vorbereiten: gemischteAuswahl,
    abweisung: NICHT_ALLE_GEFUNDEN,
    angaben: (_k, v) => [null, formular(v)],
  }),
  fall(unsuppressAutoRequestAction)({
    vorbereiten: (k) => termin(k, gestoppt(k)),
    angaben: (_k, { id }) => [null, formular({ id })],
  }),
  fall(unsuppressAutoRequestAction)({
    variante: 'nicht gestoppter Termin',
    vorbereiten: (k) => termin(k),
    abweisung: NICHT_GEFUNDEN,
    vorGegenprobe: async (k, { id }) => {
      await k.owner.taxDeadline.update({ where: { id }, data: gestoppt(k) });
    },
    angaben: (_k, { id }) => [null, formular({ id })],
  }),
  fall(saveScheduleConfigAction)({
    angaben: (_k, _v, clientId) => [
      null,
      formular({
        clientId,
        expectedRevision: formRevision({}),
        'active.USTA_MONATLICH': 'on',
        'autoRequest.USTA_MONATLICH': 'on',
      }),
    ],
  }),
  fall(completeDailyReviewAction)({
    berechtigt: 'leitung',
    vorbereiten: (k) => termin(k, { dueDate: new Date('2026-01-12') }),
    angaben: () => [null, formular({ escalationNote: 'Fristen durchgesehen.' })],
  }),
]);

pruefeZugriff('Jahreswechsel', [
  fall(rolloutCampaignAction)({
    berechtigt: 'leitung',
    vorbereiten: kampagne,
    angaben: (_k, { campaignId }, clientId) => [formular({ campaignId, clientId: [clientId] })],
  }),
  fall(returnCampaignSubmissionAction)({
    vorbereiten: einreichung,
    angaben: (_k, v) => [formular({ ...v, note: 'Bitte den Bestand ergänzen.' })],
  }),
]);
