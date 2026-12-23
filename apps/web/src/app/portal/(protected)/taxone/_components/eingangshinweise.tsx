// =============================================================================
// Hinweise über „Start“ und „Belege“ von taxone im Portal: was aus den eigenen
// hochgeladenen Dateien geworden ist, solange fibu sie nicht übernommen hat
// (FP-A7-16). Auswahl und Texte: server/fibu/taxone/belegstand.ts.
// Fachkatalog: FIBU-NACHWEIS-001, FIBU-PORTAL-001
// =============================================================================

import { berlinerKalendertag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { fibuTenantLesen, type FibuPortalSeite } from '@/server/fibu/seite';
import { belegmeldungenTx, type Belegmeldungen } from '@/server/fibu/taxone/belegstand';

/** Daten der Hinweise; die Seite liest sie zusammen mit ihren Sichten. */
export function eingangshinweiseLesen(seite: FibuPortalSeite): Promise<Belegmeldungen> {
  return fibuTenantLesen(seite, (tx) =>
    belegmeldungenTx(tx, {
      tenantId: seite.session.user.tenantId,
      mandantId: seite.mandantId,
    }),
  );
}

export function Eingangshinweise({ daten }: { daten: Belegmeldungen }) {
  const { meldungen, gesamt } = daten;
  if (gesamt === 0) return null;
  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 pt-5 md:px-8 md:pt-8">
      <section className="alert-warning" aria-labelledby="taxone-belegmeldungen">
        <h2 id="taxone-belegmeldungen" className="font-semibold">
          {gesamt === 1 ? 'Zu einer Datei von Ihnen' : `Zu ${gesamt} Dateien von Ihnen`}
        </h2>
        <ul className="mt-2 space-y-2 text-sm">
          {meldungen.map((m) => (
            <li key={m.id} className="min-w-0">
              <span className="font-medium break-words">{m.titel}</span>{' '}
              <span className="whitespace-nowrap">
                (hochgeladen am {kalendertag(berlinerKalendertag(m.hochgeladenAm))})
              </span>
              <span className="block">{m.text}</span>
            </li>
          ))}
        </ul>
        {gesamt > meldungen.length ? (
          <p className="mt-2 text-sm">Angezeigt sind die neuesten {meldungen.length}.</p>
        ) : null}
      </section>
    </div>
  );
}
