// Text einer hochgeladenen CSV-Datei in UTF-8 oder Windows-1252
// (text-dekodieren.ts). UTF-16 trägt neben jedem ASCII-Zeichen ein NUL; solche
// Zeichen nimmt auch PostgreSQL nicht an.

import { dekodiereText } from './text-dekodieren';

const CSV_MIT_NUL =
  'Die Datei enthält NUL-Zeichen und ist vermutlich in UTF-16 gespeichert. ' +
  'Bitte als CSV in UTF-8 oder Windows-1252 (ANSI) speichern und erneut hochladen.';

/** Als Argument der Server-Action belegt ein Zeichen bis zu zwei Bytes (FORMULARGRENZEN.zeichen). */
const MAX_CSV_ZEICHEN = 1_000_000;

export type CsvText = { ok: true; text: string } | { ok: false; error: string };

/** Prüft bereits gelesenen CSV-Text; auch für die Server-Action. */
export function pruefeCsvText(text: string): CsvText {
  if (!text.trim()) return { ok: false, error: 'Die Datei ist leer.' };
  if (text.length > MAX_CSV_ZEICHEN) {
    return { ok: false, error: 'Die Datei ist zu groß (höchstens 1 Mio. Zeichen).' };
  }
  return text.includes('\0') ? { ok: false, error: CSV_MIT_NUL } : { ok: true, text };
}

/** Liest eine ausgewählte Datei im Browser. */
export async function leseCsvDatei(file: Blob): Promise<CsvText> {
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    // Datei inzwischen verschoben, geändert oder gesperrt.
    return { ok: false, error: 'Die Datei ist nicht lesbar. Bitte erneut auswählen.' };
  }
  return pruefeCsvText(dekodiereText(bytes));
}
