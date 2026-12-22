// =============================================================================
// Gesellschafter und Inhaber einer Buchhaltung (FP-A4-03)
// Fachkatalog: FIBU-EUER-001 (ungeprüfter Entwurf)
//
// Jede Zeile auf einem Privatkonto nennt die Person, der sie zuzurechnen ist
// (`shareholderId` in `vorgangBuchen` und `buchungErfassen`); ohne sie weist
// der Dienst die Buchung schon beim Erfassen ab
// (PRIVATKONTO_OHNE_GESELLSCHAFTER). Bei einem Einzelunternehmen steht hier
// genau eine Person, der Inhaber. Welche Konten die Zuordnung brauchen, nennt
// der Buchungskatalog am Konto (`KONTOMERKMAL_GESELLSCHAFTER`).
// =============================================================================

import { z } from 'zod';
import { einzeilig, gespeichert, IsoDatumSchema, UuidSchema } from './gemeinsam';

const GesellschafterFelder = {
  /** Kurzzeichen, je Mandant eindeutig (z. B. `01`). */
  code: einzeilig(1, 40),
  displayName: einzeilig(2, 200),
  /** Erster Tag der Beteiligung bzw. der Inhaberschaft. */
  validFrom: IsoDatumSchema,
};

export const GesellschafterAnlegenBodySchema = z.object(GesellschafterFelder).strict();

/**
 * Berichtigung der Stammdaten, nur solange keine Buchungszeile die Person
 * nennt (sonst 409 STATUS_UNPASSEND). Danach lässt sich nur noch der Austritt
 * eintragen.
 */
export const GesellschafterAendernBodySchema = z.object(GesellschafterFelder).strict();

/** Austritt: letzter Tag der Beteiligung, einmalig und nicht umkehrbar. */
export const GesellschafterAustrittBodySchema = z.object({ validTo: IsoDatumSchema }).strict();

export const GesellschafterSichtSchema = z
  .object({
    id: UuidSchema,
    code: gespeichert(40),
    displayName: gespeichert(200),
    validFrom: IsoDatumSchema,
    validTo: IsoDatumSchema.nullable(),
    /** Eine Buchungszeile nennt die Person; Name, Kurzzeichen und Beginn stehen dann fest. */
    inUse: z.boolean(),
  })
  .strict();

export const GesellschafterListeAntwortSchema = z
  .object({ shareholders: z.array(GesellschafterSichtSchema).max(5000) })
  .strict();
