// =============================================================================
// Angriff als Kontakt: Dokumente und Nachweise der Kanzlei.
// Fachkatalog: DOC-VERSION-IMMUTABILITY-001, DOC-PORTAL-SHARING-001, TCMS-NACHWEIS-001,
// ACCESS-TENANT-RLS-001, DOC-RETENTION-CLASS-001, CLIENT-ASSISTANCE-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { KONTEXT, uuid } from '../testing/probewelt';
import {
  alsAngreifer,
  EIGENER,
  FREIES_DOKUMENT,
  herrichten,
  KANZLEI,
  KONTAKT,
  type Ergebnis,
} from './angriff-kontakt-welt';

const DOKUMENT = uuid('vertraulich', 'document');
const PERSON = uuid('vertraulich', 'staff_user');
const SCHLUESSEL = `tenants/${KANZLEI}/none/2026/01`;

/** Von der Kanzlei hochgeladen und freigegeben, geprüfte und festgeschriebene Fassung. */
const KANZLEIDOKUMENT = herrichten(
  FREIES_DOKUMENT,
  `UPDATE document SET form_submission_id = NULL, form_field_key = NULL, origin = 'STAFF_UPLOAD',
     classification = 'GOBD_TAX', shared_with_client_at = now(), shared_by_staff = '${PERSON}'`,
  `UPDATE document_version SET immutable = true, scan_status = 'CLEAN', scan_completed_at = now(),
     storage_version_id = 'v1', created_by_id = '${PERSON}'`,
);
/** Eigener Beleg eines Formulars, geprüft und nicht festgeschrieben. */
const formularbeleg = (status: string) =>
  herrichten(
    FREIES_DOKUMENT,
    `UPDATE document SET shared_with_client_at = now(), origin = 'PORTAL_UPLOAD', form_field_key = 'beleg'`,
    `UPDATE document_version SET immutable = false, scan_status = 'CLEAN', scan_completed_at = now(),
       storage_key = '${SCHLUESSEL}/' || id || '.bin', created_by_id = '${KONTAKT}'`,
    `UPDATE form_submission SET status = '${status}', submitted_at = now(), request_id = NULL`,
  );

/** Legt der Kontakt an wie die Anwendung: ungeprüft. Den Abschluss trägt der Worker ein. */
const neueFassung = (schluessel: string, stand = "'PENDING', NULL") => `
  INSERT INTO document_version (id, document_id, version_no, storage_bucket, storage_key, sha256,
      size_bytes, immutable, scan_status, scan_completed_at, mime_type, created_by_id)
  VALUES (gen_random_uuid(), '${DOKUMENT}', 99, 'general', '${schluessel}',
      sha256('Probe'::bytea), 5, false, ${stand}, 'application/pdf', '${KONTAKT}')`;
const datei = (name: string) => `${SCHLUESSEL}/${uuid(name, 'datei')}.bin`;

/** Der Kontakt bereitet Ausgaben zweier Fassungen vor: vom März 2026 und vom Juni 2019. */
const alteZeile = (tabelle: string, abweichend: string) => `
  INSERT INTO ${tabelle} SELECT (jsonb_populate_record(z,
      jsonb_build_object('id', '${uuid('alt', tabelle)}', ${abweichend}))).*
    FROM ${tabelle} z WHERE id = '${uuid('vertraulich', tabelle)}'`;
const VORBEREITETE_AUSGABEN = `
  UPDATE client_assistance_revision SET occurred_at = '2026-03-01', actor_id = '${KONTAKT}',
    actor_type = 'CLIENT_CONTACT', snapshot_hash = 'probe';
  UPDATE client_assistance_output SET status = 'RESERVED', document_version_id = NULL,
    output_hash = NULL, completed_at = NULL, snapshot_hash = 'probe', created_by = '${KONTAKT}',
    actor_type = 'CLIENT_CONTACT';
  ${alteZeile('client_assistance_revision', `'occurred_at', '2019-06-01', 'revision', 99`)};
  ${alteZeile(
    'client_assistance_output',
    `'revision_id', '${uuid('alt', 'client_assistance_revision')}'`,
  )}`;

const einAngriff = (befehl: string, vorher: string, tabelle: string): Promise<Ergebnis> =>
  alsAngreifer(({ angriff }) => angriff(KONTEXT.kontakt, befehl, vorher, tabelle));

describe('Angriff als Kontakt: Dokumente', () => {
  it('ändert und löscht ein freigegebenes Dokument der Kanzlei nicht', async () => {
    const ergebnis = await alsAngreifer(async ({ angriff }) => [
      await angriff(
        KONTEXT.kontakt,
        `UPDATE document SET title = 'Probe' WHERE id = '${DOKUMENT}'`,
        KANZLEIDOKUMENT,
      ),
      await angriff(
        KONTEXT.kontakt,
        `DELETE FROM document WHERE id = '${DOKUMENT}'`,
        KANZLEIDOKUMENT,
      ),
      await angriff(
        KONTEXT.kontakt,
        `UPDATE document_version SET size_bytes = 5 WHERE document_id = '${DOKUMENT}'`,
        KANZLEIDOKUMENT,
      ),
    ]);
    expect(ergebnis.map((e) => e.zeilen)).toEqual([0, 0, 0]);
  });

  it('hängt keine neue Fassung an ein freigegebenes Dokument der Kanzlei', async () => {
    const e = await einAngriff(neueFassung(datei('probe')), KANZLEIDOKUMENT, 'document_version');
    expect(e).toMatchObject({ zeilen: 0 });
  });

  it('lässt eine Fassung nicht auf den Speicherort einer anderen Kanzlei zeigen', async () => {
    const e = await einAngriff(
      neueFassung(datei('probe').replace(KANZLEI, uuid('andereKanzlei', 'tenant'))),
      formularbeleg('DRAFT'),
      'document_version',
    );
    expect(e).toMatchObject({ zeilen: 0 });
  });

  it('hängt eine neue Fassung an den Beleg eines offenen Formulars', async () => {
    const e = await einAngriff(
      neueFassung(datei('probe')),
      formularbeleg('DRAFT'),
      'document_version',
    );
    expect(e).toMatchObject({ zeilen: 1 });
  });

  // DOC-UPLOAD-JOURNAL-001: Kanzlei, Mail, fibu und Tax-CMS verlassen sich auf das Ergebnis.
  it.each([
    ['sauber', "'CLEAN', now()"],
    ['mit Abschluss', "'PENDING', now()"],
    ['befallen', "'INFECTED', now()"],
  ])('trägt für eine nie geprüfte Datei kein Ergebnis ein: %s', async (_was, stand) => {
    const e = await einAngriff(
      neueFassung(datei('probe'), stand),
      formularbeleg('DRAFT'),
      'document_version',
    );
    expect(e).toMatchObject({ zeilen: 0 });
  });

  // Das Verwerfen merkt den Speicherort der Fassung zur Löschung vor, die Auslieferung liest ihn.
  it.each(['CLEAN', 'PENDING'])(
    'lenkt eine eigene Fassung im Stand %s nicht auf einen anderen Speicherort',
    async (stand) => {
      const e = await einAngriff(
        `UPDATE document_version SET storage_key = '${datei('fremd')}'
          WHERE document_id = '${DOKUMENT}'`,
        `${formularbeleg('DRAFT')};
         ${herrichten(`UPDATE document_version SET scan_status = '${stand}'`)}`,
        'document_version',
      );
      expect(e).toMatchObject({ zeilen: 0 });
    },
  );

  it.each([
    ['document_version', ''],
    ['payroll_attachment', ''],
    ['portal_inbox_attachment', ''],
    ['dsgvo_export', ''],
    ['audit_archive', ''],
    ['risk_analysis', 'archive_'],
    ['risk_analysis', 'raw_result_'],
  ])('legt keine Fassung über eine Datei aus %s (%s…)', async (tabelle, spalte) => {
    const [bucket, key] = spalte
      ? [`${spalte}bucket`, `${spalte}key`]
      : ['storage_bucket', 'storage_key'];
    const belegt = datei('belegt');
    const e = await einAngriff(
      neueFassung(belegt),
      `${formularbeleg('DRAFT')};
       ${herrichten(`UPDATE ${tabelle} SET ${bucket} = 'general', ${key} = '${belegt}'
          WHERE ctid = (SELECT min(ctid) FROM ${tabelle})`)}`,
      'document_version',
    );
    expect(e).toMatchObject({ zeilen: 0, code: '42501' });
  });

  it.each(['SUBMITTED', 'REVIEWED'])(
    'blendet einen Beleg des Formulars im Stand %s nicht aus',
    async (status) => {
      const e = await einAngriff(
        `UPDATE document SET deleted_at = now(), deleted_by_staff = '${PERSON}',
           delete_reason = 'Probe' WHERE id = '${DOKUMENT}'`,
        formularbeleg(status),
        'document',
      );
      expect(e).toMatchObject({ zeilen: 0 });
    },
  );

  it.each(['GWG_EVIDENCE', 'PERSONNEL', 'STAFF_PRIVATE'])(
    'legt kein Dokument der Klasse %s an, das die Kanzlei freigegeben haben soll',
    async (klasse) => {
      const e = await einAngriff(
        `INSERT INTO document (id, tenant_id, client_id, title, classification, mime_type, origin,
             shared_with_client_at, shared_by_staff, updated_at)
         VALUES (gen_random_uuid(), '${KANZLEI}', '${EIGENER}', 'Probe', '${klasse}',
             'application/pdf', 'STAFF_UPLOAD', now(), '${PERSON}', now())`,
        herrichten(),
        'document',
      );
      expect(e).toMatchObject({ zeilen: 0 });
    },
  );

  // DOC-RETENTION-CLASS-001: Eine Datei mit Aufbewahrungsfrist ist bis dahin unlöschbar. Die Frist
  // trägt nur der Worker ein, auch die richtige nennt der Kontakt nicht selbst.
  const FRIST = (jahre: number, ab = "now() AT TIME ZONE 'UTC'") =>
    `app.retention_until_from_utc(${ab}, ${jahre})`;
  it.each([
    ['PORTAL_UPLOAD', 'GOBD_INVOICE', 'NULL', 1],
    ['PORTAL_UPLOAD', 'GOBD_INVOICE', FRIST(8), 0],
    ['PORTAL_UPLOAD', 'GOBD_INVOICE', FRIST(80), 0],
    ['PORTAL_UPLOAD', 'GENERAL', 'NULL', 1],
    ['PORTAL_UPLOAD', 'GENERAL', FRIST(8), 0],
    ['PORTAL_ASSISTANCE', 'GOBD_TAX', 'NULL', 1],
    ['PORTAL_ASSISTANCE', 'GOBD_TAX', FRIST(10), 0],
    ['PORTAL_ASSISTANCE', 'GOBD_INVOICE', 'NULL', 1],
    ['PORTAL_ASSISTANCE', 'GOBD_INVOICE', FRIST(80), 0],
    // Auch nicht die Frist einer Fassung, für die er gerade eine Ausgabe vorbereitet.
    ['PORTAL_ASSISTANCE', 'GOBD_INVOICE', FRIST(8, "'2026-03-01'"), 0],
    ['PORTAL_ASSISTANCE', 'GOBD_INVOICE', FRIST(8, "'2019-06-01'"), 0],
  ])('legt ein Dokument %s %s mit der Frist %s an: %i', async (herkunft, klasse, frist, zeilen) => {
    const e = await einAngriff(
      `INSERT INTO document (id, tenant_id, client_id, title, classification, mime_type, origin,
           shared_with_client_at, retention_until, updated_at)
       VALUES (gen_random_uuid(), '${KANZLEI}', '${EIGENER}', 'Probe', '${klasse}',
           'application/pdf', '${herkunft}',
           now(), ${frist}, now())`,
      herrichten(VORBEREITETE_AUSGABEN),
      'document',
    );
    expect(e).toMatchObject({ zeilen });
  });

  // DOC-RETENTION-CLASS-001, CLIENT-ASSISTANCE-001: Die Klasse bestimmt die Frist und folgt aus der
  // Art des Vorgangs: Verfahrensdokumentation zehn Jahre, alles andere acht.
  it.each([
    ['PROCEDURE', 'GOBD_TAX', 1],
    ['PROCEDURE', 'GOBD_INVOICE', 0],
    ['PROCEDURE', 'GENERAL', 0],
    ['BEWIRTUNG', 'GOBD_INVOICE', 1],
    ['BEWIRTUNG', 'GOBD_TAX', 0],
    ['BEWIRTUNG', 'GENERAL', 0],
  ])('bindet die Ausgabe eines Vorgangs %s an ein Dokument %s: %i', async (art, klasse, zeilen) => {
    const e = await einAngriff(
      `UPDATE client_assistance_output SET status = 'PENDING',
         document_version_id = '${uuid('vertraulich', 'document_version')}',
         output_hash = encode(sha256('Probe'::bytea), 'hex')
        WHERE id = '${uuid('vertraulich', 'client_assistance_output')}'`,
      herrichten(
        FREIES_DOKUMENT,
        `UPDATE client_assistance_case SET kind = '${art}'`,
        VORBEREITETE_AUSGABEN,
        `UPDATE document SET classification = '${klasse}', origin = 'PORTAL_ASSISTANCE'
          WHERE id = '${DOKUMENT}'`,
        `UPDATE document_version SET sha256 = sha256('Probe'::bytea), created_by_id = '${KONTAKT}'
          WHERE document_id = '${DOKUMENT}'`,
      ),
      'client_assistance_output',
    );
    expect(e).toMatchObject({ zeilen });
  });

  // Das Tax-CMS lässt den Mandanten an seiner Kontrollaufgabe jeden Nachweis vor der Einreichung
  // entfernen, auch einen der Kanzlei (nachweis-freigabe-db). Welche Aufgabe seine ist, weiß nur
  // das Tax-CMS; die Datenbank hält fest, wer freigegeben hat.
  it.each([
    ['im eigenen Namen', KONTAKT, 1],
    ['nicht im Namen der Kanzlei', PERSON, 0],
  ])('TCMS-NACHWEIS-001: gibt einen Nachweis %s frei', async (_was, freigebend, zeilen) => {
    const e = await einAngriff(
      `UPDATE tcms_document_reference SET released_at = now(), released_by = '${freigebend}',
         release_reason = 'REMOVED' WHERE client_id = '${EIGENER}'`,
      herrichten(
        `UPDATE tcms_document_reference SET released_at = NULL, released_by = NULL,
           release_reason = NULL, tcms_subject = 'EXECUTION', tcms_execution_id = 'probe1',
           tcms_evidence_id = 'probe2', tcms_event_id = NULL, tcms_report_key = NULL,
           created_by = '${PERSON}' WHERE client_id = '${EIGENER}'`,
      ),
      'tcms_document_reference',
    );
    expect(e).toMatchObject({ zeilen });
  });
});
