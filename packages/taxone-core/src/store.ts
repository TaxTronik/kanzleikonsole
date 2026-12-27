// =============================================================================
// Speicher-Schnittstelle (Port).
//
// Der Fachkern kennt keine Datenbank. Die Standalone-App erfüllt diese
// Schnittstelle mit SQLite; im TaxTronik-Mandantenportal erfüllt sie ein
// Adapter auf Prisma/Postgres innerhalb des Mandanten-Kontexts (RLS).
//
// Zusagen, die jeder Adapter halten muss:
//   - `transaction` ist atomar; `nextNumber` zählt innerhalb der Transaktion
//     lückenlos und rollt bei einem Abbruch mit zurück.
//   - Transaktionen desselben Bestands laufen nacheinander: Was eine gelesen
//     hat, ändert bis zu ihrem Ende keine andere. Der Fachkern baut darauf. Er
//     liest die Einstellungen ganz und schreibt sie ganz zurück (laufende
//     Fahrt, Tagesfrage, Plan, Design, Einführung), verkettet das Protokoll
//     über `lastAudit` und `appendAudit` und sucht vor dem Anlegen nach
//     Doppelten. Laufen zwei Aufrufe ineinander, geht sonst eine Änderung
//     verloren oder die Kette des Protokolls reißt.
//     Der Fachkern wiederholt keine Transaktion. Ein Adapter darf sich deshalb
//     nicht auf einen Abbruch mit Wiederholung verlassen (Postgres SERIALIZABLE,
//     Fehler 40001), sondern reiht ein. Speicher und SQLite tun das über eine
//     Warteschlange. Unter Postgres genügt als erste Anweisung jeder
//     Transaktion eine Sperre je Mandant (`pg_advisory_xact_lock`). Eine
//     Zeilensperre nur auf den Einstellungen reicht nicht, denn das Protokoll
//     deckt sie nicht ab.
//     Lesende Methoden des Fachkerns (`get…`, `list…`, `find…`, `count…`,
//     `export…`) schreiben nie. Ihre Transaktionen dürfen nebeneinander laufen,
//     neben einer schreibenden aber nur, wenn sie von Anfang bis Ende denselben
//     Stand sehen: Unter Postgres lesen sie in einer Momentaufnahme (REPEATABLE
//     READ, READ ONLY) ohne Sperre, oder sie teilen sich die Sperre
//     (`pg_advisory_xact_lock_shared`).
//   - Ausgestellte Belege und ihre Dateien werden nie gelöscht; Dateien werden
//     nie überschrieben.
//
// Dateiablage: Wo die Bytes liegen, entscheidet der Adapter. SQLite hält sie in
// der Datenbank, das Portal im Objektspeicher mit Schreibsperre. Daraus folgen
// zwei Regeln für den Fachkern und jeden Adapter:
//   - `putFile` läuft in der Transaktion des Ausstellens, nachdem der Beleg mit
//     seiner Nummer gespeichert ist. Bricht die Transaktion danach ab, darf die
//     bereits abgelegte Datei nie als Datei des Belegs gelten.
//   - Bytes liest nur `Store.readFile`, außerhalb jeder Transaktion. Innerhalb
//     gibt es Dateien nur als Hash (`listFileHashes`), damit kein Adapter eine
//     Datenbankverbindung hält, während er Bytes aus einem Speicher lädt.
// =============================================================================

import type { BankTransaction } from './bank';
import type { IsoDate, Period } from './dates';
import type { LogoFile } from './design';
import type { InboundInvoice, InboundStoredFile, InboundTraits } from './inbound';
import type { FileHash } from './integrity';
import type { LedgerAccount } from './ledger';
import type { Cents } from './money';
import type { AdvisorQuestion } from './questions';
import type { Place, PlaceDistance, TravelStatement, Trip } from './travel';
import type {
  BankSummary,
  CustomerSelection,
  CustomerSlice,
  DocumentOverview,
  DocumentQuery,
  DocumentSelection,
  DocumentSlice,
  InboundSelection,
  InboundSlice,
  InboundWork,
  InvoiceSumSelection,
  TravelSelection,
  TravelStatementQuery,
  TravelStatementSlice,
  TripSlice,
  InvoiceSums,
  OverviewSelection,
  PayableInbound,
  PayableInvoice,
} from './pages';
import type {
  BusinessUnit,
  CatalogItem,
  Customer,
  Document,
  DocumentKind,
  Settings,
  StoredFile,
} from './types';

export interface AuditEntry {
  seq: number;
  at: string;
  action: string;
  documentId: string | null;
  /** Hash über den Belegstand bzw. die Aktion. */
  hash: string;
  /** Hash des vorherigen Eintrags; verkettet das Protokoll. */
  prevHash: string | null;
  detail: string;
}

/**
 * Ein Block aus dem ganzen Bestand: aufsteigend nach dem Schlüssel, was hinter
 * `after` kommt (`null`: von vorn), höchstens `limit`. So liest die Gesamtprüfung
 * alles, ohne es auf einmal zu halten (TX1-LST-001).
 */
export interface Block<K> {
  after: K | null;
  limit: number;
}

/**
 * Welche Eingänge gesucht sind (`findInbound`). Empfang, Lesen und Abgleich
 * fragen so nur nach dem, was sie brauchen, statt den ganzen Bestand zu lesen.
 */
export type InboundQuery =
  /** Noch zu prüfen oder zu bezahlen (Status `new` oder `checked`). */
  | { by: 'open' }
  /** Offen, oder in einem der Zeiträume ganz oder teilweise bezahlt (`paidWithin` in ./payments.ts). */
  | { by: 'payable'; periods: readonly Period[] }
  /** Für den Lesedienst vorgemerkt (`awaitsReading`). */
  | { by: 'reading' }
  | { by: 'ids'; ids: readonly string[] }
  /** Mit einer Datei mit einer dieser Prüfsummen (SHA-256), gleich an welcher Stelle. */
  | { by: 'files'; sha256: readonly string[] }
  /** Mit einem Rechnungsdatum in diesem Zeitraum, beide Tage eingeschlossen, in jedem Stand. */
  | { by: 'issued'; from: IsoDate; to: IsoDate }
  /** Aus der E-Mail mit dieser Message-ID. */
  | { by: 'mail'; messageId: string }
  /**
   * Was zu diesen Eingängen gehören kann, für Hinweise und Kontovorschlag: Ergebnis
   * wie `relatedInbound` (./inbound.ts) über den ganzen Bestand. Ein Adapter hält
   * die Vergleichsform am besten als eigene Spalten (`inboundKeys`), statt sie in
   * SQL nachzubilden.
   */
  | { by: 'related'; to: readonly InboundTraits[] };

/** Welche Buchungen vom Konto gesucht sind (`findBankTransactions`). */
export type BankQuery =
  /** Ohne Zuordnung und ohne Antwort. */
  | { by: 'open' }
  | { by: 'ids'; ids: readonly string[] }
  /** Erledigt mit einer Frage an die betreuende Stelle. */
  | { by: 'advisor' }
  /**
   * Zugeordnet zu einer Rechnung oder einem Beleg, der nicht (mehr) als bezahlt
   * vermerkt ist (Status nicht `paid`) oder den es nicht mehr gibt.
   */
  | { by: 'unpaid' }
  /** Rückbuchungen der Bank (`reversal`). */
  | { by: 'reversals' }
  /** Mit einem Buchungstag von `from` bis `to`, beide eingeschlossen. */
  | { by: 'period'; from: IsoDate; to: IsoDate }
  /** Mit einem dieser Beträge, genau und mit Vorzeichen. */
  | { by: 'amounts'; amounts: readonly Cents[] }
  /** Zugeordnet zu einer dieser Rechnungen oder Belege oder mit einem Nein (`declined`) dazu. */
  | { by: 'refs'; refIds: readonly string[] };

/** Eine Zahlung vom Kontoauszug an einer Rechnung oder einem Eingang (`StoreTx.markPaid`). */
export interface PaidMark {
  kind: 'invoice' | 'inbound';
  id: string;
  paidAt: IsoDate;
  /** Wann vermerkt: `updatedAt` des Belegs. */
  at: string;
}

/** Ein Eintrag im Protokoll, bevor er verkettet ist. */
export interface AuditDraft {
  action: string;
  documentId: string | null;
  payload: unknown;
}

export interface StoreTx {
  getSettings(): Promise<Settings | null>;
  saveSettings(settings: Settings): Promise<void>;

  listBusinessUnits(): Promise<BusinessUnit[]>;
  upsertBusinessUnit(unit: BusinessUnit): Promise<void>;

  /**
   * Nach Namen, deutsch sortiert wie `a.name.localeCompare(b.name, 'de')`:
   * Umlaute bei ihrem Grundbuchstaben, groß und klein gleich („ärztehaus" vor
   * „Bauer", „Ökohof" vor „Zimmermann"). Die Oberfläche sortiert nicht nach.
   */
  listCustomers(): Promise<Customer[]>;
  /**
   * Eine Seite der Kunden ohne die stillgelegten, sortiert wie `listCustomers`
   * (TX1-LST-001). Ergebnis wie `customerPage` (./pages.ts) über den ganzen Bestand.
   */
  listCustomerPage(selection: CustomerSelection): Promise<CustomerSlice>;
  getCustomer(id: string): Promise<Customer | null>;
  /**
   * Diese Kunden, auch stillgelegte, in beliebiger Reihenfolge; wen es nicht gibt,
   * fehlt. Leere und lange Listen wie bei `findDocuments`.
   */
  findCustomers(query: { by: 'ids'; ids: readonly string[] }): Promise<Customer[]>;
  upsertCustomer(customer: Customer): Promise<void>;

  listCatalog(): Promise<CatalogItem[]>;
  getCatalogItem(id: string): Promise<CatalogItem | null>;
  upsertCatalogItem(item: CatalogItem): Promise<void>;

  listDocuments(filter?: { kind?: DocumentKind }): Promise<Document[]>;
  /** Ein Block aller Belege nach `id`. */
  listDocumentBlock(block: Block<string>): Promise<Document[]>;
  /**
   * Eine Seite der Rechnungen oder Angebote mit den Zahlen für die Filter
   * (TX1-LST-001). Ergebnis wie `documentPage` (./pages.ts) über den ganzen
   * Bestand, wobei ein Entwurf ohne gewähltes Datum den Tag `today` trägt
   * (`asIssuedOn`, TX1-PFL-003). `businessUnitId`: nur Belege mit einer Position
   * dieses Betriebs und Belege ganz ohne Positionen.
   */
  listDocumentPage(
    selection: DocumentSelection & { businessUnitId?: string },
  ): Promise<DocumentSlice<Document>>;
  /**
   * Genau die Belege, auf die die Frage zutrifft (`documentMatches` in ./pages.ts),
   * in der Reihenfolge von `listDocuments`, jeder einmal. Eine leere Liste in der
   * Frage findet nichts; sie kann einige tausend Werte lang sein, dann fragt der
   * Adapter in Blöcken.
   */
  findDocuments(query: DocumentQuery): Promise<Document[]>;
  /**
   * Die Rechnungen aus `findDocuments({ by: 'payable', periods })` in derselben
   * Reihenfolge, aber nur mit dem, woran eine Buchung sie erkennt (`payableInvoice`
   * in ./pages.ts): Bei tausenden offenen Rechnungen liest der Abgleich so nur die
   * wenigen ganz, die eine Buchung meinen kann (TX1-BNK-001).
   */
  listPayableInvoices(periods: readonly Period[]): Promise<PayableInvoice[]>;
  /**
   * Für Übersicht und Einrichtung: der Anfang jeder Liste mit ihrer Länge. Ergebnis
   * wie `documentOverview` (./pages.ts) über den ganzen Bestand.
   */
  getDocumentOverview(selection: OverviewSelection): Promise<DocumentOverview>;
  /**
   * Was an Rechnungen noch offen ist und was im Zeitraum kam. Ergebnis wie
   * `invoiceSums` (./pages.ts) über den ganzen Bestand, also mit jeder Teilzahlung
   * an ihrem Tag und ohne Skonto. Ein Adapter kann Rechnungen ohne Teilzahlungen in
   * der Datenbank summieren (Betrag ohne `discountCents`) und nur die übrigen lesen
   * und mit `invoiceSums` dazuzählen.
   */
  sumInvoices(selection: InvoiceSumSelection): Promise<InvoiceSums>;
  /**
   * Der früheste Tag, an dem Geld floss oder Fahrten abgerechnet wurden. Ergebnis
   * wie `firstPaymentDay` (./pages.ts) über Rechnungen, Eingänge und Abrechnungen.
   */
  getFirstPaymentDay(businessUnitId?: string | null): Promise<IsoDate | null>;
  getDocument(id: string): Promise<Document | null>;
  insertDocument(doc: Document): Promise<void>;
  /**
   * Einen unbekannten Beleg muss der Adapter ablehnen, ebenso bei einem
   * ausgestellten eine andere Nummer, Art (`kind`) oder Prüfsumme
   * (`contentHash`). Den übrigen Inhalt deckt die Prüfsumme (TX1-GOB-001).
   */
  updateDocument(doc: Document): Promise<void>;
  /**
   * Vermerkt viele Zahlungen auf einmal, an Rechnungen und an Eingängen: Ein
   * Kontoauszug kann `MAX_STATEMENT_LINES` davon bezahlen (TX1-BNK-001), und der
   * Adapter schreibt sie in Blöcken. Je Vermerk ist der Beleg danach bezahlt
   * (`status`, `paidAt`, `updatedAt`), ein Eingang ohne `checkedAt` dabei auch
   * geprüft; sonst bleibt alles, wie es ist. Ist einer unbekannt oder nicht offen,
   * lehnt der Adapter ab, und mit der Transaktion fallen alle weg.
   */
  markPaid(marks: readonly PaidMark[]): Promise<void>;
  /** Nur Entwürfe ohne Nummer; alles andere muss der Adapter ablehnen. */
  deleteDraft(id: string): Promise<void>;

  /** Nächste Nummer eines Nummernkreises im Jahr, beginnend bei 1. */
  nextNumber(series: string, year: number): Promise<number>;
  /** Zuletzt vergebene Nummer (0, wenn noch keine vergeben wurde). */
  lastNumber(series: string, year: number): Promise<number>;
  /** Zuletzt vergebene Nummer aller Kreise, je „Nummernkreis:Jahr" (`invoice:2027`). */
  listLastNumbers(): Promise<Record<string, number>>;

  /**
   * Legt eine Datei dauerhaft ab; je Beleg und Art genau einmal. `documentId`
   * ist ein ausgestellter Beleg oder eine Fahrtkostenabrechnung.
   */
  putFile(file: StoredFile): Promise<void>;
  /** Hashes der abgelegten Dateien (ohne Inhalt): aller Belege, eines Belegs oder der genannten. */
  listFileHashes(filter?: {
    documentId?: string;
    documentIds?: readonly string[];
  }): Promise<FileHash[]>;

  // Fahrten. Eine abgerechnete Fahrt (statementId gesetzt) und eine
  // Fahrtkostenabrechnung ändert oder löscht kein Adapter mehr.
  listPlaces(): Promise<Place[]>;
  upsertPlace(place: Place): Promise<void>;
  listDistances(): Promise<PlaceDistance[]>;
  upsertDistance(distance: PlaceDistance): Promise<void>;
  listTrips(): Promise<Trip[]>;
  /** Fahrten, die noch in keiner Abrechnung stehen, in der Reihenfolge von `listTrips`. */
  listOpenTrips(): Promise<Trip[]>;
  /** Eine Seite der Fahrten (TX1-LST-001). Ergebnis wie `tripPage` (./pages.ts) über alle. */
  listTripPage(selection: TravelSelection): Promise<TripSlice>;
  /** Fahrten von `from` bis `to`, beide Tage eingeschlossen, in der Reihenfolge von `listTrips`. */
  findTrips(query: { by: 'period'; from: IsoDate; to: IsoDate }): Promise<Trip[]>;
  getTrip(id: string): Promise<Trip | null>;
  upsertTrip(trip: Trip): Promise<void>;
  /** Nur Fahrten, die noch nicht abgerechnet sind. */
  deleteTrip(id: string): Promise<void>;
  listTravelStatements(): Promise<TravelStatement[]>;
  /** Ein Block aller Abrechnungen nach `id`. */
  listTravelStatementBlock(block: Block<string>): Promise<TravelStatement[]>;
  /** Eine Seite der Abrechnungen. Ergebnis wie `travelStatementPage` (./pages.ts) über alle. */
  listTravelStatementPage(selection: TravelSelection): Promise<TravelStatementSlice>;
  /** Gezielt gesucht, in der Reihenfolge von `listTravelStatements` (`travelStatementMatches`). */
  findTravelStatements(query: TravelStatementQuery): Promise<TravelStatement[]>;
  getTravelStatement(id: string): Promise<TravelStatement | null>;
  insertTravelStatement(statement: TravelStatement): Promise<void>;

  /**
   * Was am Eingang noch zu tun ist, auf Wunsch für einen Betrieb: für die Übersicht
   * und die Zahlen am Menü, die jede Seite zeigt. Ergebnis wie `inboundWork`
   * (./pages.ts) über den ganzen Bestand.
   */
  getInboundWork(businessUnitId?: string | null): Promise<InboundWork>;

  /**
   * Eine Seite der Eingänge (TX1-LST-001). Ergebnis wie `inboundPage` (./pages.ts)
   * über den ganzen Bestand.
   */
  listInboundPage(selection: InboundSelection): Promise<InboundSlice>;

  // Eingangsrechnungen. Die Dateien eines Eingangs ändert kein Adapter; die
  // Liste `files` eines gespeicherten Eingangs bleibt, wie sie ist. Gelöscht
  // wird ein Eingang samt Dateien nur, solange er aussortiert ist.
  /** Der ganze Bestand; für Listen und Auswertungen, nicht je Empfang. */
  listInbound(): Promise<InboundInvoice[]>;
  /**
   * Genau die Eingänge, auf die die Frage zutrifft, in der Reihenfolge von
   * `listInbound`, jeder einmal. Eine leere Liste in der Frage findet nichts;
   * sie kann einige tausend Werte lang sein, dann fragt der Adapter in Blöcken.
   */
  findInbound(query: InboundQuery): Promise<InboundInvoice[]>;
  /** Wie `listPayableInvoices`, für die Eingänge aus `findInbound({ by: 'payable', periods })`. */
  listPayableInbound(periods: readonly Period[]): Promise<PayableInbound[]>;
  getInbound(id: string): Promise<InboundInvoice | null>;
  insertInbound(invoice: InboundInvoice): Promise<void>;
  updateInbound(invoice: InboundInvoice): Promise<void>;
  deleteInbound(id: string): Promise<void>;
  /** Legt eine Datei zu einem gespeicherten Eingang ab; je Datei genau einmal. */
  putInboundFile(file: InboundStoredFile): Promise<void>;

  // Konten. Ein Konto wird nie gelöscht, nur als entfernt vermerkt: Buchungen
  // früherer Zeiträume verweisen weiter darauf.
  /** In der Reihenfolge von `sortOrder`. */
  listAccounts(): Promise<LedgerAccount[]>;
  upsertAccount(account: LedgerAccount): Promise<void>;

  // Logo des Rechnungsdesigns: ein kleines Bild (höchstens 400 KB), das bei den
  // Daten liegt und deshalb auch in der Transaktion des Ausstellens gelesen wird.
  getLogo(): Promise<LogoFile | null>;
  /** Hinterlegt oder ersetzt das Logo; `null` entfernt es. */
  saveLogo(logo: LogoFile | null): Promise<void>;

  // Fragen an die betreuende Stelle. Gelöscht wird nur eine offene Frage, die
  // die Nutzerin zurücknimmt.
  listQuestions(): Promise<AdvisorQuestion[]>;
  upsertQuestion(question: AdvisorQuestion): Promise<void>;
  /** Eine beantwortete Frage muss der Adapter ablehnen. */
  deleteQuestion(id: string): Promise<void>;

  // Buchungen vom Kontoauszug (./bank.ts). Gelöscht wird keine; was die Bank
  // gemeldet hat, bleibt, wie es ist. Nur die Zuordnung samt Nein und Lösen ändert sich.
  /** Der ganze Bestand; für Listen und Auswertungen, nicht je Auszug. */
  listBankTransactions(): Promise<BankTransaction[]>;
  /**
   * Genau die Buchungen, auf die die Frage zutrifft, in der Reihenfolge von
   * `listBankTransactions`, jede einmal. Für leere und lange Listen in der Frage
   * gilt dasselbe wie bei `findInbound`.
   */
  findBankTransactions(query: BankQuery): Promise<BankTransaction[]>;
  /**
   * Die Zahlen über dem Kontoauszug und die `limit` zuletzt erledigten Buchungen.
   * Ergebnis wie `bankSummary` (./pages.ts) über den ganzen Bestand.
   */
  getBankSummary(limit: number): Promise<BankSummary>;
  getBankTransaction(id: string): Promise<BankTransaction | null>;
  insertBankTransaction(entry: BankTransaction): Promise<void>;
  /**
   * Legt die Buchungen eines Auszugs an, bis zu `MAX_STATEMENT_LINES` auf
   * einmal; der Adapter schreibt sie in Blöcken. Ist eine schon bekannt (gleiche
   * Kennung oder gleicher Fingerabdruck, auch zweimal in der Liste), lehnt er
   * ab, und mit der Transaktion fällt der ganze Auszug weg.
   */
  insertBankTransactions(entries: readonly BankTransaction[]): Promise<void>;
  /**
   * Ersetzt den Stand einer Buchung, statt ihn zusammenzuführen: Was fehlt, ist
   * danach weg. Änderbar ist alles außer dem, was die Bank gemeldet hat: Einen
   * anderen Fingerabdruck, Buchungs- oder Valutatag, Betrag, Gegenüber, IBAN,
   * Verwendungszweck oder Rückbuchungsvermerk muss der Adapter ablehnen. Der
   * Fachkern ändert die Zuordnung, das Nein zu Belegen sowie Zeitpunkt und Art
   * des Lösens (`resolution`, `declined`, `releasedAt`, `releasedBy`).
   */
  updateBankTransaction(entry: BankTransaction): Promise<void>;
  /**
   * Wie `updateBankTransaction` für jede dieser Buchungen, bis zu
   * `MAX_STATEMENT_LINES` auf einmal; der Adapter schreibt sie in Blöcken.
   */
  updateBankTransactions(entries: readonly BankTransaction[]): Promise<void>;

  appendAudit(entry: Omit<AuditEntry, 'seq'>): Promise<void>;
  /** Wie `appendAudit` für jeden der Einträge, der Reihe nach; auch hier in Blöcken. */
  appendAudits(entries: readonly Omit<AuditEntry, 'seq'>[]): Promise<void>;
  lastAudit(): Promise<AuditEntry | null>;
  listAudit(): Promise<AuditEntry[]>;
  /** Ein Block des Protokolls nach `seq`. */
  listAuditBlock(block: Block<number>): Promise<AuditEntry[]>;
  /** Die Einträge zu diesen Belegen (`documentId`), nach `seq`. */
  findAudit(documentIds: readonly string[]): Promise<AuditEntry[]>;
}

export interface Store {
  transaction<T>(work: (tx: StoreTx) => Promise<T>): Promise<T>;
  /** Abgelegte Datei mit Inhalt, unverändert wie beim Ausstellen gespeichert. */
  readFile(documentId: string, kind: StoredFile['kind']): Promise<StoredFile | null>;
  /** Datei eines Eingangs mit Inhalt; wie `readFile` außerhalb jeder Transaktion. */
  readInboundFile(inboundId: string, fileId: string): Promise<InboundStoredFile | null>;
}
