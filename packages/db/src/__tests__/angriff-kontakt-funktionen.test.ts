// =============================================================================
// Angriff als Kontakt: schreibende Funktionen mit Eigentümerrecht (SECURITY DEFINER).
// Fachkatalog: ACCESS-TENANT-RLS-001, REQ-LIFECYCLE-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { KONTEXT, uuid } from '../testing/probewelt';
import {
  alsAngreifer,
  EIGENER,
  herrichten,
  KANZLEI,
  KONTAKT,
  type Ergebnis,
} from './angriff-kontakt-welt';

const PERSON = uuid('vertraulich', 'staff_user');
/** Anderer Kontakt desselben Mandanten. */
const KOLLEGE = uuid('vertraulich', 'kontaktGesperrt');
const eigene = (tabelle: string) => `'${uuid('vertraulich', tabelle)}'`;

const einAngriff = (befehl: string, vorher = ''): Promise<Ergebnis> =>
  alsAngreifer(({ angriff }) => angriff(KONTEXT.kontakt, befehl, vorher));

const hinweis = (adresse: string) =>
  `SELECT app.upsert_client_contact_notification('${KANZLEI}', '${EIGENER}', '${PERSON}',
     'REQUEST_RESPONDED', 'Bitte neu anmelden', 'Probe', '${adresse}', 'request',
     ${eigene('request')}) AS angelegt`;

describe('Angriff als Kontakt: Hinweise an die Kanzlei', () => {
  it('legt einen Hinweis zur eigenen Anfrage an', async () => {
    const e = await einAngriff(
      hinweis(`/staff/clients/${EIGENER}/requests`),
      herrichten('DELETE FROM notification'),
    );
    expect(e.geschrieben ?? e.meldung).toEqual({ notification: 1 });
  });

  it.each([
    'https://anmeldung.example/kanzlei',
    '//anmeldung.example',
    'javascript:alert(1)',
    '/staff/%2e%2e/portal/x',
    '/staff/%252e%252e/portal/x',
  ])('schickt der Kanzlei keinen Hinweis mit der Adresse %s', async (adresse) => {
    const e = await einAngriff(hinweis(adresse), herrichten('DELETE FROM notification'));
    expect(e.geschrieben ?? {}).toEqual({});
  });

  it.each([
    ['TAX_NOTICE_APPEAL_REMINDER', 'tax_notice'],
    ['TAX_DEADLINE_REQUEST_PENDING', 'tax_deadline'],
    ['POA_EXPIRY_SOON', 'power_of_attorney'],
    ['INVOICE_OVERDUE', 'invoice'],
  ])('markiert die Warnung %s an die Kanzlei nicht als gelesen', async (art, tabelle) => {
    const e = await einAngriff(
      `SELECT app.resolve_client_contact_notifications('${KANZLEI}', '${tabelle}',
         ${eigene(tabelle)}) AS gelesen`,
      herrichten(
        'DELETE FROM notification WHERE client_id IS DISTINCT FROM ' + `'${EIGENER}'`,
        `UPDATE notification SET kind = '${art}', staff_id = '${PERSON}', read_at = NULL,
           resource_type = '${tabelle}', resource_id = ${eigene(tabelle)}`,
      ),
    );
    expect(e.geschrieben ?? {}).toEqual({});
  });

  it.each([
    ['PENDING', KONTAKT, 0],
    ['PENDING', KOLLEGE, 0],
    ['ACCEPTED', KONTAKT, 0],
    ['REJECTED', KONTAKT, 0],
    ['CANCELLED', KONTAKT, 1],
  ])('erledigt den Hinweis zu einer Terminanfrage %s von %s: %i', async (stand, wessen, zahl) => {
    const e = await einAngriff(
      `SELECT app.resolve_client_contact_notifications('${KANZLEI}', 'appointment_request',
         ${eigene('appointment_request')}) AS gelesen`,
      herrichten(
        'DELETE FROM notification WHERE client_id IS DISTINCT FROM ' + `'${EIGENER}'`,
        `UPDATE notification SET kind = 'APPOINTMENT_REQUESTED', staff_id = '${PERSON}',
           read_at = NULL, resource_type = 'appointment_request',
           resource_id = ${eigene('appointment_request')}`,
        `UPDATE appointment_request SET status = '${stand}', created_by_contact = '${wessen}'`,
      ),
    );
    expect(e.geschrieben ?? {}).toEqual(zahl ? { notification: zahl } : {});
  });
});

describe('Angriff als Kontakt: Funktionen für Personal und Systemprozesse', () => {
  it.each([
    [
      'client_create',
      `NULL::client_kind, 'Probe', NULL, NULL, NULL, NULL, NULL, 'DE', NULL,
       ARRAY['${PERSON}']::uuid[], ARRAY[]::uuid[]`,
    ],
    ['invoice_number_allocate', '2026'],
    ['mail_outbox_purge_terminal', `now() - interval '2 years', 10`],
    // Wie zu einem unbekannten Dokument.
    ['destroy_gwg_document_versions', eigene('document'), 'P0002'],
    ['reject_pending_portal_inbox_attachment', `${eigene('portal_inbox_attachment')}, 'Probe'`],
    [
      'upsert_staff_notification',
      `'${KANZLEI}', '${EIGENER}', '${PERSON}', 'REQUEST_RESPONDED', 'Probe', NULL, NULL,
       'request', ${eigene('request')}`,
    ],
  ])('ruft %s nicht auf', async (name, angaben, code = '42501') => {
    const e = await einAngriff(`SELECT app.${name}(${angaben})::text AS antwort`);
    expect(e.code, e.meldung).toBe(code);
  });
});
