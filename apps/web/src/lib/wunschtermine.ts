import { z } from 'zod';

const ORTSZEIT = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

/**
 * Wunschtermine einer Terminanfrage in Berliner Ortszeit. Dieselbe Form verlangt
 * `appointment_request_proposed_slots_form` in der Datenbank.
 */
export const WunschtermineSchema = z
  .array(z.object({ startsAt: ORTSZEIT, endsAt: ORTSZEIT }))
  .min(1)
  .max(3);

export type Wunschtermin = z.infer<typeof WunschtermineSchema>[number];

/** Gespeicherte Wunschtermine; aus fremder Form entsteht keiner. */
export function wunschtermine(gespeichert: unknown): Wunschtermin[] {
  const gelesen = WunschtermineSchema.safeParse(gespeichert);
  return gelesen.success ? gelesen.data : [];
}
