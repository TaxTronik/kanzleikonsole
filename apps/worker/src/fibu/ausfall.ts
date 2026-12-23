// =============================================================================
// Ausfall von fibu oder Ablehnung eines einzelnen Gegenstands? (Worker-Jobs der
// fibu-Anbindung; Fachkatalog: FIBU-DIENST-001, ungeprüfter Entwurf.)
//
// Läufe über viele Gegenstände (Mandanten, Belege) müssen beides trennen: Eine
// Ablehnung (400, 404, 409) betrifft genau einen und hält die übrigen nicht auf.
// Bei einem Ausfall träfe jeder weitere Aufruf dieselbe Störung (FP-G2-N03).
// Er kann aber auch am Gegenstand liegen und dann bleiben. Was zuletzt gescheitert ist,
// kommt deshalb zuletzt dran; endet ein Lauf daran, sind die übrigen schon versorgt.
// =============================================================================

import {
  FibuFehler,
  FibuKonflikt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
  FibuUngueltig,
} from '@taxtronik/fibu-client';

/**
 * So viele Ausfälle in Folge beenden einen Lauf, wenn fibu noch antwortet
 * (502/503/504, 500). Ein einzelner kann am Gegenstand liegen, etwa eine Sperre
 * auf dem Mandanten (503 ZEITLIMIT).
 */
export const FIBU_AUSFAELLE_IN_FOLGE = 3;

/**
 * Woran die letzten Läufe eines Jobs gescheitert sind (IDs je Tenant). Nur im Speicher des
 * Workers: Nach einem Neustart gilt anfangs wieder die gewöhnliche Reihenfolge.
 */
export class Gescheiterte {
  private readonly jeTenant = new Map<string, Set<string>>();

  /** Am längsten zurückliegend zuerst; sonst käme einer von vielen nie wieder an die Reihe. */
  ids(tenantId: string): string[] {
    return [...(this.jeTenant.get(tenantId) ?? [])];
  }

  hat(tenantId: string, id: string): boolean {
    return this.jeTenant.get(tenantId)?.has(id) ?? false;
  }

  vermerke(tenantId: string, id: string, gescheitert: boolean): void {
    const ids = this.jeTenant.get(tenantId) ?? new Set<string>();
    ids.delete(id);
    if (gescheitert) ids.add(id);
    this.jeTenant.set(tenantId, ids);
  }

  /** Dieselbe Reihenfolge, Gescheitertes am Ende. */
  ordne<T>(tenantId: string, liste: readonly T[], idVon: (eintrag: T) => string): T[] {
    const rang = new Map(this.ids(tenantId).map((id, i) => [id, i + 1]));
    const rangVon = (eintrag: T) => rang.get(idVon(eintrag)) ?? 0;
    return [...liste].sort((a, b) => rangVon(a) - rangVon(b));
  }
}

/** fibu hat über den Gegenstand nicht entschieden (alles außer 400, 404, 409). */
export function istAusfall(fehler: unknown): boolean {
  return (
    fehler instanceof FibuFehler &&
    !(fehler instanceof FibuKonflikt) &&
    !(fehler instanceof FibuNichtGefunden) &&
    !(fehler instanceof FibuUngueltig)
  );
}

/**
 * Beendet dieser Ausfall den Lauf? Ohne Antwort des Dienstes, bei abgewiesener
 * Anmeldung und bei einer Antwort außerhalb des Vertrags sofort, sonst nach
 * FIBU_AUSFAELLE_IN_FOLGE. `inFolge` zählt diesen Ausfall mit.
 */
export function beendetLauf(fehler: unknown, inFolge: number): boolean {
  const antwortet = fehler instanceof FibuNichtVerfuegbar && fehler.status !== null;
  return !antwortet || inFolge >= FIBU_AUSFAELLE_IN_FOLGE;
}
