// =============================================================================
// Kunden zur Wahl im Beleg-Editor (TX1-LST-001). Die Seite bringt nur die ersten
// Kunden mit, dazu den des Entwurfs. Sind das alle, sucht der Browser selbst;
// sonst fragt die Suche den Server und bringt zu jedem Kunden die Stunden seiner
// Projekte mit, die das Kontingent braucht (TX1-PRJ-002).
// =============================================================================

import { useState } from 'react';
import type { EditorCustomers, EditorData } from '@taxone/core';
import { customerPage, type Customer } from '@taxone/core/client';
import type { TaxoneActions } from './actions';
import { useCustomerSearch } from './customer-search';

/** Was die letzte Suche beim Server fand. */
export interface FoundCustomers extends Pick<EditorCustomers, 'customers' | 'total'> {
  text: string;
}

export interface CustomerChoice {
  /** Die Kacheln, die der Editor zeigt. */
  shown: Customer[];
  /** So viele gibt es darüber hinaus zu dieser Suche. */
  more: number;
}

/** Brachte die Seite nicht alle Kunden mit? Dann findet die Suche die übrigen. */
export function customersMissing(data: Pick<EditorData, 'customers' | 'customerCount'>): boolean {
  return data.customers.length < data.customerCount;
}

/**
 * Welche Kunden der Editor zeigt. `known`: die der Seite samt denen, die er seither
 * geholt oder angelegt hat. Bis die Antwort auf eine Suche da ist, zeigt er die
 * passenden unter denen, die er kennt.
 */
export function customerChoice(
  data: Pick<EditorData, 'customers' | 'customerCount'>,
  known: readonly Customer[],
  text: string,
  found: FoundCustomers | null,
): CustomerChoice {
  const wanted = text.trim();
  if (wanted && customersMissing(data) && found?.text === wanted)
    return { shown: found.customers, more: Math.max(0, found.total - found.customers.length) };
  return {
    shown: customerPage(known, { text, offset: 0, limit: known.length }).customers,
    // Wie viele zu einer Suche noch fehlen, weiß erst die Antwort.
    more: wanted || !customersMissing(data) ? 0 : Math.max(0, data.customerCount - known.length),
  };
}

/** Fügt Kunden an oder ersetzt sie; wer schon da ist, behält seinen Platz. */
export function withCustomers(known: readonly Customer[], more: readonly Customer[]): Customer[] {
  const merged = new Map(known.map((customer) => [customer.id, customer]));
  for (const customer of more) merged.set(customer.id, customer);
  return [...merged.values()];
}

export function useEditorCustomers(
  data: EditorData,
  find: TaxoneActions['findEditorCustomers'],
  /** Der gespeicherte Entwurf: Seine Stunden zählen nicht mit. */
  documentId: string | undefined,
) {
  const [known, setKnown] = useState(data.customers);
  // Über die Suche geholt; die Seite bringt nur die Stunden ihrer eigenen Kunden mit.
  const [hours, setHours] = useState<Record<string, number>>({});
  const [found, setFound] = useState<FoundCustomers | null>(null);
  const partial = customersMissing(data);
  const search = useCustomerSearch(
    partial,
    (text) => find({ text, ...(documentId ? { documentId } : {}) }),
    (text, answer) => {
      setHours((current) => ({ ...current, ...answer.projectHours }));
      setFound({ text, customers: answer.customers, total: answer.total });
    },
  );

  return {
    known,
    hours,
    ...search,
    partial,
    ...customerChoice(data, known, search.text, found),
    /** Der gewählte oder eben angelegte Kunde bleibt bekannt, auch wenn die Suche geleert ist. */
    keep(customer: Customer) {
      setKnown((current) => withCustomers(current, [customer]));
      search.search('');
    },
    /** Ein Kunde über seine Kennung, wenn nötig vom Server; `null`, wenn es ihn nicht (mehr) gibt. */
    async byId(id: string | null): Promise<Customer | null> {
      const here = known.find((customer) => customer.id === id);
      if (here || !id || !partial) return here ?? null;
      const result = await find({ id, ...(documentId ? { documentId } : {}) });
      const customer = result.ok ? (result.data.customers[0] ?? null) : null;
      if (!result.ok || !customer) return null;
      setHours((current) => ({ ...current, ...result.data.projectHours }));
      setKnown((current) => withCustomers(current, [customer]));
      return customer;
    },
  };
}
