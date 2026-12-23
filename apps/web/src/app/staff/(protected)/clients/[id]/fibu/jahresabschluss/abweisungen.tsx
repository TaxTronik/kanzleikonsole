// =============================================================================
// Abgewiesene Dateien der Abholung (F6, ADR 0016)
// Fachkatalog: FIBU-NACHWEIS-001 (Konsole, ungeprüfter Entwurf)
//
// Dateien, die in fibu entstanden sind (Exporte, Rechnungen, Prüfmanifeste …)
// und die die Konsole bei der Abholung endgültig abgewiesen hat (zu groß,
// Befund des Virenscanners, unbekannte Ablageklasse, abweichender SHA-256).
// Nichts verschwindet still: fibu listet sie je Mandant
// (`abholungAbweisungenLesen`), die Arbeitsliste zählt sie. Quelle, Klasse und
// Grund erscheinen als Schlüssel des Vertrags; `@taxtronik/fibu-contract/
// anzeige` führt dafür noch keine Bezeichnungen (Bericht F6).
// =============================================================================

import type { AbholungAbweisungenAntwortSchema } from '@taxtronik/fibu-contract';
import {
  ABHOLUNG_KLASSE,
  ABHOLUNG_QUELLE,
  ABWEISUNGSGRUND,
  text,
  zeitpunktBerlin,
} from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';
import { Rollbereich } from '@/components/fibu/rollbereich';

export type Abweisung = z.output<typeof AbholungAbweisungenAntwortSchema>['eintraege'][number];

export function AbweisungenTable({ eintraege }: { eintraege: readonly Abweisung[] }) {
  if (eintraege.length === 0) return null;
  return (
    <Rollbereich labelledBy="fibu-abweisungen-title" className="card">
      <h2 id="fibu-abweisungen-title" className="px-4 pt-4 text-base font-semibold text-primary">
        Abgewiesene Dateien
      </h2>
      <p className="px-4 text-xs text-muted">
        Diese Dateien hat die Dokumentablage endgültig nicht übernommen; der erzeugende Vorgang muss
        sie neu erstellen.
      </p>
      <table className="mt-2 w-full min-w-[52rem] text-sm">
        <thead>
          <tr className="border-b border-default bg-gray-50">
            <th className="th">Datei</th>
            <th className="th">Quelle</th>
            <th className="th">Klasse</th>
            <th className="th">Grund</th>
            <th className="th">Abgewiesen</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {eintraege.map((eintrag) => (
            <tr key={eintrag.id}>
              <td className="px-3 py-2">
                {eintrag.dateiname}
                <span className="block font-mono text-xs text-muted">
                  {`${eintrag.sha256.slice(0, 16)}…`}
                </span>
              </td>
              <td className="px-3 py-2">{text(ABHOLUNG_QUELLE, eintrag.quelle)}</td>
              <td className="px-3 py-2">{text(ABHOLUNG_KLASSE, eintrag.klasse)}</td>
              <td className="px-3 py-2">
                <span className="badge-red">{text(ABWEISUNGSGRUND, eintrag.grund)}</span>
              </td>
              <td className="px-3 py-2 text-xs text-muted">
                {zeitpunktBerlin(eintrag.abgewiesenAm)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Rollbereich>
  );
}
