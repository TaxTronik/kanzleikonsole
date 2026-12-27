// =============================================================================
// Der Belegstapel im Browser: gegebene Antworten und angefangene Eingaben, je
// Beleg (TX1-EIN-010, NP-28).
//
// Eine Antwort gilt sofort: Die Frage verschwindet, bevor der Server geantwortet
// hat. Scheitert der Aufruf, wird genau diese Antwort zurückgenommen; die Frage
// kommt wieder und enthält, was die Nutzerin eingetragen hatte. Deshalb liegen
// die Eingaben nicht in der Frage, die dabei abgebaut wird, sondern hier, unter
// dem Beleg und der Frage. Gespeichertes fällt weg.
// =============================================================================

import type { AssignmentItem } from '@taxone/core';
import { parseEuro } from '@taxone/core/client';
import type { ActionFailure } from './actions';
import { euroInput } from './inbound-form';

/**
 * `paid`: zum ersten Mal gefragt. `pay`: liegt schon als „noch zu bezahlen" auf
 * dem Stapel. `euro`: Die Zahlung ist vermerkt, nur ihr Betrag in Euro kam nicht an.
 */
export type Question = 'mail' | 'data' | 'unit' | 'account' | 'paid' | 'pay' | 'euro';

export type DataStep = 'who' | 'amount' | 'date';

/** Eingaben zu „Von wem, wie viel, von wann?". */
export interface DataDraft {
  ask: 'data';
  /** Sie ändert Angaben, die der Beleg schon hat; sonst fragt taxone nur, was fehlt. */
  all: boolean;
  steps: readonly DataStep[];
  /** Wozu sie selbst etwas eingetragen oder gelöscht hat (`typeInto`). */
  typed: readonly DataStep[];
  index: number;
  who: string;
  amount: string;
  date: string;
  /** Die Antwort ist unterwegs: Sie gilt schon, die Frage ist nicht zu sehen. */
  inFlight?: boolean;
}

/** Eingaben zu „Schon bezahlt?". */
export interface PaidDraft {
  ask: 'paid';
  /** Sie nennt den Tag der Zahlung selbst. */
  asking: boolean;
  date: string;
  /** Bei fremder Währung: der Tag der Zahlung, solange noch der Betrag in Euro gefragt ist. */
  paidOn: string | null;
  euro: string;
  inFlight?: boolean;
}

export type PileDraft = DataDraft | PaidDraft;

export interface Pile {
  /** Je Beleg, was die Antworten an ihm ändern, in der Reihenfolge der Antworten. */
  answers: Readonly<Record<string, readonly Partial<AssignmentItem>[]>>;
  /** Je Beleg und Frage, siehe `keyOf`. */
  drafts: Readonly<Record<string, PileDraft>>;
  /**
   * Bezahlte Belege, deren Betrag in Euro nicht ankam: Die Seite führt sie nicht
   * mehr im Stapel, die Frage nach dem Betrag ist aber noch offen.
   */
  held: Readonly<Record<string, AssignmentItem>>;
}

export const EMPTY_PILE: Pile = { answers: {}, drafts: {}, held: {} };

/** Eine Antwort auf dem Weg zum Server. */
export interface Sent {
  item: AssignmentItem;
  patch: Partial<AssignmentItem>;
  draft?: PileDraft;
}

/** `kept`: Die Zahlung ist trotz des Fehlschlags vermerkt; es fehlt nur der Betrag in Euro. */
export type Failed = ActionFailure & { kept?: Partial<AssignmentItem> };
export type Outcome = { ok: true } | Failed;

// ----- Eingaben ---------------------------------------------------------------

const keyOf = (ask: PileDraft['ask'], id: string) => `${ask}:${id}`;

export const openData = (item: AssignmentItem, all: boolean): DataDraft => ({
  ask: 'data',
  all,
  steps: (['who', 'amount', 'date'] as const).filter(
    (step) =>
      all ||
      (step === 'who'
        ? !item.supplierName.trim()
        : step === 'amount'
          ? item.grossCents === null
          : !item.invoiceDate),
  ),
  typed: [],
  index: 0,
  who: item.supplierName,
  amount: euroInput(item.grossCents === null ? null : Math.abs(item.grossCents)),
  date: item.invoiceDate ?? '',
});

/** Sie trägt zu einer der Fragen etwas ein. */
export const typeInto = (form: DataDraft, step: DataStep, value: string): DataDraft => ({
  ...form,
  [step]: value,
  typed: form.typed.includes(step) ? form.typed : [...form.typed, step],
});

/** Sie hat etwas anderes eingetragen, als der Beleg inzwischen sagt; ein leeres Feld zählt nicht. */
const differs = (draft: DataDraft, item: AssignmentItem): boolean =>
  draft.typed.some((step) =>
    !draft[step].trim()
      ? false
      : step === 'who'
        ? draft.who.trim() !== item.supplierName.trim()
        : step === 'amount'
          ? parseEuro(draft.amount) !==
            (item.grossCents === null ? null : Math.abs(item.grossCents))
          : draft.date !== (item.invoiceDate ?? ''),
  );

function dataDraft(pile: Pile, id: string): DataDraft | null {
  const draft = pile.drafts[keyOf('data', id)];
  return draft?.ask === 'data' && !draft.inFlight ? draft : null;
}

function paidDraft(pile: Pile, id: string): PaidDraft | null {
  const draft = pile.drafts[keyOf('paid', id)];
  return draft?.ask === 'paid' && !draft.inFlight ? draft : null;
}

/**
 * Was in der Frage nach den Angaben steht: ihre Eingaben, sonst der Stand des
 * Belegs. Hat taxone den Beleg inzwischen gelesen, fallen die Schritte weg, die er
 * jetzt beantwortet und zu denen sie nichts eingetragen hat: Gefragt wird nur, was
 * fehlt. Fehlt gar nichts mehr, ändert sie mit ihren Eingaben, was gelesen wurde, und
 * kann das abbrechen. Beim Ändern (`all`) bleibt alles, wie sie es verlassen hat.
 */
export function dataForm(pile: Pile, item: AssignmentItem): DataDraft {
  const draft = dataDraft(pile, item.id);
  const now = openData(item, false);
  if (!draft || draft.all) return draft ?? now;
  const typed = (step: DataStep) => draft.typed.includes(step);
  const value = (step: DataStep) => (typed(step) ? draft[step] : now[step]);
  const asked = (step: DataStep) => typed(step) || now.steps.includes(step);
  const steps = draft.steps.filter(asked);
  const passed = draft.steps.slice(0, draft.index).filter(asked).length;
  return {
    ...draft,
    all: !item.needsData,
    steps,
    index: Math.min(passed, Math.max(0, steps.length - 1)),
    who: value('who'),
    amount: value('amount'),
    date: value('date'),
  };
}

/** Was in der Frage nach der Zahlung steht; vorbelegt ist heute. */
export const paidForm = (pile: Pile, id: string, today: string): PaidDraft =>
  paidDraft(pile, id) ?? { ask: 'paid', asking: false, date: today, paidOn: null, euro: '' };

/**
 * Sie ändert Angaben, die der Beleg schon hat: mit „Stimmt nicht? Ändern", oder weil
 * taxone etwas anderes gelesen hat, als sie davor eingetragen hatte. Ihre Eingaben
 * verschwinden dann nicht still hinter den gelesenen. Ist der Beleg inzwischen bezahlt,
 * etwa durch den Kontoauszug, nähme der Fachkern keine Änderung mehr an.
 */
export function changesData(pile: Pile, item: AssignmentItem): boolean {
  const draft = dataDraft(pile, item.id);
  if (!draft || item.status === 'paid') return false;
  return draft.all || (!item.needsData && differs(draft, item));
}

export const keepDraft = (pile: Pile, id: string, draft: PileDraft): Pile => ({
  ...pile,
  drafts: { ...pile.drafts, [keyOf(draft.ask, id)]: draft },
});

export function dropDraft(pile: Pile, id: string, ask: PileDraft['ask']): Pile {
  const { [keyOf(ask, id)]: _dropped, ...drafts } = pile.drafts;
  return { ...pile, drafts };
}

// ----- Antworten --------------------------------------------------------------

/** `draft`: die Eingaben, aus denen die Antwort entstand; fehlt bei einem bloßen Tipp. */
export const sendAnswer = (
  item: AssignmentItem,
  patch: Partial<AssignmentItem>,
  draft?: PileDraft,
): Sent => ({ item, patch, ...(draft ? { draft: { ...draft, inFlight: true } } : {}) });

/** Die Antwort gilt ab jetzt; ihre Eingaben warten auf das Ergebnis. */
export function giveAnswer(pile: Pile, { item, patch, draft }: Sent): Pile {
  const next = draft ? keepDraft(pile, item.id, draft) : pile;
  const answers = [...(next.answers[item.id] ?? []), patch];
  return { ...next, answers: { ...next.answers, [item.id]: answers } };
}

/**
 * Ordnet das Ergebnis ein. Gelungen: Die Eingaben fallen weg. Gescheitert: Nur
 * diese eine Antwort wird zurückgenommen (bis auf `kept`), und ihre Eingaben
 * stehen wieder in der Frage. Hat die Nutzerin zur selben Frage inzwischen etwas
 * Neueres eingetragen, bleibt in beiden Fällen das Neuere.
 */
export function settleAnswer(pile: Pile, { item, patch, draft }: Sent, result: Outcome): Pile {
  let next = pile;
  if (draft && pile.drafts[keyOf(draft.ask, item.id)] === draft) {
    next = result.ok
      ? dropDraft(pile, item.id, draft.ask)
      : keepDraft(pile, item.id, { ...draft, inFlight: false });
  }
  if (result.ok) return next;
  const { kept } = result;
  const answers = (next.answers[item.id] ?? []).flatMap((given) =>
    given !== patch ? [given] : kept ? [kept] : [],
  );
  return {
    ...next,
    answers: { ...next.answers, [item.id]: answers },
    held: kept ? { ...next.held, [item.id]: item } : next.held,
  };
}

// ----- Stapel -----------------------------------------------------------------

/** Die Belege der Seite mit den Antworten, die schon gelten; Festgehaltenes zuerst. */
export function pileItems(pile: Pile, listed: readonly AssignmentItem[]): AssignmentItem[] {
  const ids = new Set(listed.map((item) => item.id));
  const held = Object.values(pile.held).filter((item) => !ids.has(item.id));
  return [...held, ...listed].map((item) =>
    (pile.answers[item.id] ?? []).reduce<AssignmentItem>(
      (current, patch) => ({ ...current, ...patch }),
      item,
    ),
  );
}

/** Die eine Frage, die zu einem Beleg als Nächstes offen ist; `null`, wenn er fertig ist. */
export function questionOf(item: AssignmentItem, pile: Pile = EMPTY_PILE): Question | null {
  if (changesData(pile, item)) return 'data';
  if (item.mailOnly) return 'mail';
  if (item.needsData) return 'data';
  if (item.needsUnit) return 'unit';
  // Eine Gutschrift an den Betrieb ist keine Ausgabe und braucht kein Konto.
  if (!item.accountId && !item.selfBilled) return 'account';
  if (item.status === 'new') return 'paid';
  if (item.status === 'checked') return 'pay';
  // Nach dem Betrag in Euro allein fragt der Stapel nur, wenn sie ihn gerade eintragen wollte.
  const noEuro = item.status === 'paid' && !!item.currency && item.euroCents === undefined;
  return noEuro && paidDraft(pile, item.id)?.paidOn ? 'euro' : null;
}

/** Zu dieser Antwort hatte sie etwas eingetragen; ein Tipp wie „heute bezahlt" zählt nicht. */
export const hasInput = (draft: PileDraft | undefined): boolean =>
  !!draft &&
  (draft.ask === 'data' ? draft.typed.length > 0 : draft.asking || draft.paidOn !== null);

const RETRY =
  'Bitte versuchen Sie es noch einmal. Klappt es wieder nicht, laden Sie die Seite neu.';

/**
 * Was die Meldung zu einem Fehlschlag sagt. Kam keine Antwort, rät sie nicht wie
 * sonst (`CONNECTION_LOST`) gleich zum Neuladen: Damit wären die Eingaben weg, die
 * wieder in der Frage stehen. Ein zweiter Versuch schadet nicht, denn Angaben
 * werden nur überschrieben, und eine schon vermerkte Zahlung lehnt der Fachkern ab.
 * `typed`: Zu dieser Antwort hatte sie etwas eingetragen (`hasInput`).
 */
export function reasonOf(failure: Failed, typed: boolean): string {
  const reason = failure.lost
    ? `Die Verbindung ist abgebrochen. ${typed ? 'Ihre Eingaben stehen noch da. ' : ''}${RETRY}`
    : failure.error;
  return failure.kept ? `Als bezahlt vermerkt; der Betrag in Euro fehlt noch. ${reason}` : reason;
}

/** Liegt gerade ein anderer Beleg oben, sagt die Meldung, zu welchem sie gehört. */
export const failureText = (name: string, text: string, onTop: boolean): string =>
  onTop ? text : `Zu „${name}": ${text}`;
