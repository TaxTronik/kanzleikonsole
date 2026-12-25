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
import { discardedInput } from './discarded-input';
import type { OwnIdentitySet } from './own-identity-sets';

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

/** Gespeicherter Ausweissatz, wie ihn die Seite oder das eigene Speichern nennt. */
export interface StoredIdentitySet {
  revision: string;
  fields: IdentityReviewEditableFields;
  /** Gespeicherter Personenbezug; bei einer Doppelrolle kann er die Owner-ID nennen. */
  assignedKey: string | null;
  ownerName: string;
}

/** Ergebnis von „Angaben speichern“ und „Als geprüft markieren“. */
export interface IdentityReviewSave {
  saved: SavedIdentityDocumentSet;
  revision: string;
  verified: boolean;
  /** Uhr des Servers nach dem Speichern. */
  savedAt: number;
}

export interface IdentityReviewState {
  stored: StoredIdentitySet;
  fields: IdentityReviewEditableFields;
  /**
   * Abweichend gewählte Person. `null`: Es gilt die gespeicherte Zuordnung. Leer: Die
   * gewählte Person ist nicht mehr erfasst; keine andere rückt für sie nach.
   */
  chosen: string | null;
  confirmedRevision: string | null;
  /**
   * Warum das letzte Speichern nicht ging. Wechselt die Karte mit derselben Antwort den
   * Abschnitt, steht der Grund sonst nirgends. Fremde Änderungen meldet `GwgConflictNotice`.
   */
  rejection: string | null;
  /** Eigene Eingaben, die ein fremder Stand ersetzt hat. */
  discarded: Partial<IdentityReviewInput>;
  /**
   * Anlass, den Hinweis darauf aufzudecken: je Ersetzung ein neues Objekt. `discarded` taugt
   * dafür nicht, denn darin wechselt auch der Text der genannten Person.
   */
  replacedBy: object | null;
}

export function storedIdentitySet(group: IdentityReviewGroup): StoredIdentitySet {
  const first = group.documents[0]!;
  return {
    revision: group.revision,
    fields: {
      type: first.type,
      number: first.number ?? '',
      issuedBy: first.issuedBy ?? '',
      issueDate: first.issueDate ?? '',
      expiryDate: first.expiryDate ?? '',
    },
    assignedKey: subjectKeyForAssignment(first),
    ownerName: first.ownerName,
  };
}

export function openIdentityReview(stored: StoredIdentitySet): IdentityReviewState {
  return {
    stored,
    fields: stored.fields,
    chosen: null,
    confirmedRevision: null,
    rejection: null,
    discarded: {},
    replacedBy: null,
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
export function followChosenPerson<Input extends Partial<IdentityReviewInput>>(
  input: Input,
  previous: IdentitySubjectOption[],
  subjects: IdentitySubjectOption[],
): Input {
  if (!input.person) return input;
  const { key, text } = input.person;
  const followed = chosenPerson(followSubjectKey(key, previous, subjects), subjects);
  return { ...input, person: followed ?? { key: '', text } };
}

/** Eigene Eingaben, die der fremde Stand ersetzt. */
function discardedReviewInput(
  { stored, fields, chosen, discarded }: IdentityReviewState,
  page: StoredIdentitySet,
  subjects: IdentitySubjectOption[],
): IdentityReviewState['discarded'] {
  const known = discardedInput(discarded, {
    open: fields,
    stored: stored.fields,
    next: page.fields,
  });
  const person = chosenPerson(chosen, subjects);
  if (!person || person.key === storedSubjectKey(page, subjects)) return known;
  return { ...known, person };
}

/** Eingegebene Felder, die vom gespeicherten Stand abweichen. */
function openFields({
  stored,
  fields,
}: IdentityReviewState): Partial<IdentityReviewEditableFields> {
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([field, value]) => stored.fields[field as keyof IdentityReviewEditableFields] !== value,
    ),
  );
}

/** Alle noch nicht gespeicherten Eingaben samt der bereits ersetzten. */
function unsavedIdentityReviewInput(
  state: IdentityReviewState,
  subjects: IdentitySubjectOption[],
): Partial<IdentityReviewInput> {
  const person = chosenPerson(state.chosen, subjects);
  return { ...state.discarded, ...openFields(state), ...(person && { person }) };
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
  const { assignedKey } = state.stored;
  return {
    input: followChosenPerson(unsavedIdentityReviewInput(state, previous), previous, subjects),
    subjectKey: (assignedKey && followSubjectKey(assignedKey, previous, subjects)) || '',
    number: state.fields.number,
  };
}

/**
 * Zeigt dieser gespeicherte Ausweis die Eingaben schon? Dann ging nichts verloren. Es zählt
 * nur ein Ausweis derselben Person oder mit derselben Nummer: Behörde und Datum gleichen
 * sich auch bei Eheleuten.
 */
export function storedSetShowsInput(
  stored: StoredIdentitySet,
  { input, subjectKey, number }: EndedIdentityReview,
  subjects: IdentitySubjectOption[],
): boolean {
  const storedKey = storedSubjectKey(stored, subjects);
  const samePerson = subjectKey !== '' && subjectKey === storedKey;
  if (!samePerson && (number === '' || number !== stored.fields.number)) return false;
  const { person, ...fields } = input;
  const assigned = subjects.find((option) => option.key === storedKey);
  if (person && !isChosenPerson(person, assigned)) return false;
  return Object.entries(fields).every(
    ([field, value]) => stored.fields[field as keyof IdentityReviewEditableFields] === value,
  );
}

/**
 * Neuer Stand der Seite. Ein anderer Stand als der angezeigte gilt vollständig, auch
 * wenn er früher schon einmal galt: So kommt eine Rücknahme an. Ersetzte Eingaben nennt die
 * Karte (`discarded`). Solange der eigene Stand
 * der gezeigte ist, bleiben offene Eingaben stehen: Die Seite nennt ihn, oder sie wurde vor
 * dem eigenen Speichern geladen und ist überholt.
 */
export function adoptIdentityReviewPage(
  state: IdentityReviewState,
  page: StoredIdentitySet,
  subjects: IdentitySubjectOption[],
  own?: Pick<OwnIdentitySet, 'revision'>,
): IdentityReviewState {
  if (page.revision === state.stored.revision) return state;
  if (!own) {
    const discarded = discardedReviewInput(state, page, subjects);
    return { ...openIdentityReview(page), discarded, replacedBy: page };
  }
  if (page.revision !== own.revision) return state;
  return { ...state, stored: page, fields: { ...page.fields, ...openFields(state) } };
}

export function applyIdentityReviewSave(
  state: IdentityReviewState,
  { saved, revision, verified }: Omit<IdentityReviewSave, 'savedAt'>,
): IdentityReviewState {
  const { type, number, issuedBy, issueDate, expiryDate, assignedKey, ownerName } = saved;
  const fields = { type, number, issuedBy, issueDate, expiryDate };
  return {
    stored: { revision, fields, assignedKey, ownerName },
    fields,
    chosen: null,
    // Ohne Änderung bleibt die Revision und mit ihr eine eben erteilte Bestätigung.
    confirmedRevision: verified || state.confirmedRevision === revision ? revision : null,
    rejection: null,
    discarded: {},
    replacedBy: null,
  };
}

/** Der Hinweis auf ersetzte Eingaben ist gelesen. */
export function dismissDiscardedInput(state: IdentityReviewState): IdentityReviewState {
  return { ...state, discarded: {} };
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
  return { ...state, fields: { ...state.fields, ...patch } };
}

function storedSubjectKey(stored: StoredIdentitySet, subjects: IdentitySubjectOption[]): string {
  return (stored.assignedKey && selectableSubjectKey(stored.assignedKey, subjects)) || '';
}

export function selectIdentityReviewSubject(
  state: IdentityReviewState,
  subjectKey: string,
  subjects: IdentitySubjectOption[],
): IdentityReviewState {
  const isStored = subjectKey === storedSubjectKey(state.stored, subjects);
  return { ...state, chosen: isStored ? null : subjectKey };
}

/** Die gewählte Person bleibt gewählt, auch wenn ihre Kennung mit den Rollen wechselt. */
export function followIdentityReviewSubjects(
  state: IdentityReviewState,
  previous: IdentitySubjectOption[],
  subjects: IdentitySubjectOption[],
): IdentityReviewState {
  const discarded = followChosenPerson(state.discarded, previous, subjects);
  const shown = discarded === state.discarded ? state : { ...state, discarded };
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
  const person = { key: '', text: removed.text };
  return { ...state, discarded: { ...state.discarded, person }, replacedBy: person };
}

/**
 * Gespeicherte und gewählte Person. Ein nicht zugeordneter Satz bleibt leer, bis jemand
 * die Person wählt; nur eine natürliche Person als Mandant ist von sich aus eindeutig.
 */
export function identityReviewSubjects(
  state: IdentityReviewState,
  subjects: IdentitySubjectOption[],
) {
  const storedKey = storedSubjectKey(state.stored, subjects);
  const selectable = selectableIdentitySubjectOptions(subjects);
  const client = selectable.find((option) => option.kind === 'NATURAL_CLIENT');
  return { storedKey, selectedKey: state.chosen ?? (storedKey || (client?.key ?? '')) };
}

function hasOpenFields(state: IdentityReviewState): boolean {
  return Object.keys(openFields(state)).length > 0;
}

/** Selbst eingegeben und noch nicht gespeichert; eine Vorbelegung zählt nicht. */
export function identityReviewHasOpenInput(state: IdentityReviewState): boolean {
  return state.chosen !== null || hasOpenFields(state);
}

export function identityReviewHasUnsavedChanges(
  state: IdentityReviewState,
  subjects: IdentitySubjectOption[],
): boolean {
  const { storedKey, selectedKey } = identityReviewSubjects(state, subjects);
  return selectedKey !== storedKey || hasOpenFields(state);
}
