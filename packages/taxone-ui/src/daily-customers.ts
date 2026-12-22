// =============================================================================
// Kunden zur Wahl in der Tagesfrage und bei den festen Terminen (TX1-LST-001,
// TX1-TAG-001). Bei vielen Kunden bringt die Seite nur einen Teil mit; die übrigen
// findet die Suche.
// =============================================================================

import { useState } from 'react';
import type { DailyCheck, DailyCustomer, DailyCustomers } from '@taxone/core';
import type { TaxoneActions } from './actions';
import { useCustomerSearch } from './customer-search';

type Offered = Pick<DailyCheck, 'customers' | 'moreCustomers'>;

export interface DailyChoiceOfCustomers {
  /** Passend zur Suche; ohne Suche alle, die der Browser kennt. */
  shown: DailyCustomer[];
  /** So viele Kunden gibt es darüber hinaus. */
  more: number;
}

const payers = (rows: readonly DailyCustomer[]) => new Set(rows.map((row) => row.id)).size;

/** Die Kunden der Seite und dahinter die über die Suche gewählten. */
export function knownDailyCustomers(
  data: Offered,
  kept: readonly DailyCustomer[],
): DailyCustomer[] {
  const here = new Set(data.customers.map((customer) => customer.key));
  return [...data.customers, ...kept.filter((customer) => !here.has(customer.key))];
}

/** Welche Kunden zur Wahl stehen. Bis die Antwort da ist, die passenden unter den bekannten. */
export function dailyCustomerChoice(
  data: Offered,
  kept: readonly DailyCustomer[],
  text: string,
  found: (DailyCustomers & { text: string }) | null,
): DailyChoiceOfCustomers {
  const wanted = text.trim();
  const known = knownDailyCustomers(data, kept);
  if (!wanted)
    return {
      shown: known,
      more: Math.max(0, data.moreCustomers + payers(data.customers) - payers(known)),
    };
  if (found?.text === wanted)
    return { shown: found.customers, more: Math.max(0, found.total - payers(found.customers)) };
  const needle = wanted.toLocaleLowerCase('de');
  return {
    shown: known.filter(({ name, payer = '' }) =>
      `${name} ${payer}`.toLocaleLowerCase('de').includes(needle),
    ),
    more: 0,
  };
}

export function useDailyCustomers(data: Offered, find: TaxoneActions['findDailyCustomers']) {
  const [kept, setKept] = useState<readonly DailyCustomer[]>([]);
  const [found, setFound] = useState<(DailyCustomers & { text: string }) | null>(null);
  const partial = data.moreCustomers > 0;
  const search = useCustomerSearch(
    partial,
    (text) => find({ text }),
    (text, answer) => setFound({ text, ...answer }),
  );
  return {
    ...search,
    ...dailyCustomerChoice(data, kept, search.text, found),
    known: knownDailyCustomers(data, kept),
    partial,
    /** Über die Suche gewählt? So einer bleibt sichtbar, wenn die Suche geleert ist. */
    isKept: (key: string) => kept.some((customer) => customer.key === key),
    keep(customer: DailyCustomer) {
      if (!search.text.trim()) return;
      setKept((all) => [...all.filter(({ key }) => key !== customer.key), customer]);
      search.search('');
    },
  };
}
