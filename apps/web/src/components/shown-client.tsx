'use client';

// =============================================================================
// Angezeigter Mandant für Portalformulare (lib/shown-client.ts).
//
// Das Portal-Layout nennt den Mandanten, dessen Name in der Seitenleiste steht.
// Bei einem Profilwechsel hängt es den Seitenbaum über den Schlüssel des Kontakts
// neu ein: Eingaben für den früheren Mandanten bleiben nicht im Formular stehen.
// Wechselt das Profil in einem anderen Tab, rendert Next hier nur die Seite neu.
// Jede Portalseite nennt deshalb ihr eigenes Profil (portal-page.tsx); weicht es
// vom Layout ab, erscheint sie nicht. Verglichen wird auch der Kontakt: Im anderen
// Tab kann sich eine andere Person desselben Mandanten angemeldet haben.
// =============================================================================

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { SHOWN_CLIENT_FIELD } from '@/lib/shown-client';

interface ShownProfile {
  clientId: string;
  /** Nennt das Portal-Layout; ohne ihn erscheint keine `ShownClientPage`. */
  contactId?: string | undefined;
}

// Ohne Provider leer: Der Server lehnt den Vorgang ab, statt ihn zuzuordnen.
const ShownProfileContext = createContext<ShownProfile>({ clientId: '' });

export function ShownClientProvider({
  clientId,
  contactId,
  children,
}: ShownProfile & { children: ReactNode }) {
  const profile = useMemo(() => ({ clientId, contactId }), [clientId, contactId]);
  return <ShownProfileContext.Provider value={profile}>{children}</ShownProfileContext.Provider>;
}

export function useShownClientId(): string {
  return useContext(ShownProfileContext).clientId;
}

export function useShownContactId(): string | undefined {
  return useContext(ShownProfileContext).contactId;
}

/** Steht statt der Seite, wenn sie nicht mehr zum angezeigten Profil gehört. */
export function ProfileSwitchedNotice() {
  return (
    <div className="p-8 max-w-2xl">
      <h1 className="text-2xl font-bold text-primary mb-4">Mandantenprofil gewechselt</h1>
      <div className="alert-warning" role="status">
        <p>
          In einem anderen Tab wurde das Mandantenprofil gewechselt. Bitte laden Sie die Seite neu,
          um mit dem aktuellen Profil weiterzuarbeiten.
        </p>
        <button
          type="button"
          className="btn-secondary mt-3"
          onClick={() => window.location.reload()}
        >
          Seite neu laden
        </button>
      </div>
    </div>
  );
}

/**
 * Inhalt einer Portalseite, die für dieses Profil gerendert ist. Unter dem Layout
 * eines anderen Profils (oder ohne dessen Angabe) steht statt der Seite ein
 * Hinweis; Neuladen holt Layout und Seite für dasselbe Profil.
 */
export function ShownClientPage({
  clientId,
  contactId,
  children,
}: Required<ShownProfile> & { children: ReactNode }) {
  const shown = useContext(ShownProfileContext);
  if (shown.clientId !== clientId || shown.contactId !== contactId) {
    return <ProfileSwitchedNotice />;
  }
  return children;
}

/** „Seite nicht gefunden“, erst wenn die Seite unter dem passenden Layout steht. */
export function PageNotFound(): never {
  notFound();
}

/** Verstecktes Feld für Formulare, die etwas Neues anlegen oder umstellen. */
export function ShownClientField() {
  return <input type="hidden" name={SHOWN_CLIENT_FIELD} value={useShownClientId()} />;
}
