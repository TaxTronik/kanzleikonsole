// Hilfe für Render-Tests von Portalseiten: Jede Seite nennt ihr Profil und erscheint
// nur unter dem Layout desselben Profils (components/portal-page.tsx). Beim ersten
// Aufruf nimmt auch das Layout das Profil der Sitzung; der Test ersetzt dafür wie
// bisher `portalAuth`.
import type { ReactNode } from 'react';
import { ShownClientProvider } from '@/components/shown-client';
import { portalAuth } from '@/server/auth/portal';

/** Portalseite unter dem Layout der (ersetzten) Sitzung. */
export async function underPortalLayout(page: ReactNode | Promise<ReactNode>) {
  const content = await page;
  const user = (await portalAuth())?.user;
  return (
    <ShownClientProvider clientId={user?.clientId ?? ''} contactId={user?.contactId}>
      {content}
    </ShownClientProvider>
  );
}
