// =============================================================================
// Liste der Umsatzsteuer-Voranmeldungen eines Jahres mit Fälligkeit und Status
// Fachkatalog: FIBU-USTVA-001, FIBU-ELSTER-USTVA-001,
// TAX-DEADLINE-WORKDAY-001 (ungeprüfte Entwürfe)
//
// Eine Zeile je Voranmeldungszeitraum des Umsatzsteuerjahres, dazu die
// Sondervorauszahlung bei Dauerfristverlängerung eines Monatszahlers; Daten
// aus `voranmeldungenLesen` (fibu). Die Fälligkeit nach Werktagsverschiebung
// ist ein Kontrollvorschlag; der gesetzliche Termin steht dabei, wenn er
// abweicht. Überholte Fassungen und nicht festgeschriebene Transaktionen des
// Zeitraums nennt die Zeile mit ihrer Zahl (`steuer-hinweise.tsx`). Quellstand: feat/fibu-modul @ 76ca3380 (`vat-advance-table.tsx`).
// =============================================================================

import Link from 'next/link';
import type { VoranmeldungenAntwortSchema } from '@taxtronik/fibu-contract';
import {
  betrag,
  ELSTER_MODUS,
  ELSTER_STATUS,
  FAELLIGKEIT,
  kalendertag,
  LEER,
  SNAPSHOT_STATUS,
  text,
  zeitpunktBerlin,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';
import { TonBadge } from '@/components/fibu/ton';
import { transaktionen } from '../../_components/free-transactions';
import { fibuHref } from '../../_components/pfade';
import { OhneUmsatzsteuerjahr, ueberholtKurz, vorjahrGeaendertText } from './steuer-hinweise';
import { istUeberholt, vorjahrGeaendert } from './vat-return-state';
import { abgabeBezeichnung } from './vorgaben';

export type Voranmeldungen = z.output<typeof VoranmeldungenAntwortSchema>;
type Zeile = Voranmeldungen['rows'][number];

function Faelligkeit({ row, submitted }: { row: Zeile; submitted: boolean }) {
  return (
    <>
      <span className="tabular-nums">{kalendertag(row.dueDate)}</span>
      {row.statutoryDueDate !== row.dueDate ? (
        <span className="block text-xs text-muted">
          gesetzlich {kalendertag(row.statutoryDueDate)}
        </span>
      ) : null}
      {submitted ? null : (
        <span className="mt-0.5 block">
          <TonBadge zustand={zustand(FAELLIGKEIT, row.timing)} />
        </span>
      )}
    </>
  );
}

function Entwurf({ row }: { row: Zeile }) {
  const latest = row.latest;
  if (!latest) return <span className="text-xs text-muted">noch kein Entwurf</span>;
  return (
    <>
      <TonBadge zustand={zustand(SNAPSHOT_STATUS, latest.status)} />
      <span className="block text-xs text-muted">
        Revision {latest.revision}
        {row.revisions > 1 ? ` von ${row.revisions}` : ''}
        {latest.correction ? ' · berichtigt (Kz 10)' : ''}
      </span>
      {latest.transmittable ? null : (
        <span className="block text-xs text-red-700 dark:text-red-300">
          {istUeberholt(latest) ? ueberholtKurz(latest) : 'sperrende Abweichung'}
        </span>
      )}
      {vorjahrGeaendert(latest) > 0 ? (
        <span className="block text-xs text-amber-800 dark:text-amber-200">
          {vorjahrGeaendertText(vorjahrGeaendert(latest))}
        </span>
      ) : null}
    </>
  );
}

/** Zahl nach heutigem Stand, auch ohne Entwurf; ein Hinweis, keine Sperre. */
function Offen({ clientId, row }: { clientId: string; row: Zeile }) {
  const zahl = row.unpostedTransactions?.count ?? 0;
  if (zahl === 0) return null;
  return (
    <Link
      className="mt-0.5 block text-xs text-secondary underline"
      href={fibuHref(clientId, 'buchungen')}
    >
      {transaktionen(zahl)} nicht festgeschrieben
    </Link>
  );
}

function Elster({ row }: { row: Zeile }) {
  const vorgang = row.latestElster;
  if (!vorgang) return <span className="text-muted">{LEER}</span>;
  return (
    <>
      <TonBadge zustand={zustand(ELSTER_STATUS, vorgang.status)} />
      <span className="block text-muted">
        {text(ELSTER_MODUS, vorgang.mode)}
        {vorgang.returnCode !== null ? ` · Code ${vorgang.returnCode}` : ''}
      </span>
    </>
  );
}

export function VatAdvanceTable({
  clientId,
  overview,
  darfVerwalten = false,
}: {
  clientId: string;
  overview: Voranmeldungen;
  darfVerwalten?: boolean;
}) {
  if (overview.vatYear === null && overview.rows.length === 0) {
    return (
      <OhneUmsatzsteuerjahr
        clientId={clientId}
        jahr={overview.year}
        darfVerwalten={darfVerwalten}
      />
    );
  }
  if (overview.rows.length === 0) {
    return (
      <p className="px-4 py-6 text-sm text-muted">
        Für {overview.year} sind keine Voranmeldungen eingestellt (nur Jahreserklärung).
      </p>
    );
  }
  return (
    <table className="mt-2 w-full min-w-[56rem] text-sm">
      <thead>
        <tr className="border-b border-default bg-gray-50">
          <th className="th">Zeitraum</th>
          <th className="th">Fällig</th>
          <th className="th">Entwurf</th>
          <th className="th text-right">Kz 83 / Betrag</th>
          <th className="th">Prüfung</th>
          <th className="th">ELSTER</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border-subtle">
        {overview.rows.map((row) => {
          const latest = row.latest;
          return (
            <tr key={row.id} data-testid={`vat-row-${row.returnType}-${row.period}`}>
              <td className="px-3 py-2">
                {latest ? (
                  <Link
                    className="font-medium underline"
                    href={fibuHref(clientId, `steuern/voranmeldung/${latest.id}`)}
                  >
                    {abgabeBezeichnung(row)}
                  </Link>
                ) : (
                  <span className="font-medium">{abgabeBezeichnung(row)}</span>
                )}
                {row.returnType === 'VAT_ADVANCE' && !row.ended ? (
                  <span className="block text-xs text-muted">Zeitraum läuft noch</span>
                ) : null}
              </td>
              <td className="px-3 py-2">
                <Faelligkeit row={row} submitted={latest?.status === 'SUBMITTED'} />
              </td>
              <td className="px-3 py-2">
                <Entwurf row={row} />
                <Offen clientId={clientId} row={row} />
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {latest ? betrag(latest.amount) : LEER}
              </td>
              <td className="px-3 py-2 text-xs text-secondary">
                {latest?.reviewedAt
                  ? `${zeitpunktBerlin(latest.reviewedAt)}${latest.reviewedBy ? ` · ${latest.reviewedBy.name}` : ''}`
                  : LEER}
              </td>
              <td className="px-3 py-2 text-xs">
                <Elster row={row} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
