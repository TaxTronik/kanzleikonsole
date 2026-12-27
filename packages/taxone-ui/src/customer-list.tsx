'use client';

import { ChevronRight, Plus, Search, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { CustomerPage } from '@taxone/core';
import { LIST_PAGE, customerPage, type Customer } from '@taxone/core/client';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { Empty, ErrorNote, Pager } from './bits';
import { useTaxone } from './config';

const KIND_LABEL = { private: 'Privat', business: 'Firma', public: 'Behörde' } as const;

/** „· 2 Projekte": nur die, die noch laufen. */
function projectNote(customer: Customer): string {
  const open = (customer.projects ?? []).filter((project) => !project.archived).length;
  return open === 0 ? '' : ` · ${open === 1 ? '1 Projekt' : `${open} Projekte`}`;
}

/** So lange wartet die Suche nach dem letzten Buchstaben, bevor sie fragt. */
const SEARCH_DELAY_MS = 250;

/**
 * Kundenliste mit Suche. Passen alle Kunden auf eine Seite, sucht der Browser
 * selbst; sonst fragt er seitenweise nach (TX1-LST-001).
 */
export function CustomerList({
  page,
  actions: hostActions,
}: {
  page: CustomerPage;
  actions: Pick<TaxoneActions, 'findCustomers'>;
}) {
  const actions = useActions(hostActions);
  const { paths } = useTaxone();
  const [query, setQuery] = useState('');
  // Was zuletzt nachgeladen wurde; `null`: die Seite, die der Server mitgab.
  const [loaded, setLoaded] = useState<CustomerPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Nur die Antwort auf die letzte Frage zählt.
  const turn = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const whole = page.pages === 1;
  const shown = whole
    ? {
        ...page,
        ...customerPage(page.customers, { text: query, offset: 0, limit: LIST_PAGE }),
      }
    : (loaded ?? page);

  function load(text: string, wanted: number) {
    clearTimeout(timer.current);
    const asked = (turn.current += 1);
    startTransition(async () => {
      const result = await actions.findCustomers({ text, page: wanted });
      if (asked !== turn.current) return;
      if (!result.ok) return setError(result.error);
      setError(null);
      setLoaded(result.data);
    });
  }

  function search(text: string) {
    setQuery(text);
    if (whole) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => load(text, 1), SEARCH_DELAY_MS);
  }

  return (
    <div className="tx1-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="tx1-h1">Kunden</h1>
          <p className="tx1-lead">Wem Sie Rechnungen und Angebote schreiben.</p>
        </div>
        <Link href={paths.newCustomer} className="btn-primary tx1-btn-lg">
          <Plus className="h-4 w-4" aria-hidden />
          Neuer Kunde
        </Link>
      </div>

      {page.all > 5 ? (
        <div className="relative mt-6">
          <Search
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-disabled"
            aria-hidden
          />
          <input
            className="input pl-9"
            type="search"
            placeholder="Name oder Ort"
            aria-label="Kunden durchsuchen"
            value={query}
            onChange={(event) => search(event.target.value)}
          />
        </div>
      ) : null}

      {error ? (
        <div className="mt-4">
          <ErrorNote message={error} />
        </div>
      ) : null}

      <div className="card mt-4 overflow-hidden" aria-busy={pending}>
        {shown.customers.length === 0 ? (
          <Empty
            icon={Users}
            title={page.all === 0 ? 'Noch keine Kunden' : 'Niemand gefunden'}
            text={
              page.all === 0
                ? 'Kunden können Sie auch direkt beim Schreiben einer Rechnung anlegen.'
                : undefined
            }
          />
        ) : (
          <ul className="divide-y divide-border-subtle">
            {shown.customers.map((customer) => (
              <li key={customer.id}>
                <Link href={paths.customer(customer.id)} className="tx1-row">
                  <span className="avatar" aria-hidden>
                    {customer.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="tx1-row-body">
                    <span className="tx1-row-text">
                      <span className="tx1-row-title block">{customer.name}</span>
                      <span className="tx1-row-sub block">
                        {[customer.street, `${customer.postalCode} ${customer.city}`.trim()]
                          .filter(Boolean)
                          .join(', ') || 'Anschrift fehlt noch'}
                        {projectNote(customer)}
                      </span>
                    </span>
                    <span className={customer.kind === 'private' ? 'badge-gray' : 'badge-brand'}>
                      {KIND_LABEL[customer.kind]}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-disabled" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Pager
          info={shown}
          label="Kunden"
          disabled={pending}
          to={{ load: (next) => load(query, next) }}
        />
      </div>
    </div>
  );
}
