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
import type { LogoFile } from './design';
import type { InboundInvoice, InboundStoredFile } from './inbound';
import type { FileHash } from './integrity';
import type { LedgerAccount } from './ledger';
import type { AdvisorQuestion } from './questions';
import type { Place, PlaceDistance, TravelStatement, Trip } from './travel';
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
  getCustomer(id: string): Promise<Customer | null>;
  upsertCustomer(customer: Customer): Promise<void>;

  listCatalog(): Promise<CatalogItem[]>;
  getCatalogItem(id: string): Promise<CatalogItem | null>;
  upsertCatalogItem(item: CatalogItem): Promise<void>;

  listDocuments(filter?: { kind?: DocumentKind }): Promise<Document[]>;
  getDocument(id: string): Promise<Document | null>;
  insertDocument(doc: Document): Promise<void>;
  /**
   * Einen unbekannten Beleg muss der Adapter ablehnen, ebenso bei einem
   * ausgestellten eine andere Nummer, Art (`kind`) oder Prüfsumme
   * (`contentHash`). Den übrigen Inhalt deckt die Prüfsumme (TX1-GOB-001).
   */
  updateDocument(doc: Document): Promise<void>;
  /** Nur Entwürfe ohne Nummer; alles andere muss der Adapter ablehnen. */
  deleteDraft(id: string): Promise<void>;

  /** Nächste Nummer eines Nummernkreises im Jahr, beginnend bei 1. */
  nextNumber(series: string, year: number): Promise<number>;
  /** Zuletzt vergebene Nummer (0, wenn noch keine vergeben wurde). */
  lastNumber(series: string, year: number): Promise<number>;

  /**
   * Legt eine Datei dauerhaft ab; je Beleg und Art genau einmal. `documentId`
   * ist ein ausgestellter Beleg oder eine Fahrtkostenabrechnung.
   */
  putFile(file: StoredFile): Promise<void>;
  /** Hashes der abgelegten Dateien (ohne Inhalt): aller Belege oder eines Belegs. */
  listFileHashes(filter?: { documentId?: string }): Promise<FileHash[]>;

  // Fahrten. Eine abgerechnete Fahrt (statementId gesetzt) und eine
  // Fahrtkostenabrechnung ändert oder löscht kein Adapter mehr.
  listPlaces(): Promise<Place[]>;
  upsertPlace(place: Place): Promise<void>;
  listDistances(): Promise<PlaceDistance[]>;
  upsertDistance(distance: PlaceDistance): Promise<void>;
  listTrips(): Promise<Trip[]>;
  getTrip(id: string): Promise<Trip | null>;
  upsertTrip(trip: Trip): Promise<void>;
  /** Nur Fahrten, die noch nicht abgerechnet sind. */
  deleteTrip(id: string): Promise<void>;
  listTravelStatements(): Promise<TravelStatement[]>;
  getTravelStatement(id: string): Promise<TravelStatement | null>;
  insertTravelStatement(statement: TravelStatement): Promise<void>;

  // Eingangsrechnungen. Die Dateien eines Eingangs ändert kein Adapter; die
  // Liste `files` eines gespeicherten Eingangs bleibt, wie sie ist. Gelöscht
  // wird ein Eingang samt Dateien nur, solange er aussortiert ist.
  listInbound(): Promise<InboundInvoice[]>;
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
  listBankTransactions(): Promise<BankTransaction[]>;
  getBankTransaction(id: string): Promise<BankTransaction | null>;
  insertBankTransaction(entry: BankTransaction): Promise<void>;
  /**
   * Ersetzt den Stand einer Buchung, statt ihn zusammenzuführen: Was fehlt, ist
   * danach weg. Änderbar ist alles außer dem, was die Bank gemeldet hat: Einen
   * anderen Fingerabdruck, Buchungs- oder Valutatag, Betrag, Gegenüber, IBAN,
   * Verwendungszweck oder Rückbuchungsvermerk muss der Adapter ablehnen. Der
   * Fachkern ändert die Zuordnung, das Nein zu Belegen sowie Zeitpunkt und Art
   * des Lösens (`resolution`, `declined`, `releasedAt`, `releasedBy`).
   */
  updateBankTransaction(entry: BankTransaction): Promise<void>;

  appendAudit(entry: Omit<AuditEntry, 'seq'>): Promise<void>;
  lastAudit(): Promise<AuditEntry | null>;
  listAudit(): Promise<AuditEntry[]>;
}

export interface Store {
  transaction<T>(work: (tx: StoreTx) => Promise<T>): Promise<T>;
  /** Abgelegte Datei mit Inhalt, unverändert wie beim Ausstellen gespeichert. */
  readFile(documentId: string, kind: StoredFile['kind']): Promise<StoredFile | null>;
  /** Datei eines Eingangs mit Inhalt; wie `readFile` außerhalb jeder Transaktion. */
  readInboundFile(inboundId: string, fileId: string): Promise<InboundStoredFile | null>;
}
