import type { Gelesen } from './ergebnis';

// Parser erst mit dem Auftrag laden: Statische Importe zöge das Bundle für jede Datei an.
const { default: mammoth } = await import('mammoth');

/** HTML statt reinem Text: Absätze, Listen und Tabellen bleiben erkennbar, Bilder ohne Inhalt. */
export async function liesDocxHtml(bytes: Buffer): Promise<Gelesen<Record<string, never>>> {
  const { value } = await mammoth.convertToHtml(
    { buffer: bytes },
    { convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })) },
  );
  return { kopf: {}, teile: [Buffer.from(value, 'utf8')] };
}
