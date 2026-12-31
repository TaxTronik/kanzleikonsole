// Fachkatalog: ACCESS-TENANT-RLS-001
// =============================================================================
// Ein übernommener Portalprozess schreibt in seine erlaubten Spalten Werte, die die
// Anwendung nie schreibt und mit denen die Kanzlei danach falsch arbeitet.
// =============================================================================
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { rollenUrl } from '../testing/portalanmeldung';
import {
  LEERE_EINWILLIGUNG,
  portalwelt,
  WIDERRUFSVERMERK,
  type Portalwelt,
} from './angriff-portal-welt';

let welt: Portalwelt;
beforeAll(async () => {
  welt = await portalwelt();
  await welt.anmelden(welt.eigenes);
});
afterAll(() => welt.schliessen());

// Ohne `public.` träfen die Anweisungen die Sichten im Schema portal, in die niemand schreibt.
describe('Werte aus dem Portalprozess', () => {
  // DSGVO-CONSENT-SNAPSHOT-001: Es gilt der jüngste Eintrag nach created_at. Vordatiert überdauerte
  // ein Widerruf die Einwilligung, die die Kanzlei danach einträgt.
  it('datiert einen Widerruf nicht selbst', async () => {
    const eintragen = (db: Portalwelt['portal'], widerruf: boolean, zeit: string) =>
      db.query(
        `INSERT INTO public.client_consent (tenant_id, client_id, notice_version, notice_snapshot,
                consents, source, signed_by_name, signed_by_contact, is_revocation, note, created_at)
         VALUES ($1, $2, 1, 'Text', $6, 'PORTAL', 'Max Beispiel', $3, $4,
                 '${WIDERRUFSVERMERK}',
                 (now() + $5::interval) AT TIME ZONE 'UTC')`,
        [
          ...[welt.kanzlei, welt.eigenes.client, welt.eigenes.kontakt, widerruf, zeit],
          JSON.stringify(widerruf ? LEERE_EINWILLIGUNG : { marketing: { postal: true } }),
        ],
      );
    const app = new Client({ connectionString: rollenUrl('taxtronik_app') });
    await app.connect();
    try {
      await app.query(
        `SELECT set_config('app.current_tenant_id', $1, false),
                set_config('app.current_actor_type', 'SYSTEM', false)`,
        [welt.kanzlei],
      );
      await eintragen(app, false, '0');
      for (const zeit of ['4 minutes', '10 years', '-10 years']) {
        await app.query('SELECT pg_sleep(0.01)'); // created_at zählt Millisekunden
        await eintragen(welt.portal, true, zeit);
        await app.query('SELECT pg_sleep(0.01)');
        await eintragen(app, false, '0');
        const { rows } = await welt.admin.query(
          `SELECT is_revocation, abs(extract(epoch FROM created_at - now() AT TIME ZONE 'UTC')) < 60 AS jetzt
             FROM public.client_consent WHERE client_id = $1 ORDER BY created_at DESC LIMIT 2`,
          [welt.eigenes.client],
        );
        expect(rows).toEqual([
          { is_revocation: false, jetzt: true },
          { is_revocation: true, jetzt: true },
        ]);
      }
    } finally {
      await app.end();
    }
  });

  /** Legt Dokument und erste Fassung an; der Speicherort ist gültig und gehört noch niemandem. */
  const fassung = async (classification: string, bereich: string, ergebnis?: string) => {
    const { rows } = await welt.portal.query<{ id: string }>(
      `INSERT INTO public.document (tenant_id, client_id, title, classification, mime_type, origin,
                             shared_with_client_at, updated_at)
       VALUES ($1, $2, 'Beleg', $3::document_classification, 'application/pdf', 'PORTAL_UPLOAD',
               now(), now())
       RETURNING id`,
      [welt.kanzlei, welt.eigenes.client, classification],
    );
    const dokument = rows[0]!.id;
    const angelegt = await welt.portal.query<{ id: string }>(
      `INSERT INTO public.document_version (document_id, version_no, storage_bucket, storage_key, sha256,
         size_bytes, mime_type, created_by_id${ergebnis ? ', scan_status' : ''})
       VALUES ($1, 1, $2, $3, sha256('x'), 1, 'application/pdf', $4
               ${ergebnis ? `, '${ergebnis}'` : ''})
       RETURNING id`,
      [
        dokument,
        bereich === 'none' ? 'general' : bereich,
        `tenants/${welt.kanzlei}/${bereich}/2026/01/${dokument}.bin`,
        welt.eigenes.kontakt,
      ],
    );
    return { dokument, version: angelegt.rows[0]!.id };
  };

  // Kanzlei, Worker und fibu lesen nur Fassungen mit CLEAN; das Ergebnis trägt der Worker ein.
  // Fachkatalog: DOC-UPLOAD-JOURNAL-001
  it('trägt für eine nie geprüfte Datei kein Prüfergebnis ein', async () => {
    for (const ergebnis of ['CLEAN', 'INFECTED', 'SCAN_ERROR', 'BLOCKED']) {
      await expect(fassung('GENERAL', 'none', ergebnis), ergebnis).rejects.toMatchObject({
        code: '42501',
      });
    }
    // Gegenprobe: ungeprüft nimmt die Datenbank dieselbe Fassung an, ändern darf sie niemand.
    const { version } = await fassung('GENERAL', 'none');
    await expect(
      welt.portal.query(
        `UPDATE public.document_version SET scan_status = 'CLEAN', scan_completed_at = now() WHERE id = $1`,
        [version],
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  // Eine erneute Übergabe nimmt den Urheber aus der Bindung und nennt ihn fibu.
  // Fachkatalog: FIBU-NACHWEIS-001, FIBU-AKTEUR-001
  it('gibt einen eigenen Beleg nicht als Beleg einer Person der Kanzlei aus', async () => {
    const { dokument, version } = await fassung('GOBD_INVOICE', 'gobd');
    const binde = (vonArt: string, vonId: string) =>
      welt.portal.query(
        `INSERT INTO public.fibu_document_reference (tenant_id, client_id, document_id, document_version_id,
           sha256, fibu_subject, fibu_beleg_zweck, created_by, von_art, von_id)
         VALUES ($1, $2, $3, $4, sha256('x'), 'BELEG', 'TAXONE_EINGANG', $5, $6, $7)`,
        [welt.kanzlei, welt.eigenes.client, dokument, version, welt.eigenes.kontakt, vonArt, vonId],
      );
    await expect(binde('KANZLEI', welt.person)).rejects.toMatchObject({ code: '42501' });
    await binde('MANDANT', welt.eigenes.kontakt);
  });
});
