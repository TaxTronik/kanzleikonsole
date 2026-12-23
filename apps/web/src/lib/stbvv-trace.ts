import type { FeeCalculation } from '@taxtronik/tax';

// Fachkatalog: STBVV-CALCULATION-001. Der Nachweis speichert den Rechenweg in
// Rohform: Dezimalpunkt und interne Positionskennungen. Beleg und Formular zeigen
// ihn mit Dezimalkomma und der Nummer der Position.
export function readableTrace(
  text: string,
  lines: ReadonlyArray<Pick<FeeCalculation['lines'][number], 'id'>>,
): string {
  return lines
    .reduce(
      (current, line, index) =>
        current.replaceAll(`Beratung ${line.id} nach`, `Beratung (Position ${index + 1}) nach`),
      text,
    )
    .replace(/(\d)\.(?=\d)/g, '$1,');
}
