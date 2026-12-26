// =============================================================================
// Angaben, Hinweise und AfA-Plan eines Anlageguts (C2)
// Fachkatalog: FIBU-DIENST-001 (Konsole); im Dienst FIBU-AFA-001
// (ungeprüfte Entwürfe)
// =============================================================================

import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  ABGANG_ART,
  betrag,
  DIGITALE_KATEGORIE,
  kalendertag,
  LEER,
  text,
  zeitpunktBerlin,
} from '@taxtronik/fibu-contract/anzeige';
import { Rollbereich } from '@/components/fibu/rollbereich';
import { fibuHref } from '../../_components/pfade';
import { dokumentHref, type KonsoleDokument } from '../../belege/dokumente';
import { monatText, type AfaZeile, type Planjahr } from '../afa-plan';
import { methodeText, nichtAbgezogen, type Anlagegut } from '../anlage-angaben';
import { istPruefpflichtig } from '../bestand';

function Angabe({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{name}</dt>
      <dd className="break-words text-sm text-primary">{children}</dd>
    </div>
  );
}

/** „25.0000“ → „25 %“, „12.5“ → „12,5 %“. */
const prozent = (wert: string) =>
  `${wert
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '')
    .replace('.', ',')} %`;
const jaNein = (wert: boolean | null) =>
  wert === null ? 'noch nicht geklärt' : wert ? 'ja' : 'nein';

function abschreibungText(anlage: Anlagegut): string {
  const zusatz = [
    anlage.annualRatePercent === null ? null : `${prozent(anlage.annualRatePercent)} im Jahr`,
    anlage.digitalAssetCategory === null
      ? null
      : text(DIGITALE_KATEGORIE, anlage.digitalAssetCategory),
  ].filter((teil) => teil !== null);
  return [methodeText(anlage.method), ...zusatz].join(', ');
}

/** Alle Buchungen eines Anlageguts gehören auf ein Anlagekonto; ältere können abweichen. */
function AbweichendeKonten({ anlage }: { anlage: Anlagegut }) {
  if (anlage.deviatingAccountCodes.length === 0) return null;
  return (
    <p className="alert-warning" role="status">
      Dieses Anlagegut ist auf mehreren Anlagekonten gebucht
      {anlage.assetAccountCode === null
        ? ': '
        : `. Maßgeblich ist ${anlage.assetAccountCode}, abweichend gebucht ist auf `}
      {anlage.deviatingAccountCodes.join(', ')}. Berichtigen Sie die abweichenden Buchungen durch
      Storno und Neubuchung auf das richtige Konto.
    </p>
  );
}

/** Was an diesem Anlagegut noch zu tun oder zu wissen ist. */
export function Hinweise({
  clientId,
  anlage,
  buchen,
}: {
  clientId: string;
  anlage: Anlagegut;
  buchen: boolean;
}) {
  const omitted = nichtAbgezogen(anlage);
  return (
    <>
      {anlage.retiredAt ? (
        <p className="alert-info" role="status">
          Stillgelegt am {zeitpunktBerlin(anlage.retiredAt)}: irrtümlich erfasst, alle Buchungen
          dazu sind storniert. Es hat keinen AfA-Plan und ist nicht mehr buchbar.
        </p>
      ) : null}
      {istPruefpflichtig(anlage) ? (
        <p className="alert-warning" role="status">
          Prüfpflichtig: Es fehlt, ob das Anlagegut beweglich und selbständig nutzbar ist. Bis
          beides feststeht, lässt sich die EÜR des Betriebs nicht berechnen und kein Abgang
          erfassen.{' '}
          {buchen ? (
            <Link className="underline" href={fibuHref(clientId, `anlagen/${anlage.id}/aendern`)}>
              Angaben ergänzen
            </Link>
          ) : null}
        </p>
      ) : null}
      {omitted !== null ? (
        <p className="alert-warning" role="status">
          Bis {kalendertag(anlage.openingDepreciation?.until)} wurden {betrag(omitted)} planmäßige
          AfA nicht abgezogen. Der AfA-Plan holt diesen Betrag nicht nach, auch nicht bei einem
          Abgang. Ob und wie er nachzuholen ist, entscheidet der Berufsträger.
        </p>
      ) : null}
      <AbweichendeKonten anlage={anlage} />
    </>
  );
}

function Abgang({ anlage }: { anlage: Anlagegut }) {
  if (anlage.disposal === null) return null;
  return (
    <>
      <Angabe name="Abgang">
        {kalendertag(anlage.disposedAt)}, {text(ABGANG_ART, anlage.disposal.kind)}
      </Angabe>
      <Angabe name="Erlös ohne Umsatzsteuer (nachrichtlich)">
        {anlage.disposal.proceeds === null ? LEER : betrag(anlage.disposal.proceeds)}
      </Angabe>
      <Angabe name="Restbuchwert beim Abgang (Betriebsausgabe)">
        {betrag(anlage.disposal.residualBookValue)}
      </Angabe>
    </>
  );
}

export function Angaben({
  anlage,
  ursprungsbeleg,
}: {
  anlage: Anlagegut;
  ursprungsbeleg: KonsoleDokument | null;
}) {
  const vorjahre = anlage.openingDepreciation;
  return (
    <section className="card p-4 sm:p-6" aria-label="Angaben">
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Angabe name="Betrieb">{anlage.businessUnitName}</Angabe>
        <Angabe name="Anschaffung am">{kalendertag(anlage.acquisitionDate)}</Angabe>
        <Angabe name="Inbetriebnahme">{kalendertag(anlage.serviceStartDate)}</Angabe>
        <Angabe name="Anschaffungskosten">{betrag(anlage.acquisitionCost)}</Angabe>
        <Angabe name="Davon als Zugang festgeschrieben">{betrag(anlage.postedAcquisition)}</Angabe>
        <Angabe name="Abschreibung">{abschreibungText(anlage)}</Angabe>
        <Angabe name="Nutzungsdauer">{anlage.usefulLifeMonths} Monate</Angabe>
        <Angabe name="Betriebliche Nutzung">{prozent(anlage.businessUsePercent)}</Angabe>
        <Angabe name="Beweglich">{jaNein(anlage.movable)}</Angabe>
        <Angabe name="Selbständig nutzbar">{jaNein(anlage.independentlyUsable)}</Angabe>
        <Angabe name="Nachweis">{anlage.evidence ?? LEER}</Angabe>
        <Angabe name="Ursprungsbeleg">
          {ursprungsbeleg ? (
            <Link className="underline" href={dokumentHref(ursprungsbeleg)}>
              {ursprungsbeleg.titel}
            </Link>
          ) : anlage.sourceDocumentId ? (
            'Nicht in der Ablage gefunden'
          ) : (
            LEER
          )}
        </Angabe>
        {vorjahre ? (
          <>
            <Angabe name={`AfA früherer Jahre bis ${kalendertag(vorjahre.until)}`}>
              {betrag(vorjahre.amount)}
            </Angabe>
            <Angabe name="Nachweis der früheren AfA">{vorjahre.evidence || LEER}</Angabe>
          </>
        ) : null}
        <Abgang anlage={anlage} />
        {anlage.disposal === null ? (
          <Angabe name="Restbuchwert nach gebuchter AfA">{betrag(anlage.bookValue)}</Angabe>
        ) : null}
      </dl>
    </section>
  );
}

/** Stand eines Jahres in Worten; buchbar ist nur ein angelegtes, offenes Wirtschaftsjahr. */
function jahresstand({ jahr, offen }: Planjahr): string {
  if (offen.length === 0) return 'vollständig gebucht';
  if (jahr === null) return 'Wirtschaftsjahr noch nicht angelegt';
  return jahr.lockedAt === null ? 'offen' : 'Wirtschaftsjahr gesperrt';
}

const BUCHUNGSSTAND = {
  DRAFT: 'gebucht (im Entwurf)',
  REVIEW: 'gebucht (in Prüfung)',
  POSTED: 'gebucht (festgeschrieben)',
} as const satisfies Readonly<Record<NonNullable<AfaZeile['bookingStatus']>, string>>;

/** Stand der Buchung einer Zeile mit dem Weg zu ihrem Stapel; ohne Buchung nichts. */
function Zeilenstand({ clientId, zeile }: { clientId: string; zeile: AfaZeile }) {
  if (zeile.bookingBatchId === null || zeile.bookingStatus === null) return null;
  return (
    <>
      {', '}
      <Link className="underline" href={fibuHref(clientId, `buchungen/${zeile.bookingBatchId}`)}>
        {BUCHUNGSSTAND[zeile.bookingStatus]}
      </Link>
    </>
  );
}

export function AfaPlan({ clientId, plan }: { clientId: string; plan: readonly Planjahr[] }) {
  if (plan.length === 0) {
    return (
      <p className="card px-6 py-6 text-sm text-muted">
        Kein AfA-Plan: Für dieses Anlagegut ist keine weitere AfA zu rechnen.
      </p>
    );
  }
  return (
    <Rollbereich labelledBy="fibu-afa-plan" className="card">
      <h2 id="fibu-afa-plan" className="px-4 pt-4 text-base font-semibold text-primary sm:px-6">
        AfA-Plan
      </h2>
      <p className="px-4 pb-3 text-xs text-muted sm:px-6">
        Als gebucht zählt auch AfA in Entwürfen.
      </p>
      <table className="w-full min-w-[36rem] text-sm">
        <thead>
          <tr className="border-b border-default bg-gray-50">
            <th className="th px-3 py-2">Wirtschaftsjahr</th>
            <th className="th px-3 py-2 text-right">AfA</th>
            <th className="th px-3 py-2 text-right">davon gebucht</th>
            <th className="th px-3 py-2">Stand</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {plan.map((eintrag) => (
            <tr key={eintrag.schluessel} className="align-top">
              <td className="px-3 py-2">
                {eintrag.zeilen.length === 1 ? (
                  <>
                    {eintrag.titel}
                    <span className="block text-xs text-muted">
                      {monatText(eintrag.zeilen[0]!)}
                      <Zeilenstand clientId={clientId} zeile={eintrag.zeilen[0]!} />
                    </span>
                  </>
                ) : (
                  <details>
                    <summary className="cursor-pointer">
                      {eintrag.titel}
                      <span className="ml-2 text-xs text-muted">
                        {eintrag.zeilen.length} Monate
                      </span>
                    </summary>
                    <ul className="mt-1 space-y-0.5 text-xs text-secondary">
                      {eintrag.zeilen.map((zeile) => (
                        <li key={zeile.id} className="flex justify-between gap-4 tabular-nums">
                          <span>
                            {monatText(zeile)}
                            <Zeilenstand clientId={clientId} zeile={zeile} />
                          </span>
                          <span>{betrag(zeile.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                {betrag(eintrag.summe)}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                {betrag(eintrag.gebucht)}
              </td>
              <td className="px-3 py-2 text-secondary">{jahresstand(eintrag)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Rollbereich>
  );
}
