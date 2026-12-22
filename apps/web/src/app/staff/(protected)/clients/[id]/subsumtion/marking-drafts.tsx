'use client';

// =============================================================================
// Entwürfe im Seitenpanel der Subsumtion.
//
// Das Panel folgt der Auswahl im Sachverhalt: Jeder Klick und jede Textauswahl
// außerhalb der Markierung baut es ab. Eingaben liegen deshalb hier, je
// Markierung und Formular, und stehen beim erneuten Öffnen wieder da. Der
// Zustand gehört dem Provider; ein Tastendruck rendert so nur das Panel neu.
// =============================================================================

import {
  createContext,
  useContext,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';

type Drafts = Record<string, unknown>;
interface DraftStore {
  drafts: Drafts;
  setDrafts: Dispatch<SetStateAction<Drafts>>;
}

const DraftContext = createContext<DraftStore | null>(null);

export function MarkingDraftProvider({ children }: { children: ReactNode }) {
  const [drafts, setDrafts] = useState<Drafts>({});
  const store = useMemo(() => ({ drafts, setDrafts }), [drafts]);
  return <DraftContext.Provider value={store}>{children}</DraftContext.Provider>;
}

/** Wie `useState`, aber der Wert überlebt den Abbau des Panels. `null` = verwerfen. */
export function useDraft<T>(
  key: string,
  initial: T,
): [T, (next: T | ((current: T) => T) | null) => void] {
  const [local, setLocal] = useState<Drafts>({});
  const { drafts, setDrafts } = useContext(DraftContext) ?? {
    drafts: local,
    setDrafts: setLocal,
  };
  const read = (from: Drafts): T => (key in from ? (from[key] as T) : initial);
  return [
    read(drafts),
    (next) =>
      setDrafts((current) => {
        if (next === null) {
          const { [key]: _discarded, ...rest } = current;
          return rest;
        }
        const value = typeof next === 'function' ? (next as (v: T) => T)(read(current)) : next;
        return { ...current, [key]: value };
      }),
  ];
}
