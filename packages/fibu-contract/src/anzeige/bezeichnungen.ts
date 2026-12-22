// =============================================================================
// Anzeige: Bezeichnungen der Zustände und Schlüssel des Vertrags (F6)
// Fachkatalog: FIBU-POST-FOUREYES-001, FIBU-USTVA-001, FIBU-ELSTER-USTVA-001,
// FIBU-EXPORT-DATEV-001, FIBU-EXPORT-GOBD-001, FIBU-BP-SIM-001,
// FIBU-AUDITOR-ACCESS-001, FIBU-EUER-001, FIBU-SOURCE-IMPORT-001, FIBU-AFA-001
// (ungeprüfte Entwürfe)
//
// Eine Quelle für die Texte, mit denen die Oberflächen der Konsole die Werte
// des Vertrags zeigen (Stapelstatus, Erklärungsarten, ELSTER-Zustände …).
// Statt CSS-Klassen trägt jeder Zustand einen `ton`; die Konsole bildet ihn auf
// ihre Gestaltung ab. Unbekannte Werte zeigt `text()` unverändert, damit ein
// neuer Wert des Dienstes sichtbar bleibt statt zu verschwinden.
// Quellstand: `_components/format.ts` und `auditor-format.ts` (Konsole
// `feat/fibu-modul` @ 76ca3380).
// =============================================================================

/** Bedeutung eines Zustands für die Gestaltung. */
export type Ton = 'neutral' | 'hinweis' | 'ok' | 'fehler';

export interface Zustandstext {
  readonly text: string;
  readonly ton: Ton;
}

type Zustaende = Readonly<Record<string, Zustandstext>>;
type Texte = Readonly<Record<string, string>>;

/** Text zu einem Schlüssel; unbekannt → der Schlüssel selbst. */
export function text(tabelle: Texte, schluessel: string | null | undefined): string {
  if (schluessel === null || schluessel === undefined) return '–';
  return Object.hasOwn(tabelle, schluessel) ? (tabelle[schluessel] as string) : schluessel;
}

/** Zustand zu einem Schlüssel; unbekannt → Schlüssel mit neutralem Ton. */
export function zustand(tabelle: Zustaende, schluessel: string): Zustandstext {
  return Object.hasOwn(tabelle, schluessel)
    ? (tabelle[schluessel] as Zustandstext)
    : { text: schluessel, ton: 'neutral' };
}

export const STAPEL_STATUS: Zustaende = {
  DRAFT: { text: 'Entwurf', ton: 'neutral' },
  REVIEW: { text: 'In Prüfung', ton: 'hinweis' },
  POSTED: { text: 'Festgeschrieben', ton: 'ok' },
};

export const AUFTRAG_STATUS: Zustaende = {
  QUEUED: { text: 'Eingereiht', ton: 'neutral' },
  RUNNING: { text: 'Läuft', ton: 'hinweis' },
  NEEDS_REVIEW: { text: 'Prüfen', ton: 'hinweis' },
  COMPLETE: { text: 'Fertig', ton: 'ok' },
  FAILED: { text: 'Fehlgeschlagen', ton: 'fehler' },
};

export const SNAPSHOT_STATUS: Zustaende = {
  DRAFT: { text: 'Arbeitsstand', ton: 'neutral' },
  REVIEWED: { text: 'Geprüft', ton: 'hinweis' },
  SUBMITTED: { text: 'Abgegeben', ton: 'ok' },
  SUPERSEDED: { text: 'Ersetzt', ton: 'neutral' },
};

/** ELSTER-Vorgänge der Voranmeldung (FIBU-ELSTER-USTVA-001). */
export const ELSTER_STATUS: Zustaende = {
  REQUESTED: { text: 'Angefordert', ton: 'neutral' },
  VALIDATED: { text: 'Lokal geprüft, ohne Fehler', ton: 'ok' },
  INVALID: { text: 'Prüfung mit Fehlern', ton: 'fehler' },
  TRANSMITTED: { text: 'Testversand angenommen', ton: 'ok' },
  REJECTED: { text: 'Abgelehnt', ton: 'fehler' },
  FAILED: { text: 'Fehlgeschlagen', ton: 'fehler' },
};

export const ELSTER_MODUS: Texte = {
  VALIDATE: 'Lokale Prüfung',
  TEST: 'Testversand',
};

export const VORANMELDUNG_TURNUS: Texte = {
  ANNUAL: 'nur Jahreserklärung',
  MONTHLY: 'monatlich',
  QUARTERLY: 'vierteljährlich',
};

/** Rolle einer Kennzahlzeile der Voranmeldung (FIBU-USTVA-001). */
export const KENNZAHL_ROLLE: Texte = {
  BASE: 'Bemessungsgrundlage',
  TAX: 'Steuer',
  INPUT_TAX: 'Vorsteuer',
};

export const PRUEFUNG_STATUS: Zustaende = {
  DRAFT: { text: 'Entwurf', ton: 'neutral' },
  FROZEN: { text: 'Bestand eingefroren', ton: 'hinweis' },
  RUNNING: { text: 'Läuft', ton: 'hinweis' },
  COMPLETE: { text: 'Abgeschlossen', ton: 'ok' },
  FAILED: { text: 'Fehlgeschlagen', ton: 'fehler' },
  CLOSED: { text: 'Geschlossen', ton: 'neutral' },
};

export const BEFUND_STATUS: Texte = {
  OPEN: 'Offen',
  EVIDENCE_REQUESTED: 'Nachweis angefordert',
  EXPLAINED: 'Erläutert',
  FALSE_POSITIVE: 'Kein Befund',
  CONFIRMED: 'Bestätigt',
  REMEDIATION_PROPOSED: 'Korrektur vorgeschlagen',
  RESOLVED: 'Erledigt',
};

export const EXPORT_ART: Texte = {
  DATEV_EXTF: 'DATEV-Buchungsstapel (EXTF)',
  GOBD_Z3: 'Datenträgerüberlassung (Z3)',
  AUDIT_DOSSIER: 'Prüfdossier',
};

export const ABGABE_ART: Texte = {
  VAT_ANNUAL: 'Umsatzsteuer-Jahreserklärung',
  VAT_ADVANCE: 'Umsatzsteuer-Voranmeldung',
  VAT_SPECIAL_PREPAYMENT: 'Sondervorauszahlung',
  EUER: 'Einnahmenüberschussrechnung',
  OSS: 'OSS-Meldung',
  ZM: 'Zusammenfassende Meldung',
  VOEC: 'VOEC-Meldung',
};

export const QUELLSYSTEM: Texte = {
  QONTO: 'Bank (Qonto)',
  PAYPAL: 'Zahlungsdienst (PayPal)',
  BANK: 'Bankkonto',
  SHOPWARE: 'Shop',
  BILLBEE: 'Auftragsverwaltung',
  MANUAL: 'Manuell',
  SHOP_FEED: 'Shop-Feed',
};

export const ZUORDNUNG_STAND: Texte = {
  AUTO_CONFIRMED: 'automatisch bestätigt',
  PROPOSED: 'Vorschlag',
  USER_CONFIRMED: 'bestätigt',
  REJECTED: 'abgelehnt',
};

/** Pflichtangaben der Steuerregeln (`requiredFields`) und ihre Feldbezeichnung. */
export const RECHNUNGSANGABE: Texte = {
  supplierName: 'Lieferant (Name)',
  supplierCountry: 'Land des Lieferanten',
  supplierVatId: 'USt-IdNr. des Lieferanten',
  customerName: 'Kunde (Name)',
  customerCountry: 'Land des Kunden',
  customerVatId: 'USt-IdNr. des Kunden',
  invoiceNumber: 'Rechnungsnummer',
  invoiceDate: 'Rechnungsdatum',
  invoiceReceivedDate: 'Rechnung eingegangen am',
  destinationCountry: 'Bestimmungsland',
  zmCategory: 'ZM-Kategorie',
};

export const EUER_ERFASSUNG: Texte = {
  REGULAR_CASH_DATE: 'Zahlungstag',
  TEN_DAY_EXCEPTION: 'Zehn-Tage-Regel',
  NON_CASH: 'unbar (nicht in der EÜR)',
  NON_CASH_RECOGNIZED: 'unbar, angesetzt',
};

/** Summenschlüssel der Erklärungs-Snapshots als Bezeichnung. */
export const SUMME: Texte = {
  profit: 'Gewinn/Verlust',
  operatingIncome: 'Betriebseinnahmen',
  operatingExpenses: 'Betriebsausgaben',
  nonDeductibleExpenses: 'nicht abziehbar',
};

/** Summe eines Snapshots als „Bezeichnung: Wert“. */
export function summeText(summe: { readonly key: string; readonly value: string }): string {
  return `${text(SUMME, summe.key)}: ${summe.value}`;
}

/** Zustände einer Prüferfreigabe (FIBU-AUDITOR-ACCESS-001). */
export const FREIGABE_ZUSTAND: Zustaende = {
  PENDING: { text: 'Noch nicht gültig', ton: 'neutral' },
  ACTIVE: { text: 'Gültig', ton: 'ok' },
  EXPIRED: { text: 'Abgelaufen', ton: 'neutral' },
  REVOKED: { text: 'Widerrufen', ton: 'fehler' },
};

/** Fälligkeit einer Frist (`timing` in Übersicht und Voranmeldungen). */
export const FAELLIGKEIT: Zustaende = {
  OVERDUE: { text: 'Überfällig', ton: 'fehler' },
  DUE_SOON: { text: 'In 30 Tagen', ton: 'hinweis' },
  UPCOMING: { text: 'Später', ton: 'neutral' },
};

/** Stand der Kennzahlenzuordnung einer Voranmeldung (`mappingStatus`, FIBU-USTVA-001). */
export const ZUORDNUNG_KENNZAHLEN: Texte = {
  UNREVIEWED: 'fachlich ungeprüft',
};

/** Abschreibungsmethode einer Anlage (`method`, FIBU-AFA-001). */
export const AFA_METHODE: Texte = {
  LINEAR: 'linear',
  DEGRESSIVE: 'degressiv',
  GWG_IMMEDIATE: 'GWG, Sofortabschreibung',
  POOL: 'Sammelposten',
  MANUAL: 'manuell',
  DIGITAL_ONE_YEAR: 'digitale Wirtschaftsgüter, ein Jahr',
};

/** Art eines digitalen Wirtschaftsguts (`digitalAssetCategory`, FIBU-AFA-001). */
export const DIGITALE_KATEGORIE: Texte = {
  COMPUTER_HARDWARE: 'Computerhardware',
  PERIPHERAL: 'Peripheriegerät',
  SOFTWARE: 'Software',
};

/** Art des Abgangs einer Anlage (`disposal.kind`, FIBU-AFA-001). */
export const ABGANG_ART: Texte = {
  SALE: 'Verkauf',
  SCRAPPING: 'Verschrottung',
  WITHDRAWAL: 'Entnahme',
  LOSS: 'Verlust',
};

/** Art einer Prüfung (`auditMode`, FIBU-BP-SIM-001). */
export const PRUEFUNG_ART: Texte = {
  QUICK: 'Schnellprüfung',
  FULL: 'Vollprüfung',
};

/** Herkunft einer Datei der Abholtabelle (`ABHOLUNG_QUELLEN`). */
export const ABHOLUNG_QUELLE: Texte = {
  EXPORT: 'Export',
  RECHNUNG_PDF: 'Rechnung (PDF)',
  RECHNUNG_XML: 'Rechnung (XML)',
  FAHRTABRECHNUNG: 'Fahrtabrechnung',
  BILLBEE: 'Auftragsverwaltung',
  SHOP: 'Shop',
  PRUEFUNG: 'Prüfung',
};

/** Ablageklasse einer Datei der Abholtabelle (`ABHOLUNG_KLASSEN`). */
export const ABHOLUNG_KLASSE: Texte = {
  RECHNUNG_AUSGANG: 'Ausgangsrechnung',
  RECHNUNG_STORNO: 'Stornorechnung',
  ANGEBOT: 'Angebot',
  FAHRTABRECHNUNG: 'Fahrtabrechnung',
  E_RECHNUNG_XML: 'E-Rechnung (CII-XML)',
  XRECHNUNG: 'XRechnung',
  EXPORT_DATEV: 'DATEV-Export',
  EXPORT_GOBD: 'GoBD-Export',
  PRUEFDOSSIER: 'Prüfdossier',
  PRUEFMANIFEST: 'Prüfmanifest',
  SHOP_ROHSEITE: 'Shop-Rohdaten',
  SHOP_SPERRSEITE: 'Gesperrte Shop-Daten',
  SHOP_TAGESDIGEST: 'Tagesdigest des Shops',
  SHOP_BELEG: 'Shop-Beleg',
};

/** Grund, aus dem die Konsole eine Datei endgültig abgewiesen hat (`ABHOLUNG_ABWEISUNGSGRUENDE`). */
export const ABWEISUNGSGRUND: Texte = {
  ZU_GROSS: 'Datei zu groß',
  SCHADSOFTWARE: 'Befund des Virenscanners',
  KLASSE_UNBEKANNT: 'Ablageklasse unbekannt',
  HASH_ABWEICHUNG: 'Prüfsumme weicht ab',
};

/** Geldkonto eines Bankkontos im Kontenrahmen (`BANK_GELDKONTEN`). */
export const GELDKONTO: Texte = {
  kasse: 'Kasse',
  'kasse-2': 'Kasse 2',
  'kasse-3': 'Kasse 3',
  bank: 'Bank',
  'geldkonto-2': 'Geldkonto 2',
  'geldkonto-3': 'Geldkonto 3',
  'geldkonto-4': 'Geldkonto 4',
  'geldkonto-5': 'Geldkonto 5',
  'geldkonto-6': 'Geldkonto 6',
};
