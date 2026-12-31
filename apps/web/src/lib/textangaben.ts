import { z } from 'zod';

const Textangaben = z.record(z.string(), z.string().catch('')).catch({});

/**
 * Gespeicherte Textangaben je Feld (Personalfragebogen, Bewirtung, Reisekosten,
 * Verfahrensdokumentation). Das Portal schreibt sie; was kein Text ist, gilt als leer.
 */
export function textangaben(gespeichert: unknown): Record<string, string> {
  return Textangaben.parse(gespeichert);
}
