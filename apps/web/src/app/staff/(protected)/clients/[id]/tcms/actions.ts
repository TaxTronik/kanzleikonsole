'use server';

// =============================================================================
// Aktionen des Tax-CMS-Cockpits (TCMS Stufe 3).
//
// Wirksamkeitszeitraum fortsetzen: vom gesehenen Ende (`bisher`) aus; Recht,
// Höchstdauer und Neuplanung prüft bzw. übernimmt der Dienst.
//
// Mandant im Tax-CMS anlegen
// bzw. Stammdaten abgleichen (`PUT /v1/mandanten/:mandantId`): Name,
// Rechtsform und DATEV-Nr. kommen aus der kanzleikonsole (server/tcms/mandant.ts),
// nicht aus dem Formular. Wer anlegen darf (Admin/Partner, zuständige
// Berufsträgerin, Hauptbearbeitung), entscheidet der Dienst; die Oberfläche
// zeigt die Aktion und bildet die Antwort ab.
// =============================================================================

import { z } from 'zod';
import { ENDPUNKTE, WirksamkeitszeitraumFortsetzenBodySchema } from '@taxtronik/tcms-contract';
import type { TcmsAktionsErgebnis } from '@/components/tcms/ergebnis';
import { isoDatumText } from '@/components/tcms/format';
import { parseFormData, validationFailure } from '@/server/actions/form-data';
import type { ActionResult } from '@/server/actions/types';
import { tcmsKanzleiAktion } from '@/server/tcms/aktion';
import { gesehenFehlt } from '@/server/tcms/gesehen';
import { mandantAnkerTx } from '@/server/tcms/mandant';

export type MandantAnkerErgebnis = ActionResult & { angelegt?: boolean; geaendert?: boolean };

export async function mandantImTcmsAnlegenAction(
  mandantId: string,
  _vorher: MandantAnkerErgebnis | null,
  _formData: FormData,
): Promise<MandantAnkerErgebnis> {
  return tcmsKanzleiAktion({
    mandantId,
    keinRecht: 'BEARBEITEN',
    vorbereiten: (tx, k) => mandantAnkerTx(tx, k.g.tenantId, mandantId),
    aufruf: async (dienst, _daten, anker) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.mandantAnkerSetzen, { body: anker });
      return { angelegt: daten.angelegt, geaendert: daten.geaendert };
    },
  });
}

const { bisher: BisherSchema, wirksamBis: WirksamBisSchema } =
  WirksamkeitszeitraumFortsetzenBodySchema.shape;
const GesehenesEnde = z.object({ bisher: BisherSchema });
const NeuesEnde = z.object({ wirksamBis: WirksamBisSchema });

export async function wirksamkeitszeitraumFortsetzenAction(
  mandantId: string,
  _vorher: TcmsAktionsErgebnis | null,
  formData: FormData,
): Promise<TcmsAktionsErgebnis> {
  return tcmsKanzleiAktion({
    mandantId,
    keinRecht: 'BEARBEITEN',
    felder: { wirksamBis: 'wirksamBis' },
    parse: () => {
      const gesehen = parseFormData(GesehenesEnde, formData);
      if (!gesehen.ok) return gesehenFehlt();
      const neu = parseFormData(NeuesEnde, formData);
      if (!neu.ok) return neu;
      const { bisher } = gesehen.data;
      if (neu.data.wirksamBis <= bisher) {
        return validationFailure([
          {
            path: ['wirksamBis'],
            message: `Das neue Ende liegt nach dem bisherigen (${isoDatumText(bisher)}).`,
          },
        ]);
      }
      return { ok: true, data: { bisher, wirksamBis: neu.data.wirksamBis } };
    },
    aufruf: async (dienst, body) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.wirksamkeitszeitraumFortsetzen, { body });
      const geplant = daten.neuplanungen.reduce((n, x) => n + x.angelegt.length, 0);
      return {
        meldung: `Wirksamkeitszeitraum bis ${isoDatumText(daten.wirksamBis)} fortgesetzt. ${
          geplant === 1 ? '1 Durchführung' : `${geplant} Durchführungen`
        } geplant.`,
      };
    },
  });
}
