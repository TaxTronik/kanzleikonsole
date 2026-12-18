'use client';

// =============================================================================
// Name der Instanz für Client-Komponenten (E21).
//
// Das Portal-Layout liest den angezeigten Namen serverseitig
// (server/settings/instanz-name.ts) und stellt ihn hier bereit. Gedacht für
// Client-Komponenten ohne eigenen Serverzugriff, etwa die Fehlergrenze des
// Portals, die im Layout gerendert wird. Seiten und Formulare bekommen den
// Namen sonst als Prop. Außerhalb eines Providers gilt der zentrale Rückfall.
// =============================================================================

import { createContext, useContext, type ReactNode } from 'react';
import { INSTANZ_NAME_RUECKFALL } from '@taxtronik/db/instanz-name';

const InstanzNameContext = createContext<string>(INSTANZ_NAME_RUECKFALL);

export function InstanzNameProvider({ name, children }: { name: string; children: ReactNode }) {
  return <InstanzNameContext.Provider value={name}>{children}</InstanzNameContext.Provider>;
}

/** Angezeigter Name der Instanz; ohne Provider der Rückfall „Kanzlei“. */
export function useInstanzName(): string {
  return useContext(InstanzNameContext);
}
