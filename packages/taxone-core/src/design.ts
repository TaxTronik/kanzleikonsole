// =============================================================================
// Rechnungsdesign: wie Rechnungen und Angebote aussehen.
//
// Die Nutzerin wählt Aufbau, Akzentfarbe, Logo und zwei eigene Sätze. An den
// Angaben einer Rechnung ändert das Design nichts: Was auf der Rechnung steht,
// bestimmen Beleg und Katalog, das Design nur, wie es aussieht. Die Schrift ist
// fest (eingebettete Noto Sans), weil die PDF jede Schrift mitführen muss.
//
// Ein ausgestellter Beleg behält das Aussehen vom Tag des Ausstellens: Seine
// PDF wird nie neu erzeugt, und das gewählte Design steht als Kopie am Beleg.
//
// Fachregel TX1-DES-001 (docs/fachregeln.md).
// =============================================================================

import type { DocumentKind } from './types';

export type DesignLayout = 'classic' | 'bold' | 'centered';
export type LogoSize = 'small' | 'medium' | 'large';
export type LogoMimeType = 'image/png' | 'image/jpeg';

export interface LogoInfo {
  mimeType: LogoMimeType;
  sha256: string;
  /** Größe des Bildes in Pixeln. */
  width: number;
  height: number;
  /** Größe der Datei in Bytes. */
  size: number;
}

/** Logo mit Inhalt, unverändert wie hochgeladen. */
export interface LogoFile {
  mimeType: LogoMimeType;
  bytes: Uint8Array;
  sha256: string;
}

export interface InvoiceDesign {
  layout: DesignLayout;
  /** Akzentfarbe als „#rrggbb". */
  accent: string;
  logoSize: LogoSize;
  /** Angaben zum hinterlegten Logo; die Datei liegt getrennt im Speicher. */
  logo?: LogoInfo;
  /** Eigener Satz über den Positionen der Rechnung; leer heißt Standard. */
  invoiceIntro?: string;
  /** Eigener Satz über den Positionen des Angebots; leer heißt Standard. */
  offerIntro?: string;
  /** Gruß unter Rechnung und Angebot. */
  closing?: string;
}

export const DEFAULT_ACCENT = '#2563eb';

export const DEFAULT_DESIGN: InvoiceDesign = {
  layout: 'classic',
  accent: DEFAULT_ACCENT,
  logoSize: 'medium',
};

export const LAYOUTS: ReadonlyArray<{ value: DesignLayout; label: string; text: string }> = [
  { value: 'classic', label: 'Klassisch', text: 'Name links, Anschrift rechts, feine Linie.' },
  {
    value: 'bold',
    label: 'Kräftig',
    text: 'Farbiger Balken oben, Tabelle und Titel in Ihrer Farbe.',
  },
  { value: 'centered', label: 'Mittig', text: 'Logo und Name in der Mitte.' },
];

/** Farben zum Antippen; jede andere Farbe lässt sich frei wählen. */
export const ACCENT_PRESETS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '#2563eb', label: 'Blau' },
  { value: '#0f766e', label: 'Petrol' },
  { value: '#15803d', label: 'Grün' },
  { value: '#a16207', label: 'Ocker' },
  { value: '#b45309', label: 'Rostbraun' },
  { value: '#be123c', label: 'Rot' },
  { value: '#7e22ce', label: 'Violett' },
  { value: '#1c1917', label: 'Schwarz' },
];

/**
 * Überschrift eines Belegs, auf dem Blatt, in den Angaben der PDF und in der
 * Vorschau. Überall heißt es „Stornobeleg“, wie in Fachregeln, Mail und Monatspaket.
 */
export const DOCUMENT_TITLE: Readonly<Record<DocumentKind, string>> = {
  invoice: 'Rechnung',
  offer: 'Angebot',
  cancellation: 'Stornobeleg',
};

export const DEFAULT_INTRO = {
  invoice: 'Vielen Dank für Ihren Auftrag. Ich berechne Ihnen folgende Leistungen:',
  offer: 'Vielen Dank für Ihre Anfrage. Gern biete ich Ihnen Folgendes an:',
} as const;

export const DEFAULT_OFFER_CLOSING = 'Ich freue mich auf Ihre Rückmeldung.';

/** Höhe des Logos auf dem Papier in Punkt (1 pt = 1/72 Zoll). */
export const LOGO_HEIGHT_PT: Record<LogoSize, number> = { small: 30, medium: 44, large: 62 };
/** Breiter wird ein Logo nicht, auch wenn es sehr flach ist. */
export const LOGO_MAX_WIDTH_PT = 230;
export const MAX_LOGO_BYTES = 400 * 1024;
/** Größte Kantenlänge in Pixeln; mehr braucht kein Briefkopf. */
export const MAX_LOGO_PIXELS = 4000;

const HEX = /^#[0-9a-f]{6}$/i;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value);
}

/** „#rrggbb" in Anteile von 0 bis 1; ungültige Werte ergeben die Standardfarbe. */
export function hexToRgb(hex: string): [number, number, number] {
  const value = isHexColor(hex) ? hex : DEFAULT_ACCENT;
  return [1, 3, 5].map((start) => parseInt(value.slice(start, start + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
}

/** Relative Helligkeit nach WCAG (0 = schwarz, 1 = weiß). */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Dunkle Schrift auf Papier und auf hellen Farben (dieselbe wie in der PDF). */
export const INK_HEX = '#1c1917';

/** Kontrast zweier Farben nach WCAG (1 bis 21). */
function contrastRatio(one: string, other: string): number {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a) as [
    number,
    number,
  ];
  return (light + 0.05) / (dark + 0.05);
}

/**
 * Ob weiße Schrift auf der Farbe lesbar ist: wenn sie dort mindestens so viel
 * Kontrast hat wie die dunkle Schrift. So bleibt es bei jeder Farbe bei mehr als
 * 4:1; sonst gehört dunkle Schrift darauf.
 */
export function whiteTextOn(hex: string): boolean {
  return contrastRatio('#ffffff', hex) >= contrastRatio(INK_HEX, hex);
}

/** Ob die Farbe als Schrift auf weißem Papier lesbar ist; sonst bleibt Schrift dunkel. */
export function readableOnPaper(hex: string): boolean {
  return 1.05 / (luminance(hex) + 0.05) >= 3;
}

/** Bildart am Inhalt; `null` für alles außer PNG und JPEG. */
export function sniffLogo(bytes: Uint8Array): LogoMimeType | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((byte, index) => bytes[index] === byte)) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

/** Stelle des ersten SOF-Abschnitts (Start of Frame) eines JPEG; -1, wenn er nicht lesbar ist. */
function jpegFrame(bytes: Uint8Array, view: DataView): number {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return -1;
    const marker = bytes[offset + 1]!;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return offset;
    }
    offset += 2 + view.getUint16(offset + 2);
  }
  return -1;
}

/** Breite und Höhe eines PNG- oder JPEG-Bildes aus seinem Kopf; `null`, wenn er nicht lesbar ist. */
export function imageSize(
  bytes: Uint8Array,
  mimeType: LogoMimeType,
): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mimeType === 'image/png') {
    if (bytes.length < 24) return null;
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  // JPEG: die Maße stehen im ersten SOF-Abschnitt.
  const frame = jpegFrame(bytes, view);
  return frame < 0 ? null : { height: view.getUint16(frame + 5), width: view.getUint16(frame + 7) };
}

/**
 * Farbkanäle und Bittiefe eines JPEG aus seinem Kopf; `null`, wenn er nicht
 * lesbar ist. 1 Kanal ist Graustufen, 3 sind RGB, 4 sind CMYK (für den Druck).
 */
export function jpegColor(bytes: Uint8Array): { channels: number; bits: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const frame = jpegFrame(bytes, view);
  return frame < 0 ? null : { bits: bytes[frame + 4]!, channels: bytes[frame + 9]! };
}

/**
 * Ob sich ein JPEG in die PDF/A-Rechnung einbetten lässt: Graustufen oder RGB
 * mit 8 Bit. Das Ausgabeprofil der PDF ist sRGB (TX1-ERE-003); ein CMYK-Bild
 * passt nicht dazu, und umgewandelt wird das Logo nicht (TX1-DES-001).
 */
export function jpegFitsPdf(color: { channels: number; bits: number }): boolean {
  return (color.channels === 1 || color.channels === 3) && color.bits === 8;
}

/** Einleitungssatz eines Belegs nach Design; der Stornobeleg hat einen festen Wortlaut. */
export function introOf(kind: 'invoice' | 'offer', design?: InvoiceDesign | null): string {
  const own = kind === 'offer' ? design?.offerIntro : design?.invoiceIntro;
  return own?.trim() || DEFAULT_INTRO[kind];
}
