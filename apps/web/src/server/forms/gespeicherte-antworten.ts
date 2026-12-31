import { z } from 'zod';
import { isUuid } from '@/lib/uuid';

const Antwort = z
  .union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(z.string()),
    z.object({ documentId: z.string().refine(isUuid), fileName: z.string().catch('Datei') }),
  ])
  .catch('Angabe nicht lesbar');
const Antworten = z.record(z.string(), Antwort).catch({});

export type GespeicherteAntwort = z.infer<typeof Antwort>;

/**
 * Antworten eines Formulars zur Anzeige. Das Portal schreibt sie; eine Antwort in fremder
 * Form erscheint als nicht lesbar, die übrigen bleiben stehen.
 */
export function gespeicherteAntworten(
  gespeichert: unknown,
): Record<string, GespeicherteAntwort | undefined> {
  return Antworten.parse(gespeichert);
}
