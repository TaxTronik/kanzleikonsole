'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import {
  cleanName,
  formatBirthDate,
  identityPersonState,
  naturalClientStateWithout,
  type IdentityPersonDetails,
  type IdentitySubjectOption,
} from '@/server/gwg/identity-subject';
import type { IdentitySuggestions } from '@/lib/gwg/identity-ocr';
import type { IdentitySetChanges } from './_action-helpers';
import {
  outdatedIdentitySetFiles,
  shownIdentitySetRevisions,
  shownOwnIdentitySets,
  type OwnIdentitySet,
} from './own-identity-sets';
import {
  dismissDiscardedInput,
  openIdentityReview,
  patchIdentityReview,
  rejectIdentityReview,
  selectIdentityReviewSubject,
  type IdentityReviewEditableFields,
  type IdentityReviewSave,
  type IdentityReviewState,
  type StoredIdentitySet,
} from './identity-review-state';
import {
  adoptIdentityPage,
  changeIdentityReview,
  changeIdentitySets,
  changeSubjects,
  dismissEndedInput,
  openIdentityPage,
  saveIdentityReview,
  type IdentityPage,
  type IdentityPageState,
} from './identity-page-state';

export interface EditableRepresentative {
  id: string;
  fullName: string;
  position: number;
  linkedBeneficialOwnerId?: string | null;
}

/** Eben gespeicherte Personenangaben; sie gelten in allen Rollen der Person. */
export interface SavedPerson {
  ownerId: string | null;
  representativeId: string | null;
  fullName: string;
  birthDate: string;
  birthPlace: string;
  residence: string;
  nationality: string;
}

/** Änderungen am Stand der Seite; `savedAt` ist die Uhr des Servers nach dem Speichern. */
interface IdentityPageActions {
  suggestPersonFields: (key: string, fields: IdentitySuggestions) => void;
  clearPersonSuggestions: (key: string) => void;
  replaceRepresentatives: (representatives: EditableRepresentative[], savedAt?: number) => void;
  updatePerson: (person: SavedPerson, savedAt?: number) => void;
  removeBeneficialOwner: (ownerId: string, savedAt?: number) => void;
  /** Entfernt eine erfasste Person aus dem gezeigten Stand der natürlichen Person als Mandant. */
  removeDisclosedPerson: (
    person: { fullName: string } & IdentityPersonDetails,
    savedAt?: number,
  ) => void;
  /** Eine eigene Änderung an Personen oder Dateien hat Ausweissätze geändert. */
  identitySetsChanged: (result: IdentitySetChanges) => void;
  identityReviewSaved: (documentSetId: string, save: IdentityReviewSave) => void;
  /** Grund einer Abweisung; `null` beim nächsten Versuch. */
  identityReviewRejected: (documentSetId: string, rejection: string | null) => void;
  dismissDiscardedInput: (documentSetId: string) => void;
  dismissEndedInput: (documentSetId: string) => void;
  patchIdentityFields: (
    documentSetId: string,
    patch: Partial<IdentityReviewEditableFields>,
  ) => void;
  selectIdentitySubject: (documentSetId: string, subjectKey: string) => void;
}

interface IdentitySubjectsContextValue extends IdentityPageActions {
  /** Uhr des Servers, bevor er die gezeigte Seite gelesen hat (`pageMissesSave`). */
  pageLoadedAt: number;
  /** Gezeigter Stand je Ausweissatz einschließlich eben gespeicherter eigener Änderungen. */
  shownIdentitySets: Readonly<Record<string, string>>;
  /** Eigene Änderung je Ausweissatz, solange sie sein gezeigter Stand ist. */
  ownIdentitySets: Readonly<Record<string, OwnIdentitySet>>;
  /** Sätze, deren Dateien die Seite nach einer eigenen Änderung noch nicht zeigt. */
  outdatedIdentitySetFiles: ReadonlySet<string>;
  personSuggestions: Record<string, IdentitySuggestions>;
  subjectOptions: IdentitySubjectOption[];
}

const IdentitySubjectsContext = createContext<IdentitySubjectsContextValue | null>(null);
/** Eigener Kontext: Eine Eingabe im Ausweis rendert nur die Ausweiskarten neu. */
const IdentityReviewsContext = createContext<IdentityPageState['reviews'] | null>(null);
const EndedIdentityInputsContext = createContext<IdentityPageState['endedInputs']>([]);

/** Ohne Angabe gilt jeder Stand der Seite als neuer als die eigenen Änderungen. */
const NO_IDENTITY_SETS: IdentityPage = {
  loadedAt: Number.POSITIVE_INFINITY,
  checkId: null,
  sets: [],
};

function withRepresentatives(
  current: IdentitySubjectOption[],
  representatives: EditableRepresentative[],
): IdentitySubjectOption[] {
  const representativeByOwnerId = new Map(
    representatives.flatMap((representative) =>
      representative.linkedBeneficialOwnerId
        ? [[representative.linkedBeneficialOwnerId, representative.id] as const]
        : [],
    ),
  );
  const owners = current
    .filter((option) => option.kind === 'BENEFICIAL_OWNER')
    .map((option) => ({
      ...option,
      linkedRepresentativeId: representativeByOwnerId.get(option.id),
    }));
  const naturalClients = current.filter((option) => option.kind === 'NATURAL_CLIENT');
  const nextRepresentatives: IdentitySubjectOption[] = representatives.map((representative) => {
    const linkedOwner = representative.linkedBeneficialOwnerId
      ? owners.find((owner) => owner.id === representative.linkedBeneficialOwnerId)
      : null;
    const known = current.find(
      (option) => option.kind === 'REPRESENTATIVE' && option.id === representative.id,
    );
    return {
      key: `representative:${representative.id}`,
      id: representative.id,
      kind: 'REPRESENTATIVE',
      name: linkedOwner?.name ?? representative.fullName,
      roles: linkedOwner
        ? ['VERTRETUNGSBERECHTIGT', 'WIRTSCHAFTLICH_BERECHTIGT']
        : ['VERTRETUNGSBERECHTIGT'],
      position: representative.position,
      birthDateLabel: linkedOwner?.birthDateLabel,
      linkedBeneficialOwnerId: linkedOwner?.id,
      personState:
        linkedOwner?.personState ?? known?.personState ?? identityPersonState(representative),
    };
  });
  return [...naturalClients, ...nextRepresentatives, ...owners];
}

function withPerson(
  current: IdentitySubjectOption[],
  person: SavedPerson,
): IdentitySubjectOption[] {
  const { ownerId, representativeId } = person;
  return current.map((option) => {
    const ownRole = option.kind === 'BENEFICIAL_OWNER' ? option.id : option.linkedBeneficialOwnerId;
    const isPerson =
      (ownerId !== null && ownRole === ownerId) ||
      (option.kind === 'REPRESENTATIVE' && option.id === representativeId);
    if (!isPerson) return option;
    return {
      ...option,
      name: cleanName(person.fullName),
      birthDateLabel: ownRole ? formatBirthDate(person.birthDate) : undefined,
      personState: identityPersonState(person),
    };
  });
}

function withoutBeneficialOwner(
  current: IdentitySubjectOption[],
  ownerId: string,
): IdentitySubjectOption[] {
  return current
    .filter((option) => !(option.kind === 'BENEFICIAL_OWNER' && option.id === ownerId))
    .map((option) =>
      option.kind === 'REPRESENTATIVE' && option.linkedBeneficialOwnerId === ownerId
        ? {
            ...option,
            roles: ['VERTRETUNGSBERECHTIGT'],
            linkedBeneficialOwnerId: undefined,
            birthDateLabel: undefined,
          }
        : option,
    );
}

function withoutDisclosedPerson(
  current: IdentitySubjectOption[],
  person: { fullName: string } & IdentityPersonDetails,
): IdentitySubjectOption[] {
  return current.map((option) =>
    option.kind === 'NATURAL_CLIENT'
      ? { ...option, personState: naturalClientStateWithout(option.personState, person) }
      : option,
  );
}

function identityPageActions(
  change: (next: (state: IdentityPageState) => IdentityPageState) => void,
): IdentityPageActions {
  return {
    suggestPersonFields: (key, fields) =>
      change((state) => ({
        ...state,
        personSuggestions: { ...state.personSuggestions, [key]: fields },
      })),
    clearPersonSuggestions: (key) =>
      change((state) => {
        const personSuggestions = { ...state.personSuggestions };
        delete personSuggestions[key];
        return { ...state, personSuggestions };
      }),
    replaceRepresentatives: (representatives, savedAt = 0) =>
      change((state) =>
        changeSubjects(state, (shown) => withRepresentatives(shown, representatives), savedAt),
      ),
    updatePerson: (person, savedAt = 0) =>
      change((state) => changeSubjects(state, (shown) => withPerson(shown, person), savedAt)),
    removeBeneficialOwner: (ownerId, savedAt = 0) =>
      change((state) =>
        changeSubjects(state, (shown) => withoutBeneficialOwner(shown, ownerId), savedAt),
      ),
    removeDisclosedPerson: (person, savedAt = 0) =>
      change((state) =>
        changeSubjects(state, (shown) => withoutDisclosedPerson(shown, person), savedAt),
      ),
    identitySetsChanged: (result) => change((state) => changeIdentitySets(state, result)),
    identityReviewSaved: (documentSetId, save) =>
      change((state) => saveIdentityReview(state, documentSetId, save)),
    identityReviewRejected: (documentSetId, rejection) =>
      change((state) =>
        changeIdentityReview(state, documentSetId, (review) =>
          rejectIdentityReview(review, rejection),
        ),
      ),
    patchIdentityFields: (documentSetId, patch) =>
      change((state) =>
        changeIdentityReview(state, documentSetId, (review) => patchIdentityReview(review, patch)),
      ),
    dismissDiscardedInput: (documentSetId) =>
      change((state) => changeIdentityReview(state, documentSetId, dismissDiscardedInput)),
    dismissEndedInput: (documentSetId) =>
      change((state) => dismissEndedInput(state, documentSetId)),
    selectIdentitySubject: (documentSetId, subjectKey) =>
      change((state) =>
        changeIdentityReview(state, documentSetId, (review, subjects) =>
          selectIdentityReviewSubject(review, subjectKey, subjects),
        ),
      ),
  };
}

export function GwgIdentitySubjectsProvider({
  initialOptions,
  identityPage = NO_IDENTITY_SETS,
  children,
}: {
  initialOptions: IdentitySubjectOption[];
  /** Je Seitenstand ein neues Objekt. */
  identityPage?: IdentityPage;
  children: ReactNode;
}) {
  const [state, setState] = useState(() => openIdentityPage(initialOptions, identityPage));
  const [actions] = useState(() => identityPageActions(setState));
  // Neue Personen und Ausweise der Seite gelten im selben Rendern wie die neuen Karten.
  let shown = state;
  if (state.page !== identityPage || state.initialOptions !== initialOptions) {
    shown = adoptIdentityPage(state, initialOptions, identityPage);
    setState(shown);
  }
  const { page, subjectOptions, personSuggestions, identitySets, reviews, endedInputs } = shown;
  const value = useMemo(
    () => ({
      ...actions,
      pageLoadedAt: page.loadedAt,
      shownIdentitySets: shownIdentitySetRevisions(identitySets),
      ownIdentitySets: shownOwnIdentitySets(identitySets),
      outdatedIdentitySetFiles: outdatedIdentitySetFiles(identitySets),
      personSuggestions,
      subjectOptions,
    }),
    [actions, identitySets, page, personSuggestions, subjectOptions],
  );

  return (
    <IdentitySubjectsContext.Provider value={value}>
      <IdentityReviewsContext.Provider value={reviews}>
        <EndedIdentityInputsContext.Provider value={endedInputs}>
          {children}
        </EndedIdentityInputsContext.Provider>
      </IdentityReviewsContext.Provider>
    </IdentitySubjectsContext.Provider>
  );
}

const NO_ACTIONS = identityPageActions(() => undefined);

export function useGwgIdentitySubjects(
  fallback: IdentitySubjectOption[] = [],
): IdentitySubjectsContextValue {
  const value = useContext(IdentitySubjectsContext);
  return (
    value ?? {
      ...NO_ACTIONS,
      pageLoadedAt: NO_IDENTITY_SETS.loadedAt,
      shownIdentitySets: {},
      ownIdentitySets: {},
      outdatedIdentitySetFiles: new Set(),
      personSuggestions: {},
      subjectOptions: fallback,
    }
  );
}

/** Gespeicherter Stand und offene Eingaben eines Ausweissatzes. */
export function useIdentityReview(
  documentSetId: string,
  stored: StoredIdentitySet,
): IdentityReviewState {
  const reviews = useContext(IdentityReviewsContext);
  // Ohne den Rahmen gingen Eingaben verloren, ohne dass es auffällt.
  if (!reviews) throw new Error('Ausweiskarten brauchen GwgIdentitySubjectsProvider.');
  return reviews[documentSetId] ?? openIdentityReview(stored);
}

/** Ungespeicherte Eingaben an Ausweisen, die nicht mehr aktuell sind. */
export function useEndedIdentityInputs(): IdentityPageState['endedInputs'] {
  return useContext(EndedIdentityInputsContext);
}

/**
 * Verstecktes Feld für Aktionen, die Ausweise ablösen, ergänzen oder lösen: Der Server
 * weist sie ab, wenn ein betroffener Satz nicht mehr so aussieht wie auf dieser Seite.
 */
export function ShownIdentitySetsField() {
  const { shownIdentitySets } = useGwgIdentitySubjects();
  return <input type="hidden" name="shownIdentitySets" value={JSON.stringify(shownIdentitySets)} />;
}
