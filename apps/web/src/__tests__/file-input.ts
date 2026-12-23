// Dateifeld mit dem Verhalten des Browsers für jsdom. Dort setzt `fireEvent.change`
// eine feste Dateiliste: `value = ''` und `form.reset()` leeren sie nicht, und
// `FormData` liest sie nicht.
// Tests sähen eine Auswahl deshalb auch dann noch, wenn das Feld schon leer ist.
import { fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

const chosen = new WeakMap<HTMLInputElement, File[]>();

class BrowserFormData extends FormData {
  constructor(form?: HTMLFormElement, submitter?: HTMLElement | null) {
    super(form, submitter);
    for (const input of form?.querySelectorAll<HTMLInputElement>('input[type="file"]') ?? []) {
      const files = chosen.get(input);
      if (!files || !input.name || input.disabled) continue;
      this.delete(input.name);
      // Ein leeres Dateifeld sendet der Browser als eine Datei ohne Namen und Inhalt.
      for (const file of files.length > 0 ? files : [new File([], '')]) {
        this.append(input.name, file);
      }
    }
  }
}

/** Wählt Dateien aus. `FormData` bleibt bis `vi.unstubAllGlobals()` ersetzt. */
export function chooseFiles(input: HTMLInputElement, files: readonly File[]): void {
  if (!chosen.has(input)) {
    Object.defineProperty(input, 'files', { configurable: true, get: () => chosen.get(input) });
    Object.defineProperty(input, 'value', {
      configurable: true,
      get: () => {
        const [first] = chosen.get(input) ?? [];
        return first ? `C:\\fakepath\\${first.name}` : '';
      },
      set: (value: string) => {
        if (value === '') chosen.set(input, []);
      },
    });
    input.form?.addEventListener('reset', () => chosen.set(input, []));
  }
  vi.stubGlobal('FormData', BrowserFormData);
  chosen.set(input, [...files]);
  fireEvent.change(input);
}

/** Namen der Dateien, die das Feld gerade enthält. */
export function filesIn(input: HTMLInputElement): string[] {
  return (chosen.get(input) ?? []).map((file) => file.name);
}

/** Namen der gesendeten Dateien; das leere Dateifeld zählt nicht. */
export function sentFiles(data: FormData, name: string): string[] {
  return data
    .getAll(name)
    .filter((value): value is File => value instanceof File && value.name !== '')
    .map((file) => file.name);
}
