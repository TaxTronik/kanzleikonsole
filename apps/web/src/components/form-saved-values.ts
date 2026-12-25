// Felder eines Bearbeiten-Formulars nach dem Speichern: Zu sehen bleibt, was
// gesendet wurde, bis der Server eine andere Vorbelegung liefert.
//
// `form.reset()` eignet sich dafür nicht. Es zeigt die Vorbelegung vom Seitenaufbau,
// solange kein neuer Serverstand da ist, und das nächste Speichern schriebe sie
// zurück. Ohne jeden Eingriff bliebe umgekehrt jedes Feld „vom Nutzer geändert“ und
// zeigte die vom Server normalisierte Fassung (Leerzeichen, Schreibweise) nie an.
//
// Einen geänderten `defaultValue` überträgt React bei <input> und <textarea>, bei
// <select> nie: Eine Auswahl, die einem neuen Serverwert folgen soll, braucht ihn
// zusätzlich als `key`.

import { normalizeNewlines } from '@/lib/newlines';

type EditableField = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type FieldValues = { value: string; initial: string };
/** Eingabe und Vorbelegung je Feld zu einem Zeitpunkt. */
export type FieldSnapshot = ReadonlyMap<EditableField, FieldValues>;

const ONE_TIME_INPUTS = new Set(['file', 'password']);
const NOT_EDITABLE = new Set([...ONE_TIME_INPUTS, 'hidden', 'submit', 'button', 'reset', 'image']);

function editableFields(form: HTMLFormElement): EditableField[] {
  return Array.from(form.elements).filter(
    (element): element is EditableField =>
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement ||
      (element instanceof HTMLInputElement && !NOT_EDITABLE.has(element.type)),
  );
}

function isToggle(field: EditableField): field is HTMLInputElement {
  return field instanceof HTMLInputElement && (field.type === 'checkbox' || field.type === 'radio');
}

function selection(field: HTMLSelectElement, key: 'selected' | 'defaultSelected'): string {
  return JSON.stringify(Array.from(field.options, (option) => option[key] && option.value));
}

function read(field: EditableField): FieldValues {
  if (field instanceof HTMLSelectElement) {
    return { value: selection(field, 'selected'), initial: selection(field, 'defaultSelected') };
  }
  return isToggle(field)
    ? { value: String(field.checked), initial: String(field.defaultChecked) }
    : // Ein Textfeld liefert `value` mit LF, `defaultValue` behält das CRLF älterer Texte.
      { value: field.value, initial: normalizeNewlines(field.defaultValue) };
}

export function snapshotFields(form: HTMLFormElement): FieldSnapshot {
  return new Map(editableFields(form).map((field) => [field, read(field)]));
}

/** Weicht eine Eingabe von der Vorbelegung ab, die der Server zuletzt geliefert hat? */
export function hasUnsavedInput(form: HTMLFormElement): boolean {
  return editableFields(form).some((field) => {
    const { value, initial } = read(field);
    return value !== initial;
  });
}

function showInitial(field: EditableField): void {
  if (field instanceof HTMLSelectElement) {
    for (const option of field.options) option.selected = option.defaultSelected;
  } else if (isToggle(field)) {
    field.checked = field.defaultChecked;
  } else {
    field.value = field.defaultValue;
  }
}

/**
 * Dateien und Kennwörter gelten für genau eine Übermittlung. `keepFiles`: Sie wird
 * mit denselben Dateien wiederholt, die Auswahl bleibt stehen.
 */
export function clearOneTimeInputs(form: HTMLFormElement, keepFiles = false): void {
  for (const element of form.elements) {
    if (!(element instanceof HTMLInputElement) || !ONE_TIME_INPUTS.has(element.type)) continue;
    if (keepFiles && element.type === 'file') continue;
    element.value = element.defaultValue;
  }
}

/**
 * Zeigt neue Vorbelegungen in allen Feldern, die seit `shown` niemand geändert hat,
 * und liefert deren Stand für den nächsten Aufruf. Ein geändertes Feld gehört bis
 * zum nächsten Speichern der Eingabe.
 */
export function followInitialValues(form: HTMLFormElement, shown: FieldSnapshot): FieldSnapshot {
  const untouched = editableFields(form).filter(
    (field) => read(field).value === shown.get(field)?.value,
  );
  for (const field of untouched) {
    if (read(field).initial !== shown.get(field)?.initial) showInitial(field);
  }
  return new Map(untouched.map((field) => [field, read(field)]));
}
