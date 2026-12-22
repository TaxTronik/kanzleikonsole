// =============================================================================
// Hülle jeder Portalseite: Sie nennt das Profil (Mandant und Kontakt), für das die
// Seite gerendert ist.
//
// Bei einem Klick auf einen Link behält Next das Portal-Layout und rendert nur
// die Seite. Hat dieselbe Person in einem anderen Tab das Profil gewechselt, gilt
// das Layout (Name, Navigation) noch für den früheren Mandanten, die Seite schon
// für den neuen. `ShownClientPage` vergleicht beide im Browser und zeigt bei einer
// Abweichung statt der Seite einen Hinweis; Formulare senden den Mandanten der
// Seite (lib/shown-client.ts).
//
// Die Angabe umschließt den Aufruf der Seite und gilt damit für jeden
// Rückgabezweig, auch für `notFound()`: Einen Vorgang des früheren Mandanten gibt es
// für den neuen nicht; „nicht gefunden“ wäre im alten Tab falsch. `portalAuth` liest
// je Anfrage nur einmal: Hülle und Seite sehen dieselbe Sitzung. Der Strukturtest
// shown-client-page.test.tsx meldet jede Portalseite ohne diese Hülle.
// =============================================================================

import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { PageNotFound, ShownClientPage } from '@/components/shown-client';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';

/** So kennzeichnet Next den Abbruch durch `notFound()`. */
const NOT_FOUND_DIGEST = 'NEXT_HTTP_ERROR_FALLBACK;404';

function notFoundPage(error: unknown): ReactNode {
  if (error instanceof Error && 'digest' in error && error.digest === NOT_FOUND_DIGEST) {
    return <PageNotFound />;
  }
  throw error;
}

/** Aufruf: `export default portalPage(MeineSeite);` */
export function portalPage<Args extends unknown[]>(render: (...args: Args) => Promise<ReactNode>) {
  return async function PortalPage(...args: Args) {
    const session = await portalAuth();
    if (!session?.user) redirect(await loginPath('portal'));
    const { clientId, contactId } = session.user;
    return (
      <ShownClientPage clientId={clientId} contactId={contactId}>
        {await render(...args).catch(notFoundPage)}
      </ShownClientPage>
    );
  };
}
