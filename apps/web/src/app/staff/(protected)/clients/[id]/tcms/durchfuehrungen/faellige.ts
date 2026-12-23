import type { KontextAntwort } from '@taxtronik/tcms-contract';
import { alsDatum, isoTageZwischen } from '@/components/tcms/format';

type Durchfuehrung = KontextAntwort['durchfuehrungen'][number];

const OFFEN_ANZEIGE = new Set(['FAELLIG', 'IN_DURCHFUEHRUNG', 'ZURUECKGEWIESEN', 'GEPLANT']);

/**
 * Auswahl „Fällige Kontrollen“ für die Karte im Cockpit und den gleichnamigen
 * Filter der Liste: überfällig oder zur Gegenzeichnung immer, sonst offene Durchführungen der nächsten 14 Tage. Den Status jeder
 * Durchführung (`anzeige`) berechnet der Dienst; hier wird nur gefiltert und
 * sortiert.
 */
export function faelligeDurchfuehrungen(
  ctx: Pick<KontextAntwort, 'stand' | 'durchfuehrungen'>,
): Durchfuehrung[] {
  const prio = (d: Durchfuehrung) =>
    d.anzeige === 'UEBERFAELLIG' ? 0 : d.anzeige === 'ZUR_GEGENZEICHNUNG' ? 2 : 1;
  return ctx.durchfuehrungen
    .filter(
      (d) =>
        d.anzeige === 'UEBERFAELLIG' ||
        d.anzeige === 'ZUR_GEGENZEICHNUNG' ||
        (OFFEN_ANZEIGE.has(d.anzeige) && (isoTageZwischen(ctx.stand, d.faelligAm) ?? 99) <= 14),
    )
    .sort(
      (a, b) =>
        prio(a) - prio(b) ||
        (alsDatum(a.faelligAm)?.getTime() ?? 0) - (alsDatum(b.faelligAm)?.getTime() ?? 0),
    );
}
