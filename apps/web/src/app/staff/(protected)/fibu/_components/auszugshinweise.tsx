// =============================================================================
// Kontoauszüge, die fibu angenommen, aber nicht oder nur mit einem Hinweis
// übernommen hat (FP-A7-17; Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter
// Entwurf): Abschnitt der Arbeitsliste /staff/fibu mit Mandant, Datei und Text;
// „Erledigt“ nimmt den Eintrag heraus. Ohne solche Hinweise nichts.
// Auswahl und Texte: server/fibu/uebergabe.ts.
// =============================================================================

import Link from 'next/link';
import { berlinerKalendertag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { auszugshinweisErledigenAction } from '../actions';
import { BelegAktion } from './nicht-uebergebene-belege';
import { bankkontenHref } from '@/server/fibu/taxone/pfade';
import type { Auszugshinweis, Auszugshinweise } from '@/server/fibu/uebergabe';

function Zeile({ hinweis: h }: { hinweis: Auszugshinweis }) {
  return (
    <tr className="hover:bg-gray-50">
      <td className="px-3 py-2">
        <Link
          className="hover:underline"
          href={bankkontenHref(h.mandant.id)}
          aria-label={`Bankkonten von ${h.mandant.name} öffnen`}
        >
          {h.mandant.name}
        </Link>
      </td>
      <td className="px-3 py-2">
        <Link
          className="font-medium text-primary hover:underline"
          href={`/staff/documents/${encodeURIComponent(h.dokument.id)}`}
        >
          {h.dokument.titel}
        </Link>
      </td>
      <td className="px-3 py-2 whitespace-nowrap">
        {kalendertag(berlinerKalendertag(h.eingereichtAm))}
      </td>
      <td className="px-3 py-2">
        {h.abgewiesen ? <span className="badge-red mr-2">Nicht übernommen</span> : null}
        {h.text}
      </td>
      <td className="px-3 py-2">
        <BelegAktion beleg={h} action={auszugshinweisErledigenAction.bind(null, h.mandant.id)}>
          Erledigt
        </BelegAktion>
      </td>
    </tr>
  );
}

export function AuszugshinweiseListe({ daten }: { daten: Auszugshinweise }) {
  const { hinweise, gesamt } = daten;
  if (gesamt === 0) return null;
  return (
    <Rollbereich labelledBy="auszugshinweise" className="card">
      <div className="space-y-1 border-b border-default p-4">
        <h2 id="auszugshinweise" className="font-semibold text-primary">
          Hinweise zu Kontoauszügen <span className="badge-yellow">{gesamt}</span>
        </h2>
        <p className="text-sm text-secondary">
          Einen nicht übernommenen Kontoauszug braucht die Finanzbuchführung als neue Datei. Die
          Mandantin sieht den Hinweis zu ihren eigenen Dateien im Portal.
          {gesamt > hinweise.length ? ` Angezeigt sind die ältesten ${hinweise.length}.` : null}
        </p>
      </div>
      <table className="w-full min-w-[44rem] text-sm">
        <thead>
          <tr className="border-b border-default bg-gray-50">
            <th className="th">Mandant</th>
            <th className="th">Datei</th>
            <th className="th">Eingereicht</th>
            <th className="th">Hinweis</th>
            <th className="th">Aktion</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {hinweise.map((h) => (
            <Zeile key={h.id} hinweis={h} />
          ))}
        </tbody>
      </table>
    </Rollbereich>
  );
}
