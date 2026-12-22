// Teil des Kerns, der auch im Browser läuft: reine Fachlogik ohne XML-, PDF-
// oder Speicherabhängigkeiten. Die Oberfläche importiert Laufzeitwerte nur von
// hier, damit nichts davon im Browser-Bundle landet.
export * from './types';
export * from './money';
export * from './dates';
export * from './tax';
export * from './pricing';
export * from './checks';
export * from './editor-lines';
export * from './iban';
export * from './einvoice/model';
export * from './einvoice/obligation';
export * from './travel';
export * from './inbound';
export * from './ledger';
export * from './payments';
export * from './design';
export * from './onboarding';
export * from './steer';
export * from './daily';
export * from './questions';
export * from './assistant-types';
export * from './monthly';
export * from './pages';
export * from './brand';
export * from './pdf-charset';

import { addDays, fmtDate, type IsoDate } from './dates';

// ----- Zahlungstag einer Rechnung -----------------------------------------------

/**
 * So viele Tage darf der Geldeingang vor dem Rechnungsdatum liegen, ohne dass
 * nachgefragt wird: Vorkasse, Kartenzahlung, im Monat bar kassiert und am
 * Monatsende abgerechnet.
 */
export const EARLY_PAYMENT_DAYS = 31;

/**
 * Ob ein Zahlungstag vertippt sein kann (TX1-EIN-012): mehr als
 * `EARLY_PAYMENT_DAYS` vor dem Rechnungsdatum oder in einem früheren Jahr. Die
 * Einnahme zählt nach dem Zahlungstag und landete sonst still in einem anderen
 * Jahr. Dann fragt die Oberfläche einmal nach (`earlyPaymentQuestion`) und
 * vermerkt den Tag erst mit `markPaid(id, Tag, { early: true })`.
 */
export function paidLongBeforeInvoice(paidAt: IsoDate, issueDate: IsoDate): boolean {
  return (
    paidAt < addDays(issueDate, -EARLY_PAYMENT_DAYS) || paidAt.slice(0, 4) < issueDate.slice(0, 4)
  );
}

/** Die Rückfrage zu einem frühen Zahlungstag, für Dialog und Fehlermeldung gleich. */
export function earlyPaymentQuestion(paidAt: IsoDate, issueDate: IsoDate): string {
  return `Der ${fmtDate(paidAt)} liegt vor dem Rechnungsdatum ${fmtDate(issueDate)}. Stimmt der Tag?`;
}

// ----- Tage in den Einstellungen ------------------------------------------------

/**
 * Grenzen für das Zahlungsziel und die Gültigkeit der Angebote, mit dem Satz,
 * den Formular und Speichern zeigen. Ein Zahlungsziel von 0 Tagen heißt
 * sofort fällig und ist erlaubt.
 */
export const DAY_LIMITS = {
  paymentTermDays: {
    min: 0,
    max: 120,
    message: 'Bitte das Zahlungsziel als ganze Zahl von 0 bis 120 Tagen angeben.',
  },
  offerValidDays: {
    min: 1,
    max: 365,
    message: 'Bitte die Gültigkeit der Angebote als ganze Zahl von 1 bis 365 Tagen angeben.',
  },
} as const;

/**
 * Liest eine Zahl von Tagen, wie sie in ein Feld getippt wird: „14" oder
 * „14 Tage". Alles andere, auch ein leeres Feld, „14,5" oder „vierzehn",
 * ergibt `null`. Dann fragt das Formular nach, statt still 0 zu speichern.
 */
export function parseDays(text: string): number | null {
  const match = /^(\d{1,3})(?:\s*tag(?:e|en)?)?$/i.exec(text.trim());
  return match ? Number(match[1]) : null;
}

/**
 * Was an einer getippten Zahl von Tagen nicht stimmt, als Satz für das Feld;
 * `null`, wenn sie passt (siehe `DAY_LIMITS`).
 */
export function daysInputProblem(field: keyof typeof DAY_LIMITS, text: string): string | null {
  const days = parseDays(text);
  const limit = DAY_LIMITS[field];
  return days !== null && days >= limit.min && days <= limit.max ? null : limit.message;
}

// ----- TAN beim Abruf direkt bei der Bank ----------------------------------------

/** Die TAN ohne Leerzeichen: Eingefügt kommt sie oft als „123 456"; in der TAN selbst steht keines. */
export const normalizeTan = (value: string): string => value.replace(/\s/g, '');

/**
 * So sieht eine TAN aus: 4 bis 12 Ziffern oder Buchstaben (nach `normalizeTan`).
 * Was nicht passt, geht gar nicht erst zur Bank: Nach einem Fehler begänne der
 * Abruf samt PIN und Freigabe von vorn (Fachregel TX1-BNK-002). Oberfläche und
 * Host-Anwendung prüfen damit gleich.
 */
export const isTanFormat = (value: string): boolean => /^[0-9A-Za-z]{4,12}$/.test(value);
