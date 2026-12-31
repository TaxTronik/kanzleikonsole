import 'server-only';

// =============================================================================
// TCMS-NACHWEIS-001: Inhalt einer gesendeten Portal-Meldung, bis ihr Ausgang geklärt ist.
//
// Nur der Portalprozess schreibt und liest ihn. Er hat keinen Schlüssel der Secret-Box und
// leitet deshalb einen eigenen aus seinem Anmeldegeheimnis ab. Wechselt dieses, sind offene
// Meldungen nicht mehr lesbar: Sie werden nicht wiederholt, und der Worker löscht sie nach dem
// Wiederholungsfenster.
// =============================================================================

import { hkdfSync } from 'node:crypto';
import { env } from '@taxtronik/config';
import { openBox, sealBox } from '@taxtronik/crypto/box-v3';
import type { SecretContext } from '@taxtronik/crypto/secret-slots';

const schluessel = (): string =>
  Buffer.from(
    hkdfSync('sha256', env.AUTH_SECRET, '', 'taxtronik-tcms-portal-meldung-v1', 32),
  ).toString('base64');

const kontext = (tenantId: string, id: string): SecretContext => ({
  tenantId,
  scope: `tcms_portal_report/${id}`,
  field: 'payload_enc',
});

export const inhaltVerschluesseln = (tenantId: string, id: string, klartext: string): string =>
  sealBox(schluessel(), klartext, kontext(tenantId, id));

export const inhaltEntschluesseln = (tenantId: string, id: string, wert: string): string =>
  openBox(schluessel(), wert, kontext(tenantId, id));
