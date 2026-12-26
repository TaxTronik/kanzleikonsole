// =============================================================================
// Maßgeblicher Stand einer Nachkontrolle (Fachkonzept Abschnitt 9): genau eine
// Regel für das Schließen einer Feststellung, das Anlegen einer neuen
// Nachkontrolle und die Anzeige.
//
// - Korrekturen abgeschlossener Durchführungen entstehen als Nachtrag (eigene
//   Zeile mit `nachtragZuId`, AGENTS.md Regel 3). Maßgeblich ist der jüngste
//   Nachtrag (auch Nachträge zu Nachträgen), ohne Nachtrag die Nachkontrolle
//   selbst. Ein offener Nachtrag geht allen vor: Das Ergebnis ist dann offen.
// - Eine Nachkontrolle belegt nur Maßnahmen, die bei ihrer Ausführung erledigt
//   waren. Wurde danach eine Maßnahme angelegt oder erledigt, ist sie überholt.
//   Es zählt die Ausführung der Nachkontrolle selbst; ein Nachtrag berichtigt
//   deren Ergebnis und prüft spätere Maßnahmen nicht nach.
// =============================================================================

import type { AnzeigeStatus } from './status';

/** Nachkontrolle oder Nachtrag mit dem Status zum betrachteten Zeitpunkt. */
export interface NachkontrolleZeile {
  id: string;
  nachtragZuId: string | null;
  status: AnzeigeStatus;
  gegengezeichnetVon: string | null;
  eingereichtAm: Date | null;
  angelegtAm: Date;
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
const BEENDET: ReadonlySet<AnzeigeStatus> = new Set([...ABGESCHLOSSEN, 'ENTFALLEN']);
const AUSGEFUEHRT: ReadonlySet<AnzeigeStatus> = new Set([...ABGESCHLOSSEN, 'ZUR_GEGENZEICHNUNG']);

/** Alle (mittelbaren) Nachträge zu `id` mit ihrer Stufe, jüngster zuerst. */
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
  return [...gefunden.values()]
    .sort(
      (a, b) =>
        b.zeile.angelegtAm.getTime() - a.zeile.angelegtAm.getTime() ||
        b.stufe - a.stufe ||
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
  massnahmen: readonly { angelegtAm: Date; erledigtAm: Date | null }[],
): NachkontrolleLage {
  const nachtraege = nachtraegeZu(nk.id, zeilen);
  const massgeblich = nachtraege.find((n) => !BEENDET.has(n.status)) ?? nachtraege[0] ?? nk;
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
