import 'server-only';

// =============================================================================
// Seiten-Helfer von taxone (F5, ADR 0016).
//
//   /portal/taxone/**            fibuPortalSeite()
//     portalAuth → requirePortalModulePage('fibu'); der Mandant kommt nur aus
//     der Sitzung
//
// Danach liest die Seite wie in ./seite.ts.
// =============================================================================

import { cache } from 'react';
import { redirect } from 'next/navigation';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { requirePortalModulePage } from '@/server/settings/portal-module-page';
import { portalAkteurTx } from './akteur';
import { FIBU_SEITENRAHMEN, type FibuPortalSeite, type FibuSeitenErgebnis } from './seitenabruf';

export {
  fibuLesenOptional,
  fibuTenantLesen,
  type FibuLeseErgebnis,
  type FibuPortalSeite,
} from './seitenabruf';

/** Einstieg für `/portal/taxone/**`. */
export const fibuPortalSeite = cache(async function fibuPortalSeite(): Promise<
  FibuSeitenErgebnis<FibuPortalSeite>
> {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  await requirePortalModulePage('fibu');
  return FIBU_SEITENRAHMEN.portalSeite(session, (tx) => portalAkteurTx(tx, session));
});
