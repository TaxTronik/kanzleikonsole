// =============================================================================
// Transaktionen, die in keinem Stapel stehen (Übersicht, Stapelliste)
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-SOURCE-IMPORT-001, FIBU-BANK-001
// (ungeprüfte Entwürfe)
//
// `freeTransactions` von fibu: Diese Transaktionen fehlen in Büchern und Meldungen,
// bis ein Stapel sie übernimmt. Je Monat führt ein Link zur Anlage mit diesem
// Zeitraum. `possibleDuplicates` zählt fibu getrennt: Sie bucht erst jemand, wenn die
// Mandantin im Portal geantwortet hat, ob es zwei Zahlungen sind (FP-A7-02).
// =============================================================================

import Link from 'next/link';
import { voranmeldungszeitraum } from '@taxtronik/fibu-contract/anzeige';
import { fmtNumber } from '@/lib/fmt';
import { bankkontenHref } from '@/server/fibu/taxone/pfade';
import type { StapelDetail } from '../buchungen/[batchId]/_workbench/typen';
import { fibuHref } from './pfade';

export type FreieUmsaetze = NonNullable<StapelDetail['freeTransactions']>;

/** Ziel der Monatslinks: das Formular „Neuer Buchungsstapel“. */
export const NEUER_STAPEL = 'neuer-stapel';

/** „1 Transaktion“, „2.000 Transaktionen“. */
export function transaktionen(zahl: number): string {
  return `${fmtNumber(zahl)} Transaktion${zahl === 1 ? '' : 'en'}`;
}

/** Hinweis auf vielleicht doppelt eingelesene Transaktionen; sonst `null`. */
export function PossibleDuplicatesNote({ count = 0 }: { count?: number | undefined }) {
  if (count === 0) return null;
  const einzeln = count === 1;
  return (
    <p className="alert-info" role="note">
      {transaktionen(count)} {einzeln ? 'stand' : 'standen'} vielleicht schon in einem anderen
      Kontoauszug und {einzeln ? 'wird' : 'werden'} vorerst nicht gebucht. Die Mandantin muss im
      Portal antworten, ob es {einzeln ? 'eine eigene Zahlung' : 'eigene Zahlungen'}{' '}
      {einzeln ? 'ist' : 'sind'}.
    </p>
  );
}

function Einschraenkungen({ clientId, daten }: { clientId: string; daten: FreieUmsaetze }) {
  const { withoutMoneyAccount, withoutBusinessUnit } = daten;
  if (withoutMoneyAccount === 0 && withoutBusinessUnit === 0) return null;
  return (
    <ul className="list-disc space-y-1 pl-5">
      {withoutMoneyAccount > 0 ? (
        <li>
          {withoutMoneyAccount} davon {withoutMoneyAccount === 1 ? 'lässt' : 'lassen'} sich erst
          buchen, wenn das Bankkonto einem Geldkonto zugeordnet ist:{' '}
          <Link className="underline" href={bankkontenHref(clientId)}>
            Bankkonto zuordnen
          </Link>
        </li>
      ) : null}
      {withoutBusinessUnit > 0 ? (
        <li>
          {withoutBusinessUnit} davon {withoutBusinessUnit === 1 ? 'nennt' : 'nennen'} keinen
          Betrieb. Übernehmen lassen sie sich beim Anlegen oder im geöffneten Stapel.
        </li>
      ) : null}
    </ul>
  );
}

export function FreeTransactionsNotice({
  clientId,
  daten,
}: {
  clientId: string;
  daten: FreieUmsaetze | undefined;
}) {
  if (!daten) return null;
  return (
    <>
      {daten.count > 0 ? (
        <section className="alert-warning space-y-2" aria-label="Transaktionen ohne Stapel">
          <p>
            {transaktionen(daten.count)} {daten.count === 1 ? 'steht' : 'stehen'} in keinem Stapel
            und {daten.count === 1 ? 'fehlt' : 'fehlen'} in Büchern und Meldungen. Legen Sie für den
            Monat einen Stapel an, nach dem Festschreiben einen Nachtragsstapel:
          </p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
            {daten.months.map(({ month, count }) => (
              <li key={month}>
                <Link
                  className="underline"
                  href={`${fibuHref(clientId, 'buchungen')}?monat=${month}#${NEUER_STAPEL}`}
                >
                  {voranmeldungszeitraum(month)}: {count}
                </Link>
              </li>
            ))}
          </ul>
          <Einschraenkungen clientId={clientId} daten={daten} />
        </section>
      ) : null}
      <PossibleDuplicatesNote count={daten.possibleDuplicates} />
    </>
  );
}
