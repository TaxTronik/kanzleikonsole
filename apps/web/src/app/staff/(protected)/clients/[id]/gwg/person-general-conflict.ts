import { pageMissesSave } from './own-identity-sets';
import type { SavedGwgPersonGeneral } from './owner-actions';
import { formatBirthDate } from '@/server/gwg/identity-subject';

type PersonGeneralField = keyof SavedGwgPersonGeneral;

const PERSON_GENERAL_LABELS: Record<PersonGeneralField, string> = {
  fullName: 'Name',
  birthDate: 'Geburtsdatum',
  birthPlace: 'Geburtsort',
  residence: 'Wohnsitz',
  nationality: 'Staatsangehörigkeit',
  isPep: 'PEP-Status',
};
const PERSON_GENERAL_FIELDS = Object.keys(PERSON_GENERAL_LABELS) as PersonGeneralField[];

/** Angaben zum PEP-Status, wie sie überall in den allgemeinen Angaben stehen. */
export function pepStatusLabel(isPep: SavedGwgPersonGeneral['isPep']): string {
  if (isPep === null) return 'Nicht erfasst';
  return isPep ? 'PEP / enges Familienmitglied' : 'Keine PEP';
}

function shownValue(value: SavedGwgPersonGeneral, field: PersonGeneralField): string {
  if (field === 'isPep') return pepStatusLabel(value.isPep);
  if (field === 'birthDate') return formatBirthDate(value.birthDate) ?? 'Nicht erfasst';
  return value[field] || 'Nicht erfasst';
}

/**
 * Setzt einen lokalen Entwurf auf einen parallel geänderten Serverstand auf.
 * Unberührte Felder ziehen den neuen Serverwert nach. Was selbst eingegeben wurde,
 * bleibt, auch wenn derselbe Wert zwischendurch gespeichert war.
 */
export function rebaseGwgPersonGeneralDraft(
  draft: SavedGwgPersonGeneral,
  latest: SavedGwgPersonGeneral,
  edited: readonly PersonGeneralField[],
): SavedGwgPersonGeneral {
  const own = Object.fromEntries(edited.map((field) => [field, draft[field]]));
  return { ...latest, ...own };
}

const REBASED_AFTER_CONFLICT =
  'Der aktuelle Stand wurde automatisch eingearbeitet. Ihre Änderungen sind erhalten – bitte kurz prüfen und erneut speichern.';
const REBASED_WHILE_OPEN =
  'Der gespeicherte Stand hat sich geändert und wurde eingearbeitet. Ihre Eingaben sind erhalten – bitte vor dem Speichern prüfen.';

export interface GwgPersonGeneralLocalState {
  editing: boolean;
  /** Gespeicherter Stand; gegen ihn wird auch der Ausweis bestätigt. */
  displayValue: SavedGwgPersonGeneral;
  draftValue: SavedGwgPersonGeneral;
  /** Seit dem Öffnen selbst eingegebene Felder. */
  edited: readonly PersonGeneralField[];
  /** Davon die, deren gespeicherten Wert seither jemand geändert hat. */
  changedBehind: readonly PersonGeneralField[];
  revision: string;
  /** Uhr des Servers nach dem letzten eigenen Speichern. */
  savedAt: number | null;
  rebased: string | null;
}

export type GwgPersonGeneralLocalAction =
  | { type: 'start-editing' }
  | { type: 'cancel-editing' }
  | { type: 'patch-draft'; patch: Partial<SavedGwgPersonGeneral> }
  | { type: 'save-succeeded'; saved: SavedGwgPersonGeneral; revision?: string; savedAt?: number }
  | { type: 'conflict'; latest: SavedGwgPersonGeneral; revision: string }
  | { type: 'dismiss-conflict' }
  | { type: 'server-state'; value: SavedGwgPersonGeneral; revision: string; loadedAt: number };

function storedState(
  value: SavedGwgPersonGeneral,
  revision: string,
  savedAt: number | null,
): GwgPersonGeneralLocalState {
  return {
    editing: false,
    displayValue: value,
    draftValue: value,
    edited: [],
    changedBehind: [],
    revision,
    savedAt,
    rebased: null,
  };
}

export function initialGwgPersonGeneralState(
  value: SavedGwgPersonGeneral,
  revision: string,
): GwgPersonGeneralLocalState {
  return storedState(value, revision, null);
}

/** Fremde Änderungen, die eine abweichende eigene Eingabe verdeckt. */
function hiddenChanges(state: GwgPersonGeneralLocalState): PersonGeneralField[] {
  return PERSON_GENERAL_FIELDS.filter(
    (field) =>
      state.changedBehind.includes(field) && state.draftValue[field] !== state.displayValue[field],
  );
}

/**
 * Hinweis auf fremde Änderungen im offenen Formular. Der gespeicherte Stand muss zu sehen
 * sein, denn gegen ihn wird auch der Ausweis bestätigt (GWG-IDENTIFICATION-EVIDENCE-001):
 * Wo eine eigene Eingabe steht, nennt ihn der Hinweis. Er entsteht bei jedem Rendern neu und
 * kann deshalb keinen überholten Wert nennen.
 */
export function personGeneralNotice(state: GwgPersonGeneralLocalState): string | null {
  if (!state.editing) return null;
  const hidden = hiddenChanges(state).map(
    (field) => `${PERSON_GENERAL_LABELS[field]}: ${shownValue(state.displayValue, field)}`,
  );
  if (hidden.length === 0) return state.rebased;
  return `${state.rebased ?? REBASED_WHILE_OPEN} Gespeichert ist abweichend davon: ${hidden.join('; ')}.`;
}

/** Setzt das offene Formular auf einen anderen gespeicherten Stand auf. */
function rebasedState(
  state: GwgPersonGeneralLocalState,
  latest: SavedGwgPersonGeneral,
  revision: string,
  rebased: string | null,
): GwgPersonGeneralLocalState {
  const { displayValue, edited, changedBehind } = state;
  return {
    ...state,
    displayValue: latest,
    draftValue: rebaseGwgPersonGeneralDraft(state.draftValue, latest, edited),
    changedBehind: edited.filter(
      (field) => changedBehind.includes(field) || latest[field] !== displayValue[field],
    ),
    revision,
    rebased,
  };
}

export function gwgPersonGeneralStateReducer(
  state: GwgPersonGeneralLocalState,
  action: GwgPersonGeneralLocalAction,
): GwgPersonGeneralLocalState {
  const { displayValue, revision, savedAt } = state;
  switch (action.type) {
    case 'start-editing':
      return { ...storedState(displayValue, revision, savedAt), editing: true };
    case 'cancel-editing':
      return storedState(displayValue, revision, savedAt);
    case 'patch-draft': {
      const fields = Object.keys(action.patch) as PersonGeneralField[];
      return {
        ...state,
        draftValue: { ...state.draftValue, ...action.patch },
        edited: [...new Set([...state.edited, ...fields])],
      };
    }
    case 'save-succeeded':
      return storedState(action.saved, action.revision ?? revision, action.savedAt ?? null);
    case 'conflict':
      return rebasedState(state, action.latest, action.revision, REBASED_AFTER_CONFLICT);
    case 'dismiss-conflict': {
      const named = hiddenChanges(state);
      const changedBehind = state.changedBehind.filter((field) => !named.includes(field));
      return { ...state, rebased: null, changedBehind };
    }
    case 'server-state': {
      if (action.revision === revision || pageMissesSave(action, savedAt)) return state;
      if (!state.editing) return storedState(action.value, action.revision, savedAt);
      // Eine Rollenänderung ergibt eine andere Revision mit denselben Angaben.
      const changed = PERSON_GENERAL_FIELDS.some(
        (field) =>
          action.value[field] !== displayValue[field] &&
          action.value[field] !== state.draftValue[field],
      );
      const rebased = changed ? REBASED_WHILE_OPEN : state.rebased;
      return rebasedState(state, action.value, action.revision, rebased);
    }
  }
}
