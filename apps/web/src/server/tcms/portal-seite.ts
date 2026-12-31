import 'server-only';

// =============================================================================
// Seiten-Helfer der Tax-CMS-Seiten im Portal (TCMS Stufe 3).
//
//   /portal/tcms/**              tcmsPortalSeite()
//     portalAuth → requirePortalModulePage('tcms'); der Mandant kommt nur aus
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
import { TCMS_SEITENRAHMEN, type TcmsPortalSeite, type TcmsSeitenErgebnis } from './seitenabruf';

export { tcmsLesen, tcmsNamenLesen, tcmsTenantLesen, type TcmsPortalSeite } from './seitenabruf';

/** Einstieg für `/portal/tcms/**`. */
export const tcmsPortalSeite = cache(async function tcmsPortalSeite(): Promise<
  TcmsSeitenErgebnis<TcmsPortalSeite>
> {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));
  await requirePortalModulePage('tcms');
  return TCMS_SEITENRAHMEN.portalSeite(session, (tx) => portalAkteurTx(tx, session));
});
