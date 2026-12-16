// =============================================================================
// Die Marke, unter der das Programm auftritt (Whitelabel).
//
// Der Fachkern nennt das Programm in vielen Sätzen beim Namen: „taxone liest
// den Beleg". Eine Host-Anwendung, die es unter eigenem Namen anbietet, nennt
// diesen Namen einmal beim Erzeugen des Service (`productName`); der Kern und
// die Oberfläche setzen ihn überall ein, wo sonst „taxone" stünde. Die Regeln
// und Abläufe ändern sich dadurch nicht.
// =============================================================================

/** So heißt das Programm, wenn die Host-Anwendung keinen anderen Namen nennt. */
export const DEFAULT_PRODUCT_NAME = 'taxone';
export const DEFAULT_PRODUCT_TAGLINE = 'Rechnungen und Angebote';
export const MAX_PRODUCT_NAME_CHARS = 40;

/**
 * Der Name aus der Einrichtung, bereinigt: ohne Steuerzeichen und spitze
 * Klammern, höchstens 40 Zeichen. Leer heißt Standard.
 */
export function productNameOf(value: string | null | undefined): string {
  const name = (value ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_PRODUCT_NAME_CHARS)
    .trim();
  return name || DEFAULT_PRODUCT_NAME;
}

/** Eine Farbe als „#rrggbb"; alles andere gilt als nicht gesetzt. */
export function brandColorOf(value: string | null | undefined): string | null {
  const color = (value ?? '').trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(color) ? color : null;
}

// ----- Farben ------------------------------------------------------------------

type Rgb = readonly [number, number, number];

const rgbOf = (hex: string): Rgb =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;
const mix = (from: Rgb, to: Rgb, share: number): Rgb =>
  from.map((value, index) => Math.round(value + (to[index]! - value) * share)) as unknown as Rgb;

/** Helligkeit nach WCAG, für das Kontrastverhältnis. */
function luminance(color: Rgb): number {
  const [r, g, b] = color.map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** Hintergrund der hellen und der dunklen Darstellung, gegen die Schrift in der Markenfarbe lesbar sein muss. */
const PAPER: Rgb = [247, 246, 243];
const NIGHT: Rgb = [19, 17, 20];
/**
 * Flächen, auf denen ein Fokusrahmen liegen kann. Hell: Karte, Papier und
 * vertiefte Fläche. Dunkel: Seite, Karte und erhöhte Fläche; die Tinte der
 * hellen Karte „Als Nächstes" ist dunkler als die dunkle Karte.
 */
const LIGHT_SURFACES: readonly Rgb[] = [WHITE, PAPER, [233, 231, 226]];
const DARK_SURFACES: readonly Rgb[] = [NIGHT, [29, 27, 32], [40, 37, 44]];
const leastContrast = (color: Rgb, surfaces: readonly Rgb[]) =>
  Math.min(...surfaces.map((surface) => contrast(color, surface)));

/**
 * Aus einer Markenfarbe die Abstufungen der Oberfläche (`--brand-50` bis
 * `--brand-950` und die Töne für Schrift und Fokus), als „r g b".
 *
 * Die Farbe selbst trägt Knöpfe mit weißer Schrift. Ist sie dafür zu hell,
 * dunkelt taxone sie ab, bis die Schrift lesbar ist (Kontrast 4,5 zu 1); der
 * Farbton bleibt. Dasselbe gilt für Schrift in der Markenfarbe auf hellem und
 * auf dunklem Grund. Der Fokusrahmen hebt sich hell wie dunkel mindestens 3 zu
 * 1 ab.
 */
export function brandPalette(hex: string): Record<string, string> | null {
  const color = brandColorOf(hex);
  if (!color) return null;
  let base = rgbOf(color);
  for (let step = 0; step < 40 && contrast(base, WHITE) < 4.5; step += 1)
    base = mix(base, BLACK, 0.05);
  let onLight = mix(base, BLACK, 0.14);
  for (let step = 0; step < 40 && contrast(onLight, PAPER) < 4.5; step += 1)
    onLight = mix(onLight, BLACK, 0.06);
  let onDark = mix(base, WHITE, 0.3);
  for (let step = 0; step < 40 && contrast(onDark, NIGHT) < 4.5; step += 1)
    onDark = mix(onDark, WHITE, 0.08);
  // Der Fokusrahmen hat einen Wert für hell und dunkel und hebt sich auf jeder
  // Fläche mindestens 3 zu 1 ab: Ein zu heller Ton wird etwas abgedunkelt, eine
  // dunkle Markenfarbe aufgehellt, bis der Rahmen auch im Dunkeln sichtbar ist.
  let focus = mix(base, WHITE, 0.1);
  for (let step = 0; step < 20 && leastContrast(focus, LIGHT_SURFACES) < 3; step += 1)
    focus = mix(focus, BLACK, 0.02);
  for (let step = 0; step < 60 && leastContrast(focus, DARK_SURFACES) < 3; step += 1)
    focus = mix(focus, WHITE, 0.04);
  const triplet = (value: Rgb) => value.join(' ');
  return {
    '--brand-50': triplet(mix(base, WHITE, 0.92)),
    '--brand-100': triplet(mix(base, WHITE, 0.84)),
    '--brand-200': triplet(mix(base, WHITE, 0.68)),
    '--brand-300': triplet(mix(base, WHITE, 0.5)),
    '--brand-400': triplet(mix(base, WHITE, 0.3)),
    '--brand-500': triplet(mix(base, WHITE, 0.14)),
    '--brand-600': triplet(base),
    '--brand-700': triplet(mix(base, BLACK, 0.14)),
    '--brand-800': triplet(mix(base, BLACK, 0.28)),
    '--brand-900': triplet(mix(base, BLACK, 0.4)),
    '--brand-950': triplet(mix(base, BLACK, 0.58)),
    '--brand-focus': triplet(focus),
    '--brand-text-light': triplet(onLight),
    '--brand-text-dark': triplet(onDark),
  };
}

// ----- Logo ------------------------------------------------------------------

/** Was vor `<svg` stehen darf: Deklaration, Kommentar, DOCTYPE (auch mit ENTITY-Teil in eckigen Klammern). */
const SVG_PROLOG =
  /^(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+svg\b[^[>]*(?:\[[\s\S]*?\]\s*)?>)/i;

/**
 * Bildart eines Logos der Marke an seinen ersten Bytes: PNG, JPEG, WebP oder
 * SVG; sonst `null`. Ein SVG darf mit BOM, XML-Deklaration, Kommentaren und
 * einem DOCTYPE beginnen, in beliebiger Reihenfolge, wie Illustrator, Affinity
 * oder LibreOffice es schreiben. HTML und Text sind kein Logo.
 */
export function brandLogoMimeOf(bytes: Uint8Array): string | null {
  const startsWith = (at: number, ...values: number[]) =>
    values.every((value, index) => bytes[at + index] === value);
  if (startsWith(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (startsWith(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (startsWith(0, 0x52, 0x49, 0x46, 0x46) && startsWith(8, 0x57, 0x45, 0x42, 0x50))
    return 'image/webp';
  // Die ersten 4 KB reichen auch für den ENTITY-Teil aus Illustrator. Eine BOM
  // entfernt TextDecoder selbst (ignoreBOM ist false), jede weitere trimStart().
  let rest = new TextDecoder().decode(bytes.subarray(0, 4096));
  for (let step = 0; step < 50; step += 1) {
    rest = rest.trimStart();
    const prolog = SVG_PROLOG.exec(rest);
    if (!prolog) break;
    rest = rest.slice(prolog[0].length);
  }
  return /^<svg[\s>]/i.test(rest) ? 'image/svg+xml' : null;
}
