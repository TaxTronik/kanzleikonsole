// Daten für Prüfungen der Buchungswerkbank: Stapel, Transaktionen, Belege und
// Buchungen, wie `stapelLesen` sie liefert. Nur Platzhalternamen.
import type {
  Buchungskatalog,
  StapelDetail,
  Zuordnungen,
} from '../buchungen/[batchId]/_workbench/typen';

export const STAPEL = '22222222-2222-4222-8222-222222222222';
export const BETRIEB = '55555555-5555-4555-8555-555555555555';
export const POSTEN = '44444444-4444-4444-8444-444444444444';
export const BUCHUNG = '33333333-3333-4333-8333-333333333333';
export const DOK_TITEL = '66666666-6666-4666-8666-666666666661';
export const DOK_OHNE = '66666666-6666-4666-8666-666666666662';
export const DOK_FREI = '66666666-6666-4666-8666-666666666663';
export const SHA = 'a'.repeat(64);
export const PERSON = { id: '77777777-7777-4777-8777-777777777777', name: 'Anna Muster' };

export const KEINE_ZUORDNUNGEN: Zuordnungen = {
  gesellschafter: [],
  anlagen: [],
  wege: { gesellschafter: null, anlagen: null },
};

export const KATALOG: Buchungskatalog = {
  year: 2026,
  accounts: [{ code: '4925', name: 'Internet', kind: 'EXPENSE', tags: [] }],
  taxRules: [
    { code: 'NO_TAX', label: 'Keine Steuer', effect: 'NO_TAX', rate: '0', requiredFields: [] },
  ],
  taxKeys: [],
  purposes: [],
};

export function stapel(
  batch: Partial<StapelDetail['batch']> = {},
  rest: Partial<Omit<StapelDetail, 'batch'>> = {},
): StapelDetail {
  return {
    batch: {
      id: STAPEL,
      label: 'Buchungen Dezember 2026',
      status: 'REVIEW',
      version: 3,
      businessUnitName: 'Beispiel GmbH',
      fiscalYear: 2026,
      periodFrom: '2026-12-01',
      periodTo: '2026-12-31',
      requiresReview: false,
      entryCount: 1,
      openWorkItems: 0,
      autoPopulate: false,
      workItems: 0,
      createdBy: PERSON,
      submittedBy: PERSON,
      postedBy: null,
      createdAt: '2026-12-01T08:00:00.000Z',
      postedAt: null,
      businessUnitId: BETRIEB,
      fiscalYearId: null,
      fiscalYearLocked: false,
      reviewedAt: null,
      ...batch,
    },
    entries: [],
    workItems: [],
    documents: [],
    fourEyes: {
      viewerCreated: false,
      viewerSubmitted: false,
      allowed: true,
      selfApproval: false,
      reason: null,
    },
    periodCorrectionCandidates: [],
    ...rest,
  };
}

export function arbeitsposten(bookingDate: string): StapelDetail['workItems'][number] {
  return {
    id: POSTEN,
    status: 'OPEN',
    assignmentMode: 'AUTO',
    entryId: null,
    source: {
      id: '99999999-9999-4999-8999-999999999999',
      sourceSystem: 'QONTO',
      sourceAccount: 'Geschäftskonto',
      externalId: 'qonto-1',
      bookingDate,
      amount: '-119.00',
      currency: 'EUR',
      bookingAmount: '-119.00',
      bookingAmountIssue: null,
      recordRole: 'PRIMARY',
      text: 'Internet Beispiel GmbH',
      counterparty: 'Beispiel GmbH',
    },
    documentMatches: [
      { dokumentId: DOK_TITEL, disposition: 'PROPOSED', confidence: '0.9' },
      { dokumentId: DOK_OHNE, disposition: 'PROPOSED', confidence: '0.5' },
    ],
  };
}

export function beleg(dokumentId: string): StapelDetail['documents'][number] {
  return {
    beleg: { dokumentId, versionId: dokumentId, sha256: SHA },
    documentType: 'INVOICE',
    logicalReference: null,
    allocations: 0,
  };
}

export function storno(): StapelDetail['entries'][number] {
  return {
    id: BUCHUNG,
    sequence: 1,
    postingDate: '2026-12-15',
    documentDate: '2026-12-14',
    serviceDate: null,
    paymentDate: '2026-12-15',
    reference: 'ST-RE-7',
    description: 'Storno: Internetkosten – Falsches Konto gebucht',
    euerRecognitionRule: 'REGULAR_CASH_DATE',
    journalNumber: null,
    reversalOfId: '12121212-1212-4212-8212-121212121212',
    reversalOfDescription: 'Internetkosten',
    reversedById: null,
    correctionOfId: null,
    systemTransit: false,
    workItemId: null,
    lines: [],
    components: [],
    documents: [],
  };
}

export function buchung(id: string, reference: string): StapelDetail['entries'][number] {
  return {
    ...storno(),
    id,
    reference,
    reversalOfId: null,
    reversalOfDescription: null,
    description: 'Internetkosten',
  };
}

/** Gespeicherte Komponente einer Vorgangsbuchung: 119,00 EUR an 4925. */
export function komponente(): StapelDetail['entries'][number]['components'][number] {
  return {
    position: 0,
    accountCode: '4925',
    side: 'DEBIT',
    mode: 'GUIDED',
    grossAmount: '119.00',
    netAmount: '119.00',
    taxAmount: '0.00',
    taxRate: null,
    taxKeyCode: null,
    taxRuleCode: 'NO_TAX',
    purposeCode: null,
    description: null,
    invoiceFields: {},
    shareholderId: null,
    assetId: null,
  };
}
