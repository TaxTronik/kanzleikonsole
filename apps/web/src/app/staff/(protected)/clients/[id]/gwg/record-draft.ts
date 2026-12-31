// =============================================================================
// Ein Zustand je Datensatz der GwG-Prüfung; alle Masken bearbeiten ihn auf dieselbe Weise.
//
// Grundlage ist die gespeicherte Fassung (`stored`, `revision`). Daneben steht nur, was selbst
// eingegeben ist (`input`); die Maske zeigt beides übereinander. Beim Speichern geht `revision`
// mit, und der Server weist eine überholte ab. Hat jemand anderes den Datensatz inzwischen
// geändert, steht das in `conflict`, bis gespeichert, verworfen oder der Hinweis geschlossen
// ist. Was dabei aus den eigenen Eingaben wird, gibt der Fachkatalog je Datensatz vor:
//
// - `replace`: Die gespeicherte Fassung gilt vollständig, der Hinweis nennt die ersetzten
//   Eingaben (Ausweis, Rechtsträger-Angaben, Rollen).
// - `keep`: Eingaben bleiben auf der neuen Fassung stehen, der Hinweis nennt den
//   gespeicherten Wert dahinter (allgemeine Angaben).
// - `hold`: Eingaben und ihre Revision bleiben, bis die neue Fassung übernommen ist
//   (Risikobewertung) oder der Server einmal abgewiesen hat (Anteil).
// =============================================================================

import { pageMissesSave } from './own-identity-sets';

/** Gespeicherte Fassung; die Revision kann mehr umfassen als die Felder der Maske. */
export interface StoredVersion<T extends object> {
  value: T;
  revision: string;
}

/** Fassung eines Seitenstands; `loadedAt` ist die Uhr des Servers, bevor er gelesen hat. */
export interface PageVersion<T extends object> extends StoredVersion<T> {
  loadedAt: number;
}

export type DraftConflict<T extends object> =
  | { kind: 'replaced'; lost: Partial<T> }
  /** `behind`: Felder mit eigener Eingabe, deren gespeicherter Wert sich seither geändert hat. */
  | { kind: 'kept'; behind: readonly (keyof T)[]; cause: 'page' | 'rejection' | null }
  | { kind: 'held'; newer: StoredVersion<T> }
  /** Die gespeicherte Fassung wurde zurückgenommen; das Gezeigte ist erneut zu speichern. */
  | { kind: 'reset' };

export interface RecordDraft<T extends object> {
  stored: T;
  revision: string;
  input: Partial<T>;
  conflict: DraftConflict<T> | null;
  /** Der Server hat wegen einer fremden Änderung abgewiesen, deren Fassung noch fehlt. */
  rejected: boolean;
  /** Letztes eigenes Speichern: was, und wann nach der Uhr des Servers. */
  saved: T | null;
  savedAt: number | null;
}

export interface RecordRules<T extends object> {
  onForeignChange: 'replace' | 'keep' | 'hold';
  /** Felder, deren Änderung diese Maske betrifft; ohne Angabe alle. */
  fields?: readonly (keyof T)[];
  same?: (left: unknown, right: unknown, field: keyof T) => boolean;
}

const fieldsOf = <T extends object>(value: Partial<T>) => Object.keys(value) as (keyof T)[];

function differing<T extends object>(
  left: T,
  right: T,
  { fields = fieldsOf<T>({ ...left, ...right }), same = Object.is }: Partial<RecordRules<T>>,
): (keyof T)[] {
  return fields.filter((field) => !same(left[field], right[field], field));
}

export function openDraft<T extends object>({ value, revision }: StoredVersion<T>): RecordDraft<T> {
  return {
    stored: value,
    revision,
    input: {},
    conflict: null,
    rejected: false,
    saved: null,
    savedAt: null,
  };
}

/** Was die Maske zeigt. */
export function shownRecord<T extends object>({ stored, input }: RecordDraft<T>): T {
  return { ...stored, ...input };
}

/** Neueste bekannte gespeicherte Fassung, auch wenn die Eingaben noch auf der vorigen beruhen. */
export function latestVersion<T extends object>({
  stored,
  revision,
  conflict,
}: RecordDraft<T>): StoredVersion<T> {
  return conflict?.kind === 'held' ? conflict.newer : { value: stored, revision };
}

/** Eingaben, die von der gespeicherten Fassung abweichen. */
export function openInput<T extends object>(
  draft: RecordDraft<T>,
  { same = Object.is }: Partial<RecordRules<T>> = {},
): Partial<T> {
  const { value } = latestVersion(draft);
  const open = fieldsOf(draft.input).filter(
    (field) => !same(draft.input[field], value[field], field),
  );
  return Object.fromEntries(open.map((field) => [field, draft.input[field]])) as Partial<T>;
}

export function hasOpenInput<T extends object>(
  draft: RecordDraft<T>,
  rules?: Partial<RecordRules<T>>,
): boolean {
  return fieldsOf(openInput(draft, rules)).length > 0;
}

export function enterInput<T extends object>(
  draft: RecordDraft<T>,
  patch: Partial<T>,
): RecordDraft<T> {
  return { ...draft, input: { ...draft.input, ...patch } };
}

/** Verwirft die Eingaben; es gilt die neueste bekannte gespeicherte Fassung. */
export function discardInput<T extends object>(draft: RecordDraft<T>): RecordDraft<T> {
  const { value, revision } = latestVersion(draft);
  return { ...draft, stored: value, revision, input: {}, conflict: null, rejected: false };
}

export function noteRejection<T extends object>(draft: RecordDraft<T>): RecordDraft<T> {
  return { ...draft, rejected: true };
}

/** Eine andere Fassung gilt vollständig; je Feld nennt der Hinweis die letzte Eingabe. */
export function replaceStored<T extends object>(
  draft: RecordDraft<T>,
  { value, revision }: StoredVersion<T>,
  { same = Object.is }: Partial<RecordRules<T>> = {},
): RecordDraft<T> {
  const open = openInput(draft, { same });
  const lost = fieldsOf(open).filter((field) => !same(open[field], value[field], field));
  const known = draft.conflict?.kind === 'replaced' ? draft.conflict.lost : {};
  return {
    ...draft,
    stored: value,
    revision,
    input: {},
    conflict: {
      kind: 'replaced',
      lost: { ...known, ...Object.fromEntries(lost.map((field) => [field, open[field]])) },
    },
    rejected: false,
  };
}

/** Setzt die Eingaben auf eine andere Fassung auf. */
function rebaseInput<T extends object>(
  draft: RecordDraft<T>,
  { value, revision }: StoredVersion<T>,
  rules: RecordRules<T>,
): RecordDraft<T> {
  const { conflict, rejected } = draft;
  const known = conflict?.kind === 'kept' ? conflict : null;
  const changed = differing(draft.stored, value, rules);
  const behind = fieldsOf(draft.input).filter(
    (field) => known?.behind.includes(field) || changed.includes(field),
  );
  // Zu melden ist nur, was in der Maske anders dasteht als eben noch.
  const visible = differing(shownRecord(draft), value, { ...rules, fields: changed }).length > 0;
  const cause = rejected ? 'rejection' : visible ? 'page' : (known?.cause ?? null);
  return {
    ...draft,
    stored: value,
    revision,
    conflict: cause || behind.length > 0 ? { kind: 'kept', behind, cause } : null,
    rejected: false,
  };
}

/** Eine andere Fassung ist bekannt geworden, mit der Seite oder mit einer Abweisung. */
export function adoptVersion<T extends object>(
  draft: RecordDraft<T>,
  version: StoredVersion<T>,
  rules: RecordRules<T>,
): RecordDraft<T> {
  if (rules.onForeignChange === 'keep') return rebaseInput(draft, version, rules);
  const { value, revision } = version;
  const foreign = differing(draft.stored, value, rules).length > 0;
  if (!foreign) {
    // Geändert hat sich nur, was die Maske nicht betrifft: Eingaben gelten für die neue Revision.
    const conflict = rules.onForeignChange === 'hold' ? null : draft.conflict;
    return { ...draft, stored: value, revision, conflict, rejected: false };
  }
  if (rules.onForeignChange === 'replace') return replaceStored(draft, version, rules);
  const { same = Object.is } = rules;
  const open = openInput(draft, rules);
  const deviates = fieldsOf(open).some((field) => !same(open[field], value[field], field));
  if (!deviates) return { ...discardInput(draft), stored: value, revision };
  if (draft.rejected) return rebaseInput(draft, version, rules);
  return { ...draft, conflict: { kind: 'held', newer: { value, revision } } };
}

/** Neuer Stand der Seite; einer von vor dem eigenen Speichern ist überholt. */
export function adoptPage<T extends object>(
  draft: RecordDraft<T>,
  page: PageVersion<T>,
  rules: RecordRules<T>,
): RecordDraft<T> {
  return pageMissesSave(page, draft.savedAt) ? draft : adoptVersion(draft, page, rules);
}

/** Eigenes Speichern. Was seit dem Senden (`sent`) eingegeben wurde, bleibt ungespeichert. */
export function applySave<T extends object>(
  draft: RecordDraft<T>,
  {
    value,
    revision = draft.revision,
    savedAt = null,
  }: {
    value: T;
    revision?: string;
    savedAt?: number | null;
  },
  sent: T = shownRecord(draft),
): RecordDraft<T> {
  const entered = fieldsOf(draft.input).filter((field) => draft.input[field] !== sent[field]);
  const input = Object.fromEntries(entered.map((field) => [field, draft.input[field]]));
  return { ...openDraft({ value, revision }), input: input as Partial<T>, saved: value, savedAt };
}

/** Eine Erfolgsmeldung gilt, solange die selbst gespeicherte Fassung die gespeicherte ist. */
export function ownSaveHolds<T extends object>(
  { stored, saved, conflict }: RecordDraft<T>,
  rules: Partial<RecordRules<T>> = {},
): boolean {
  return conflict === null && saved !== null && differing(stored, saved, rules).length === 0;
}

/** Wie `ownSaveHolds`, und die Maske zeigt nichts, was noch zu speichern wäre. */
export function showsOwnSave<T extends object>(
  draft: RecordDraft<T>,
  rules?: Partial<RecordRules<T>>,
): boolean {
  return ownSaveHolds(draft, rules) && !hasOpenInput(draft, rules);
}

/** Der Hinweis auf die fremde Änderung ist gelesen; was sie verdeckt hat, bleibt vorgemerkt. */
export function dismissConflict<T extends object>(
  draft: RecordDraft<T>,
  rules?: Partial<RecordRules<T>>,
): RecordDraft<T> {
  const { conflict } = draft;
  // Über eine angehaltene Fassung ist zu entscheiden; ein Hinweis genügt dafür nicht.
  if (conflict?.kind === 'held') return draft;
  if (conflict?.kind !== 'kept') return { ...draft, conflict: null };
  const named = hiddenChanges(draft, rules);
  const behind = conflict.behind.filter((field) => !named.includes(field));
  return { ...draft, conflict: behind.length > 0 ? { ...conflict, behind, cause: null } : null };
}

/** Fremde Änderungen, die eine abweichende eigene Eingabe verdeckt. */
export function hiddenChanges<T extends object>(
  draft: RecordDraft<T>,
  rules?: Partial<RecordRules<T>>,
): (keyof T)[] {
  const { conflict } = draft;
  const open = openInput(draft, rules);
  return conflict?.kind === 'kept' ? conflict.behind.filter((field) => field in open) : [];
}
