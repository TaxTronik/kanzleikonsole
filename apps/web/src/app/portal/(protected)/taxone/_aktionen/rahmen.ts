import 'server-only';

// =============================================================================
// Gemeinsamer Rahmen der taxone-Aktionen im Portal (F6, ADR 0016).
// Fachkatalog: FIBU-PORTAL-001
//
// Jede Aktion der Mandantin (Vertrag `TaxoneActions` aus @taxone/ui) läuft über
// `taxone(spec)` → fibuPortalAktion (server/fibu/aktion.ts): Gate mit Modul
// `fibu`, Akteur aus der Portal-Sitzung (Mandant nur aus der Sitzung, nie aus
// der Eingabe), Dienstaufruf außerhalb der Transaktion, feste Texte bei
// Fehlern, Revalidierung von /portal/taxone. Dazu wie im Quellstand
// (76ca3380, actions.ts `taxoneAction`):
//   - das Schreiblimit des Portals (checkPortalWriteLimit) vor dem Aufruf;
//   - die Meldung einer fachlichen Ablehnung des Kerns (TAXONE_ABGELEHNT,
//     Entscheidung F6 in server/fibu/taxone/aktion.ts).
// Ergebnisform wie @taxone/ui sie erwartet: `{ ok: true, data }` bzw.
// `{ ok: false, error }`.
//
// Erstes Argument jeder Aktion ist der angezeigte Mandant (`shownClientId`,
// lib/shown-client.ts): Die Sitzung gilt für alle Tabs und kann seit dem Öffnen
// der Seite das Profil gewechselt haben. Der Wert wird nur mit der Sitzung
// verglichen; weicht er ab oder fehlt er, endet die Aktion am Gate. Die
// Ansichten ergänzen ihn über `TaxoneAnsicht` (../_components/ansicht.tsx).
//
// `taxoneAbsage(shownClientId, text)`: Was die Mandantin im Portal nicht tut
// (Sache der Betreuung) oder was die Konsole nicht anbietet (Versand, Postfachabruf,
// Bankabruf, Entfernungen); angemeldet sein muss sie trotzdem.
// =============================================================================

import type { z } from 'zod';
import type {
  ActionFailure,
  ActionParseResult,
  ActionRunResult,
} from '@/server/actions/action-runner';
import { parseActionInput } from '@/server/actions/form-data';
import { portalAction } from '@/server/actions/portal-action';
import { fibuPortalAktion, type FibuDienst } from '@/server/fibu/aktion';
import { taxoneAbgelehnt, taxoneFehlschlag, TAXONE_TEXTE } from '@/server/fibu/taxone/aktion';
import { checkPortalWriteLimit } from '@/server/rate-limit';

export interface TaxonePortalSpec<TData, TRun> {
  /** Angezeigter Mandant (Kopf); nur zum Vergleich mit der Sitzung. */
  shownClientId: string;
  parse?: () => ActionParseResult<TData>;
  aufruf: (dienst: FibuDienst, daten: TData) => Promise<TRun>;
}

/** Schreibende taxone-Aktion der Mandantin (Ablauf im Kopf). */
export function taxone<TData = undefined, TRun extends ActionRunResult = void>(
  spec: TaxonePortalSpec<TData, TRun>,
) {
  return fibuPortalAktion<TData, string, TRun | ActionFailure>({
    shownClientId: spec.shownClientId,
    ...(spec.parse ? { parse: spec.parse } : {}),
    vorbereiten: async (_tx, k) => k.g.contactId,
    aufruf: async (dienst, daten, kontaktId) => {
      if (!(await checkPortalWriteLimit(kontaktId)).ok) {
        return taxoneFehlschlag(TAXONE_TEXTE.gedrosselt, 'RATE_LIMITED');
      }
      try {
        return await spec.aufruf(dienst, daten);
      } catch (fehler) {
        const abgelehnt = taxoneAbgelehnt(fehler);
        if (abgelehnt) return abgelehnt;
        throw fehler;
      }
    },
  });
}

/** Absage mit festem Text, hinter dem Gate (Sitzung, Modul `fibu`). */
export function taxoneAbsage(shownClientId: string, text: string) {
  return portalAction<ActionFailure>({
    guard: { module: 'fibu', shownClientId: shownClientId ?? null },
    run: async () => taxoneFehlschlag(text),
  });
}

/** Eingabeprüfung mit einem Schema des Vertrags (Feldfehler wie parseActionInput). */
export function eingabe<S extends z.ZodType>(
  schema: S,
  wert: unknown,
): ActionParseResult<z.output<S>> {
  return parseActionInput(schema, wert);
}
