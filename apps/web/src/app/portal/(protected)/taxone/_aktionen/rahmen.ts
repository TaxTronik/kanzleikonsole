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
// Der Monatslauf ruft seine Aktionen in Blöcken auf und hat dafür ein eigenes
// Limit (checkPortalRunLimit); Antworten auf Fragen zu Kontoauszug und Stapel
// ebenso (checkPortalAnswerLimit, ./eingang.ts).
//
// `taxoneSuche(…)`: Suche und weitere Ausschnitte einer Liste (TX1-LST-001). Der
// Suchtext geht als Argument der Aktion, damit kein Name in der Adresse und im
// Verlauf des Browsers steht. Geändert wird nichts: Leselimit statt Schreiblimit,
// kein Neuladen der Seite.
//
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
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import type { TxClient } from '@taxtronik/db';
import { parseActionInput } from '@/server/actions/form-data';
import { portalAction } from '@/server/actions/portal-action';
import { fibuPortalAktion } from '@/server/fibu/portal-aktion';
import type { FibuDienst } from '@/server/fibu/aktion';
import { taxoneAbgelehnt, taxoneFehlschlag, TAXONE_TEXTE } from '@/server/fibu/taxone/aktion';
import type { Mandantin } from '@/server/fibu/taxone/rueckfragen';
import { alsSicht, type TaxoneSichten } from '@/server/fibu/taxone/sichten';
import type { PortalInboxActor } from '@/server/inbox/portal-mutations';
import {
  checkPortalReadLimit,
  checkPortalWriteLimit,
  type RateLimitResult,
} from '@/server/rate-limit';

type Limit = (kontaktId: string) => Promise<RateLimitResult>;

export interface TaxonePortalSpec<TData, TRun> {
  /** Angezeigter Mandant (Kopf); nur zum Vergleich mit der Sitzung. */
  shownClientId: string;
  parse?: () => ActionParseResult<TData>;
  /** Prüfung der Konsole vor dem Aufruf, in der Tenant-Transaktion der Person. */
  vorpruefen?: (tx: TxClient, actor: PortalInboxActor) => Promise<void>;
  aufruf: (dienst: FibuDienst, daten: TData, person: Mandantin) => Promise<TRun>;
  /** Vorgabe: das Schreiblimit des Portals. */
  limit?: Limit;
  /** Ändert nichts (`taxoneSuche`). */
  nurLesen?: boolean;
}

/** taxone-Aktion der Mandantin (Ablauf im Kopf). */
export function taxone<TData = undefined, TRun extends ActionRunResult = void>(
  spec: TaxonePortalSpec<TData, TRun>,
) {
  const { limit = checkPortalWriteLimit } = spec;
  return fibuPortalAktion<TData, Mandantin, TRun | ActionFailure>({
    shownClientId: spec.shownClientId,
    nurLesen: spec.nurLesen === true,
    ...(spec.parse ? { parse: spec.parse } : {}),
    vorbereiten: async (tx, k) => {
      const actor = { tenantId: k.g.tenantId, clientId: k.mandantId, contactId: k.g.contactId };
      await spec.vorpruefen?.(tx, actor);
      return { ctx: k.g.ctx, actor };
    },
    aufruf: async (dienst, daten, person) => {
      if (!(await limit(person.actor.contactId)).ok) {
        return taxoneFehlschlag(TAXONE_TEXTE.gedrosselt, 'RATE_LIMITED');
      }
      try {
        return await spec.aufruf(dienst, daten, person);
      } catch (fehler) {
        const abgelehnt = taxoneAbgelehnt(fehler);
        if (abgelehnt) return abgelehnt;
        throw fehler;
      }
    },
  });
}

/** Lese-Endpunkte, die eine Ansicht während der Bedienung fragt. */
type SuchSicht =
  | 'portalKundenLesen'
  | 'portalEditorKundenLesen'
  | 'portalTagesfrageKundenLesen'
  | 'portalEingangssucheLesen';

/**
 * Angaben der Oberfläche als Query des Endpunkts: Zahlen als Text, Fehlendes weg.
 * Alles andere bleibt, wie es kam; geprüft wird es gegen das Schema des Vertrags.
 */
function suchQuery(sicht: SuchSicht, angaben: Readonly<Record<string, unknown>>) {
  const query = Object.fromEntries(
    Object.entries(angaben)
      .filter(([, wert]) => wert !== undefined && wert !== null)
      .map(([name, wert]) => [name, typeof wert === 'number' ? String(wert) : wert]),
  );
  const geprueft = eingabe(ENDPUNKTE[sicht].querySchema, query);
  return geprueft.ok ? { ok: true as const, data: query as Record<string, string> } : geprueft;
}

/** Suche oder weiterer Ausschnitt einer Liste (Kopf). */
export function taxoneSuche<N extends SuchSicht>(
  shownClientId: string,
  sicht: N,
  angaben: Readonly<Record<string, unknown>>,
) {
  return taxone<Record<string, string>, { data: TaxoneSichten[N] }>({
    shownClientId,
    nurLesen: true,
    limit: checkPortalReadLimit,
    parse: () => suchQuery(sicht, angaben),
    aufruf: async (dienst, query) => {
      const endpunkt: (typeof ENDPUNKTE)[SuchSicht] = ENDPUNKTE[sicht];
      const { daten } = await dienst.rufe(endpunkt, { query });
      return { data: alsSicht(sicht, daten) };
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
