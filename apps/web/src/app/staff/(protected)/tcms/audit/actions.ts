'use server';

// =============================================================================
// Prüfung der Audit-Hashkette des Tenants (TCMS Stufe 3, Bereich D; aus der
// Demo server/actions/admin.ts). Nur Admins und Partner: Gate `nurAdmin` der
// kanzleikonsole UND Recht im Tax-CMS (kannVerwalten; 403 → fester Text
// VERWALTUNG). Die Kette prüft ausschließlich der Dienst (seitenweise mit
// Zeitbudget, `weiterAb`); die kanzleikonsole rechnet keinen Hash nach. Reicht
// das Gesamtbudget nicht, trägt das Ergebnis die erreichte Stelle, und der
// nächste Start mit `absicht=fortsetzen` prüft ab dort weiter. Den Grund eines
// Bruchs zeigt sie nur als festen Text (server/tcms/audit.ts), nie den Text des
// Dienstes (RT3).
// =============================================================================

import { ENDPUNKTE } from '@taxtronik/tcms-contract';
import { z } from 'zod';
import type { ActionFailure } from '@/server/actions/action-runner';
import type { ActionResult } from '@/server/actions/types';
import { tcmsKanzleiAktion } from '@/server/tcms/aktion';
import {
  AUDIT_AUFRUF_ZEITLIMIT_MS,
  AUDIT_PRUEFUNG_BUDGET_MS,
  auditBruchText,
  auditFortsetzungAus,
  type AuditFortsetzung,
} from '@/server/tcms/audit';
import { parseFormData } from '@/server/actions/form-data';

type Ergebnis = ActionResult & {
  meldung?: string;
  warnung?: string;
  /** Erreichte Stelle, solange die Prüfung nicht abgeschlossen ist. */
  fortsetzung?: AuditFortsetzung;
};
/** Rückgabe des Dienstaufrufs: Fehlerergebnis oder Meldung (Nutzlast). */
type Lauf = ActionFailure | { meldung?: string; warnung?: string };

/** Höchstzahl Fortsetzungen einer abgebrochenen Prüfung (je Aufruf ein Zeitbudget im Dienst). */
const MAX_FORTSETZUNGEN = 50;

const Fortsetzen = z.object({ absicht: z.literal('fortsetzen') });

const anzahl = (n: number) => n.toLocaleString('de-DE');

export async function auditPruefenAction(
  vorher: Ergebnis | null,
  formData: FormData,
): Promise<Ergebnis> {
  // Zuletzt erreichte Stelle; null: noch nichts geprüft oder Prüfung abgeschlossen.
  let stand = parseFormData(Fortsetzen, formData).ok ? auditFortsetzungAus(vorher) : null;
  const ergebnis = await tcmsKanzleiAktion({
    mandantId: null,
    nurAdmin: true,
    keinRecht: 'VERWALTUNG',
    aufruf: async (dienst): Promise<Lauf> => {
      let geprueft = stand?.geprueft ?? 0;
      const beginn = Date.now();
      for (let i = 0; i < MAX_FORTSETZUNGEN; i++) {
        if (i > 0 && Date.now() - beginn + AUDIT_AUFRUF_ZEITLIMIT_MS > AUDIT_PRUEFUNG_BUDGET_MS)
          break;
        const { daten: r } = await dienst.rufe(ENDPUNKTE.auditPruefen, {
          body: stand === null ? {} : { ab: stand.ab },
        });
        geprueft += r.geprueft;
        stand = r.weiterAb === null ? null : { ab: r.weiterAb, geprueft };
        if (r.status === 'INTAKT') {
          return {
            meldung: `Hashkette intakt: ${anzahl(geprueft)} Einträge geprüft, jeder Eintrag bindet seinen Vorgänger.`,
          };
        }
        if (r.status === 'GEBROCHEN') {
          return {
            warnung: `Hashkette gebrochen bei Eintrag #${r.bruchBei ?? '?'}: ${auditBruchText(
              r.grund,
            )} Einträge davor sind konsistent. Bitte den Betrieb informieren.`,
          };
        }
        if (stand === null) break;
      }
      return {
        warnung: `Prüfung nach ${anzahl(geprueft)} Einträgen nicht abgeschlossen. ${
          stand === null
            ? 'Bitte erneut starten.'
            : '„Prüfung fortsetzen“ beginnt an dieser Stelle.'
        }`,
      };
    },
  });
  // Auch nach einer Störung: Was geprüft ist, muss nicht noch einmal laufen.
  return stand === null ? ergebnis : { ...ergebnis, fortsetzung: stand };
}
