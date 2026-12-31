import type { Gelesen } from './ergebnis';

const { extractText, getDocumentProxy } = await import('unpdf');

export async function liesPdfText(bytes: Uint8Array): Promise<Gelesen<Record<string, never>>> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  return { kopf: {}, teile: [Buffer.from(text, 'utf8')] };
}
