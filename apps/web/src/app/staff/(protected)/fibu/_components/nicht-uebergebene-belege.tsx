// =============================================================================
// Belege, die fibu nicht übernommen hat (FP-A9-10; Fachkatalog:
// FIBU-NACHWEIS-001, ungeprüfter Entwurf): Liste der Arbeitsliste
// /staff/fibu mit Mandant, Beleg, Grund und den beiden Auswegen (erneut
// übergeben, nach einer Ablehnung auch erledigt). Liegt es am Bankkonto, führt
// ein Link zu dessen Einrichtung (FP-A7-16). Ohne solche Belege nichts.
// Auswahl und Texte: server/fibu/uebergabe.ts.
// =============================================================================

import Link from 'next/link';
import { berlinerKalendertag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { belegErledigenAction, belegErneutUebergebenAction } from '../actions';
import { ActionForm, type FormAction } from '@/components/action-form';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { bankkontenHref } from '@/server/fibu/taxone/pfade';
import type { NichtUebergebenerBeleg, NichtUebergebeneBelege } from '@/server/fibu/uebergabe';

export function BelegAktion({
  beleg,
  action,
  children,
}: {
  beleg: Pick<NichtUebergebenerBeleg, 'id' | 'dokument'>;
  action: FormAction;
  children: string;
}) {
  return (
    <ActionForm action={action} errorDisplay="inline">
      <input type="hidden" name="bindungId" value={beleg.id} />
      <button
        type="submit"
        className="btn-secondary py-1 text-xs"
        aria-label={`${children}: ${beleg.dokument.titel}`}
      >
        {children}
      </button>
    </ActionForm>
  );
}

function Auswege({ beleg }: { beleg: NichtUebergebenerBeleg }) {
  return (
    <div className="flex flex-wrap gap-2">
      {beleg.erneut === 'angefordert' ? (
        <span className="text-secondary">Erneute Übergabe angefordert</span>
      ) : null}
      {beleg.erneut === 'moeglich' ? (
        <BelegAktion
          beleg={beleg}
          action={belegErneutUebergebenAction.bind(null, beleg.mandant.id)}
        >
          Erneut übergeben
        </BelegAktion>
      ) : null}
      {beleg.abgelehnt ? (
        <BelegAktion beleg={beleg} action={belegErledigenAction.bind(null, beleg.mandant.id)}>
          Erledigt
        </BelegAktion>
      ) : null}
    </div>
  );
}

export function NichtUebergebeneBelegeListe({ daten }: { daten: NichtUebergebeneBelege }) {
  const { belege, gesamt } = daten;
  if (gesamt === 0) return null;
  return (
    <Rollbereich labelledBy="nicht-uebergebene-belege" className="card">
      <div className="space-y-1 border-b border-default p-4">
        <h2 id="nicht-uebergebene-belege" className="font-semibold text-primary">
          Nicht übergebene Belege <span className="badge-red">{gesamt}</span>
        </h2>
        <p className="text-sm text-secondary">
          Diese Belege liegen im Dokumentenarchiv, fehlen aber in der Finanzbuchführung. Hat sie
          einen Beleg abgelehnt, lässt er sich löschen, ersetzen oder als erledigt vermerken; die
          übrigen sind bis zur Übergabe gesperrt. „Erneut übergeben“ startet sofort; das Ergebnis
          steht hier, sobald Sie die Seite neu laden.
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
            <th className="th">Aktion</th>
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
              <td className="px-3 py-2">
                {b.grund}
                {b.bankkonto ? (
                  <Link
                    className="mt-1 block font-medium text-primary underline"
                    href={bankkontenHref(b.mandant.id)}
                    aria-label={`Bankkonten von ${b.mandant.name} öffnen`}
                  >
                    Bankkonten öffnen
                  </Link>
                ) : null}
              </td>
              <td className="px-3 py-2 text-right">{b.versuche === 0 ? '–' : b.versuche}</td>
              <td className="px-3 py-2">
                <Auswege beleg={b} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Rollbereich>
  );
}
