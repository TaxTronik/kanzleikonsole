import type { SavedIdentityDocumentSet } from '@/server/gwg/identity-document-confirmation';
import {
  followSubjectKey,
  identitySubjectText,
  selectableIdentitySubjectOptions,
  selectableSubjectKey,
  subjectKeyForAssignment,
  type IdentitySubjectOption,
} from '@/server/gwg/identity-subject';
import type { IdentityViewport } from '@/lib/gwg/identity-viewport';
import type { OwnIdentitySet } from './own-identity-sets';
import {
  applySave,
  dismissConflict,
  enterInput,
  hasOpenInput,
  openDraft,
  openInput,
  replaceStored,
  shownRecord,
  type RecordDraft,
  type StoredVersion,
} from './record-draft';

export interface IdentityReviewDocument {
  id: string;
  gwgCheckId: string;
  documentSetId: string;
  documentId: string | null;
  type: 'PERSONALAUSWEIS' | 'REISEPASS';
  ownerName: string;
  number: string | null;
  issuedBy: string | null;
  issueDate: string | null;
  expiryDate: string | null;
  verifiedAt: string | null;
  naturalClientSubjectId: string | null;
  beneficialOwnerSubjectId: string | null;
  representativeSubjectId: string | null;
  identityAssignmentConfirmedAt: string | null;
  identityAssignmentConfirmedBy: string | null;
  notes: string | null;
  viewports?: IdentityViewport[];
  document: { id: string; title: string; createdAt: string } | null;
}

export interface IdentityReviewGroup {
  key: string;
  documentSetId: string;
  documents: IdentityReviewDocument[];
  subjectKey: string | null;
  revision: string;
}

export interface IdentityReviewEditableFields {
  type: 'PERSONALAUSWEIS' | 'REISEPASS';
  number: string;
  issuedBy: string;
  issueDate: string;
  expiryDate: string;
}

/** Selbst gewählte Person; leere Kennung: Sie ist nicht mehr erfasst. */
export interface ChosenPerson {
  key: string;
  /** Wie zuletzt in der Auswahl; Rollen und Nummer darin können wechseln. */
  text: string;
}

/** Eingaben einer Karte. */
export type IdentityReviewInput = IdentityReviewEditableFields & { person: ChosenPerson };

/** Gespeicherte Angaben eines Ausweissatzes. */
export interface IdentityRecord extends IdentityReviewEditableFields {
  /** Gespeicherter Personenbezug; bei einer Doppelrolle kann er die Owner-ID nennen. */
  assignedKey: string | null;
  ownerName: string;
}

/** Gespeicherter Ausweissatz, wie ihn die Seite oder das eigene Speichern nennt. */
export type StoredIdentitySet = StoredVersion<IdentityRecord>;

/** Ergebnis von „Angaben speichern“ und „Als geprüft markieren“. */
export interface IdentityReviewSave {
  saved: SavedIdentityDocumentSet;
  revision: string;
  verified: boolean;
  /** Uhr des Servers nach dem Speichern. */
  savedAt: number;
}

export interface IdentityReviewState {
  /**
   * Angaben des Satzes. Welcher Seitenstand ein eigenes Speichern schon enthält, entscheidet
   * own-identity-sets.ts für die ganze Seite; `savedAt` bleibt hier leer.
   */
  draft: RecordDraft<IdentityRecord>;
  /**
   * Abweichend gewählte Person. `null`: Es gilt die gespeicherte Zuordnung. Leer: Die
   * gewählte Person ist nicht mehr erfasst; keine andere rückt für sie nach.
   */
  chosen: string | null;
  /** Gewählte Person, die ein fremder Stand ersetzt hat oder die nicht mehr erfasst ist. */
  lostPerson: ChosenPerson | null;
  confirmedRevision: string | null;
  /**
   * Warum das letzte Speichern nicht ging. Wechselt die Karte mit derselben Antwort den
   * Abschnitt, steht der Grund sonst nirgends. Fremde Änderungen meldet `GwgConflictNotice`.
   */
  rejection: string | null;
}

export function storedIdentitySet(group: IdentityReviewGroup): StoredIdentitySet {
  const first = group.documents[0]!;
  return {
    revision: group.revision,
    value: {
      type: first.type,
      number: first.number ?? '',
      issuedBy: first.issuedBy ?? '',
      issueDate: first.issueDate ?? '',
      expiryDate: first.expiryDate ?? '',
      assignedKey: subjectKeyForAssignment(first),
      ownerName: first.ownerName,
    },
  };
}

export function openIdentityReview(stored: StoredIdentitySet): IdentityReviewState {
  return {
    draft: openDraft(stored),
    chosen: null,
    lostPerson: null,
    confirmedRevision: null,
    rejection: null,
  };
}

function chosenPerson(
  subjectKey: string | null,
  subjects: IdentitySubjectOption[],
): ChosenPerson | null {
  const option = subjects.find(({ key }) => key === subjectKey);
  return option ? { key: option.key, text: identitySubjectText(option) } : null;
}

/** Eine entfernte und neu erfasste Person hat eine andere Kennung; dann zählt der Text. */
export function isChosenPerson(
  { key, text }: ChosenPerson,
  option: IdentitySubjectOption | undefined,
): boolean {
  if (!option) return false;
  return key ? key === option.key : text === identitySubjectText(option);
}

/** Die genannte Person bleibt dieselbe, auch wenn ihre Kennung oder ihr Text wechselt. */
export function followChosenPerson(
  { key, text }: ChosenPerson,
  previous: IdentitySubjectOption[],
  subjects: IdentitySubjectOption[],
): ChosenPerson {
  return chosenPerson(followSubjectKey(key, previous, subjects), subjects) ?? { key: '', text };
}

/** Eigene Eingaben, die ein fremder Stand ersetzt hat. */
export function lostIdentityInput({
  draft: { conflict },
  lostPerson,
}: IdentityReviewState): Partial<IdentityReviewInput> {
  const fields: Partial<IdentityReviewEditableFields> =
    conflict?.kind === 'replaced' ? conflict.lost : {};
  return { ...fields, ...(lostPerson && { person: lostPerson }) };
}

/** Alle noch nicht gespeicherten Eingaben samt der bereits ersetzten. */
function unsavedIdentityReviewInput(
  state: IdentityReviewState,
  subjects: IdentitySubjectOption[],
): Partial<IdentityReviewInput> {
  const person = chosenPerson(state.chosen, subjects);
  return { ...lostIdentityInput(state), ...openInput(state.draft), ...(person && { person }) };
}

/** Offene Eingaben an einem Ausweis, den die Seite nicht mehr als aktuell zeigt. */
export interface EndedIdentityReview {
  input: Partial<IdentityReviewInput>;
  /** Person dieses Ausweises; leer: nicht zugeordnet oder nicht mehr erfasst. */
  subjectKey: string;
  /** Zuletzt gezeigte Ausweisnummer. */
  number: string;
}

export function endedIdentityReview(
  state: IdentityReviewState,
  previous: IdentitySubjectOption[],
  subjects: IdentitySubjectOption[],
): EndedIdentityReview {
  const { assignedKey } = state.draft.stored;
  const { person, ...fields } = unsavedIdentityReviewInput(state, previous);
  return {
    input: person ? { ...fields, person: followChosenPerson(person, previous, subjects) } : fields,
    subjectKey: (assignedKey && followSubjectKey(assignedKey, previous, subjects)) || '',
    number: shownRecord(state.draft).number,
  };
}

/**
 * Zeigt dieser gespeicherte Ausweis die Eingaben schon? Dann ging nichts verloren. Es zählt
 * nur ein Ausweis derselben Person oder mit derselben Nummer: Behörde und Datum gleichen
 * sich auch bei Eheleuten.
 */
export function storedSetShowsInput(
  { value: stored }: StoredIdentitySet,
  { input, subjectKey, number }: EndedIdentityReview,
  subjects: IdentitySubjectOption[],
): boolean {
  const storedKey = storedSubjectKey(stored, subjects);
  const samePerson = subjectKey !== '' && subjectKey === storedKey;
  if (!samePerson && (number === '' || number !== stored.number)) return false;
  const { person, ...fields } = input;
  const assigned = subjects.find((option) => option.key === storedKey);
  if (person && !isChosenPerson(person, assigned)) return false;
  return Object.entries(fields).every(
    ([field, value]) => stored[field as keyof IdentityReviewEditableFields] === value,
  );
}

/**
 * Neuer Stand der Seite. Ein anderer Stand als der angezeigte gilt vollständig, auch wenn nur
 * Dateien oder die Bestätigung gewechselt haben oder er früher schon einmal galt: So kommt
 * eine Rücknahme an. Ersetzte Eingaben nennt die Karte (`lostIdentityInput`). Solange der
 * eigene Stand der gezeigte ist, bleiben offene Eingaben stehen: Die Seite nennt ihn, oder sie
 * wurde vor dem eigenen Speichern geladen und ist überholt.
 */
export function adoptIdentityReviewPage(
  state: IdentityReviewState,
  page: StoredIdentitySet,
  subjects: IdentitySubjectOption[],
  own?: Pick<OwnIdentitySet, 'revision'>,
): IdentityReviewState {
  const { draft, chosen, lostPerson } = state;
  if (page.revision === draft.revision) return state;
  if (!own) {
    const person = chosenPerson(chosen, subjects);
    const replaced = person && person.key !== storedSubjectKey(page.value, subjects);
    return {
      ...openIdentityReview(page),
      draft: replaceStored(draft, page),
      lostPerson: replaced ? person : lostPerson,
    };
  }
  if (page.revision !== own.revision) return state;
  return {
    ...state,
    draft: { ...draft, stored: page.value, revision: page.revision, input: openInput(draft) },
  };
}

export function applyIdentityReviewSave(
  state: IdentityReviewState,
  { saved, revision, verified }: Omit<IdentityReviewSave, 'savedAt'>,
): IdentityReviewState {
  const { type, number, issuedBy, issueDate, expiryDate, assignedKey, ownerName } = saved;
  const value: IdentityRecord = {
    type,
    number,
    issuedBy,
    issueDate,
    expiryDate,
    assignedKey,
    ownerName,
  };
  return {
    ...openIdentityReview({ value, revision }),
    draft: applySave(state.draft, { value, revision }),
    // Ohne Änderung bleibt die Revision und mit ihr eine eben erteilte Bestätigung.
    confirmedRevision: verified || state.confirmedRevision === revision ? revision : null,
  };
}

/** Der Hinweis auf ersetzte Eingaben ist gelesen. */
export function dismissDiscardedInput(state: IdentityReviewState): IdentityReviewState {
  return { ...state, draft: dismissConflict(state.draft), lostPerson: null };
}

export function rejectIdentityReview(
  state: IdentityReviewState,
  rejection: string | null,
): IdentityReviewState {
  return state.rejection === rejection ? state : { ...state, rejection };
}

export function patchIdentityReview(
  state: IdentityReviewState,
  patch: Partial<IdentityReviewEditableFields>,
): IdentityReviewState {
  return { ...state, draft: enterInput<IdentityRecord>(state.draft, patch) };
}

function storedSubjectKey(
  { assignedKey }: IdentityRecord,
  subjects: IdentitySubjectOption[],
): string {
  return (assignedKey && selectableSubjectKey(assignedKey, subjects)) || '';
}

export function selectIdentityReviewSubject(
  state: IdentityReviewState,
  subjectKey: string,
  subjects: IdentitySubjectOption[],
): IdentityReviewState {
  const isStored = subjectKey === storedSubjectKey(state.draft.stored, subjects);
  return { ...state, chosen: isStored ? null : subjectKey };
}

/** Die gewählte Person bleibt gewählt, auch wenn ihre Kennung mit den Rollen wechselt. */
export function followIdentityReviewSubjects(
  state: IdentityReviewState,
  previous: IdentitySubjectOption[],
  subjects: IdentitySubjectOption[],
): IdentityReviewState {
  const { lostPerson } = state;
  const shown = lostPerson
    ? { ...state, lostPerson: followChosenPerson(lostPerson, previous, subjects) }
    : state;
  if (!state.chosen) return shown;
  const followed = followSubjectKey(state.chosen, previous, subjects) ?? '';
  return followed
    ? selectIdentityReviewSubject(shown, followed, subjects)
    : { ...shown, chosen: '' };
}

/**
 * Ein neuer Seitenstand kennt die gewählte Person nicht mehr: Die Karte nennt sie noch. Die
 * Auswahl allein stünde nur leer da.
 */
export function noteRemovedSubject(
  state: IdentityReviewState,
  before: IdentityReviewState | undefined,
  previous: IdentitySubjectOption[],
): IdentityReviewState {
  if (state.chosen !== '' || !before?.chosen) return state;
  const removed = chosenPerson(before.chosen, previous);
  if (!removed) return state;
  const { conflict } = state.draft;
  // Ein neuer Anlass, damit sich der Hinweis auch neben einem schon gelesenen aufdeckt.
  const lost = conflict?.kind === 'replaced' ? conflict.lost : {};
  return {
    ...state,
    draft: { ...state.draft, conflict: { kind: 'replaced', lost } },
    lostPerson: { key: '', text: removed.text },
  };
}

/**
 * Gespeicherte und gewählte Person. Ein nicht zugeordneter Satz bleibt leer, bis jemand
 * die Person wählt; nur eine natürliche Person als Mandant ist von sich aus eindeutig.
 */
export function identityReviewSubjects(
  state: IdentityReviewState,
  subjects: IdentitySubjectOption[],
) {
  const storedKey = storedSubjectKey(state.draft.stored, subjects);
  const selectable = selectableIdentitySubjectOptions(subjects);
  const client = selectable.find((option) => option.kind === 'NATURAL_CLIENT');
  return { storedKey, selectedKey: state.chosen ?? (storedKey || (client?.key ?? '')) };
}

/** Selbst eingegeben und noch nicht gespeichert; eine Vorbelegung zählt nicht. */
export function identityReviewHasOpenInput(state: IdentityReviewState): boolean {
  return state.chosen !== null || hasOpenInput(state.draft);
}

export function identityReviewHasUnsavedChanges(
  state: IdentityReviewState,
  subjects: IdentitySubjectOption[],
): boolean {
  const { storedKey, selectedKey } = identityReviewSubjects(state, subjects);
  return selectedKey !== storedKey || hasOpenInput(state.draft);
}
