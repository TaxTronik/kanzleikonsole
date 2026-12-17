'use client';

import { ChevronRight, Plus, Search, Users } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import type { Customer } from '@taxone/core/client';
import { Empty } from './bits';
import { useTaxone } from './config';

const KIND_LABEL = { private: 'Privat', business: 'Firma', public: 'Behörde' } as const;

/** „· 2 Projekte": nur die, die noch laufen. */
function projectNote(customer: Customer): string {
  const open = (customer.projects ?? []).filter((project) => !project.archived).length;
  return open === 0 ? '' : ` · ${open === 1 ? '1 Projekt' : `${open} Projekte`}`;
}

export function CustomerList({ customers }: { customers: Customer[] }) {
  const { paths } = useTaxone();
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const visible = customers.filter((customer) =>
    `${customer.name} ${customer.city} ${customer.number}`.toLowerCase().includes(needle),
  );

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

      {customers.length > 5 ? (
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
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      ) : null}

      <div className="card mt-4 overflow-hidden">
        {visible.length === 0 ? (
          <Empty
            icon={Users}
            title={customers.length === 0 ? 'Noch keine Kunden' : 'Niemand gefunden'}
            text={
              customers.length === 0
                ? 'Kunden können Sie auch direkt beim Schreiben einer Rechnung anlegen.'
                : undefined
            }
          />
        ) : (
          <ul className="divide-y divide-border-subtle">
            {visible.map((customer) => (
              <li key={customer.id}>
                <Link href={paths.customer(customer.id)} className="tx1-row">
                  <span className="avatar" aria-hidden>
                    {customer.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="tx1-row-title block truncate">{customer.name}</span>
                    <span className="tx1-row-sub block truncate">
                      {[customer.street, `${customer.postalCode} ${customer.city}`.trim()]
                        .filter(Boolean)
                        .join(', ') || 'Anschrift fehlt noch'}
                      {projectNote(customer)}
                    </span>
                  </span>
                  <span className={customer.kind === 'private' ? 'badge-gray' : 'badge-brand'}>
                    {KIND_LABEL[customer.kind]}
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-disabled" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
