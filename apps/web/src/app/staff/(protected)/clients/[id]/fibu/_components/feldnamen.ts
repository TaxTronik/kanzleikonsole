// =============================================================================
// Vertragsfeld → Beschriftung in der Oberfläche
// Fachkatalog: FIBU-DIENST-001 (ungeprüfter Entwurf)
//
// Feldfehler kommen mit dem Namen aus dem Vertrag (`grossAmount`) oder mit dem
// Pfad der Eingabeprüfung (`body.components.0.grossAmount`). Die Meldung nennt das
// Feld, wie es in der Maske heißt; was hier fehlt, erscheint ohne Namen (FP-G2-N04).
// Angaben ohne Eingabefeld stehen in `OHNE_EINGABEFELD`. Dass kein Feld fehlt,
// prüft `feldnamen.test.ts` gegen den Vertrag.
// =============================================================================

import { RECHNUNGSANGABE } from '@taxtronik/fibu-contract/anzeige';

export const FELDNAMEN: Readonly<Record<string, string>> = {
  // ---- Stapel
  businessUnitId: 'Betrieb',
  snapshotId: 'Prüfungsbestand',
  fiscalYear: 'Wirtschaftsjahr',
  label: 'Bezeichnung',
  periodFrom: 'Beginn des Zeitraums',
  periodTo: 'Ende des Zeitraums',
  // ---- Buchung
  postingDate: 'Buchungsdatum',
  documentDate: 'Belegdatum',
  serviceDate: 'Leistungsdatum',
  paymentDate: 'Zahlungstag',
  reference: 'Belegnummer',
  description: 'Buchungstext',
  components: 'Komponenten',
  lines: 'Buchungszeilen',
  accountCode: 'Konto',
  side: 'Seite',
  grossAmount: 'Betrag brutto',
  debit: 'Soll',
  credit: 'Haben',
  purposeCode: 'Buchungszweck',
  taxKeyCode: 'Steuerschlüssel',
  taxCode: 'Steuerschlüssel',
  taxRuleCode: 'Steuerregel',
  taxRate: 'Steuersatz',
  shareholderId: 'Gesellschafter bzw. Inhaber',
  assetId: 'Anlagegut',
  documentIds: 'Belege',
  invoiceFields: 'Pflichtangaben der Rechnung',
  euerRecognition: 'EÜR-Wirkung',
  nonCashKind: 'Art des Vorgangs',
  recognizedOn: 'Tag der Entnahme oder Zahlung',
  valuationEvidence: 'Nachweis der Bewertung',
  correctionOfEntryId: 'Neubuchung',
  confirmAdditionalCorrection: 'Weitere Neubuchung',
  conflictKeys: 'Betroffene Zeiträume',
  reason: 'Begründung',
  // ---- Belegsuche
  suche: 'Suche',
  von: 'Eingang von',
  bis: 'Eingang bis',
  // ---- Erklärungen, Exporte, Prüfungen
  period: 'Zeitraum',
  exportType: 'Export',
  auditMode: 'Umfang',
  // ---- Einrichtung und Einstellungen
  name: 'Name',
  kind: 'Art',
  legalForm: 'Rechtsform',
  firstYear: 'Erstes Wirtschaftsjahr',
  firstFiscalYearEndsOn: 'Ende des Rumpfwirtschaftsjahres',
  bookingPeriodMode: 'Buchungszeitraum der Stapel',
  filingByTaxAdvisor: 'Erklärung durch Steuerberater',
  vatFilingMode: 'Voranmeldungszeitraum',
  filingMode: 'Voranmeldungszeitraum',
  specialPrepaymentBase: 'Vorjahressumme der Vorauszahlungen',
  note: 'Begründung der Vorjahressumme',
  vatDurationExtension: 'Dauerfristverlängerung',
  durationExtension: 'Dauerfristverlängerung',
  chart: 'Kontenrahmen',
  fiscalYearStartMonth: 'Beginn des Wirtschaftsjahres',
  datevConsultantNumber: 'DATEV-Beraternummer',
  datevClientNumber: 'DATEV-Mandantennummer',
  datevAccountLength: 'Sachkontenlänge',
  year: 'Jahr',
  endsOn: 'Ende des Wirtschaftsjahres',
  validFromYear: 'Gültig ab Jahr',
  // ---- Gesellschafter und Inhaber
  code: 'Kürzel',
  displayName: 'Name',
  validTo: 'Letzter Tag der Beteiligung',
  // ---- Anlagegüter
  inventoryNumber: 'Inventarnummer',
  acquisitionDate: 'Anschaffung am',
  serviceStartDate: 'Inbetriebnahme',
  acquisitionCost: 'Anschaffungskosten',
  businessUsePercent: 'Betriebliche Nutzung in Prozent',
  usefulLifeMonths: 'Nutzungsdauer in Monaten',
  movable: 'Beweglich',
  independentlyUsable: 'Selbständig nutzbar',
  evidence: 'Nachweis',
  depreciation: 'Abschreibung',
  method: 'Abschreibungsmethode',
  annualRatePercent: 'Jährlicher Satz in Prozent',
  digitalAssetCategory: 'Art des digitalen Wirtschaftsguts',
  sourceDocumentId: 'Ursprungsbeleg',
  openingDepreciation: 'AfA früherer Jahre',
  until: 'Abgezogen bis',
  disposedOn: 'Tag des Abgangs',
  proceeds: 'Erlös ohne Umsatzsteuer',
  correctionReason: 'Begründung der Berichtigung',
  // ---- Prüferzugang
  pruefer: 'Prüfer',
  scopeKind: 'Zeitlicher Umfang',
  businessUnitIds: 'Betriebe',
  fiscalYearIds: 'Wirtschaftsjahre',
  taxScopes: 'Prüfungsumfang',
  includeInternalAuditCases: 'Prüfdossier',
  validFrom: 'Gültig ab',
  validUntil: 'Gültig bis',
  // ---- Shop-Anbindung
  baseUrl: 'Basis-URL des Feeds',
  expectedProducerEnv: 'Erwartete Umgebung des Shops',
  clientCertSha256: 'SHA-256 des Client-Zertifikats',
  hmacKeyIds: 'HMAC-Schlüssel-IDs',
  feedKeys: 'Schlüssel des Feeds',
  signerKeys: 'Schlüssel der Unterzeichner',
  pageLimit: 'Ereignisse je Seite',
  active: 'Anbindung aktiv',
  day: 'Kalendertag',
};

/**
 * Angaben, für die es keine Eingabe gibt: Kennungen, Versionen und Schalter, die
 * die Oberfläche selbst setzt, und Felder des Vertrags, die sie nicht anbietet.
 */
export const OHNE_EINGABEFELD: ReadonlySet<string> = new Set([
  'amount',
  'anonymisiert',
  'assetPoolElection',
  'autoPopulate',
  'batchId',
  'batchVersion',
  'businessUnit',
  'depreciationLineIds',
  'dueDate',
  'economicYear',
  'entryId',
  'expectedVersion',
  'forceRevision',
  'id',
  'includeUnassigned',
  'keyId',
  'mode',
  'netAmount',
  'publicKeyPem',
  'recurringEvidence',
  'returnType',
  'rule',
  'sourceRecordIds',
  'steuerregion',
  'target',
  'taxAmount',
  'vatAdvancePeriod',
  'workItemId',
  'zustand',
]);

/** Listen des Vertrags, deren Einträge die Maske zählt. */
const LISTENEINTRAG: Readonly<Record<string, string>> = {
  components: 'Komponente',
  lines: 'Zeile',
};

function bezeichnung(segment: string): string | null {
  if (Object.hasOwn(FELDNAMEN, segment)) return FELDNAMEN[segment]!;
  return Object.hasOwn(RECHNUNGSANGABE, segment) ? RECHNUNGSANGABE[segment]! : null;
}

/** Beschriftung zu einem Feld oder Feldpfad; `null`, wenn es keine gibt. */
export function feldname(pfad: string): string | null {
  const segmente = pfad.split('.');
  const name = segmente
    .filter((segment) => !/^\d+$/.test(segment))
    .map(bezeichnung)
    .filter((treffer) => treffer !== null)
    .at(-1);
  if (name === undefined) return null;
  const index = segmente.findIndex((segment) => Object.hasOwn(LISTENEINTRAG, segment));
  const nummer = Number(segmente[index + 1] ?? '');
  if (index < 0 || segmente.length < index + 3 || !Number.isInteger(nummer)) return name;
  return `${LISTENEINTRAG[segmente[index]!]} ${String(nummer + 1)}, ${name}`;
}
