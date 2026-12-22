'use server';

// =============================================================================
// Kontakte & Tax-CMS-Rollen (TCMS Stufe 3): Rollen eines Mandantenkontakts im
// TCMS setzen (`PUT /v1/mandanten/:mandantId/kontakte`). Nur Kontakte DIESES
// Mandanten (server/tcms/personen.ts); Rollen zuweisen nur aktiven Kontakten,
// Rollen entfernen (leere Auswahl) auch bei inaktiven. Wer Rollen pflegen
// darf, entscheidet der Dienst (kannBearbeiten). Der Aufruf ersetzt alle Rollen
// samt Funktion und kennt keinen gesehenen Stand; den Vergleich mit dem Stand des
// Formulars macht deshalb die Aktion.
// =============================================================================

import { ENDPUNKTE, KontaktRollenBodySchema } from '@taxtronik/tcms-contract';
import { MANDANT_ROLLEN, type MandantRolle } from '@taxtronik/tcms-domain';
import { z } from 'zod';
import type { TcmsAktionsErgebnis } from '@/components/tcms/ergebnis';
import { formOptional, parseFormData } from '@/server/actions/form-data';
import { assertFormRevision, formRevision } from '@/server/actions/form-revision';
import { tcmsKanzleiAktion } from '@/server/tcms/aktion';
import { kontaktRollenStand } from '@/server/tcms/kontakt-rollen';
import { mandantKontakteTx } from '@/server/tcms/personen';

/** Typwächter für Formularwerte (Fehler am Feld `rollen`, nicht an einem Index). */
function istMandantRolle(wert: string): wert is MandantRolle {
  return (MANDANT_ROLLEN as readonly string[]).includes(wert);
}

const RollenFormular = z.object({
  kontaktId: z.uuid(),
  // Fehler am Feld selbst (nicht `rollen.0`), damit das Formular sie zeigt.
  rollen: z
    .array(z.string())
    .max(MANDANT_ROLLEN.length)
    .default([])
    .refine((werte) => werte.every(istMandantRolle), 'Bitte nur angebotene Rollen wählen.')
    .transform((werte) => werte.filter(istMandantRolle)),
  // Wie der Vertrag (einzeilig, Zeichenregel seit TCMS s8): unzulässige
  // Zeichen ergeben einen Feldfehler mit dem Text des Vertrags, keine stille
  // Änderung der Eingabe; leer → keine Funktion.
  funktion: z.preprocess(
    (wert) => (typeof wert === 'string' && wert.trim() === '' ? null : wert),
    KontaktRollenBodySchema.shape.funktion,
  ),
  /** Stand der Rollen, aus dem die Eingaben stammen; ohne Angabe kein Vergleich. */
  expectedRevision: formOptional(z.string().optional()),
});

export async function kontaktRollenSetzenAction(
  mandantId: string,
  _vorher: TcmsAktionsErgebnis | null,
  formData: FormData,
): Promise<TcmsAktionsErgebnis> {
  return tcmsKanzleiAktion({
    mandantId,
    keinRecht: 'BEARBEITEN',
    felder: { rollen: 'rollen', funktion: 'funktion', kontaktId: 'kontaktId' },
    parse: () =>
      parseFormData(RollenFormular, formData, { repeatable: ['rollen'], absentAsNull: true }),
    vorbereiten: async (tx, k, daten) => {
      const [kontakt] = await mandantKontakteTx(
        tx,
        { tenantId: k.g.tenantId, mandantId },
        [daten.kontaktId],
        { feld: 'kontaktId', auchInaktive: daten.rollen.length === 0 },
      );
      return kontakt!.id;
    },
    aufruf: async (dienst, daten, kontaktId) => {
      if (daten.expectedRevision) {
        const { daten: stand } = await dienst.rufe(ENDPUNKTE.kontakteLesen);
        assertFormRevision(
          daten.expectedRevision,
          kontaktRollenStand(stand.kontakte, kontaktId),
          'Die Tax-CMS-Rollen des Kontakts',
        );
      }
      const { daten: neu } = await dienst.rufe(ENDPUNKTE.kontaktRollenSetzen, {
        body: {
          kontaktId,
          rollen: [...new Set(daten.rollen)],
          funktion: daten.rollen.length > 0 ? daten.funktion : null,
        },
      });
      return { revision: formRevision(kontaktRollenStand([neu], kontaktId)) };
    },
  });
}
