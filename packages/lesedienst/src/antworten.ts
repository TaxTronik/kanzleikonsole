// Prüfung der Antworten im Client; der Leser nutzt daraus nur Typen.

import { z } from 'zod';
import { MAX_ANHAENGE, MAX_MAILTEXT, MAX_ZEILE, MAX_ZEILEN, type Auftrag } from './protokoll';

const Zelle = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.strictObject({ datum: z.iso.datetime() }),
]);

/** Antwortkopf je Auftrag. */
export const ERGEBNISSE = {
  tabelle: z.strictObject({
    /** `null`: Die Mappe hat kein Blatt. `nr` zählt die Zeilen des Blatts ab 0. */
    zeilen: z
      .array(z.strictObject({ nr: z.number().int().nonnegative(), zellen: z.array(Zelle) }))
      .max(MAX_ZEILEN)
      .nullable(),
  }),
  'pdf-text': z.strictObject({}),
  'docx-html': z.strictObject({}),
  'pdf-seiten': z.strictObject({ seiten: z.number().int().nonnegative() }),
  'pdf-pruefung': z.strictObject({ seiten: z.number().int().positive() }),
  beleg: z.strictObject({}),
  nachricht: z.strictObject({
    absender: z.string().max(MAX_ZEILE),
    empfaenger: z.string().max(MAX_ZEILE),
    text: z.string().max(MAX_MAILTEXT),
    /** Falsch, wenn Text fehlt: gekürzt oder ein HTML-Teil nicht umwandelbar. */
    vollstaendig: z.boolean(),
    /** Namen zu den Teilen; `null`: mehr als MAX_ANHAENGE, dann ohne Teile. */
    anhaenge: z.array(z.string().max(MAX_ZEILE)).max(MAX_ANHAENGE).nullable(),
  }),
} satisfies Record<Auftrag, z.ZodObject>;

export type Ergebnis<A extends Auftrag> = z.infer<(typeof ERGEBNISSE)[A]>;

/** Statt eines Ergebnisses: warum die Datei nicht gelesen wurde. */
const Ablehnung = z.strictObject({
  grund: z.enum(['unlesbar', 'zu-umfangreich', 'ausgelastet', 'gestoert']),
  detail: z.string().max(300).optional(),
});
export type Ablehnung = z.infer<typeof Ablehnung>;

/** Das Ergebnis prüft der Client danach gegen `ERGEBNISSE`. */
export const Antwortkopf = z.union([
  z.strictObject({ ergebnis: z.unknown() }),
  z.strictObject({ ablehnung: Ablehnung }),
]);
