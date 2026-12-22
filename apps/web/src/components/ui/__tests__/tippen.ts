import { fireEvent } from '@testing-library/react';

/**
 * Text Zeichen für Zeichen ans Ende des geleerten Feldes tippen und das Feld
 * verlassen. Jeder Schritt setzt auf dem auf, was das Feld gerade zeigt: So
 * fallen Felder auf, die eine Zwischeneingabe umschreiben oder verwerfen.
 */
export function tippe(feld: HTMLElement, text: string): void {
  const eingabe = feld as HTMLInputElement | HTMLTextAreaElement;
  if (eingabe.value !== '') fireEvent.change(eingabe, { target: { value: '' } });
  for (const zeichen of text) {
    fireEvent.change(eingabe, { target: { value: eingabe.value + zeichen } });
  }
  fireEvent.blur(eingabe);
}
