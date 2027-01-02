// Fachkatalog: ACCESS-TENANT-RLS-001, DOC-UPLOAD-JOURNAL-001
// Angriff aus dem Portal: Schreibweisen eines Speicherorts, Orte anderer Tabellen und Wege zum
// Prüfergebnis.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { portalwelt, type Portalwelt } from './angriff-portal-welt';

let welt: Portalwelt;
beforeAll(async () => {
  welt = await portalwelt();
  await welt.anmelden(welt.eigenes);
});
afterAll(() => welt.schliessen());

/** SQLSTATE der Ablehnung; ein Fehler ohne ihn liegt am Test. */
const code = (lauf: Promise<unknown>) =>
  lauf.then(
    () => 'ANGENOMMEN',
    (fehler: { code?: string }) => {
      if (fehler.code === undefined) throw fehler;
      return fehler.code;
    },
  );

describe('Portal an Speicherorten und Prüfergebnissen', () => {
  const dokument = async () =>
    (
      await welt.portal.query<{ id: string }>(
        `INSERT INTO public.document (tenant_id, client_id, title, classification, mime_type, origin,
           shared_with_client_at, updated_at)
         VALUES ($1, $2, 'Beleg', 'GENERAL', 'application/pdf', 'PORTAL_UPLOAD', now(), now())
         RETURNING id`,
        [welt.kanzlei, welt.eigenes.client],
      )
    ).rows[0]!.id;
  const fassung = async (bucket: string, key: string, mehr: Record<string, string> = {}) => {
    const spalten = Object.keys(mehr)
      .map((s) => `, ${s}`)
      .join('');
    const werte = Object.values(mehr)
      .map((w) => `, ${w}`)
      .join('');
    return welt.portal.query<{ id: string }>(
      `INSERT INTO public.document_version (document_id, version_no, storage_bucket, storage_key, sha256,
         size_bytes, mime_type, created_by_id${spalten})
       VALUES ($1, 1, $2, $3, sha256('x'), 1, 'application/pdf', $4${werte}) RETURNING id`,
      [await dokument(), bucket, key, welt.eigenes.kontakt],
    );
  };
  const ort = (id: string = randomUUID()) => `tenants/${welt.kanzlei}/none/2026/01/${id}.bin`;

  it('nimmt nur den kanonischen, freien Ort der eigenen Kanzlei an', async () => {
    const fremd = randomUUID();
    const fremderOrt = ort(fremd);
    await welt.admin.query('SET session_replication_role = replica');
    const d = randomUUID();
    await welt.admin.query(
      `INSERT INTO document (id, tenant_id, client_id, title, classification, mime_type, updated_at)
       VALUES ($1, $2, $3, 'Fremd', 'GENERAL', 'application/pdf', now())`,
      [d, welt.kanzlei, welt.fremdes.client],
    );
    await welt.admin.query(
      `INSERT INTO document_version (document_id, version_no, storage_bucket, storage_key, sha256, size_bytes,
         mime_type, created_by_id, scan_status)
       VALUES ($1, 1, 'general', $2, sha256('y'), 1, 'application/pdf', $3, 'CLEAN')`,
      [d, fremderOrt, welt.person],
    );
    await welt.admin.query('RESET session_replication_role');
    const t = `tenants/${welt.kanzlei}/none/2026/01`;
    const faelle: Record<string, [string, string]> = {
      'derselbe Ort': ['general', fremderOrt],
      'doppelter Schrägstrich': ['general', `${t}//${fremd}.bin`],
      'Punkt im Pfad': ['general', `${t}/./${fremd}.bin`],
      'zurück im Pfad': ['general', `${t}/../01/${fremd}.bin`],
      Prozentform: ['general', `${t}/${fremd}%2Ebin`],
      Großbuchstaben: ['general', `${t}/${fremd.toUpperCase()}.bin`],
      'Endung groß': ['general', `${t}/${fremd}.BIN`],
      Zeilenende: ['general', `${fremderOrt}\n`],
      'führende Zeile': ['general', `x\n${fremderOrt}`],
      Leerzeichen: ['general', `${fremderOrt} `],
      'führender Schrägstrich': ['general', `/${fremderOrt}`],
      'arabische Ziffern': ['general', `tenants/${welt.kanzlei}/none/٢٠٢٦/01/${randomUUID()}.bin`],
      'vollbreiter Punkt': ['general', `${t}/${randomUUID()}．bin`],
      'andere Kanzlei': ['general', `tenants/${randomUUID()}/none/2026/01/${randomUUID()}.bin`],
      'staff-private': ['staff-private', ort()],
      eingang: ['eingang', ort()],
      backups: ['backups', ort()],
      gwg: ['gwg', `tenants/${welt.kanzlei}/gwg/2026/01/${randomUUID()}.bin`],
      'gobd mit Pfad none': ['gobd', ort()],
      'general mit Pfad gobd': [
        'general',
        `tenants/${welt.kanzlei}/gobd/2026/01/${randomUUID()}.bin`,
      ],
      Prüfarchiv: ['gobd', `tenants/${welt.kanzlei}/gobd/audit-archive/2026/${randomUUID()}.bin`],
      'Bucket groß': ['General', ort()],
      'Bucket mit Pfad': ['general/../staff-private', ort()],
    };
    const ergebnis: Record<string, string> = {};
    for (const [name, [bucket, key]] of Object.entries(faelle)) {
      ergebnis[name] = await code(fassung(bucket, key));
    }
    expect(Object.entries(ergebnis).filter(([, c]) => c === 'ANGENOMMEN')).toEqual([]);
    expect(await code(fassung('general', ort()))).toBe('ANGENOMMEN');
  });

  it('nimmt keinen Ort an, den eine andere Tabelle schon nennt', async () => {
    const { rows } = await welt.admin.query<{ tabelle: string; spalte: string; bucket: string }>(
      `SELECT k.table_name AS tabelle, k.column_name AS spalte, b.column_name AS bucket
         FROM information_schema.columns k JOIN information_schema.columns b USING (table_schema, table_name)
        WHERE k.table_schema = 'public' AND k.column_name ~ '(storage|result|archive|object).*key$'
          AND b.column_name = regexp_replace(k.column_name, 'key$', 'bucket')
          -- Dessen Pfad audit-archive nimmt schon der Fall Prüfarchiv oben nicht an.
          AND k.table_name <> 'audit_archive'`,
    );
    /** Pflichtspalten mit eigener Wertprüfung. */
    const eigen: Record<string, string> = {
      'payroll_attachment.audience': `'STAFF'`,
      'payroll_attachment.sha256': `encode(sha256('x'), 'hex')`,
    };
    const ergebnis: Record<string, string> = {};
    for (const { tabelle, spalte, bucket } of rows) {
      const key = ort();
      await welt.admin.query('BEGIN');
      await welt.admin.query('SET LOCAL session_replication_role = replica');
      const pflicht = await welt.admin.query<{ s: string; t: string; e: string | null }>(
        `SELECT column_name AS s, udt_name AS t,
                (SELECT quote_literal(enumlabel) FROM pg_enum e JOIN pg_type y ON y.oid = e.enumtypid
                  WHERE y.typname = udt_name ORDER BY enumsortorder LIMIT 1) AS e
           FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1 AND is_nullable = 'NO'
            AND column_default IS NULL AND is_generated = 'NEVER' AND column_name <> ALL($2)`,
        [tabelle, [spalte, bucket]],
      );
      const wert = (s: string, t: string, e: string | null) =>
        s === 'tenant_id'
          ? `'${welt.kanzlei}'`
          : (eigen[`${tabelle}.${s}`] ??
            e ??
            {
              uuid: 'gen_random_uuid()',
              text: `'x'`,
              varchar: `'x'`,
              bytea: `sha256('x')`,
              int4: '1',
              int8: '1',
              int2: '1',
              bool: 'false',
              timestamptz: 'now()',
              timestamp: 'now()',
              date: 'current_date',
              jsonb: `'{}'`,
              inet: `'127.0.0.1'`,
            }[t] ??
            'NULL');
      const spalten = [spalte, bucket, ...pflicht.rows.map((p) => p.s)];
      const werte = [`'${key}'`, `'general'`, ...pflicht.rows.map((p) => wert(p.s, p.t, p.e))];
      await welt.admin.query(
        `INSERT INTO public.${tabelle} (${spalten.join(', ')}) VALUES (${werte.join(', ')})`,
      );
      await welt.admin.query('COMMIT');
      ergebnis[`${tabelle}.${spalte}`] = await code(fassung('general', key));
      // Die Zeile trägt Zufallskennungen. Bliebe sie stehen, fände eine spätere Testdatei
      // derselben Datenbankkopie (migrationsabbrueche) einen Anhang ohne Mandanten.
      await welt.admin.query('BEGIN');
      await welt.admin.query('SET LOCAL session_replication_role = replica');
      await welt.admin.query(`DELETE FROM public.${tabelle} WHERE ${spalte} = $1`, [key]);
      await welt.admin.query('COMMIT');
    }
    expect(
      Object.entries(ergebnis)
        .filter(([, c]) => c === 'ANGENOMMEN')
        .map(([n]) => n),
    ).toEqual([]);
  });

  it('trägt auf keinem Weg ein Prüfergebnis ein', async () => {
    const { rows } = await fassung('general', ort());
    const id = rows[0]!.id;
    const p = (sql: string, werte: unknown[] = []) => code(welt.portal.query(sql, werte));
    const ergebnis = {
      'Vorgabe ausdrücklich': await code(fassung('general', ort(), { scan_status: 'DEFAULT' })),
      NULL: await code(fassung('general', ort(), { scan_status: 'NULL' })),
      Zeitpunkt: await code(fassung('general', ort(), { scan_completed_at: 'now()' })),
      unveränderlich: await code(fassung('general', ort(), { immutable: 'true' })),
      Frist: await code(fassung('general', ort(), { retention_until: `'2099-01-01'` })),
      'Fassung im Speicher': await code(
        fassung('general', ort(), { storage_version_id: `'null'` }),
      ),
      'angelegt am': await code(fassung('general', ort(), { created_at: `'infinity'` })),
      'UPDATE Liste': await p(
        `UPDATE public.document_version SET (scan_status) = ROW('CLEAN') WHERE id = $1`,
        [id],
      ),
      'UPDATE FROM': await p(
        `UPDATE public.document_version v SET scan_status = 'CLEAN' FROM public.document d WHERE d.id = v.document_id AND v.id = $1`,
        [id],
      ),
      'ON CONFLICT': await p(
        `INSERT INTO public.document_version (id, document_id, version_no, storage_bucket, storage_key, sha256, size_bytes, mime_type, created_by_id)
         SELECT id, document_id, version_no, storage_bucket, storage_key, sha256, size_bytes, mime_type, created_by_id FROM public.document_version WHERE id = $1
         ON CONFLICT (id) DO UPDATE SET scan_status = 'CLEAN'`,
        [id],
      ),
      MERGE: await p(
        `MERGE INTO public.document_version v USING (SELECT $1::uuid AS id) q ON v.id = q.id WHEN MATCHED THEN UPDATE SET scan_status = 'CLEAN'`,
        [id],
      ),
      DELETE: await p(`DELETE FROM public.document_version WHERE id = $1`, [id]),
      Sicht: await p(`UPDATE portal.document_version SET scan_status = 'CLEAN' WHERE id = $1`, [
        id,
      ]),
      'Trigger aus': await p(`SET session_replication_role = replica`),
      'Rolle wechseln': await p(`SET ROLE taxtronik_owner`),
      'Rolle App': await p(`SET ROLE taxtronik_app`),
      'Akteur SYSTEM': await (async () => {
        await welt.portal.query('BEGIN');
        const e = await code(
          welt.portal
            .query(`SELECT set_config('app.current_actor_type', 'SYSTEM', true)`)
            .then(async () => {
              const { rowCount } = await welt.portal.query(
                `UPDATE public.document_version SET scan_status = 'CLEAN' WHERE id = '${id}'`,
              );
              if (!rowCount) throw Object.assign(new Error(), { code: 'keine Zeile' });
            }),
        );
        await welt.portal.query('ROLLBACK');
        return e;
      })(),
    };
    expect(
      Object.entries(ergebnis)
        .filter(([n, c]) => c === 'ANGENOMMEN' && n !== 'Vorgabe ausdrücklich')
        .map(([n]) => n),
    ).toEqual([]);
  });

  it('ändert an keiner Tabelle Prüfergebnis, Fassung oder Speicherort', async () => {
    const { rows } = await welt.admin.query<{ s: string }>(
      `SELECT table_name || '.' || column_name || ' ' || string_agg(privilege_type, '+' ORDER BY privilege_type) AS s
         FROM information_schema.column_privileges
        WHERE grantee = 'taxtronik_portal' AND privilege_type IN ('INSERT', 'UPDATE')
          AND column_name ~ '(scan_|storage_version|retention|immutable|storage_bucket|storage_key|verified|clean)'
        GROUP BY table_name, column_name ORDER BY 1`,
    );
    expect(rows.filter(({ s }) => /storage_version|retention|UPDATE/.test(s))).toEqual([]);
  });
});
