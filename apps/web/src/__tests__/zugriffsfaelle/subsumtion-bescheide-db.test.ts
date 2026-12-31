// Fachkatalog: ACCESS-CLIENT-MODE-001
import { fall, formular, pruefeZugriff } from './pruefe';
import {
  createNoticeAction,
  updateNoticeStatusAction,
} from '@/app/staff/(protected)/clients/[id]/notices/actions';
import {
  deleteTaxFilingAction,
  saveTaxFilingAction,
  shareTaxFilingAction,
} from '@/app/staff/(protected)/clients/[id]/notices/filings/actions';
import { formRevision } from '@/server/actions/form-revision';
import { taxFilingState } from '@/server/actions/record-states';
import { PDF } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';

/** Vollständiges Formular eines Einkommensteuerbescheids per Post. */
const BESCHEID = {
  kind: 'EST',
  period: '2025',
  noticeDate: '2025-03-03',
  dateBasis: 'DISPATCH_DATE',
  deliveryMethod: 'POST',
  deliveryEvidenceStatus: 'CLAIMED',
  deliveryEvidenceNote: '',
  legalRemedyInstruction: 'WIRKSAM',
  legalRemedyInstructionNote: 'Belehrung vollständig geprüft',
  receivedAt: '',
  accessStatus: 'UNCONTESTED',
  accessEvidenceStatus: '',
  accessEvidenceNote: '',
  recipientName: 'Erika Musterfrau',
  recipientCountryCode: 'DE',
  recipientRegion: 'DE-HE',
  recipientLocality: '',
  recipientLocalHolidayDates: '',
  recipientHolidayContextStatus: 'STATE_LEVEL_ONLY',
  recipientBavariaAssumption: 'UNKNOWN',
  authorityName: 'Finanzamt Beispiel',
  authorityCountryCode: 'DE',
  authorityRegion: 'DE-HE',
  authorityLocality: '',
  authorityLocalHolidayDates: '',
  authorityHolidayContextStatus: 'STATE_LEVEL_ONLY',
  authorityBavariaAssumption: 'UNKNOWN',
  holidayContextNote: 'Hessischer Feiertagskalender geprüft',
  retrievalIssuedAt: '',
  retrievalNotificationDate: '',
  retrievedAt: '',
  retrievalConsentStatus: 'NOT_APPLICABLE',
  retrievalEligibility2027Status: 'NOT_APPLICABLE',
  retrievalPostalRequestStatus: 'NOT_APPLICABLE',
  retrievalPostalRequestReceivedAt: '',
  retrievalNotificationStatus: 'NOT_RECORDED',
  fileNumber: '',
  assessedAmount: '',
  expectedAmount: '',
  prepaidAmount: '',
  payAmount: '',
  reviewNotes: '',
};

const ERKLAERUNG = {
  filingId: null,
  kind: 'EST' as const,
  period: '2024',
  filingDate: '2025-05-02',
  expectedAssessed: '1.000,00',
  expectedPrepaid: null,
  expectedRefund: null,
  expectedPay: null,
  clientNote: null,
  internalNote: 'Bitte prüfen',
};
/** Je Mandant, Steuerart und Zeitraum gibt es eine Erklärung; je Fall ein eigenes Jahr. */
const erklaerung = (period: string) => (k: Kanzlei) =>
  k.owner.taxFiling.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      kind: 'EST',
      period,
      internalNote: `Vermerk ${GEHEIM}`,
      createdByStaff: k.personen.zustaendig,
    },
  });
const ANDERER_MANDANT = /Kein Zugriff|Erklärung nicht gefunden/;

pruefeZugriff('Bescheide und Steuererklärungen', [
  fall(createNoticeAction)({
    angaben: (_k, _v, clientId) => [null, formular({ clientId, ...BESCHEID })],
  }),
  fall(updateNoticeStatusAction)({
    vorbereiten: (k) =>
      k.owner.taxNotice.create({
        data: {
          tenantId: k.tenantId,
          clientId: k.vertraulich.id,
          kind: 'EST',
          period: '2023',
          noticeDate: new Date('2025-03-03'),
          createdByStaff: k.personen.zustaendig,
        },
      }),
    angaben: (_k, { id }) => [{ noticeId: id, status: 'GEPRUEFT' }],
  }),
  fall(saveTaxFilingAction)({
    variante: 'neue Erklärung',
    angaben: (_k, _v, clientId) => [{ ...ERKLAERUNG, clientId }],
  }),
  fall(saveTaxFilingAction)({
    variante: 'bestehende Erklärung',
    vorbereiten: erklaerung('2020'),
    fremderMandant: true,
    abweisung: ANDERER_MANDANT,
    angaben: (_k, f, clientId) => [
      {
        ...ERKLAERUNG,
        clientId,
        filingId: f.id,
        expectedRevision: formRevision(taxFilingState(f)),
      },
    ],
  }),
  fall(saveTaxFilingAction)({
    variante: 'bestehende Erklärung mit PDF',
    vorbereiten: erklaerung('2021'),
    fremderMandant: true,
    abweisung: ANDERER_MANDANT,
    angaben: (_k, f, clientId) => [
      {
        ...ERKLAERUNG,
        clientId,
        filingId: f.id,
        expectedRevision: formRevision(taxFilingState(f)),
      },
      formular({ pdf: new File([PDF], 'berechnung.pdf', { type: 'application/pdf' }) }),
    ],
  }),
  fall(shareTaxFilingAction)({
    vorbereiten: erklaerung('2022'),
    fremderMandant: true,
    abweisung: ANDERER_MANDANT,
    angaben: (_k, { id }, clientId) => [{ filingId: id, clientId, share: true }],
  }),
  fall(deleteTaxFilingAction)({
    vorbereiten: erklaerung('2023'),
    fremderMandant: true,
    angaben: (_k, { id }, clientId) => [{ filingId: id, clientId }],
  }),
]);
