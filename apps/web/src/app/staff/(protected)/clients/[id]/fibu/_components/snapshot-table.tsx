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
// =============================================================================

import type { SnapshotZeileSchema } from '@taxtronik/fibu-contract';
import {
  ABGABE_ART,
  SNAPSHOT_STATUS,
  summeText,
  text,
  zeitpunktBerlin,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';
import { TonBadge } from '@/components/fibu/ton';

export type SnapshotZeile = z.output<typeof SnapshotZeileSchema>;

export function SnapshotTable({
  title,
  snapshots,
}: {
  title: string;
  snapshots: readonly SnapshotZeile[];
}) {
  return (
    <section className="card overflow-x-auto" aria-label={title}>
      <h2 className="px-4 pt-4 text-base font-semibold text-primary">{title}</h2>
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
              <th className="th">Summen</th>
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
                  {snapshot.totals.length === 0 ? '–' : snapshot.totals.map(summeText).join(' · ')}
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
    </section>
  );
}
