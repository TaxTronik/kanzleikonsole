import 'server-only';

// =============================================================================
// Nachweise am Tax-CMS anhängen und entfernen, für Kanzlei und Portal
// (Fachkatalog TCMS-NACHWEIS-001).
//
// Dienstaufruf außerhalb jeder Transaktion; Annahme → Nachweis-ID an der
// Verknüpfung; eindeutige Ablehnung → Verknüpfung freigeben; offener Ausgang
// (Zeitlimit, Transport, 5xx, Protokoll) → Verknüpfung bleibt (im Zweifel
// schützen).
// =============================================================================

import type { TenantContext } from '@taxtronik/db';
import { TcmsNichtGefunden } from '@taxtronik/tcms-client';
import {
  ENDPUNKTE,
  type NachweisErgebnis,
  type NachweisVerweisEingabe,
} from '@taxtronik/tcms-contract';
import { log } from '@/server/logger';
import type { TcmsDienst } from '@/server/tcms/aktion';
import { eindeutigAbgelehnt, protokolliereTcmsFehler } from '@/server/tcms/zustand';
import { nachweisVerknuepfungBestaetigen, nachweisVerknuepfungFreigeben } from './verweis';

export interface NachweisVerknuepft {
  verknuepfungId: string;
  verweis: NachweisVerweisEingabe;
}

/**
 * Endpunkte zum Anhängen bzw. Entfernen eines Nachweises: Kanzlei
 * (Durchführung) oder Portal (Kontrollaufgabe, Integration TCMS Stufe 3).
 * Beide haben dieselben Parameter, Körper und Antworten.
 */
type AnhaengenEndpunkt =
  typeof ENDPUNKTE.nachweisAnhaengen | typeof ENDPUNKTE.portalAnlageAnhaengen;
type EntfernenEndpunkt =
  typeof ENDPUNKTE.nachweisEntfernen | typeof ENDPUNKTE.portalAnlageEntfernen;

/**
 * Hängt den Verweis an (Dienst) und führt die Verknüpfung nach: Annahme →
 * Nachweis-ID setzen; eindeutige Ablehnung → freigeben; sonst offen lassen.
 * Wirft den Fehler des Dienstes weiter.
 */
export async function nachweisAnhaengenUndBinden(
  dienst: TcmsDienst,
  ctx: TenantContext,
  durchfuehrungId: string,
  verknuepft: NachweisVerknuepft,
  endpunkt: AnhaengenEndpunkt = ENDPUNKTE.nachweisAnhaengen,
): Promise<NachweisErgebnis> {
  let ergebnis: NachweisErgebnis;
  try {
    ({ daten: ergebnis } = await dienst.rufe(endpunkt, {
      params: { durchfuehrungId },
      body: { verweis: verknuepft.verweis },
    }));
  } catch (fehler) {
    if (eindeutigAbgelehnt(fehler)) {
      await nachweisVerknuepfungFreigeben(
        ctx,
        { verknuepfungId: verknuepft.verknuepfungId },
        'NOT_ATTACHED',
      ).catch((freigabeFehler: unknown) =>
        log.error(
          { component: 'tcms-nachweis', err: (freigabeFehler as Error)?.name ?? 'unbekannt' },
          'tcms-nachweis: Verknüpfung nach Ablehnung nicht freigegeben (Sperre bleibt)',
        ),
      );
    }
    throw fehler;
  }
  const bestaetigt = await nachweisVerknuepfungBestaetigen(
    ctx,
    verknuepft.verknuepfungId,
    ergebnis.nachweis.id,
  ).catch(() => false);
  if (!bestaetigt) {
    // Die Sperre bleibt bestehen (offene Verknüpfung ohne Nachweis-ID).
    log.error(
      { component: 'tcms-nachweis', durchfuehrungId },
      'tcms-nachweis: Nachweis-ID nicht an der Verknüpfung gesetzt',
    );
  }
  return ergebnis;
}

/**
 * true, wenn die aktuelle Durchführung den Nachweis nicht mehr führt. Nur mit
 * lesbarer Antwort des Dienstes; ausgeblendete Nachweise zählen als vorhanden.
 */
async function nachweisNichtMehrGefuehrt(
  dienst: TcmsDienst,
  ziel: { durchfuehrungId: string; nachweisId: string },
  endpunkt: EntfernenEndpunkt,
): Promise<boolean> {
  const lesen =
    endpunkt.name === ENDPUNKTE.portalAnlageEntfernen.name
      ? ENDPUNKTE.portalAufgabeLesen
      : ENDPUNKTE.durchfuehrungLesen;
  try {
    const { daten } = await dienst.rufe(lesen, {
      params: { durchfuehrungId: ziel.durchfuehrungId },
    });
    return (
      daten.nachweiseAusgeblendet === 0 && !daten.nachweise.some((n) => n.id === ziel.nachweisId)
    );
  } catch (fehler) {
    protokolliereTcmsFehler({ komponente: 'tcms-aktion', endpunkt: lesen.name }, fehler);
    return false;
  }
}

/**
 * Entfernt einen Nachweis im Tax-CMS und gibt danach die Verknüpfung frei. Ein
 * 404 zu einem hier noch gebundenen Nachweis, den die Durchführung nicht mehr
 * führt, heißt „bereits entfernt“ (die Antwort des ersten Versuchs ging
 * verloren) und endet ebenso mit der Freigabe.
 */
export async function nachweisEntfernenUndFreigeben(
  dienst: TcmsDienst,
  ctx: TenantContext,
  ziel: { mandantId: string; durchfuehrungId: string; nachweisId: string },
  endpunkt: EntfernenEndpunkt = ENDPUNKTE.nachweisEntfernen,
): Promise<void> {
  try {
    await dienst.rufe(endpunkt, {
      params: { durchfuehrungId: ziel.durchfuehrungId, nachweisId: ziel.nachweisId },
    });
  } catch (fehler) {
    if (!(fehler instanceof TcmsNichtGefunden)) throw fehler;
    if (!(await nachweisNichtMehrGefuehrt(dienst, ziel, endpunkt))) throw fehler;
    // Ohne eigene Verknüpfung bleibt es beim 404 (fremder oder erfundener Nachweis).
    if ((await nachweisVerknuepfungFreigeben(ctx, ziel, 'REMOVED')) === 0) throw fehler;
    return;
  }
  await nachweisVerknuepfungFreigeben(ctx, ziel, 'REMOVED').catch((fehler: unknown) =>
    log.error(
      { component: 'tcms-nachweis', err: (fehler as Error)?.name ?? 'unbekannt' },
      'tcms-nachweis: Verknüpfung nach Entfernen nicht freigegeben (Sperre bleibt)',
    ),
  );
}
