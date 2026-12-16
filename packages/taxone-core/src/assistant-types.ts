// =============================================================================
// Der Assistent: was zwischen Oberfläche und Host-Anwendung hin- und hergeht.
//
// Die Oberfläche schickt den Gesprächsverlauf als Text. Die Host-Anwendung
// antwortet mit einer Folge von Ereignissen (eine JSON-Zeile je Ereignis), damit
// die Antwort schon beim Entstehen zu lesen ist.
//
// Fachregel TX1-KI-002 (docs/fachregeln.md).
// =============================================================================

/**
 * Seiten ohne Kennung, die der Assistent anbieten darf. Die Namen sind die der
 * Oberfläche (paths.ts). Ist dort eine Seite eine Funktion (etwa `monthly`),
 * ruft die Oberfläche sie ohne Angabe auf.
 */
export const ASSISTANT_PAGES = {
  home: 'Zur Startseite',
  today: 'Zur Tagesfrage',
  plan: 'Zu den festen Terminen',
  monthly: 'Zum Monatslauf',
  assignment: 'Zu den Belegen',
  inbound: 'Zu den Belegen',
  invoices: 'Zu den Rechnungen',
  offers: 'Zu den Angeboten',
  newInvoice: 'Rechnung schreiben',
  newOffer: 'Angebot schreiben',
  customers: 'Zu den Kunden',
  newCustomer: 'Kunden anlegen',
  catalog: 'Zu den Leistungen',
  travel: 'Zu den Fahrten',
  newTrip: 'Fahrt eintragen',
  drive: 'Zur Fahrt unterwegs',
  accounts: 'Zu den Konten',
  health: 'Zur Gesamtprüfung',
  settings: 'Zu den Einstellungen',
  design: 'Zum Rechnungsdesign',
  setup: 'Zur Einrichtung',
  help: 'Zur Hilfe',
  questions: 'Meine Fragen ansehen',
} as const;

/** Seiten, die zu einem bestimmten Beleg gehören. */
export const ASSISTANT_ITEM_PAGES = {
  document: 'Beleg ansehen',
  editDocument: 'Entwurf ansehen',
  inboundItem: 'Beleg ansehen',
  assignmentItem: 'Fragen zu diesem Beleg beantworten',
} as const;

export type AssistantPage = keyof typeof ASSISTANT_PAGES;
export type AssistantItemPage = keyof typeof ASSISTANT_ITEM_PAGES;

/** Schaltfläche unter einer Antwort. Adressen kennt nur die Oberfläche. */
export type AssistantLink =
  | { target: AssistantPage; label: string }
  | { target: AssistantItemPage; refId: string; label: string };

/**
 * Der Beleg, den die Nutzerin gerade vor sich hat. Die Oberfläche nennt nur Art
 * und Kennung; was der Assistent dazu erfährt, legt der Fachkern fest.
 */
export interface AssistantFocus {
  kind: 'inbound';
  id: string;
}

export interface AssistantTurn {
  role: 'user' | 'assistant';
  text: string;
}

export type AssistantEvent =
  /** Ein Stück der Antwort. */
  | { type: 'text'; delta: string }
  /** Der Assistent sieht gerade etwas nach; `label` sagt, was. */
  | { type: 'working'; label: string }
  | { type: 'link'; link: AssistantLink }
  /**
   * Im Bestand hat sich etwas geändert; die Oberfläche lädt neu. `handed`: Dabei
   * ist eine Frage an die betreuende Stelle gegangen. Scheitert die Antwort
   * danach, bietet die Oberfläche das Abgeben nicht noch einmal an. Die
   * Schaltflächen des Werkzeugs, das die Änderung gemacht hat, kommen
   * unmittelbar davor (nach seinem `working`); daran erkennt die Oberfläche,
   * welche Entwürfe angelegt und nicht bloß angeboten sind.
   */
  | { type: 'changed'; handed?: boolean }
  | { type: 'done' }
  /**
   * Meldung in einfacher Sprache: Der Dienst ist gestört, oder die Antwort ist
   * leer oder unvollständig geblieben. Die Frage lässt sich dann an die
   * betreuende Stelle abgeben.
   */
  | { type: 'error'; message: string };

export const MAX_ASSISTANT_MESSAGE_CHARS = 2000;
/** So viele Wortmeldungen des Verlaufs gehen höchstens an das Modell. */
export const MAX_ASSISTANT_TURNS = 24;

/**
 * Der Verlauf, wie er an den Assistenten geht: ohne Leeres, jede Wortmeldung
 * gekürzt, nur die letzten `MAX_ASSISTANT_TURNS` und beginnend mit der
 * Nutzerin. Oberfläche und Host-Anwendung kürzen damit vor dem Senden, damit
 * ein langes Gespräch nie an einer Obergrenze scheitert; das Modell sieht
 * dasselbe.
 */
export function assistantHistory(turns: readonly AssistantTurn[]): AssistantTurn[] {
  const kept = turns
    .map((turn) => ({
      role: turn.role,
      text: turn.text.trim().slice(0, MAX_ASSISTANT_MESSAGE_CHARS),
    }))
    .filter((turn) => turn.text !== '')
    .slice(-MAX_ASSISTANT_TURNS);
  while (kept.length > 0 && kept[0]!.role !== 'user') kept.shift();
  return kept;
}
