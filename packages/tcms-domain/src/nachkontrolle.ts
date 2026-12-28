// =============================================================================
// Maßgeblicher Stand einer Nachkontrolle (Fachkonzept Abschnitt 9): genau eine
// Regel für das Schließen einer Feststellung, das Anlegen einer neuen
// Nachkontrolle, die Anzeige und den Betriebsstand (`betriebsStand`, status.ts).
//
// - Korrekturen abgeschlossener Durchführungen entstehen als Nachtrag (eigene
//   Zeile mit `nachtragZuId`, AGENTS.md Regel 3). Maßgeblich ist der zuletzt
//   abgeschlossene Nachtrag (auch Nachträge zu Nachträgen, `abschlussDerFassung`),
//   ohne Nachtrag die Nachkontrolle selbst. Ein offener Nachtrag geht allen vor:
//   Das Ergebnis ist dann offen. Ein entfallener Nachtrag hat nichts berichtigt
//   und zählt nicht.
// - Eine Nachkontrolle belegt nur Maßnahmen, die bei ihrer Ausführung erledigt
//   waren. Wurde danach eine Maßnahme angelegt oder erledigt, ist sie überholt.
//   Es zählt die Ausführung der Nachkontrolle selbst; ein Nachtrag berichtigt
//   deren Ergebnis und prüft spätere Maßnahmen nicht nach.
// =============================================================================

import type { AnzeigeStatus } from './status';

/** Durchführung oder Nachtrag dazu, mit den Feldern für `abschlussDerFassung`. */
export interface Fassung {
  id: string;
  nachtragZuId: string | null;
  abgeschlossenAm?: Date | null;
}

/** Nachkontrolle oder Nachtrag mit dem Status zum betrachteten Zeitpunkt. */
export interface NachkontrolleZeile extends Fassung {
  status: AnzeigeStatus;
  gegengezeichnetVon: string | null;
  eingereichtAm: Date | null;
  abgeschlossenAm: Date | null;
  angelegtAm: Date;
}

/** Maßnahme der Feststellung, die eine Nachkontrolle belegt. */
export interface MassnahmeZurNachkontrolle {
  angelegtAm: Date;
  erledigtAm: Date | null;
}

export interface NachkontrolleLage {
  /** ID der maßgeblichen Durchführung (Nachkontrolle oder Nachtrag). */
  massgeblichId: string;
  /** Status der maßgeblichen Durchführung. */
  status: AnzeigeStatus;
  /** Nach der Ausführung wurde eine Maßnahme angelegt oder erledigt. */
  ueberholt: boolean;
  /** Ohne Befund, gegengezeichnet und nicht überholt: erlaubt das Schließen. */
  ohneBefund: boolean;
  /** Eine neue Nachkontrolle darf an ihre Stelle treten. */
  ersetzbar: boolean;
}

const ABGESCHLOSSEN: ReadonlySet<AnzeigeStatus> = new Set(['OHNE_BEFUND', 'MIT_BEFUND']);
const AUSGEFUEHRT: ReadonlySet<AnzeigeStatus> = new Set([...ABGESCHLOSSEN, 'ZUR_GEGENZEICHNUNG']);

/**
 * Abschluss einer Fassung, um die Fassungen einer Durchführung zu ordnen: das Original vor
 * jedem Nachtrag, offene nach allen abgeschlossenen. Ein Nachtrag entsteht erst nach dem
 * Abschluss seines Vorgängers und zählt deshalb nie früher als dieser, auch wenn sein
 * Zeitpunkt von einer anderen Uhr stammt; bei Gleichstand geht die höhere Stufe vor.
 *
 * Neue Nachträge gibt es nur zur letzten Fassung (`legeNachtragAn`). Im Altbestand kann
 * ein Nachtrag zum Original später abgeschlossen sein als einer der zweiten Stufe: Die
 * Stufe allein verdeckte dann seinen Befund.
 */
export function abschlussDerFassung(d: Fassung, jeId: ReadonlyMap<string, Fassung>): number {
  let abschluss = Number.MIN_SAFE_INTEGER;
  let fassung: Fassung | undefined = d;
  // Begrenzt, falls Daten einen Kreis bilden.
  for (let i = 0; fassung?.nachtragZuId && i <= jeId.size; i++) {
    abschluss = Math.max(abschluss, fassung.abgeschlossenAm?.getTime() ?? Number.MAX_SAFE_INTEGER);
    fassung = jeId.get(fassung.nachtragZuId);
  }
  return abschluss;
}

/** Alle (mittelbaren) Nachträge zu `id`, zuletzt abgeschlossener zuerst. */
function nachtraegeZu(id: string, zeilen: readonly NachkontrolleZeile[]): NachkontrolleZeile[] {
  const gefunden = new Map<string, { zeile: NachkontrolleZeile; stufe: number }>();
  let ebene = new Set([id]);
  for (let stufe = 1; ebene.size > 0; stufe++) {
    const naechste = zeilen.filter(
      (z) =>
        z.nachtragZuId !== null && ebene.has(z.nachtragZuId) && z.id !== id && !gefunden.has(z.id),
    );
    for (const zeile of naechste) gefunden.set(zeile.id, { zeile, stufe });
    ebene = new Set(naechste.map((z) => z.id));
  }
  const jeId = new Map([...gefunden].map(([k, { zeile }]) => [k, zeile]));
  return [...gefunden.values()]
    .sort(
      (a, b) =>
        abschlussDerFassung(b.zeile, jeId) - abschlussDerFassung(a.zeile, jeId) ||
        b.stufe - a.stufe ||
        b.zeile.angelegtAm.getTime() - a.zeile.angelegtAm.getTime() ||
        (a.zeile.id < b.zeile.id ? 1 : -1),
    )
    .map((x) => x.zeile);
}

/**
 * Lage der Nachkontrolle `nk`. `zeilen` enthält mindestens alle Nachträge dazu
 * (weitere Zeilen stören nicht), `massnahmen` alle Maßnahmen der Feststellung,
 * beides zum betrachteten Zeitpunkt.
 */
export function nachkontrolleLage(
  nk: NachkontrolleZeile,
  zeilen: readonly NachkontrolleZeile[],
  massnahmen: readonly MassnahmeZurNachkontrolle[],
): NachkontrolleLage {
  const nachtraege = nachtraegeZu(nk.id, zeilen).filter((n) => n.status !== 'ENTFALLEN');
  const massgeblich = nachtraege.find((n) => !ABGESCHLOSSEN.has(n.status)) ?? nachtraege[0] ?? nk;
  // Ohne Zeitpunkt der Einreichung gilt der früheste mögliche: die Anlage.
  const ausgefuehrt = (nk.eingereichtAm ?? nk.angelegtAm).getTime();
  const ueberholt =
    AUSGEFUEHRT.has(nk.status) &&
    massnahmen.some(
      (m) =>
        m.angelegtAm.getTime() > ausgefuehrt ||
        (m.erledigtAm !== null && m.erledigtAm.getTime() > ausgefuehrt),
    );
  return {
    massgeblichId: massgeblich.id,
    status: massgeblich.status,
    ueberholt,
    ohneBefund:
      massgeblich.status === 'OHNE_BEFUND' && massgeblich.gegengezeichnetVon !== null && !ueberholt,
    ersetzbar:
      massgeblich.status === 'MIT_BEFUND' ||
      massgeblich.status === 'ENTFALLEN' ||
      (ueberholt && ABGESCHLOSSEN.has(nk.status)),
  };
}
