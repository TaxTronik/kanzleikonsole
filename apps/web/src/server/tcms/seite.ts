import 'server-only';

// =============================================================================
// Seiten-Helfer der Tax-CMS-Oberflächen der Kanzlei (TCMS Stufe 3); das Gegenstück
// des Portals ist ./portal-seite.ts.
//
// Jede TCMS-Seite beginnt mit genau einem dieser Einstiege:
//
//   /staff/clients/[id]/tcms/**  tcmsMandantSeite(id)
//     requireClientPageAccess(id) ZUERST (Guard: client-page-authz.test.ts),
//     dann requireStaffModulePage('tcms')
//   /staff/tcms/**               tcmsKanzleiSeite()  (Portfolio, Arbeitskorb:
//     Akteur + Mandantenliste über kanzleiMandantenListeTx)
//                                tcmsAdminSeite()    (Audit: nur Admin/Partner,
//     Akteur ohne Mandantenbezug)
//
// Danach liest die Seite über `tcmsLesen(seite, ENDPUNKTE.x, …)`; Namen löst
// `tcmsNamenLesen(seite, ids)` auf. Prüfkette nach dem Einstieg, Bindung,
// Wartezeit und Fehlerfälle: server/dienstanbindung/seite.ts. `if (!x.ok) return
// <TcmsZustand zustand={x.zustand} />;`
// =============================================================================

import { cache } from 'react';
import { requireClientPageAccess } from '@/server/auth/client-page-access';
import { requireStaffPage } from '@/server/auth/staff-page';
import { requireStaffModulePage } from '@/server/settings/module-page';
import { kanzleiAkteurTx, kanzleiMandantenListeTx } from './akteur';
import {
  TCMS_SEITENRAHMEN,
  type TcmsAdminSeite,
  type TcmsKanzleiSeite,
  type TcmsMandantSeite,
  type TcmsSeitenErgebnis,
} from './seitenabruf';

export {
  tcmsLesen,
  tcmsLesenOptional,
  tcmsNamenLesen,
  tcmsTenantLesen,
  type TcmsKanzleiSeite,
  type TcmsLeseErgebnis,
  type TcmsMandantSeite,
} from './seitenabruf';

/**
 * Einstieg für `/staff/clients/[id]/tcms/**`. Muss der erste Aufruf der
 * Seite (bzw. des Layouts) sein, mit der ID aus `params`.
 */
export const tcmsMandantSeite = cache(async function tcmsMandantSeite(
  clientId: string,
): Promise<TcmsSeitenErgebnis<TcmsMandantSeite>> {
  const session = await requireClientPageAccess(clientId);
  await requireStaffModulePage('tcms');
  return TCMS_SEITENRAHMEN.mandantSeite(session, clientId, (tx, mandantId) =>
    kanzleiAkteurTx(tx, session, { mandantId }),
  );
});

/** Einstieg für `/staff/tcms` (Portfolio) und Arbeitskorb-Seiten. */
export const tcmsKanzleiSeite = cache(async function tcmsKanzleiSeite(): Promise<
  TcmsSeitenErgebnis<TcmsKanzleiSeite>
> {
  const session = await requireStaffPage();
  await requireStaffModulePage('tcms');
  return TCMS_SEITENRAHMEN.kanzleiSeite<TcmsKanzleiSeite>(session, async (tx) => ({
    art: 'KANZLEI',
    ...(await kanzleiMandantenListeTx(tx, session)),
  }));
});

/** Einstieg für kanzleiweite Verwaltungsseiten (Audit) unter `/staff/tcms/**`. */
export const tcmsAdminSeite = cache(async function tcmsAdminSeite(): Promise<
  TcmsSeitenErgebnis<TcmsAdminSeite>
> {
  const session = await requireStaffPage({ admin: true, deniedRedirect: '/staff/tcms' });
  await requireStaffModulePage('tcms');
  return TCMS_SEITENRAHMEN.kanzleiSeite<TcmsAdminSeite>(session, async (tx) => ({
    art: 'ADMIN',
    akteur: await kanzleiAkteurTx(tx, session, { mandantId: null }),
  }));
});
