'use client';

// =============================================================================
// Seitenweiter Rahmen für Rückmeldungen der fibu-Aktionen (ADR 0015, M4)
// Fachkatalog: FIBU-POST-STEPUP-001 (ungeprüfter Entwurf)
//
// `FibuFrame` legt den Rahmen um die Inhalte jeder fibu-Seite. Er besitzt den
// Speicher (`feedback-store.ts`) und die Übergang-Klammer um
// `router.refresh()`: Nur so lässt sich das Ende des Neuladens auch dann
// erkennen, wenn die auslösende Komponente dabei ersetzt wird. Meldungen ohne
// Platz zeigt der Rahmen oberhalb der Inhalte.
// =============================================================================

import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from 'react';
import { ActionFeedback } from './feedback';
import { FibuFeedbackStore } from './feedback-store';

export interface FibuFeedbackScopeValue {
  readonly store: FibuFeedbackStore;
  /** Läuft ein vom Rahmen gestartetes Neuladen? */
  readonly refreshing: boolean;
  /** Erfolgsmeldung des Platzes tragen und die Serverdaten neu laden. */
  readonly refreshAfterSuccess: (slot: string) => void;
}

const FibuFeedbackContext = createContext<FibuFeedbackScopeValue | null>(null);

/** Speicher, Neuladen und Abschluss eines Rahmens (auch als Ersatz ohne Rahmen). */
export function useFibuFeedbackScopeValue(): FibuFeedbackScopeValue {
  const router = useRouter();
  const [store] = useState(() => new FibuFeedbackStore());
  const [refreshing, startTransition] = useTransition();

  useEffect(() => {
    if (!refreshing) store.settle();
  }, [refreshing, store]);

  const refreshAfterSuccess = useCallback(
    (slot: string) => {
      store.carry(slot);
      startTransition(() => router.refresh());
    },
    [router, store],
  );

  return { store, refreshing, refreshAfterSuccess };
}

/** Rahmen des umgebenden `FibuFrame`, sonst `null`. */
export function useFibuFeedbackScope(): FibuFeedbackScopeValue | null {
  return useContext(FibuFeedbackContext);
}

function OrphanFeedback({ store }: { store: FibuFeedbackStore }) {
  const orphans = useSyncExternalStore(
    store.subscribe,
    () => store.orphanList(),
    () => store.orphanList(),
  );
  if (orphans.length === 0) return null;
  return (
    <div className="space-y-2" data-fibu-feedback="page">
      {orphans.map((feedback, index) => (
        <ActionFeedback key={`${index}:${feedback.text}`} feedback={feedback} />
      ))}
    </div>
  );
}

export function FibuFeedbackScope({ children }: { children: ReactNode }) {
  const value = useFibuFeedbackScopeValue();
  return (
    <FibuFeedbackContext.Provider value={value}>
      <OrphanFeedback store={value.store} />
      {children}
    </FibuFeedbackContext.Provider>
  );
}
