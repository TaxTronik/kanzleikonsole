// Vertrag zwischen Oberfläche und Host-Anwendung. Die Host-Anwendung stellt
// diese Funktionen als Server Actions bereit und reicht sie an die Ansichten
// durch; die Oberfläche kennt weder Datenbank noch Anmeldung.
//
// Die Form des Ergebnisses folgt dem Action-Vertrag des TaxTronik-Portals
// (`ok`, im Fehlerfall `error`), damit dessen Action-Bausteine ohne Umformung
// passen.

import type {
  AccountInput,
  DesignInput,
  DriveArrival,
  DriveCompleteInput,
  DriveInput,
  DriveStatus,
  AdvisorAccountInput,
  AdvisorSettingsInput,
  BankAnswer,
  BankList,
  BusinessUnitInput,
  CatalogInput,
  CatalogPriceInput,
  CustomerInput,
  CustomerPage,
  CustomerPageInput,
  DailyAnswerInput,
  DailyCustomers,
  DailyCustomerSearch,
  DailyResult,
  DraftInput,
  EditorCustomerInput,
  EditorCustomers,
  InboundBasics,
  InboundPage,
  InboundPageInput,
  MonthlyOutcome,
  PlanSlotInput,
  InboundInput,
  PlaceInput,
  QuestionInput,
  SettingsInput,
  TravelStatementInput,
  TripInput,
} from '@taxone/core';
import type { BusinessUnit, CatalogItem, Customer, Finding, Place } from '@taxone/core/client';
import type { BankUpload } from './inbound-upload';

export type ActionFailure = {
  ok: false;
  /** Meldung in einfacher Sprache; wird der Nutzerin gezeigt. */
  error: string;
  /** Was am Beleg noch fehlt (nur beim Ausstellen). */
  findings?: Finding[];
  /** Beim Ausstellen: Der Entwurf ist gespeichert, nur das Ausstellen scheiterte. */
  saved?: { id: string; updatedAt: string };
  /**
   * Es kam keine Antwort: Offen ist, ob der Server den Auftrag noch erledigt hat.
   * Setzt nur die Oberfläche selbst (./action-call.ts), nie die Host-Anwendung.
   */
  lost?: true;
  /**
   * Die Anmeldung ist abgelaufen, und `error` sagt, wie es hier weitergeht (etwa in
   * einem anderen Tab anmelden). Setzt die Host-Anwendung. Nachladen führte dann zur
   * Anmeldung und nähme Meldung und Eingaben mit (`refreshAfterAnswer`).
   */
  signedOut?: true;
};

export type ActionResult<T = undefined> =
  | (T extends undefined ? { ok: true; data?: undefined } : { ok: true; data: T })
  | ActionFailure;

/** Ein Schritt beim Abruf der Umsätze direkt bei der Bank. */
export type BankFetchStep =
  /** Die Nutzerin gibt den Abruf in ihrer Banking-App frei; die Oberfläche fragt nach `waitSeconds` wieder nach. */
  | { state: 'approval'; ticket: string; hint: string; waitSeconds: number }
  /** Die Bank verlangt eine TAN zum Eintippen. */
  | { state: 'tan'; ticket: string; hint: string }
  | { state: 'done'; summary: BankUpload };

/**
 * Jede Action, die etwas ändert, lädt bei Erfolg die Seite selbst neu
 * (Standalone: `revalidatePath`, Portal: `revalidate`). Die neue Seite kommt mit
 * der Antwort; ein `router.refresh()` danach ist überflüssig und rendert sie ein
 * zweites Mal. Nur nach dem Hochladen über `paths.inboundUpload` (eine Route,
 * keine Action) lädt die Oberfläche selbst neu.
 *
 * Eine Ansicht ruft ihre Actions nie unmittelbar auf, sondern über `useActions`
 * (./action-call.ts): Ohne Antwort vom Server lehnt Next den Aufruf ab. Soll sie
 * auch nach einer Ablehnung den Stand von jetzt zeigen, nimmt sie dafür
 * `refreshAfterAnswer` und nie `router.refresh()`.
 */
export interface TaxoneActions {
  saveDraft(input: DraftInput): Promise<ActionResult<{ id: string }>>;
  /** Speichert den Stand und stellt den Beleg in einem Schritt aus. */
  finalizeDraft(input: DraftInput): Promise<ActionResult<{ id: string; number: string }>>;
  deleteDraft(id: string): Promise<ActionResult>;
  /**
   * `paidAt`: Tag des Geldeingangs; ohne Angabe heute. Liegt der Tag weit vor dem
   * Rechnungsdatum, lehnt der Fachkern ihn mit einer Rückfrage ab
   * (TX1-EIN-012-FRUEH); bestätigt die Nutzerin, ruft die Oberfläche `markPaidEarly`.
   */
  markPaid(id: string, paidAt?: string): Promise<ActionResult>;
  /** Wie markPaid, nachdem die Nutzerin einen Zahlungstag weit vor dem Rechnungsdatum bestätigt hat (TX1-EIN-012). Die Host-Anwendung ruft service.markPaid(id, paidAt, { early: true }). */
  markPaidEarly(id: string, paidAt: string): Promise<ActionResult>;
  markUnpaid(id: string): Promise<ActionResult>;
  cancelInvoice(id: string, reason: string): Promise<ActionResult<{ id: string }>>;
  setOfferStatus(id: string, status: 'accepted' | 'declined' | 'open'): Promise<ActionResult>;
  convertOffer(id: string): Promise<ActionResult<{ id: string }>>;
  duplicate(id: string, kind?: 'invoice' | 'offer'): Promise<ActionResult<{ id: string }>>;
  /**
   * „Richtige Rechnung schreiben" nach einem Storno: Entwurf wie die stornierte
   * Rechnung (auch vom Stornobeleg aus); liegt schon einer bereit, kommt dieser.
   */
  correctCancelled?(id: string): Promise<ActionResult<{ id: string }>>;
  /**
   * „Zurückgezahlt am …" beim Geld einer stornierten, bezahlten Rechnung
   * (TX1-STO-001, `view.unclaimedPayment`); `null` nimmt den Vermerk zurück.
   */
  markRefunded?(id: string, refundedAt: string | null): Promise<ActionResult>;
  /** „Gehört das Geld zu …?" zum Geld einer stornierten Rechnung (TX1-STO-001, `view.paymentCandidates`); `null` nimmt den Vermerk zurück. */
  assignPayment?(id: string, invoiceId: string | null): Promise<ActionResult>;
  // Monatslauf und Versand:
  /** „Jeden Monat so": Aus der Rechnung wird eine Serie. */
  saveSeriesFromDocument(id: string): Promise<ActionResult>;
  stopSeries(id: string): Promise<ActionResult>;
  /**
   * Legt die Entwürfe des Monats für alles an, was sich wiederholt. Wie die beiden
   * anderen Läufe erledigt ein Aufruf nur einen Block (`RUN_BLOCK` im Kern); die
   * Ansicht gibt `remaining` aus der Antwort als `ids` zurück, bis nichts mehr ansteht.
   */
  prepareMonth(input: { month: string; ids?: string[] }): Promise<ActionResult<MonthlyOutcome>>;
  /** Stellt Entwürfe aus, höchstens einen Block je Aufruf. */
  issueDrafts(input: { ids: string[] }): Promise<ActionResult<MonthlyOutcome>>;
  /** Verschickt einen ausgestellten Beleg als PDF an die Adresse des Kunden. */
  sendDocument(id: string): Promise<ActionResult>;
  /** Verschickt Belege, höchstens einen Block je Aufruf. */
  sendDocuments(input: { ids: string[] }): Promise<ActionResult<MonthlyOutcome>>;
  saveCustomer(input: CustomerInput): Promise<ActionResult<Customer>>;
  /**
   * Eine Seite der Kundenliste, auf Wunsch mit Suche (TX1-LST-001). Ändert nichts
   * und lädt die Seite nicht neu. Eine Action, damit der gesuchte Name nicht in
   * der Adresse steht.
   */
  findCustomers(input: CustomerPageInput): Promise<ActionResult<CustomerPage>>;
  /**
   * Kunden zur Wahl im Beleg-Editor, über die Suche oder genau einer, mit den
   * Stunden ihrer Projekte (TX1-LST-001, TX1-PRJ-002). Wie `findCustomers`: ändert
   * nichts und lädt nicht neu. Die Seite des Editors bringt nur die ersten Kunden mit.
   */
  findEditorCustomers(input: EditorCustomerInput): Promise<ActionResult<EditorCustomers>>;
  /**
   * Weitere Belege eines Reiters der Seite „Belege" (TX1-LST-001). Ändert nichts
   * und lädt nicht neu. Die Seite selbst bringt von Bezahltem, Aussortiertem und
   * Abgegebenem nur die neuesten mit.
   */
  findInbound(input: InboundPageInput): Promise<ActionResult<InboundPage>>;
  saveSettings(input: SettingsInput): Promise<ActionResult>;
  // Einrichtung und Einführung:
  markWelcomeSeen(): Promise<ActionResult>;
  dismissHint(id: string): Promise<ActionResult>;
  /** Nur für Schritte, die taxone nicht selbst erkennt (Design gewählt, App eingerichtet). */
  setSetupStepChecked(id: string, checked: boolean): Promise<ActionResult>;
  setChecklistHidden(hidden: boolean): Promise<ActionResult>;
  /** Hinweise und Startkarte wieder zeigen; die Einführung erscheint wieder von selbst. */
  restartOnboarding(): Promise<ActionResult>;
  // Rechnungsdesign:
  saveDesign(input: DesignInput): Promise<ActionResult>;
  /** Logo als Formular mit dem Feld `logo` (PNG oder JPEG). */
  saveLogo(formData: FormData): Promise<ActionResult>;
  removeLogo(): Promise<ActionResult>;
  // Fahrten:
  saveTrip(input: TripInput): Promise<ActionResult<{ id: string }>>;
  deleteTrip(id: string): Promise<ActionResult>;
  savePlace(input: PlaceInput): Promise<ActionResult<Place>>;
  // Fahrten per Standort:
  /** „Losfahren": merkt sich Zeit und Standort. */
  startDrive(input: DriveInput): Promise<ActionResult<DriveStatus>>;
  cancelDrive(): Promise<ActionResult>;
  /** „Angekommen": was taxone über die Fahrt schon weiß. Ändert nichts. */
  driveArrival(input: DriveInput): Promise<ActionResult<DriveArrival>>;
  /** Trägt die Fahrt ein und vergisst die laufende. */
  completeDrive(input: DriveCompleteInput): Promise<ActionResult<{ id: string; meters: number }>>;
  /** Nur anbieten, wenn die Host-Anwendung Entfernungen ermitteln kann. */
  lookupDistance(fromPlaceId: string, toPlaceId: string): Promise<ActionResult<{ meters: number }>>;
  issueTravelStatement(
    input?: TravelStatementInput,
  ): Promise<ActionResult<{ id: string; number: string }>>;
  // Konten:
  /** Eigenes Konto der Nutzerin anlegen, umbenennen oder entfernen. */
  saveAccount(input: AccountInput): Promise<ActionResult<{ id: string; name: string }>>;
  /** Eingangsrechnung in ein Konto legen; `null` nimmt sie heraus. */
  assignInboundAccount(inboundId: string, accountId: string | null): Promise<ActionResult>;
  // Eingangsrechnungen (das Hochladen läuft über `paths.inboundUpload`):
  saveInbound(input: InboundInput): Promise<ActionResult>;
  checkInbound(id: string): Promise<ActionResult>;
  uncheckInbound(id: string): Promise<ActionResult>;
  markInboundPaid(id: string, paidAt?: string): Promise<ActionResult>;
  unmarkInboundPaid(id: string): Promise<ActionResult>;
  /** „Wird abgebucht": Der Lieferant zieht den Betrag ein. `false` nimmt den Vermerk zurück. */
  setInboundDirectDebit(id: string, directDebit?: boolean): Promise<ActionResult>;
  /** Betrag in Euro zu einem Beleg in fremder Währung (TX1-EIN-015); `null` nimmt ihn zurück. */
  setInboundEuroAmount(id: string, euroCents: number | null): Promise<ActionResult>;
  rejectInbound(id: string): Promise<ActionResult>;
  restoreInbound(id: string): Promise<ActionResult>;
  // Die kleinen Fragen der Zuordnung:
  /** Das Nötigste nachtragen, wo taxone nichts lesen konnte: von wem, wann, wie viel. */
  fillInboundBasics(id: string, input: InboundBasics): Promise<ActionResult>;
  assignInboundUnit(id: string, businessUnitId: string): Promise<ActionResult>;
  /** Der betreuenden Stelle überlassen: Die Nutzerin weiß nicht weiter. */
  handOverInbound(id: string): Promise<ActionResult>;
  takeBackInbound(id: string): Promise<ActionResult>;
  // Tagesfrage:
  /** Die Antwort für einen Tag; eine leere Liste heißt „keine Einheiten". Es entstehen nur Entwürfe. */
  answerDaily(input: DailyAnswerInput): Promise<ActionResult<DailyResult>>;
  /** Kunden für Tagesfrage und feste Termine, wenn die Seite nicht alle mitbringt. Ändert nichts. */
  findDailyCustomers(input: DailyCustomerSearch): Promise<ActionResult<DailyCustomers>>;
  // Kontoauszug:
  /** Die Antwort zu einer Buchung vom Konto: zuordnen, ablehnen, privat oder die betreuende Stelle fragen. */
  answerBank(id: string, answer: BankAnswer): Promise<ActionResult<BankList>>;
  /** Eine Zuordnung zurücknehmen; die Buchung steht danach wieder als Frage da. */
  undoBank(id: string): Promise<ActionResult<BankList>>;
  /**
   * Umsätze direkt bei der Bank abrufen. Die PIN geht nur an die Host-Anwendung
   * und von dort an die Bank; gespeichert wird sie nicht.
   */
  startBankFetch(connectionId: string, pin: string): Promise<ActionResult<BankFetchStep>>;
  /** Nachfragen, ob die Freigabe da ist, oder die TAN nachreichen. */
  continueBankFetch(ticket: string, tan?: string): Promise<ActionResult<BankFetchStep>>;
  cancelBankFetch(ticket: string): Promise<ActionResult>;
  /**
   * Wie `startBankFetch`, aber als Formular mit den Feldern `connectionId` und
   * `pin`. Argumente einer Server-Aktion schreibt der Entwicklungsserver von Next
   * ins Protokoll, Formularinhalte nicht. Bietet die Host-Anwendung das an,
   * nimmt die Oberfläche diesen Weg.
   */
  startBankFetchForm?(formData: FormData): Promise<ActionResult<BankFetchStep>>;
  /**
   * Wie `continueBankFetch`, als Formular mit den Feldern `ticket` und, wenn die
   * Bank eine verlangt, `tan`. Ein leeres oder fehlendes `tan` heißt: nur nachfragen.
   */
  continueBankFetchForm?(formData: FormData): Promise<ActionResult<BankFetchStep>>;
  // Feste Termine der Woche:
  savePlanSlot(input: PlanSlotInput): Promise<ActionResult>;
  removePlanSlot(id: string): Promise<ActionResult>;
  // Fragen an die betreuende Stelle:
  askAdvisor(input: QuestionInput): Promise<ActionResult>;
  /** Eine offene Frage zurücknehmen. */
  withdrawQuestion(id: string): Promise<ActionResult>;
  /** Die Nutzerin hat ihre Antworten gesehen. */
  markAnswersSeen(): Promise<ActionResult>;
  /** Nur für die betreuende Stelle: eine Frage beantworten oder die Antwort berichtigen. */
  answerQuestion(id: string, text: string): Promise<ActionResult>;
  /**
   * Holt das Postfach sofort ab. Nur anbieten, wenn die Host-Anwendung eines abholt.
   * `failed`: E-Mails, die nur als Hinweis bei den Belegen stehen (zu groß oder
   * nicht abholbar). `more`: Weitere E-Mails kommen beim nächsten Abruf.
   */
  fetchInboundMail(): Promise<
    ActionResult<{ created: number; mails: number; failed?: number; more?: boolean }>
  >;
  // Nur für die betreuende Stelle:
  /** Jedes Konto pflegen, samt Kontonummer der Buchhaltung und Hinweis. */
  saveAdvisorAccount(
    input: AdvisorAccountInput,
  ): Promise<ActionResult<{ id: string; name: string }>>;
  /** Löscht einen aussortierten Eingang endgültig, samt Dateien. */
  deleteInbound(id: string): Promise<ActionResult>;
  saveCatalogItem(input: CatalogInput): Promise<ActionResult<CatalogItem>>;
  /** Die Nutzerin legt den Preis einer Leistung selbst fest; Steuer und Freigabe bleiben. */
  setCatalogPrice(input: CatalogPriceInput): Promise<ActionResult<CatalogItem>>;
  /**
   * `by` nennt die freigebende Person. Kennt die Host-Anwendung sie aus der
   * Anmeldung (Portal), muss sie den übergebenen Wert verwerfen und ersetzen.
   */
  approveCatalogItem(id: string, by: string): Promise<ActionResult<CatalogItem>>;
  saveAdvisorSettings(input: AdvisorSettingsInput): Promise<ActionResult>;
  saveBusinessUnit(input: BusinessUnitInput): Promise<ActionResult<BusinessUnit>>;
}
