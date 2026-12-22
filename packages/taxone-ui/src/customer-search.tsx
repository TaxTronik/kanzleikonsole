// =============================================================================
// Kunden suchen, wenn die Seite nicht alle mitbringt (TX1-LST-001): gemeinsam für
// Beleg-Editor, Tagesfrage und feste Termine. Gefragt wird der Server kurz nach
// dem letzten Buchstaben.
// =============================================================================

import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ActionFailure } from './actions';
import { ErrorNote } from './bits';

/** So lange wartet die Suche nach dem letzten Buchstaben, bevor sie fragt. */
const SEARCH_DELAY_MS = 250;

export interface CustomerSearch {
  text: string;
  search(next: string): void;
  searching: boolean;
  error: string | null;
}

/** `partial`: Die Seite brachte nicht alle mit, also fragt die Suche den Server. */
export function useCustomerSearch<T>(
  partial: boolean,
  ask: (text: string) => Promise<{ ok: true; data: T } | ActionFailure>,
  onFound: (text: string, found: T) => void,
): CustomerSearch {
  const [text, setText] = useState('');
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Nur die Antwort auf die letzte Frage zählt.
  const turn = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function search(next: string) {
    setText(next);
    clearTimeout(timer.current);
    const asked = (turn.current += 1);
    const wanted = next.trim();
    if (!partial || !wanted) {
      setSearching(false);
      setError(null);
      return;
    }
    setSearching(true);
    timer.current = setTimeout(() => {
      void ask(wanted).then((result) => {
        if (asked !== turn.current) return;
        setSearching(false);
        if (!result.ok) {
          setError(
            result.lost ? 'Die Suche hat gerade nicht geklappt. Bitte noch einmal.' : result.error,
          );
          return;
        }
        setError(null);
        onFound(wanted, result.data);
      });
    }, SEARCH_DELAY_MS);
  }

  return { text, search, searching, error };
}

/** Das Suchfeld und, wenn die Suche scheiterte, warum. */
export function CustomerSearchField({ text, search, error }: CustomerSearch) {
  return (
    <>
      <div className="relative">
        <Search
          className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-disabled"
          aria-hidden
        />
        <input
          className="input pl-9"
          type="search"
          placeholder="Kunde suchen"
          aria-label="Kunde suchen"
          value={text}
          onChange={(event) => search(event.target.value)}
        />
      </div>
      {error ? <ErrorNote message={error} /> : null}
    </>
  );
}

/** Was bei den Kunden steht, wenn die Auswahl nicht alle zeigt. */
export function customerNote({
  text,
  shown,
  more,
  searching,
}: Pick<CustomerSearch, 'text' | 'searching'> & {
  shown: readonly unknown[];
  more: number;
}): string {
  if (searching) return 'Die Suche läuft …';
  if (text.trim() && shown.length === 0) return 'Niemand gefunden.';
  if (more === 0) return '';
  const rest = more === 1 ? 'Einen weiteren Kunden' : `${more} weitere Kunden`;
  return text.trim()
    ? `${rest} zeigt die Suche, wenn Sie mehr vom Namen eingeben.`
    : `${rest} finden Sie über die Suche.`;
}
