// =============================================================================
// Personen und Ausweise der GwG-Prüfung im Browser: der letzte Stand der Seite und
// darüber die eigenen Änderungen. Sie gelten, bis eine danach geladene Seite sie enthält
// (own-identity-sets.ts). Der Stand gehört zur ganzen Seite und nicht zu einer Karte: Eine
// Ausweiskarte wechselt mit ihrer Person den Abschnitt und wird dort neu aufgebaut.
// =============================================================================

import type { IdentitySuggestions } from '@/lib/gwg/identity-ocr';
import { followSubjectKey, type IdentitySubjectOption } from '@/server/gwg/identity-subject';
import type { IdentitySetChanges } from './_action-helpers';
import {
  adoptIdentityReviewPage,
  applyIdentityReviewSave,
  endedIdentityReview,
  followChosenPerson,
  followIdentityReviewSubjects,
  noteRemovedSubject,
  openIdentityReview,
  storedIdentitySet,
  storedSetShowsInput,
  type EndedIdentityReview,
  type IdentityReviewGroup,
  type IdentityReviewSave,
  type IdentityReviewState,
} from './identity-review-state';
import {
  adoptIdentitySetPage,
  noOwnIdentitySets,
  pageMissesSave,
  recordOwnIdentitySet,
  recordOwnInvalidations,
  shownOwnIdentitySets,
  type IdentitySetPage,
  type OwnIdentitySets,
} from './own-identity-sets';

export interface IdentityPage extends IdentitySetPage {
  /** Gezeigte Prüfung; `null`: noch keine. */
  checkId: string | null;
  sets: readonly IdentityReviewGroup[];
}

type SubjectChange = (subjects: IdentitySubjectOption[]) => IdentitySubjectOption[];

/** Ungespeicherte Eingaben an einem Ausweissatz, den die Seite nicht mehr als aktuell zeigt. */
export interface EndedIdentityInput extends EndedIdentityReview {
  documentSetId: string;
  ownerName: string;
}

export interface IdentityPageState {
  initialOptions: IdentitySubjectOption[];
  page: IdentityPage;
  /** Eigene Personenänderungen in ihrer Reihenfolge. */
  personChanges: ReadonlyArray<{ savedAt: number; change: SubjectChange }>;
  subjectOptions: IdentitySubjectOption[];
  /** Aus der Ausweishilfe übernommene Angaben je Person. */
  personSuggestions: Record<string, IdentitySuggestions>;
  identitySets: OwnIdentitySets;
  /** Gespeicherter Stand und offene Eingaben je Ausweissatz. */
  reviews: Readonly<Record<string, IdentityReviewState>>;
  /** Bleibt stehen, bis der Hinweis geschlossen ist oder ein Ausweis die Eingaben zeigt. */
  endedInputs: readonly EndedIdentityInput[];
}

export function openIdentityPage(
  initialOptions: IdentitySubjectOption[],
  page: IdentityPage,
): IdentityPageState {
  return {
    initialOptions,
    page,
    personChanges: [],
    subjectOptions: initialOptions,
    personSuggestions: {},
    identitySets: noOwnIdentitySets(page),
    reviews: Object.fromEntries(
      page.sets.map((group) => [group.documentSetId, openIdentityReview(storedIdentitySet(group))]),
    ),
    endedInputs: [],
  };
}

/**
 * Eingaben an Ausweissätzen, die der neue Seitenstand nicht mehr enthält. Auch nach eigenem
 * Ersetzen oder Lösen: Ob die Eingaben damit erledigt sind, weiß nur, wer sie gemacht hat.
 * Eine andere Prüfung hat eigene Ausweise; dort ist keiner ersetzt worden.
 */
function endedIdentityInputs(
  state: IdentityPageState,
  page: IdentityPage,
  subjects: IdentitySubjectOption[],
): EndedIdentityInput[] {
  if (page.checkId !== state.page.checkId) return [];
  const { reviews, subjectOptions } = state;
  const current = new Set(page.sets.map((group) => group.documentSetId));
  const ended = Object.entries(reviews).flatMap(([documentSetId, review]) => {
    if (current.has(documentSetId)) return [];
    const { ownerName } = review.draft.stored;
    return [{ documentSetId, ownerName, ...endedIdentityReview(review, subjectOptions, subjects) }];
  });
  return [...state.endedInputs, ...ended].filter(
    (entry) =>
      Object.keys(entry.input).length > 0 &&
      !page.sets.some((group) => storedSetShowsInput(storedIdentitySet(group), entry, subjects)),
  );
}

/** Übernommene Angaben und gewählte Personen bleiben, auch wenn deren Kennung wechselt. */
function withSubjects(
  state: IdentityPageState,
  subjectOptions: IdentitySubjectOption[],
): IdentityPageState {
  const previous = state.subjectOptions;
  return {
    ...state,
    subjectOptions,
    personSuggestions: Object.fromEntries(
      Object.entries(state.personSuggestions).map(([key, fields]) => [
        followSubjectKey(key, previous, subjectOptions) ?? key,
        fields,
      ]),
    ),
    reviews: Object.fromEntries(
      Object.entries(state.reviews).map(([documentSetId, review]) => [
        documentSetId,
        followIdentityReviewSubjects(review, previous, subjectOptions),
      ]),
    ),
    endedInputs: state.endedInputs.map((entry) => ({
      ...entry,
      input: entry.input.person
        ? {
            ...entry.input,
            person: followChosenPerson(entry.input.person, previous, subjectOptions),
          }
        : entry.input,
      subjectKey: followSubjectKey(entry.subjectKey, previous, subjectOptions) ?? '',
    })),
  };
}

/**
 * Die Seite ist neu geladen. Personen und Ausweise eines Seitenstands gelten gemeinsam:
 * Eine Folgeprüfung kopiert alle Personen mit neuen IDs, und eine Karte fände ihre Person
 * im vorigen Stand nicht.
 */
export function adoptIdentityPage(
  state: IdentityPageState,
  initialOptions: IdentitySubjectOption[],
  page: IdentityPage,
): IdentityPageState {
  const personChanges = state.personChanges.filter(({ savedAt }) => pageMissesSave(page, savedAt));
  const { reviews, endedInputs, ...followed } = withSubjects(
    state,
    personChanges.reduce((subjects, { change }) => change(subjects), initialOptions),
  );
  const identitySets = adoptIdentitySetPage(state.identitySets, page);
  const own = shownOwnIdentitySets(identitySets);
  const adopted = page.sets.map((group): [string, IdentityReviewState] => {
    const { documentSetId } = group;
    const stored = storedIdentitySet(group);
    const review = reviews[documentSetId];
    if (!review) return [documentSetId, openIdentityReview(stored)];
    const known = noteRemovedSubject(review, state.reviews[documentSetId], state.subjectOptions);
    return [
      documentSetId,
      adoptIdentityReviewPage(known, stored, followed.subjectOptions, own[documentSetId]),
    ];
  });
  return {
    ...followed,
    // Der Mandant als Person hat in jeder Prüfung dieselbe Kennung.
    personSuggestions: page.checkId === state.page.checkId ? followed.personSuggestions : {},
    initialOptions,
    page,
    personChanges,
    identitySets,
    reviews: Object.fromEntries(adopted),
    endedInputs: endedIdentityInputs({ ...state, endedInputs }, page, followed.subjectOptions),
  };
}

/** Der Hinweis auf entfallene Eingaben ist gelesen. */
export function dismissEndedInput(
  state: IdentityPageState,
  documentSetId: string,
): IdentityPageState {
  return {
    ...state,
    endedInputs: state.endedInputs.filter((entry) => entry.documentSetId !== documentSetId),
  };
}

/** Eigene Änderung an Personen oder Rollen. */
export function changeSubjects(
  state: IdentityPageState,
  change: SubjectChange,
  savedAt: number,
): IdentityPageState {
  return {
    ...withSubjects(state, change(state.subjectOptions)),
    personChanges: [...state.personChanges, { savedAt, change }],
  };
}

/** Eigene Änderung an Personen oder Dateien, die Ausweissätze geändert hat. */
export function changeIdentitySets(
  state: IdentityPageState,
  changes: IdentitySetChanges,
): IdentityPageState {
  return { ...state, identitySets: recordOwnInvalidations(state.identitySets, changes) };
}

export function changeIdentityReview(
  state: IdentityPageState,
  documentSetId: string,
  change: (review: IdentityReviewState, subjects: IdentitySubjectOption[]) => IdentityReviewState,
): IdentityPageState {
  const review = state.reviews[documentSetId];
  if (!review) return state;
  return {
    ...state,
    reviews: { ...state.reviews, [documentSetId]: change(review, state.subjectOptions) },
  };
}

/** Die Angaben eines Ausweises sind gespeichert oder bestätigt. */
export function saveIdentityReview(
  state: IdentityPageState,
  documentSetId: string,
  save: IdentityReviewSave,
): IdentityPageState {
  const { revision, savedAt } = save;
  return {
    ...changeIdentityReview(state, documentSetId, (review) =>
      applyIdentityReviewSave(review, save),
    ),
    identitySets: recordOwnIdentitySet(state.identitySets, { documentSetId, revision }, savedAt),
  };
}
