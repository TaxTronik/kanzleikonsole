export type Oberflaeche = 'staff' | 'portal';

// Dasselbe Muster wie in app.interne_adresse(); interne-adresse.test.ts vergleicht beide.
const SEGMENT =
  '(?:/(?!\\.{1,2}(?:[/?#]|$))(?![^?#]*%(?:[01][0-9A-Fa-f]|2[5EFef]|5[Cc]|7[Ff]))[^/?#\\\\\\x00-\\x20\\x7f]+)';
const muster = (bereich: Oberflaeche) =>
  new RegExp(`^/${bereich}${SEGMENT}*/?(?:[?#][^\\\\\\x00-\\x20\\x7f]*)?$`);
const MUSTER = { staff: muster('staff'), portal: muster('portal') };

/**
 * Seite der genannten Oberfläche, die auch der Browser dort findet. Er liest Rückstriche als
 * Schrägstriche, verwirft Zeilenumbrüche und löst Punktsegmente auf, auch kodierte. Deshalb
 * enthält der Pfad keine davon, keine leeren Segmente und keine doppelte Kodierung.
 */
export function istInterneAdresse(bereich: Oberflaeche, adresse: unknown): adresse is string {
  return typeof adresse === 'string' && MUSTER[bereich].test(adresse);
}
