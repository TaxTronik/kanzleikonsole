import type { FeststellungDetailSchema } from '@taxtronik/tcms-contract';
import type { z } from 'zod';

type Feststellung = z.output<typeof FeststellungDetailSchema>;

/** Angaben, die der Dialog „Würdigung bearbeiten“ auf einmal ersetzt. */
export function wuerdigungStand(f: Feststellung) {
  return f.maskiert
    ? { maskiert: true }
    : { schwere: f.schwere, auswirkung: f.auswirkung, ursache: f.ursache };
}
