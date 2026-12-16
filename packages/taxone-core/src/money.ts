// =============================================================================
// Geldbeträge als ganze Cent. Keine Gleitkomma-Euro im Fachkern: jede Summe ist
// eine Ganzzahl, gerundet wird kaufmännisch (halbe Cent vom Nullpunkt weg),
// damit Storno-Belege exakt das Spiegelbild der Ursprungsrechnung ergeben.
// =============================================================================

export type Cents = number;

/** Kaufmännische Rundung auf eine Ganzzahl, symmetrisch um null. */
export function roundHalfAway(value: number): number {
  const rounded = Math.round(Math.abs(value) + 1e-9);
  return value < 0 ? -rounded : rounded;
}

/**
 * Menge auf drei Nachkommastellen, kaufmännisch und symmetrisch um null
 * gerundet: 0,0625 wird 0,063, −0,0625 wird −0,063. So ist die Menge eines
 * Stornos immer das Spiegelbild der Ursprungsmenge.
 */
export function normalizeQuantity(quantity: number): number {
  return roundHalfAway(quantity * 1000) / 1000 || 0;
}

/** Menge (bis drei Nachkommastellen) mal Einzelpreis in Cent. */
export function multiply(unitCents: Cents, quantity: number): Cents {
  const milli = roundHalfAway(quantity * 1000);
  return roundHalfAway((unitCents * milli) / 1000);
}

/** Anteil `percent` Prozent eines Betrags. */
export function percentOf(cents: Cents, percent: number): Cents {
  return roundHalfAway((cents * percent) / 100);
}

/** Nettobetrag aus einem Bruttobetrag herausrechnen. */
export function netFromGross(grossCents: Cents, ratePercent: number): Cents {
  return roundHalfAway((grossCents * 100) / (100 + ratePercent));
}

const eur = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const dec = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 });

/** „1.234,50 €" */
export function fmtEUR(cents: Cents): string {
  return eur.format(cents / 100);
}

/** Menge ohne überflüssige Nachkommastellen: „3", „1,5". */
export function fmtQuantity(quantity: number): string {
  return dec.format(quantity);
}

/** „12.34" für XML (Punkt als Dezimaltrenner, immer zwei Stellen). */
export function xmlAmount(cents: Cents): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Punkte als Tausendertrenner ohne Komma: „1.000", „12.500", „1.234.567". */
const THOUSANDS = /^-?[1-9]\d{0,2}(\.\d{3})+$/;

/**
 * Bringt eine Zahl in deutscher oder englischer Schreibweise auf einen Punkt
 * als Dezimalzeichen. Mit Komma sind Punkte Tausendertrenner („1.234,5").
 * Ohne Komma ist ein Punkt nur dann Tausendertrenner, wenn ihm Dreiergruppen
 * folgen („1.000", „1.500"); sonst ist er das Dezimalzeichen („1.5", „0.125").
 */
function decimalText(cleaned: string): string {
  if (cleaned.includes(',')) return cleaned.replace(/\./g, '').replace(',', '.');
  if (THOUSANDS.test(cleaned)) return cleaned.replace(/\./g, '');
  return cleaned;
}

/** Eine nicht negative Dezimalzahl wie „12", „1.5", „,5" oder „1.". */
const PLAIN_DECIMAL = /^(\d+\.?\d*|\.\d+)$/;

/**
 * Liest eine Betragseingabe wie „12", „12,5", „1.234,50", „1.500", „60,-"
 * oder „12.50", auch mit „€", „EUR" oder „Euro" davor oder dahinter. Gibt
 * `null` zurück, wenn die Eingabe kein Betrag ist.
 */
export function parseEuro(input: string): Cents | null {
  const cleaned = input
    .replace(/[€\s]/g, '')
    .replace(/^euro?|euro?$/gi, '')
    .replace(/,[-–—]$/, ',00');
  if (!cleaned) return null;
  const normalized = decimalText(cleaned);
  if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return roundHalfAway(Number(normalized) * 100);
}

/**
 * Liest eine Mengeneingabe wie „3", „1,5", „1.000" (tausend), „1.000,5" oder
 * „0.125" und rundet sie auf drei Nachkommastellen. `null`, wenn die Eingabe
 * keine Menge über null ist.
 */
export function parseQuantity(input: string): number | null {
  const normalized = decimalText(input.replace(/\s/g, ''));
  if (!PLAIN_DECIMAL.test(normalized)) return null;
  const quantity = normalizeQuantity(Number(normalized));
  return quantity > 0 ? quantity : null;
}

/** Höchstens so viele Stunden nimmt ein Kontingent auf. */
export const MAX_BUDGET_HOURS = 100_000;

/**
 * Liest eine Stundenangabe wie „40", „40 Std.", „12,5 h", „1.000 Stunden".
 * `null`, wenn die Eingabe keine Stundenzahl über null bis 100.000 ist.
 */
export function parseHours(input: string): number | null {
  const cleaned = input.replace(/\s/g, '').replace(/(stunden?|std\.?|h)$/i, '');
  const normalized = decimalText(cleaned);
  if (!PLAIN_DECIMAL.test(normalized)) return null;
  const hours = normalizeQuantity(Number(normalized));
  return hours > 0 && hours <= MAX_BUDGET_HOURS ? hours : null;
}
