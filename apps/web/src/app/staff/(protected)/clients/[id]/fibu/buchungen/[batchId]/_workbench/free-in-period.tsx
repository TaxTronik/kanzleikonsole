'use client';

// =============================================================================
// Transaktionen im Zeitraum des Stapels, die in keinem Stapel stehen
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-SOURCE-IMPORT-001, FIBU-UNIT-001,
// FIBU-POST-IMMUTABLE-001 (ungeprüfte Entwürfe)
//
// Im offenen Stapel holt „Daten ergänzen“ sie nach; Transaktionen ohne Betrieb nur
// auf ausdrücklichen Wunsch. Ein festgeschriebener Stapel nimmt nichts mehr auf:
// Dann entsteht mit einem Klick ein Nachtragsstapel desselben Betriebs und Zeitraums.
// =============================================================================

import Link from 'next/link';
import { bankkontenHref } from '@/server/fibu/taxone/pfade';
import { PossibleDuplicatesNote, transaktionen } from '../../../_components/free-transactions';
import type { StapelDetail } from './typen';

export interface FreeInPeriodHandlers {
  readonly onSupplement: () => void;
  readonly onUnassigned: () => void;
}

function OpenBatchHelp({
  count,
  withoutUnit,
  canBook,
  busy,
  onUnassigned,
}: {
  count: number;
  withoutUnit: number;
  canBook: boolean;
  busy: boolean;
  onUnassigned: () => void;
}) {
  if (!canBook) return null;
  return (
    <>
      {count > withoutUnit ? <p>Mit „Daten ergänzen“ kommen sie in diesen Stapel.</p> : null}
      {withoutUnit > 0 ? (
        <>
          <p>
            {withoutUnit} davon {withoutUnit === 1 ? 'nennt' : 'nennen'} keinen Betrieb und{' '}
            {withoutUnit === 1 ? 'wird' : 'werden'} nur auf Wunsch übernommen.
          </p>
          <button type="button" className="btn-secondary" disabled={busy} onClick={onUnassigned}>
            Transaktionen ohne Betrieb übernehmen
          </button>
        </>
      ) : null}
    </>
  );
}

function PostedBatchHelp({
  locked,
  canBook,
  busy,
  onSupplement,
}: {
  locked: boolean;
  canBook: boolean;
  busy: boolean;
  onSupplement: () => void;
}) {
  if (locked) {
    return (
      <p>
        Das Wirtschaftsjahr ist gesperrt. Ein Nachtragsstapel ist erst möglich, wenn es wieder offen
        ist.
      </p>
    );
  }
  return (
    <>
      <p>Dieser Stapel ist festgeschrieben. Ein Nachtragsstapel nimmt sie auf.</p>
      {canBook ? (
        <button type="button" className="btn-secondary" disabled={busy} onClick={onSupplement}>
          Nachtragsstapel anlegen
        </button>
      ) : null}
    </>
  );
}

export function FreeInPeriod({
  clientId,
  detail,
  canBook,
  busy,
  handlers,
}: {
  clientId: string;
  detail: StapelDetail;
  canBook: boolean;
  busy: boolean;
  handlers: FreeInPeriodHandlers;
}) {
  const { batch, freeTransactions } = detail;
  if (!freeTransactions) return null;
  const { count, withoutMoneyAccount, withoutBusinessUnit, possibleDuplicates } = freeTransactions;
  return (
    <>
      {count > 0 ? (
        <section className="alert-warning space-y-2" aria-label="Transaktionen ohne Stapel">
          <p>
            {transaktionen(count)} dieses Zeitraums {count === 1 ? 'steht' : 'stehen'} in keinem
            Stapel und {count === 1 ? 'fehlt' : 'fehlen'} in Büchern und Meldungen.
          </p>
          {withoutMoneyAccount > 0 ? (
            <p>
              {withoutMoneyAccount} davon {withoutMoneyAccount === 1 ? 'braucht' : 'brauchen'}{' '}
              zuerst ein Geldkonto am Bankkonto:{' '}
              <Link className="underline" href={bankkontenHref(clientId)}>
                Bankkonto zuordnen
              </Link>
            </p>
          ) : null}
          {batch.status === 'POSTED' ? (
            <PostedBatchHelp
              locked={batch.fiscalYearLocked}
              canBook={canBook}
              busy={busy}
              onSupplement={handlers.onSupplement}
            />
          ) : (
            <OpenBatchHelp
              count={count}
              withoutUnit={withoutBusinessUnit}
              canBook={canBook}
              busy={busy}
              onUnassigned={handlers.onUnassigned}
            />
          )}
        </section>
      ) : null}
      <PossibleDuplicatesNote count={possibleDuplicates} />
    </>
  );
}
