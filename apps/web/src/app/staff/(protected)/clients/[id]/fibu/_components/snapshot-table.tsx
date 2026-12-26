// =============================================================================
// Arbeitsstände von Erklärungen und Meldungen (Snapshots des Workers von fibu)
// Fachkatalog: im Dienst FIBU-RETURN-VAT-ANNUAL-001, FIBU-EUER-001
// (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, _components/snapshot-table.tsx); der
// Exportname bleibt (Bereiche Jahresabschluss und Steuern). Zeilen aus
// `SnapshotZeileSchema` des Vertrags (`jahresabschlussLesen`,
// `steuerUebersichtLesen`); Bezeichnungen, Summen und Zeitpunkte aus
// `@taxtronik/fibu-contract/anzeige`; Abzeichen aus components/fibu/ton.tsx
// (ohne Server-Abhängigkeit, auch in Client-Komponenten nutzbar).
//
// Hinweise der Berechnung (`warnings`, etwa Umsätze ohne Steuerfakt) stehen in der
// Zeile, bei der jüngsten Revision eines Zeitraums aufgeklappt. Fehlen ältere
// Revisionen in der Antwort (`olderSnapshotsOmitted`), steht das unter der Liste.
// =============================================================================

import type { SnapshotZeileSchema } from '@taxtronik/fibu-contract';
import {
  ABGABE_ART,
  SNAPSHOT_STATUS,
  betrag,
  summeText,
  text,
  zeitpunktBerlin,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import { useId } from 'react';
import type { z } from 'zod';
import { TonBadge } from '@/components/fibu/ton';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { fmtNumber } from '@/lib/fmt';

export type SnapshotZeile = z.output<typeof SnapshotZeileSchema>;

/** Kennungen der jüngsten Revision je Erklärung, Zeitraum und Betrieb. */
function juengsteRevisionen(snapshots: readonly SnapshotZeile[]): ReadonlySet<string> {
  const juengste = new Map<string, SnapshotZeile>();
  for (const snapshot of snapshots) {
    const zeitraum = JSON.stringify([
      snapshot.returnType,
      snapshot.period,
      snapshot.businessUnitName,
    ]);
    if ((juengste.get(zeitraum)?.revision ?? 0) < snapshot.revision) {
      juengste.set(zeitraum, snapshot);
    }
  }
  return new Set([...juengste.values()].map((snapshot) => snapshot.id));
}

/**
 * „Bezeichnung: Wert“; Eurobeträge in deutscher Schreibweise, aus `amount` und `currency`
 * oder, ohne diese Angaben, aus dem Text („119.00 EUR“).
 */
function summe({ key, value, amount, currency }: SnapshotZeile['totals'][number]): string {
  if (amount !== undefined && currency === 'EUR') {
    return summeText({ key, value: betrag(amount) });
  }
  const geld = /^(-?\d+\.\d{2}) EUR$/.exec(value);
  return summeText({ key, value: geld ? betrag(geld[1]) : value });
}

function Hinweise({ snapshot, offen }: { snapshot: SnapshotZeile; offen: boolean }) {
  const hinweise = snapshot.warnings ?? [];
  if (hinweise.length === 0) return null;
  return (
    <details className="mt-1" open={offen}>
      <summary className="cursor-pointer text-amber-800 dark:text-amber-200">
        {hinweise.length === 1 ? '1 Hinweis' : `${hinweise.length} Hinweise`} zur Berechnung
      </summary>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {hinweise.map((hinweis) => (
          <li key={hinweis}>{hinweis}</li>
        ))}
      </ul>
    </details>
  );
}

export function SnapshotTable({
  title,
  snapshots,
  olderOmitted = 0,
}: {
  title: string;
  snapshots: readonly SnapshotZeile[];
  olderOmitted?: number | undefined;
}) {
  const juengste = juengsteRevisionen(snapshots);
  const titelId = useId();
  return (
    <Rollbereich labelledBy={titelId} className="card">
      <h2 id={titelId} className="px-4 pt-4 text-base font-semibold text-primary">
        {title}
      </h2>
      {snapshots.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted">Noch kein Arbeitsstand berechnet.</p>
      ) : (
        <table className="mt-2 w-full min-w-[48rem] text-sm">
          <thead>
            <tr className="border-b border-default bg-gray-50">
              <th className="th">Erklärung</th>
              <th className="th">Zeitraum</th>
              <th className="th">Revision</th>
              <th className="th">Status</th>
              <th className="th">Summen und Hinweise</th>
              <th className="th">Berechnet</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {snapshots.map((snapshot) => (
              <tr key={snapshot.id}>
                <td className="px-3 py-2">
                  {text(ABGABE_ART, snapshot.returnType)}
                  {snapshot.businessUnitName ? (
                    <span className="block text-xs text-muted">{snapshot.businessUnitName}</span>
                  ) : null}
                </td>
                <td className="px-3 py-2 tabular-nums">{snapshot.period}</td>
                <td className="px-3 py-2 tabular-nums">{snapshot.revision}</td>
                <td className="px-3 py-2">
                  <TonBadge zustand={zustand(SNAPSHOT_STATUS, snapshot.status)} />
                </td>
                <td className="px-3 py-2 text-xs text-secondary">
                  {snapshot.totals.length === 0 ? '–' : snapshot.totals.map(summe).join(' · ')}
                  <Hinweise snapshot={snapshot} offen={juengste.has(snapshot.id)} />
                </td>
                <td className="px-3 py-2 text-xs text-muted">
                  {zeitpunktBerlin(snapshot.createdAt)}
                  {snapshot.createdBy?.name ? ` · ${snapshot.createdBy.name}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {olderOmitted > 0 ? (
        <p className="px-4 py-3 text-xs text-muted">
          {olderOmitted === 1
            ? '1 ältere Revision ist'
            : `${fmtNumber(olderOmitted)} ältere Revisionen sind`}{' '}
          hier nicht aufgeführt. Die jüngste je Zeitraum steht immer in der Liste.
        </p>
      ) : null}
    </Rollbereich>
  );
}
