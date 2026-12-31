// =============================================================================
// Hinweise über „Start“ und „Belege“ von taxone im Portal (FP-A7-16): dass für
// Kontoauszüge noch ein Bankkonto fehlt, bevor jemand einen hochlädt, und was aus den
// hochgeladenen Dateien des Mandanten geworden ist, solange fibu sie nicht übernommen hat.
// Texte: server/fibu/taxone/auszugskonto.ts und belegstand.ts. Lässt sich der Stand des
// Bankkontos nicht lesen, entfällt nur dieser Hinweis.
// Fachkatalog: FIBU-NACHWEIS-001, FIBU-PORTAL-001
// =============================================================================

import { berlinerKalendertag, kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import {
  fibuLesenOptional,
  fibuTenantLesen,
  type FibuPortalSeite,
} from '@/server/fibu/portal-seite';
import { auszugskontoHinweis } from '@/server/fibu/taxone/auszugskonto';
import { belegmeldungenTx, type Belegmeldungen } from '@/server/fibu/taxone/belegstand';

export interface EingangshinweiseDaten {
  /** Hinweis zum fehlenden Bankkonto; `null`, wenn eines feststeht. */
  readonly bankkonto: string | null;
  readonly belege: Belegmeldungen;
}

/** Daten der Hinweise; die Seite liest sie zusammen mit ihren Sichten. */
export async function eingangshinweiseLesen(
  seite: FibuPortalSeite,
): Promise<EingangshinweiseDaten> {
  const [konto, belege] = await Promise.all([
    fibuLesenOptional(seite, ENDPUNKTE.portalAuszugskontoLesen),
    fibuTenantLesen(seite, (tx) =>
      belegmeldungenTx(tx, {
        tenantId: seite.session.user.tenantId,
        mandantId: seite.mandantId,
      }),
    ),
  ]);
  return {
    bankkonto: auszugskontoHinweis(konto.ok ? (konto.daten?.stand ?? null) : null),
    belege,
  };
}

function Belegliste({ meldungen, gesamt }: Belegmeldungen) {
  return (
    <section className="alert-warning" aria-labelledby="taxone-belegmeldungen">
      <h2 id="taxone-belegmeldungen" className="font-semibold">
        {gesamt === 1 ? 'Zu einer hochgeladenen Datei' : `Zu ${gesamt} hochgeladenen Dateien`}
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
  );
}

export function Eingangshinweise({ daten }: { daten: EingangshinweiseDaten }) {
  const { bankkonto, belege } = daten;
  if (bankkonto === null && belege.gesamt === 0) return null;
  // Weiter unten fokussiert @taxone/ui die Frage zum obersten Beleg (autoFocus); beim
  // Laden rollte die Seite dorthin, und die Hinweise standen über dem Bildrand. Der
  // Browser nimmt das erste Element mit autofocus: hier die Hinweise.
  return (
    <div
      className="mx-auto w-full max-w-[1120px] scroll-mt-14 space-y-3 px-4 pt-5 focus:outline-none md:px-8 md:pt-8"
      tabIndex={-1}
      autoFocus
    >
      {bankkonto ? (
        <p className="alert-info">
          <strong>Kontoauszüge:</strong> {bankkonto}
        </p>
      ) : null}
      {belege.gesamt > 0 ? <Belegliste {...belege} /> : null}
    </div>
  );
}
