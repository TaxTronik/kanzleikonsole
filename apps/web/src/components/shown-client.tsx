'use client';

// =============================================================================
// Angezeigter Mandant für Portalformulare (lib/shown-client.ts).
//
// Der Wert kommt wie der Mandantenname in der Seitenleiste aus dem
// Portal-Layout. Bei einem Profilwechsel hängt das Layout den Seitenbaum über
// den Schlüssel des Kontakts neu ein: Eingaben für den früheren Mandanten
// bleiben nicht im Formular stehen.
// =============================================================================

import { createContext, useContext, type ReactNode } from 'react';
import { SHOWN_CLIENT_FIELD } from '@/lib/shown-client';

// Ohne Provider leer: Der Server lehnt den Vorgang ab, statt ihn zuzuordnen.
const ShownClientContext = createContext('');

export function ShownClientProvider({
  clientId,
  children,
}: {
  clientId: string;
  children: ReactNode;
}) {
  return <ShownClientContext.Provider value={clientId}>{children}</ShownClientContext.Provider>;
}

export function useShownClientId(): string {
  return useContext(ShownClientContext);
}

/** Verstecktes Feld für Formulare, die etwas Neues anlegen oder umstellen. */
export function ShownClientField() {
  return <input type="hidden" name={SHOWN_CLIENT_FIELD} value={useShownClientId()} />;
}
