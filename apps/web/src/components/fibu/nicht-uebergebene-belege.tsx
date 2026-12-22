// =============================================================================
// Belege, die fibu nicht übernommen hat (FP-A9-10; Fachkatalog:
// FIBU-NACHWEIS-001, ungeprüfter Entwurf): Liste der Arbeitsliste
// /staff/fibu mit Mandant, Beleg und Grund. Ohne solche Belege nichts.
// Auswahl und Texte: server/fibu/uebergabe.ts.
// =============================================================================

import Link from 'next/link';
import { berlinerKalendertag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import type { NichtUebergebeneBelege } from '@/server/fibu/uebergabe';

export function NichtUebergebeneBelegeListe({ daten }: { daten: NichtUebergebeneBelege }) {
  const { belege, gesamt } = daten;
  if (gesamt === 0) return null;
  return (
    <section className="card overflow-x-auto" aria-labelledby="nicht-uebergebene-belege">
      <div className="space-y-1 border-b border-default p-4">
        <h2 id="nicht-uebergebene-belege" className="font-semibold text-primary">
          Nicht übergebene Belege <span className="badge-red">{gesamt}</span>
        </h2>
        <p className="text-sm text-secondary">
          Diese Belege liegen im Dokumentenarchiv, fehlen aber in der Finanzbuchführung. Bis zur
          Übergabe lassen sie sich nicht löschen oder ersetzen.
          {gesamt > belege.length ? ` Angezeigt sind die ältesten ${belege.length}.` : null}
        </p>
      </div>
      <table className="w-full min-w-[48rem] text-sm">
        <thead>
          <tr className="border-b border-default bg-gray-50">
            <th className="th">Mandant</th>
            <th className="th">Beleg</th>
            <th className="th">Eingereicht</th>
            <th className="th">Grund</th>
            <th className="th text-right">Versuche</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {belege.map((b) => (
            <tr key={b.id} className="hover:bg-gray-50">
              <td className="px-3 py-2">
                <Link
                  className="hover:underline"
                  href={`/staff/clients/${encodeURIComponent(b.mandant.id)}/fibu/belege`}
                >
                  {b.mandant.name}
                </Link>
              </td>
              <td className="px-3 py-2">
                <Link
                  className="font-medium text-primary hover:underline"
                  href={`/staff/documents/${encodeURIComponent(b.dokument.id)}`}
                >
                  {b.dokument.titel}
                </Link>
              </td>
              <td className="px-3 py-2 whitespace-nowrap">
                {kalendertag(berlinerKalendertag(b.eingereichtAm))}
              </td>
              <td className="px-3 py-2">{b.grund}</td>
              <td className="px-3 py-2 text-right">{b.versuche === 0 ? '–' : b.versuche}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
