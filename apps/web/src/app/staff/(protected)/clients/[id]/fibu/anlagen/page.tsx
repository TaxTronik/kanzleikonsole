// =============================================================================
// Anlagenverzeichnis (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AFA-001
// (ungeprüfter Entwurf)
//
// Quellstand (feat/fibu-modul @ 76ca3380, anlagen/page.tsx). Anlagegüter je
// Betrieb mit Methode, Anschaffung, Nutzungsdauer, berechneter und gebuchter
// AfA und Restbuchwert aus `anlagenLesen`; ein fehlender Nachweis zu
// Beweglichkeit oder selbständiger Nutzbarkeit macht den Bestand
// prüfpflichtig. Anlegen, Abgang und AfA-Planabgleich bietet der Vertrag nicht
// an (offener Punkt wie im Quellstand). Die AfA-Methode erscheint als Schlüssel
// des Dienstes: `@taxtronik/fibu-contract/anzeige` führt noch keine
// Bezeichnungen dafür (Bericht F6).
// =============================================================================

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { AFA_METHODE, betrag, kalendertag, text } from '@taxtronik/fibu-contract/anzeige';
import { fibuLesen, fibuMandantSeite } from '@/server/fibu/seite';
import type { FibuSeitenZustand } from '@/server/fibu/zustand';
import {
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  FibuNotSetUp,
  fibuRechte,
} from '../_components/fibu-frame';

const TITEL = 'Anlagen';

export default async function FibuAssetsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const seite = await fibuMandantSeite(id);
  if (!seite.ok) {
    return (
      <FibuMandantZustand clientId={id} section="anlagen" title={TITEL} zustand={seite.zustand} />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  if (!rechte.any) {
    return (
      <FibuFrame clientId={id} clientName={mandant.name} section="anlagen" title={TITEL}>
        <FibuNoPermission />
      </FibuFrame>
    );
  }
  const [uebersicht, anlagen] = await Promise.all([
    fibuLesen(seite, ENDPUNKTE.uebersichtLesen),
    fibuLesen(seite, ENDPUNKTE.anlagenLesen),
  ]);
  const zustandSeite = (zustand: FibuSeitenZustand) => (
    <FibuMandantZustand
      clientId={id}
      clientName={mandant.name}
      section="anlagen"
      title={TITEL}
      zustand={zustand}
    />
  );
  if (!uebersicht.ok) return zustandSeite(uebersicht.zustand);
  if (!anlagen.ok) return zustandSeite(anlagen.zustand);
  const assets = anlagen.daten.assets;

  return (
    <FibuFrame clientId={id} clientName={mandant.name} section="anlagen" title={TITEL}>
      {uebersicht.daten.ledger === null ? (
        <FibuNotSetUp clientId={id} />
      ) : (
        <div className="card overflow-x-auto">
          {assets.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted">Keine Anlagegüter erfasst.</p>
          ) : (
            <table className="w-full min-w-[60rem] text-sm">
              <thead>
                <tr className="border-b border-default bg-gray-50">
                  <th className="th">Inventar</th>
                  <th className="th">Bezeichnung</th>
                  <th className="th">Methode</th>
                  <th className="th">Inbetriebnahme</th>
                  <th className="th text-right">Anschaffung</th>
                  <th className="th text-right">AfA berechnet</th>
                  <th className="th text-right">AfA gebucht</th>
                  <th className="th text-right">Restbuchwert</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {assets.map((asset) => (
                  <tr key={asset.id}>
                    <td className="px-3 py-2 font-mono text-xs">{asset.inventoryNumber}</td>
                    <td className="px-3 py-2">
                      <span className="text-primary">{asset.name}</span>
                      <span className="block text-xs text-muted">{asset.businessUnitName}</span>
                      {asset.eligibilityReviewRequired ? (
                        <span className="badge-yellow">prüfpflichtig</span>
                      ) : null}
                      {asset.disposedAt ? (
                        <span className="badge-gray ml-1">
                          Abgang {kalendertag(asset.disposedAt)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-secondary">
                      <span>{text(AFA_METHODE, asset.method)}</span> · {asset.usefulLifeMonths}{' '}
                      Monate
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {kalendertag(asset.serviceStartDate)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {betrag(asset.acquisitionCost)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {betrag(asset.depreciationTotal)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {betrag(asset.bookedDepreciation)}
                      {asset.openDepreciationLines > 0 ? (
                        <span className="block text-xs text-muted">
                          {asset.openDepreciationLines} Zeile(n) offen
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{betrag(asset.bookValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </FibuFrame>
  );
}
