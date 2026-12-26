// Gemeinsame Daten der Tests zu Anlagegütern (C2 bis C4), nach dem Vertrag geformt.

import type { AnlagegutDetail } from '../anlagen/anlage-angaben';

export const MANDANT = '11111111-1111-4111-8111-111111111111';
export const BETRIEB = '33333333-3333-4333-8333-333333333333';
export const ANLAGE = '44444444-4444-4444-8444-444444444444';
export const BELEG = '55555555-5555-4555-8555-555555555555';

export const AFA_STAPEL = '88888888-8888-4888-8888-888888888881';

/** AfA-Zeile; die Kennung nennt Jahr und Monat. */
export const zeile = (
  year: number,
  month: number,
  bookingEntryId: string | null = null,
  bookingStatus: 'DRAFT' | 'REVIEW' | 'POSTED' = 'POSTED',
) => ({
  id: `66666666-6666-4666-8666-${String(year)}${String(month).padStart(8, '0')}`,
  year,
  month,
  amount: '10.00',
  bookingEntryId,
  bookingBatchId: bookingEntryId === null ? null : AFA_STAPEL,
  bookingStatus: bookingEntryId === null ? null : bookingStatus,
});

export function anlagegut(mehr: Partial<AnlagegutDetail> = {}): AnlagegutDetail {
  return {
    id: ANLAGE,
    inventoryNumber: 'INV-1',
    name: 'Schreibtisch Muster',
    businessUnitId: BETRIEB,
    businessUnitName: 'Praxis Muster',
    method: 'LINEAR',
    annualRatePercent: null,
    digitalAssetCategory: null,
    acquisitionDate: '2026-03-10',
    serviceStartDate: '2026-03-10',
    acquisitionCost: '1190.50',
    businessUsePercent: '100',
    usefulLifeMonths: 156,
    movable: true,
    independentlyUsable: true,
    eligibilityReviewRequired: false,
    evidence: 'AfA-Tabelle, Büromöbel',
    sourceDocumentId: null,
    openingDepreciation: null,
    disposedAt: null,
    disposal: null,
    retiredAt: null,
    assetAccountCode: null,
    depreciationAccountCode: null,
    deviatingAccountCodes: [],
    postedAcquisition: '1190.50',
    depreciationTotal: '1190.50',
    bookedDepreciation: '0.00',
    openDepreciationLines: 3,
    bookValue: '1190.50',
    lines: [],
    ...mehr,
  };
}

/** Wirtschaftsjahr 2026 des Betriebs, offen. */
export const JAHR_2026 = {
  id: '77777777-7777-4777-8777-777777772026',
  businessUnitId: BETRIEB,
  year: 2026,
  startsOn: '2026-01-01',
  endsOn: '2026-12-31',
  bookingPeriodMode: 'MONTHLY',
  filingByTaxAdvisor: false,
  lockedAt: null as string | null,
  lockReason: null,
};
