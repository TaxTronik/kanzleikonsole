/**
 * Rundet einen nichtnegativen Betrag auf ganze Einheiten, ab der halben Einheit
 * aufwärts. Ein rechnerisch halber Cent liegt als Gleitkommazahl oft knapp
 * darunter (10,75 × 0,42 € = 451,49999… Cent) und würde mit `Math.round`
 * abgerundet. Die relative ULP-Korrektur hebt nur solche Werte über die Grenze.
 */
export function roundHalfUp(n: number): number {
  return Math.round(n + Math.max(1, n) * 8 * Number.EPSILON);
}

/** Produkt ohne Rechenrest der Gleitkommazahl: 1.234.567 × 0,1 ist 123456,7 und nicht 123456,70000000001. */
export function exactProduct(a: number, b: number): number {
  return Number((a * b).toPrecision(15));
}
