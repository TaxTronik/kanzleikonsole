'use client';

// =============================================================================
// Angaben im Browser: Räumen beim Abmelden und bei einer anderen Person
// (lib/browser-data.ts).
// =============================================================================

import { useEffect, type ComponentProps } from 'react';
import { usePathname } from 'next/navigation';
import {
  BROWSER_OWNER_KEY,
  claimBrowserData,
  clearBrowserDataForLogout,
  prepareEditorCleanup,
  stopForeignEditors,
} from '@/lib/browser-data';

/**
 * Formular zum Abmelden. Es bleibt ein normales POST-Formular (auch ohne
 * JavaScript); das Räumen läuft davor und hält das Abmelden nie auf.
 */
export function LogoutForm(props: Omit<ComponentProps<'form'>, 'method' | 'onSubmit'>) {
  return <form {...props} method="post" onSubmit={clearBrowserDataForLogout} />;
}

/**
 * Steht im Portal-Layout vor dem Seiteninhalt: Effekte laufen in der Reihenfolge
 * des Baums, und beim Profilwechsel legt ein offener Editor seinen Stand noch beim
 * Abbau ab. So ist geräumt, bevor der nächste Editor einen Stand liest.
 */
export function BrowserDataOwner({ owner, editorPath }: { owner: string; editorPath: string }) {
  const onEditorPages = usePathname().startsWith(editorPath);

  useEffect(() => {
    claimBrowserData(owner);
    function onStorage(event: StorageEvent): void {
      if (event.key === null || event.key === BROWSER_OWNER_KEY) stopForeignEditors(owner);
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [owner]);

  useEffect(() => {
    if (!onEditorPages) return;
    prepareEditorCleanup().then(
      () => stopForeignEditors(owner),
      // Nicht geladen: Das Abmelden in diesem Tab räumt beim Verlassen der Seite nach.
      () => undefined,
    );
  }, [onEditorPages, owner]);

  return null;
}
