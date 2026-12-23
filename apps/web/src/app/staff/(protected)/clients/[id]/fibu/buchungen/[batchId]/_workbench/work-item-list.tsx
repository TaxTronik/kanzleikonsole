'use client';

// =============================================================================
// Transaktionsliste der Werkbank (Arbeitspositionen eines Stapels)
// Fachkatalog: FIBU-SOURCE-IMPORT-001 (ungeprüfter Entwurf)
//
// Quellstand (feat/fibu-modul @ 76ca3380): `TransactionRow` und Filter von
// `booking-batch-workbench.tsx`. Je Arbeitsposition: Buchungstag, Text,
// Betrag, Quelle, gebucht/offen und Belegstand. Heuristische Belegvorschläge
// sind nur Vorschläge; erst die gespeicherte Buchung bestätigt eine Zuordnung.
// Beträge, Tage und Quellen formatiert `@taxtronik/fibu-contract/anzeige`.
// =============================================================================

import { useMemo, useState } from 'react';
import {
  betrag,
  kalendertag,
  QUELLSYSTEM,
  text,
  type Arbeitsposten,
} from '@taxtronik/fibu-contract/anzeige';

type Filter = 'ALL' | 'OPEN' | 'BOOKED';

function documentState(item: Arbeitsposten): string {
  const active = item.documentMatches.filter((match) => match.disposition !== 'REJECTED');
  if (
    active.some(
      (match) => match.disposition === 'USER_CONFIRMED' || match.disposition === 'AUTO_CONFIRMED',
    )
  ) {
    return 'Beleg zugeordnet';
  }
  return active.length > 0 ? 'Belegvorschlag' : 'ohne Beleg';
}

function Row({
  item,
  active,
  onSelect,
}: {
  item: Arbeitsposten;
  active: boolean;
  onSelect: () => void;
}) {
  const booked = item.status === 'BOOKED';
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? 'true' : undefined}
        className={`w-full rounded px-3 py-2 text-left text-sm hover:bg-gray-50 ${active ? 'bg-gray-100' : ''}`}
      >
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate font-medium text-primary">{item.source.text}</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums text-primary">
            {betrag(item.source.bookingAmount ?? item.source.amount)}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="tabular-nums">{kalendertag(item.source.bookingDate)}</span>
          <span>{text(QUELLSYSTEM, item.source.sourceSystem)}</span>
          <span className={booked ? 'badge-green' : 'badge-yellow'}>
            {booked ? 'gebucht' : 'offen'}
          </span>
          <span>{documentState(item)}</span>
        </span>
      </button>
    </li>
  );
}

export function WorkItemList({
  items,
  selectedId,
  onSelect,
}: {
  items: readonly Arbeitsposten[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('de-DE');
    return items.filter((item) => {
      if (filter !== 'ALL' && item.status !== filter) return false;
      if (!needle) return true;
      return [item.source.text, item.source.counterparty ?? '', item.source.externalId]
        .join(' ')
        .toLocaleLowerCase('de-DE')
        .includes(needle);
    });
  }, [filter, items, query]);
  const open = items.filter((item) => item.status === 'OPEN').length;
  return (
    <section className="card flex max-h-[42rem] flex-col p-3" aria-labelledby="fibu-items-title">
      <div className="flex items-center justify-between px-2 pb-2">
        <h3 id="fibu-items-title" className="text-sm font-semibold text-primary">
          Transaktionen
        </h3>
        <span className={open > 0 ? 'badge-yellow' : 'badge-green'}>{open} offen</span>
      </div>
      <div className="flex gap-2 px-2 pb-2">
        <label className="sr-only" htmlFor="fibu-items-query">
          Transaktionen durchsuchen
        </label>
        <input
          id="fibu-items-query"
          className="input"
          placeholder="Zahlungspartner oder Zweck …"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <label className="sr-only" htmlFor="fibu-items-filter">
          Buchungsstand
        </label>
        <select
          id="fibu-items-filter"
          className="input w-36"
          value={filter}
          onChange={(event) => setFilter(event.target.value as Filter)}
        >
          <option value="ALL">Alle</option>
          <option value="OPEN">Offen</option>
          <option value="BOOKED">Gebucht</option>
        </select>
      </div>
      <ul className="flex-1 space-y-1 overflow-y-auto" aria-label="Transaktionen des Stapels">
        {visible.map((item) => (
          <Row
            key={item.id}
            item={item}
            active={item.id === selectedId}
            onSelect={() => onSelect(item.id)}
          />
        ))}
      </ul>
      {visible.length === 0 ? (
        <p className="px-2 py-6 text-center text-sm text-muted">Keine Transaktionen im Filter.</p>
      ) : null}
    </section>
  );
}
