// Bewertungsformular einer Markierung: Serverstand, darüber die noch nicht
// gespeicherten Eingaben. Reine Funktionen; gehalten wird der Entwurf in
// marking-drafts.tsx.

import type { MarkingDTO } from './_ui';

export interface MarkingForm {
  governanceTyp: string;
  schadensintensitaet: string;
  wahrscheinlichkeit: string;
  kaskadenreichweite: string;
  kontrolle: string;
  status: MarkingDTO['status'];
  notiz: string;
  verantwortlichId: string;
  label: string;
}

export interface MarkingDraft {
  /** Nur geänderte Felder; alle anderen folgen dem Serverstand. */
  values: Partial<MarkingForm>;
  /** Serverstand der geänderten Felder, aus dem die Eingaben entstanden sind. */
  loaded: Partial<MarkingForm>;
  /** Status und Zuständigkeit, auf denen die Eingaben beruhen. */
  basis: Pick<MarkingForm, 'status' | 'verantwortlichId'>;
  /** Gesendeter Stand, solange `marking` noch der Stand vor dem Speichern ist. */
  saved: { marking: MarkingDTO; form: MarkingForm } | null;
}

export function markingForm(m: MarkingDTO): MarkingForm {
  return {
    governanceTyp: m.governanceTyp ?? '',
    schadensintensitaet: m.schadensintensitaet ?? '',
    wahrscheinlichkeit: m.wahrscheinlichkeit ?? '',
    kaskadenreichweite: m.kaskadenreichweite?.toString() ?? '',
    kontrolle: m.kontrolle ?? '',
    status: m.status,
    notiz: m.notiz ?? '',
    verantwortlichId: m.verantwortlichId ?? '',
    label: m.label ?? '',
  };
}

/** Felder aus `stand`, die in `values` vorkommen. */
function sameFields(stand: MarkingForm, values: Partial<MarkingForm>): Partial<MarkingForm> {
  return Object.fromEntries(
    Object.keys(values).map((field) => [field, stand[field as keyof MarkingForm]]),
  );
}

/** Felder von `values`, die von `stand` abweichen. */
function changedFields(values: Partial<MarkingForm>, stand: MarkingForm): Partial<MarkingForm> {
  return Object.fromEntries(
    Object.entries(values).filter(([field, value]) => value !== stand[field as keyof MarkingForm]),
  );
}

function withoutHandover(values: Partial<MarkingForm>): Partial<MarkingForm> {
  const { status: _status, verantwortlichId: _verantwortlich, ...rest } = values;
  return rest;
}

/**
 * Entwurf bezogen auf den aktuellen Serverstand. Gespeicherte Eingaben weichen,
 * sobald die Seite neu geladen ist. Haben sich Status oder Zuständigkeit
 * inzwischen geändert (Delegation), gilt für beide der Serverstand: Ein späteres
 * Speichern darf die Zuweisung nicht überschreiben.
 */
export function currentDraft(draft: MarkingDraft | null, m: MarkingDTO): MarkingDraft {
  const { status, verantwortlichId } = markingForm(m);
  const basis = { status, verantwortlichId };
  if (!draft) return { values: {}, loaded: {}, basis, saved: null };
  if (draft.saved?.marking === m) return draft;
  const values = draft.saved ? changedFields(draft.values, draft.saved.form) : draft.values;
  const loaded = draft.saved ? sameFields(draft.saved.form, values) : draft.loaded;
  const unchanged =
    draft.saved !== null ||
    (draft.basis.status === status && draft.basis.verantwortlichId === verantwortlichId);
  if (unchanged) return { values, loaded, basis, saved: null };
  return { values: withoutHandover(values), loaded: withoutHandover(loaded), basis, saved: null };
}

export function editDraft(
  draft: MarkingDraft | null,
  m: MarkingDTO,
  change: Partial<MarkingForm>,
): MarkingDraft {
  const current = currentDraft(draft, m);
  const stand = current.saved?.form ?? markingForm(m);
  return {
    ...current,
    values: { ...current.values, ...change },
    loaded: { ...sameFields(stand, change), ...current.loaded },
  };
}

/** Nach dem Speichern: `form` ist gesendet, seitdem Getipptes bleibt Entwurf. */
export function savedDraft(
  draft: MarkingDraft | null,
  m: MarkingDTO,
  form: MarkingForm,
): MarkingDraft {
  const current = currentDraft(draft, m);
  return {
    ...current,
    values: { ...form, ...current.values },
    loaded: {},
    saved: { marking: m, form },
  };
}

/** Serverstand, aus dem die Formularwerte stammen: bei geänderten Feldern der zur Eingabe. */
export function loadedForm(draft: MarkingDraft, m: MarkingDTO): MarkingForm {
  return { ...(draft.saved?.form ?? markingForm(m)), ...draft.loaded };
}

/** Formularwerte als Eingabe von `updateMarkingAction`. */
export function markingInput(form: MarkingForm) {
  return {
    governanceTyp: (form.governanceTyp || null) as 'FP' | 'FF' | 'IN' | null,
    schadensintensitaet: (form.schadensintensitaet || null) as 'NIEDRIG' | 'MITTEL' | 'HOCH' | null,
    wahrscheinlichkeit: (form.wahrscheinlichkeit || null) as
      'SELTEN' | 'MOEGLICH' | 'WAHRSCHEINLICH' | 'HAEUFIG' | null,
    kaskadenreichweite:
      form.kaskadenreichweite.trim() === '' ? null : Number(form.kaskadenreichweite),
    kontrolle: form.kontrolle.trim() || null,
    status: form.status,
    notiz: form.notiz.trim() || null,
    verantwortlichId: form.verantwortlichId || null,
    label: form.label.trim() || null,
  };
}

export function hasUnsavedChanges(draft: MarkingDraft, m: MarkingDTO): boolean {
  const stand = draft.saved?.form ?? markingForm(m);
  return Object.keys(changedFields(draft.values, stand)).length > 0;
}
