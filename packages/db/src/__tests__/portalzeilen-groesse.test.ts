// Fachkatalog: ACCESS-TENANT-RLS-001
// =============================================================================
// Ein übernommener Portalprozess legt keine Zeilen ab, an deren Größe die Seiten der
// Kanzlei scheitern. Längen prüft sonst nur er selbst.
// =============================================================================
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dbAbgewiesen } from '../testing/db-fehler';
import { portalwelt, type Portalwelt } from './angriff-portal-welt';

const MIB = 1024 * 1024;
let welt: Portalwelt;

beforeAll(async () => {
  welt = await portalwelt();
  await welt.admin.query(
    `INSERT INTO tenant_setting (tenant_id, key, value, updated_at)
     VALUES ($1, 'portal.features', '{"clientInbox": true}', now())`,
    [welt.kanzlei],
  );
  await welt.anmelden(welt.eigenes);
});
afterAll(async () => {
  await welt.schliessen();
});

const zuUmfangreich = (tabelle: string) => ({
  sqlState: '54000',
  meldung: `Die Angaben sind zu umfangreich (${tabelle})`,
});
const termin = (db: Portalwelt['admin'], betreff: string, notiz = '', slots = '[]') =>
  db.query<{ id: string }>(
    `INSERT INTO public.appointment_request
            (tenant_id, client_id, created_by_contact, subject, notes, proposed_slots)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [welt.kanzlei, welt.eigenes.client, welt.eigenes.kontakt, betreff, notiz, slots],
  );
const antrag = (fields: object) =>
  welt.portal.query(
    `INSERT INTO public.client_master_change_request (tenant_id, client_id, contact_id, fields, note)
     VALUES ($1, $2, $3, $4, repeat('"', 500))`,
    [welt.kanzlei, welt.eigenes.client, welt.eigenes.kontakt, JSON.stringify(fields)],
  );
const nachricht = async (text: string) => {
  const { rows } = await welt.portal.query<{ id: string }>(
    `INSERT INTO public.portal_inbox_thread (id, tenant_id, client_id, subject, topic, status,
            attention, created_by_contact_id, last_message_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'Beispiel', 'GENERAL', 'OPEN', 'STAFF', $3, now(), now())
     RETURNING id`,
    [welt.kanzlei, welt.eigenes.client, welt.eigenes.kontakt],
  );
  return welt.portal.query(
    `INSERT INTO public.portal_inbox_message (tenant_id, client_id, thread_id, author_type,
            author_id, body, client_mutation_id)
     VALUES ($1, $2, $3, 'CLIENT_CONTACT', $4, $5, gen_random_uuid())`,
    [welt.kanzlei, welt.eigenes.client, rows[0]!.id, welt.eigenes.kontakt, text],
  );
};
const ACHSEN = 'REVENUE OTHER_INCOME PERSONNEL MATERIAL DEPRECIATION OTHER_COSTS TAXES'.split(' ');
const TERMIN = { startsAt: '2027-01-04T09:00', endsAt: '2027-01-04T10:00' };

describe('Größe der Zeilen aus dem Portal', () => {
  // Drei Byte je Zeichen und lauter Anführungszeichen sind die ungünstigsten Eingaben.
  it.each(['€', '"'])('nimmt die längsten Eingaben der Oberfläche an (%s)', async (z) => {
    await expect(
      termin(welt.portal, z.repeat(200), z.repeat(2000), JSON.stringify([TERMIN, TERMIN, TERMIN])),
    ).resolves.toMatchObject({ rowCount: 1 });
    await expect(nachricht(z.repeat(10_000))).resolves.toMatchObject({ rowCount: 1 });
    const verbindung = {
      id: welt.kanzlei,
      label: z.repeat(100),
      stateCode: 'BY',
      number: z.repeat(30),
      taxOfficeName: z.repeat(200),
      isPrimary: false,
    };
    const draft = { vatId: z.repeat(20), registrations: Array(50).fill(verbindung) };
    await expect(
      antrag({ taxData: { version: 1, expectedRevision: 'a'.repeat(64), draft } }),
    ).resolves.toMatchObject({ rowCount: 1 });
  });

  it('weist längere ab, auch als Leerraum oder unbekannte Angabe in JSON', async () => {
    const lang = 'x'.repeat(33_000);
    const slots = JSON.stringify([{ ...TERMIN, x: lang }]);
    for (const zeile of [
      () => termin(welt.portal, lang),
      () => termin(welt.portal, ' '.repeat(33_000)),
      () => termin(welt.portal, 'Beispiel', '', slots),
    ]) {
      await dbAbgewiesen(zeile(), zuUmfangreich('appointment_request'));
    }
    await dbAbgewiesen(nachricht(lang), zuUmfangreich('portal_inbox_message'));
    await dbAbgewiesen(
      antrag({ taxData: { x: lang.repeat(4) } }),
      zuUmfangreich('client_master_change_request'),
    );
  });

  // Eine Planung hat eine Zeile je Achse (server/bwa/plans.ts); mehr lädt die Kanzlei nicht.
  it('nimmt zu einer Planung nur die bekannten Achsen an', async () => {
    const { rows } = await welt.portal.query<{ id: string }>(
      `INSERT INTO public.bwa_plan (tenant_id, client_id, name, year, created_by_type, created_by,
                                    updated_by_type, updated_by, updated_at)
       VALUES ($1, $2, 'Plan Beispiel', 2027, 'CLIENT_CONTACT', $3, 'CLIENT_CONTACT', $3, now())
       RETURNING id`,
      [welt.kanzlei, welt.eigenes.client, welt.eigenes.kontakt],
    );
    const zeile = (achse: string) =>
      welt.portal.query(
        `INSERT INTO public.bwa_plan_line (plan_id, axis, amount) VALUES ($1, $2, 1)`,
        [rows[0]!.id, achse],
      );
    for (const achse of ACHSEN) await zeile(achse);
    await expect(zeile('REVENUE 2')).rejects.toMatchObject({ code: '42501' });
  });

  // Zu mehreren Dokumenten lädt Prisma alle Fassungen, auch wenn eine Seite nur die neueste braucht.
  it('nimmt zum Beleg eines offenen Formulars höchstens 100 Fassungen an', async () => {
    const [vorlage, formular] = [randomUUID(), randomUUID()];
    await welt.admin.query(
      `INSERT INTO form_template (id, tenant_id, name, created_by_staff, updated_at)
       VALUES ($1, $2, 'Belege Beispiel', $3, now())`,
      [vorlage, welt.kanzlei, welt.person],
    );
    await welt.admin.query(
      `INSERT INTO form_submission (id, tenant_id, template_id, client_id, name, created_by_staff,
                                    updated_at)
       VALUES ($1, $2, $3, $4, 'Belege Beispiel', $5, now())`,
      [formular, welt.kanzlei, vorlage, welt.eigenes.client, welt.person],
    );
    const { rows } = await welt.portal.query<{ id: string }>(
      `INSERT INTO public.document (tenant_id, client_id, title, classification, mime_type, origin,
              shared_with_client_at, form_submission_id, form_field_key, updated_at)
       VALUES ($1, $2, 'Beleg', 'GENERAL', 'application/pdf', 'PORTAL_UPLOAD', now(), $3, 'beleg',
               now())
       RETURNING id`,
      [welt.kanzlei, welt.eigenes.client, formular],
    );
    const fassungen = (von: number, bis: number, typ = 'application/pdf') =>
      welt.portal.query(
        `INSERT INTO public.document_version (document_id, version_no, storage_bucket, storage_key,
                sha256, size_bytes, mime_type, created_by_id)
         SELECT $1, nr, 'general', $2 || gen_random_uuid() || '.bin', sha256('x'), 1, $3, $4
           FROM generate_series($5::int, $6::int) nr`,
        [rows[0]!.id, `tenants/${welt.kanzlei}/none/2026/01/`, typ, welt.eigenes.kontakt, von, bis],
      );
    await expect(fassungen(1, 99)).resolves.toMatchObject({ rowCount: 99 });
    await dbAbgewiesen(fassungen(100, 100, 'x'.repeat(4096)), zuUmfangreich('document_version'));
    for (const nr of [101, 0, -1])
      await expect(fassungen(nr, nr)).rejects.toMatchObject({ code: '42501' });
    // Der längste Dateityp, den der Upload annimmt.
    await expect(fassungen(100, 100, 'x'.repeat(100))).resolves.toMatchObject({ rowCount: 1 });
  });

  it('misst den Inhalt, nicht den gepackten Platz', async () => {
    await dbAbgewiesen(
      welt.portal.query(
        `INSERT INTO public.appointment_request
                (tenant_id, client_id, created_by_contact, subject, proposed_slots)
         VALUES ($1, $2, $3, repeat('x', $4), '[]')`,
        [welt.kanzlei, welt.eigenes.client, welt.eigenes.kontakt, 50 * MIB],
      ),
      zuUmfangreich('appointment_request'),
    );
  });

  it('begrenzt nur das Portal', async () => {
    await expect(termin(welt.admin, 'x'.repeat(2 * MIB))).resolves.toMatchObject({ rowCount: 1 });
  });

  it('gilt an jeder Tabelle, in die das Portal selbst oder über eine Funktion schreibt', async () => {
    const { rows } = await welt.admin.query<{ tabelle: string }>(`
      WITH RECURSIVE funktion AS (
        SELECT p.oid, p.prosrc FROM pg_proc p
         WHERE p.pronamespace = 'app'::regnamespace
           AND has_function_privilege('taxtronik_portal', p.oid, 'EXECUTE')
        UNION
        SELECT q.oid, q.prosrc FROM funktion f
          JOIN pg_proc q ON q.pronamespace = 'app'::regnamespace
                        AND f.prosrc ~ ('app\\.' || q.proname || '\\(')
      )
      SELECT k.relname AS tabelle
        FROM pg_class k
       WHERE k.relnamespace = 'public'::regnamespace AND k.relkind = 'r'
         AND (has_any_column_privilege('taxtronik_portal', k.oid, 'INSERT, UPDATE')
           OR EXISTS (SELECT 1 FROM funktion f
                       WHERE f.prosrc ~* ('(insert\\s+into|update)\\s+(only\\s+)?public\\.' || k.relname || '\\M')))
         AND NOT EXISTS (SELECT 1 FROM pg_trigger t
                          WHERE t.tgrelid = k.oid AND t.tgname = '_portalzeile_groesse' AND t.tgenabled = 'O')
       ORDER BY 1`);
    // Das Protokoll begrenzt app.audit_append enger.
    expect(rows.map(({ tabelle }) => tabelle)).toEqual(['audit_log']);
  });
});
