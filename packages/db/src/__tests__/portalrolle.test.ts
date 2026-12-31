// Fachkatalog: ACCESS-TENANT-RLS-001
// =============================================================================
// Die Rolle des Portalprozesses, geprüft mit einer echten Anmeldung: Sie hat keine
// Sonderrechte, wird nie Personal oder System und liest ohne Kontakt keine Zeile. Welche
// Tabellen, Spalten und Funktionen sie erreicht, prüft portalrolle-rechte.test.ts.
// =============================================================================
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dbAbgewiesen } from '../testing/db-fehler';
import {
  PORTALROLLE,
  probesitzung,
  probesitzungenAnlegen,
  rollenUrl,
} from '../testing/portalanmeldung';
import { PORTALRECHTE } from '../testing/portalrechte';
import { mitRollensperre } from '../testing/rollensperre';

const lies = (pfad: string) =>
  readFileSync(new URL(`../../prisma/${pfad}`, import.meta.url), 'utf8');
const migration = lies('migrations/20261231100000_portalrolle/migration.sql');
const anlage = /DO \$portalrolle\$[\s\S]*?\$portalrolle\$;/.exec(migration)![0];

describe('Migration und Bootstrap der Portalrolle', () => {
  it('legt die Rolle ohne Anmeldung, Passwort und Sonderrechte an', () => {
    expect(anlage).toMatch(
      /CREATE ROLE taxtronik_portal\s+NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;/,
    );
    const ohneKommentar = migration.replace(/--.*$/gm, '');
    expect(ohneKommentar).not.toMatch(/\bPASSWORD\b|\bDEFAULT PRIVILEGES\b|\sLOGIN\b/);
  });

  it('richtet Test- und CI-Datenbanken mit Anmeldung, aber ohne Sonderrechte ein', () => {
    expect(lies('init/01_bootstrap.sql')).toMatch(
      /CREATE ROLE taxtronik_portal LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION\s+NOBYPASSRLS CONNECTION LIMIT 50 PASSWORD 'taxtronik_portal'/,
    );
  });
});

describe.skipIf(!process.env['DATABASE_URL'])('Portalrolle in PostgreSQL', () => {
  const verbinde = async (rolle?: string) => {
    const db = new Client({
      connectionString: rolle ? rollenUrl(rolle) : process.env['DATABASE_URL'],
    });
    await db.connect();
    return db;
  };
  let admin: Client;
  let portal: Client;
  const tenantId = randomUUID();
  const clientId = randomUUID();
  const contactId = randomUUID();
  const staffId = randomUUID();

  beforeAll(async () => {
    [admin, portal] = [await verbinde(), await verbinde(PORTALROLLE)];
    await admin.query(
      `INSERT INTO tenant (id, slug, name, updated_at) VALUES ($1, $2, 'Kanzlei Beispiel', now())`,
      [tenantId, `portalrolle-${tenantId}`],
    );
    await admin.query(
      `INSERT INTO staff_user (id, tenant_id, email, full_name, password_hash, updated_at)
       VALUES ($1, $2, $3, 'Ada Probe', 'geheim', now())`,
      [staffId, tenantId, `${staffId}@example.test`],
    );
    await admin.query(
      `INSERT INTO client (id, tenant_id, kind, name, updated_at)
       VALUES ($1, $2, 'JURPERS', 'Beispiel GmbH', now())`,
      [clientId, tenantId],
    );
    await admin.query(
      `INSERT INTO client_contact (id, tenant_id, client_id, email, full_name, updated_at)
       VALUES ($1, $2, $3, $4, 'Max Beispiel', now())`,
      [contactId, tenantId, clientId, `${contactId}@example.test`],
    );
    await admin.query(probesitzungenAnlegen('$1'), [contactId]);
  });
  afterAll(async () => {
    await Promise.all([admin.end(), portal.end()]);
  });

  /** `lauf` in einer verworfenen Transaktion mit gesetztem Akteur, auf Wunsch angemeldet. */
  async function als<T>(
    db: Client,
    art: string | null,
    akteur: string,
    lauf: () => Promise<T>,
    sitzung = '',
  ): Promise<T> {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.portal_session', $1, true)`, [sitzung]);
      await db.query(
        `SELECT set_config('app.current_tenant_id', $1, true), set_config('app.current_actor_id', $2, true)`,
        [tenantId, akteur],
      );
      if (art !== null)
        await db.query(`SELECT set_config('app.current_actor_type', $1, true)`, [art]);
      return await lauf();
    } finally {
      await db.query('ROLLBACK');
    }
  }
  /** Ein fehlendes Recht, auch an einer Tabelle in der Policy, heißt: keine Zeile. */
  const liestZeilen = async (tabelle: string): Promise<boolean> => {
    await portal.query('SAVEPOINT lesen');
    try {
      return (await portal.query(`SELECT FROM ${tabelle} LIMIT 1`)).rowCount! > 0;
    } catch (fehler) {
      if ((fehler as { code?: string }).code !== '42501') throw fehler;
      await portal.query('ROLLBACK TO lesen');
      return false;
    }
  };
  const akteurart = async (db: Client) =>
    (await db.query<{ art: string | null }>('SELECT app.current_actor_type() AS art')).rows[0]!.art;

  it('hat keine Sonderrechte, Mitgliedschaften, eigenen Objekte und Default-Privilegien', async () => {
    const { rows } = await admin.query(
      `SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls,
              EXISTS (SELECT 1 FROM pg_auth_members m WHERE r.oid IN (m.member, m.roleid)) AS mitglied,
              EXISTS (SELECT 1 FROM pg_shdepend d WHERE d.refclassid = 'pg_authid'::regclass
                         AND d.refobjid = r.oid AND d.deptype = 'o') AS eigentum,
              EXISTS (SELECT 1 FROM pg_default_acl a, aclexplode(a.defaclacl) e
                       WHERE e.grantee = r.oid) AS vorgaben
         FROM pg_roles r WHERE rolname = $1`,
      [PORTALROLLE],
    );
    expect(Object.values(rows[0]).every((wert) => wert === false)).toBe(true);
    expect((await portal.query('SHOW lock_timeout')).rows[0].lock_timeout).toBe('5s');
  });

  // Wer die Einstellung selbst liest, glaubt einem übernommenen Portalprozess, er sei Personal.
  it('lässt nur app.current_actor_type() die Akteurart aus der Sitzung lesen', async () => {
    const { rows } = await admin.query<{ stelle: string }>(
      `SELECT stelle FROM (
         SELECT oid::regprocedure::text AS stelle, prosrc AS text FROM pg_proc
          WHERE pronamespace IN ('app'::regnamespace, 'public'::regnamespace)
         UNION ALL
         SELECT 'Policy ' || policyname || ' ON ' || tablename, concat(qual, with_check)
           FROM pg_policies
         UNION ALL
         SELECT 'Trigger ' || tgname || ' ON ' || tgrelid::regclass, pg_get_triggerdef(oid)
           FROM pg_trigger WHERE NOT tgisinternal
         UNION ALL
         SELECT 'Sicht ' || viewname, definition FROM pg_views
          WHERE schemaname IN ('app', 'portal', 'public')) fundstellen
        WHERE text ~* 'current_setting\\s*\\(\\s*''app\\.current_actor_type'`,
    );
    expect(rows.map((zeile) => zeile.stelle)).toEqual(['app.current_actor_type()']);
  });

  it.each([
    ['CREATEDB', `ALTER ROLE ${PORTALROLLE} CREATEDB`],
    ['BYPASSRLS', `ALTER ROLE ${PORTALROLLE} BYPASSRLS`],
    ['Mitgliedschaft', `GRANT taxtronik_app TO ${PORTALROLLE}`],
    [
      'Default-Privilegien',
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ${PORTALROLLE}`,
    ],
  ])('bricht die Migration ab, wenn eine vorhandene Rolle abweicht: %s', async (name, sql) => {
    await mitRollensperre(async () => {
      await admin.query('BEGIN');
      try {
        await admin.query(anlage);
        await admin.query(sql);
        await dbAbgewiesen(admin.query(anlage), {
          sqlState: '0P000',
          meldung: new RegExp(`PORTALROLLE_ABWEICHEND: .*\\(${name}\\)`),
        });
      } finally {
        await admin.query('ROLLBACK');
      }
    });
  });

  it.each([
    ['CLIENT_CONTACT', 'PORTAL_GAST'],
    ['STAFF', 'PORTAL_GAST'],
    ['SYSTEM', 'PORTAL_GAST'],
    ['PORTAL_GAST', 'PORTAL_GAST'],
    ['staff', 'PORTAL_GAST'],
    ['', 'PORTAL_GAST'],
    [null, 'PORTAL_GAST'],
  ])('macht aus der Akteurart %s im Portal %s', async (gesetzt, gilt) => {
    for (const akteur of [staffId, contactId])
      expect(await als(portal, gesetzt, akteur, () => akteurart(portal))).toBe(gilt);
  });

  it('erkennt den Kontakt nur an seiner Sitzung, gleich was der Prozess nennt', async () => {
    const wer = () =>
      portal
        .query(
          `SELECT app.current_tenant_id() AS kanzlei, app.current_actor_id() AS person,
                  app.current_actor_type() AS art`,
        )
        .then(({ rows }) => rows[0]);
    const ich = { kanzlei: tenantId, person: contactId, art: 'CLIENT_CONTACT' };
    for (const art of ['STAFF', 'SYSTEM', ''])
      expect(await als(portal, art, staffId, wer, probesitzung(contactId))).toEqual(ich);
    const gast = { kanzlei: tenantId, person: null, art: 'PORTAL_GAST' };
    for (const sitzung of ['', probesitzung(staffId), contactId])
      expect(await als(portal, 'CLIENT_CONTACT', contactId, wer, sitzung)).toEqual(gast);
  });

  it('lässt sich auch in einer SECURITY-DEFINER-Funktion nicht als Personal ausgeben', async () => {
    const umfang = async (db: Client) =>
      (await db.query('SELECT app.client_scope() AS umfang')).rows[0].umfang;
    for (const art of ['STAFF', 'SYSTEM'])
      expect(await als(portal, art, staffId, () => umfang(portal))).toBeNull();
    // Gegenprobe: Mit der Rolle der Kanzlei ergibt derselbe Kontext einen Umfang.
    const app = await verbinde('taxtronik_app');
    try {
      expect(await als(app, 'SYSTEM', staffId, () => umfang(app))).toBe('ALL');
    } finally {
      await app.end();
    }
  });

  it('lässt die Betriebsrollen unverändert', async () => {
    for (const rolle of ['taxtronik_app', 'taxtronik_owner', undefined]) {
      const db = await verbinde(rolle);
      try {
        expect(await als(db, null, staffId, () => akteurart(db))).toBeNull();
        for (const art of ['STAFF', 'SYSTEM', 'CLIENT_CONTACT'])
          expect(await als(db, art, staffId, () => akteurart(db))).toBe(art);
      } finally {
        await db.end();
      }
    }
  });

  it.each([
    'SET ROLE taxtronik_app',
    'SET ROLE taxtronik_owner',
    'SET SESSION AUTHORIZATION taxtronik_app',
    'CREATE TABLE public.probe (id int)',
    'CREATE FUNCTION app.probe() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$',
    'ALTER TABLE public.document DISABLE ROW LEVEL SECURITY',
    `COPY (SELECT 1) TO PROGRAM 'true'`,
    'SET session_replication_role = replica',
  ])('darf nicht: %s', async (sql) => {
    await dbAbgewiesen(
      als(portal, 'CLIENT_CONTACT', contactId, () => portal.query(sql)),
      { sqlState: '42501' },
    );
  });

  // Übrig bliebe, was eine Policy schon mit der Kanzlei allein freigibt.
  it.each(['CLIENT_CONTACT', 'PORTAL_GAST', 'STAFF', 'SYSTEM', ''])(
    'liest ohne Sitzung mit der Akteurart „%s“ in keiner erlaubten Tabelle eine Zeile',
    async (art) => {
      for (const akteur of [contactId, staffId]) {
        const zeilen = await als(portal, art, akteur, async () => {
          const gefunden: string[] = [];
          for (const tabelle of Object.keys(PORTALRECHTE)) {
            const { r, t } = PORTALRECHTE[tabelle]!;
            for (const schema of [r && 'portal', t && 'public'].filter(Boolean)) {
              if (await liestZeilen(`${schema}.${tabelle}`)) gefunden.push(`${schema}.${tabelle}`);
            }
          }
          return gefunden;
        });
        expect(zeilen).toEqual([]);
      }
    },
  );

  it('liest als Kontakt die eigene Kanzlei, ohne Kürzel', async () => {
    const name =
      (spalte: string, schema = 'portal') =>
      () =>
        portal.query(`SELECT ${spalte} FROM ${schema}.tenant`).then(({ rows }) => rows);
    const sitzung = probesitzung(contactId);
    expect(await als(portal, 'CLIENT_CONTACT', contactId, name('name'), sitzung)).toEqual([
      { name: 'Kanzlei Beispiel' },
    ]);
    await dbAbgewiesen(als(portal, 'CLIENT_CONTACT', contactId, name('slug'), sitzung), {
      sqlState: '42703',
    });
    for (const spalte of ['slug', 'name'])
      await dbAbgewiesen(
        als(portal, 'CLIENT_CONTACT', contactId, name(spalte, 'public'), sitzung),
        {
          sqlState: '42501',
        },
      );
  });

  it('schreibt ohne Sitzung nichts ins Protokoll', async () => {
    const eintrag = (art: string) => () =>
      portal.query(
        `SELECT FROM app.audit_record($1, $2, $3, 'probe', 'probe', NULL, NULL, NULL, NULL, NULL)`,
        [tenantId, art, contactId],
      );
    for (const art of ['CLIENT_CONTACT', 'PORTAL_GAST', 'STAFF', 'SYSTEM'])
      for (const behauptet of ['CLIENT_CONTACT', 'STAFF', 'SYSTEM'])
        await dbAbgewiesen(als(portal, art, contactId, eintrag(behauptet)), {
          sqlState: '42501',
          meldung: /^Prüfkette: Der Eintrag gehört nicht/,
        });
  });
});
