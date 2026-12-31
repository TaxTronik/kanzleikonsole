'use client';

import { useMemo, useState } from 'react';
import { useGwgIdentitySubjects } from './identity-subjects-context';
import type { PageVersion } from './record-draft';

/** Fassung der Seite; `value` ist je Seitenstand ein neues Objekt. */
export function usePageVersion<T extends object>(value: T, revision: string): PageVersion<T> {
  const { pageLoadedAt: loadedAt } = useGwgIdentitySubjects();
  return useMemo(() => ({ value, revision, loadedAt }), [value, revision, loadedAt]);
}

/**
 * Zustand einer Maske, der jedem neuen Stand der Seite folgt. Er wechselt schon beim Rendern,
 * damit nie eine alte Eingabe mit neuer Revision erscheint. `page` ist je Seitenstand ein
 * neues Objekt; die Revision allein erkennt eine Rücknahme nicht.
 */
export function usePageState<State, Page extends object>(
  page: Page,
  open: (page: Page) => State,
  adopt: (state: State, page: Page) => State,
) {
  const [state, setState] = useState(() => open(page));
  const [adopted, setAdopted] = useState(page);
  if (adopted !== page) {
    setAdopted(page);
    setState(adopt(state, page));
  }
  return [state, setState] as const;
}
