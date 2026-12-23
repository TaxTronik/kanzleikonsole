'use server';

// =============================================================================
// Aktionen der Arbeitsliste /staff/fibu: Belege, die fibu nicht übernommen hat
// (FP-A9-10), und Hinweise zu Kontoauszügen (FP-A7-17; Fachkatalog:
// FIBU-NACHWEIS-001, FIBU-AKTEUR-001, ungeprüfte Entwürfe). Alle vermerken nur etwas
// an der Bindung in der Konsole; fibu ruft
// allein der Worker (jobs/fibu-belege-nachreichen.ts). Zugriff wie auf der Seite:
// Modul `fibu`, Zugriff auf den Mandanten und ein Recht der Finanzbuchführung.
// =============================================================================

import { z } from 'zod';
import type { TxClient } from '@taxtronik/db';
import { ActionError } from '@/server/actions/action-error';
import { parseFormData, type StaffCtx } from '@/server/actions/staff-action';
import type { ActionResult } from '@/server/actions/types';
import { fibuKanzleiAktion } from '@/server/fibu/aktion';
import {
  ablehnungErledigenTx,
  auszugshinweisErledigenTx,
  uebergabeAnfordernTx,
  type BelegBezug,
} from '@/server/fibu/uebergabe';
import { FIBU_KEIN_RECHT } from '@/server/fibu/zustand';

const BelegSchema = z.object({ bindungId: z.uuid() });

function anBeleg(
  mandantId: string,
  formData: FormData,
  vermerke: (tx: TxClient, g: StaffCtx, beleg: BelegBezug) => Promise<void>,
): Promise<ActionResult> {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseFormData(BelegSchema, formData),
    vorbereiten: async (tx, { g, akteur }, { bindungId }) => {
      if ((akteur.rechte ?? []).length === 0) {
        throw new ActionError(FIBU_KEIN_RECHT.RECHT_FEHLT, 'FORBIDDEN');
      }
      await vermerke(tx, g, { tenantId: g.tenantId, mandantId, bindungId });
    },
    // Kein Aufruf des Dienstes; der Helfer revalidiert danach die Arbeitsliste.
    aufruf: async () => undefined,
  });
}

/** Beleg beim nächsten Lauf des Workers noch einmal übergeben. */
export async function belegErneutUebergebenAction(
  mandantId: string,
  _vorher: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return anBeleg(mandantId, formData, uebergabeAnfordernTx);
}

/** Abgelehnten Beleg als erledigt vermerken. */
export async function belegErledigenAction(
  mandantId: string,
  _vorher: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return anBeleg(mandantId, formData, (tx, g, beleg) =>
    ablehnungErledigenTx(tx, g, { ...beleg, personId: g.staffId }),
  );
}

/** Hinweis von fibu zu einem Kontoauszug als erledigt vermerken. */
export async function auszugshinweisErledigenAction(
  mandantId: string,
  _vorher: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return anBeleg(mandantId, formData, (tx, g, beleg) =>
    auszugshinweisErledigenTx(tx, g, { ...beleg, personId: g.staffId }),
  );
}
