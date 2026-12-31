// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001, REMINDER-TICKET-001,
// MAIL-OUTBOX-001, TCMS-NACHWEIS-001, FIBU-NACHWEIS-001, FIBU-ELSTER-USTVA-001,
// FIBU-AKTEUR-001.
// Real PostgreSQL privilege/policy regressions. Every mutation rolls back,
// including the cluster-wide role changes (ALTER ROLE/GRANT role are transactional).
// The cases that probe MAINTAIN need PostgreSQL 17+ (CI: 18).
import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, requireDatabaseUrl } from '../prisma-adapter';
import { assertRestoreRolesPresent, assertRestoreTargetSecurity } from '../restore-security';
import { anwendungAbgewiesen } from '../testing/db-fehler';
import { mitRollensperre } from '../testing/rollensperre';

const url = requireDatabaseUrl(process.env['DATABASE_URL'], 'DATABASE_URL');
const owner = new PrismaClient({ adapter: createPostgresAdapter(url) });
const createProbe = (target: string) =>
  new PrismaClient({ adapter: createPostgresAdapter(target) });
afterAll(() => owner.$disconnect());

describe('Restore: effective ACLs and tenant RLS are mandatory', () => {
  it('accepts the fully migrated target without changing grants', async () => {
    await expect(
      mitRollensperre(() => assertRestoreTargetSecurity(url, createProbe)),
    ).resolves.toBeUndefined();
  });

  // Jede Mutation nennt den Befund, an dem die Abnahme scheitert.
  // Der frühere gemeinsame Text „Dienste nicht starten“ steht in jeder
  // Ablehnung – auch wenn die Prüfabfrage selbst scheitert (PostgreSQL 16:
  // MAINTAIN unbekannt) – und hätte die Erkennung nicht belegt.
  const INVARIANTS =
    /^Restore-Sicherheitsabnahme fehlgeschlagen: Rollen-\/Grant-\/REVOKE-Invarianten verletzt\. /;
  const RLS_MISSING =
    /^Restore-Sicherheitsabnahme fehlgeschlagen: ENABLE\/FORCE-RLS oder Policies fehlen\. /;
  // PUBLIC gilt auch für die Owner-Rolle: deren Prüfung (B6) greift zuerst.
  const OWNER_PUBLIC =
    /^Restore-Sicherheitsabnahme fehlgeschlagen: Owner-Rolle taxtronik_owner besitzt unzulässige Rechte/;
  it.each<[string, RegExp]>([
    ['GRANT UPDATE ON audit_log TO taxtronik_app', INVARIANTS],
    ['GRANT DELETE ON audit_log TO taxtronik_app', INVARIANTS],
    ['GRANT UPDATE ON audit_seal TO taxtronik_app', INVARIANTS],
    ['GRANT DELETE ON audit_seal TO taxtronik_app', INVARIANTS],
    ['GRANT UPDATE ON audit_archive TO taxtronik_app', INVARIANTS],
    ['GRANT DELETE ON audit_archive TO taxtronik_app', INVARIANTS],
    ['GRANT UPDATE ON audit_anchor TO taxtronik_app', INVARIANTS],
    ['GRANT DELETE ON audit_anchor TO taxtronik_app', INVARIANTS],
    ['GRANT TRUNCATE ON audit_anchor TO PUBLIC', OWNER_PUBLIC],
    ['GRANT INSERT ON audit_verify_checkpoint TO taxtronik_app', INVARIANTS],
    ['GRANT UPDATE ON audit_verify_checkpoint TO taxtronik_app', INVARIANTS],
    ['GRANT DELETE ON audit_verify_checkpoint TO taxtronik_app', INVARIANTS],
    ['GRANT TRUNCATE ON audit_verify_checkpoint TO PUBLIC', OWNER_PUBLIC],
    ['GRANT SELECT ON audit_anchor_lease TO taxtronik_app', INVARIANTS],
    ['GRANT UPDATE ON audit_anchor_lease TO PUBLIC', INVARIANTS],
    // TCMS Stufe 4 (MAIL-OUTBOX-001): Zustelltabellen nur für den Worker (Owner).
    ['GRANT SELECT ON tcms_systemakteur TO taxtronik_app', INVARIANTS],
    ['GRANT UPDATE ON tcms_systemakteur TO PUBLIC', INVARIANTS],
    ['GRANT SELECT ON tcms_nachricht_zustellung TO taxtronik_app', INVARIANTS],
    ['GRANT INSERT ON tcms_nachricht_zustellung TO PUBLIC', INVARIANTS],
    // Verschlüsselte Meldungsinhalte, kein TRUNCATE an RLS vorbei.
    ['GRANT TRUNCATE ON tcms_portal_report TO taxtronik_app', INVARIANTS],
    ['GRANT DELETE ON document_version TO taxtronik_app', INVARIANTS],
    // RT3D-K-01: Verweise des Tax-CMS werden nie gelöscht.
    ['GRANT DELETE ON tcms_document_reference TO taxtronik_app', INVARIANTS],
    ['GRANT TRUNCATE ON tcms_document_reference TO taxtronik_app', INVARIANTS],
    ['GRANT SELECT ON gwg_object_lock_extension TO taxtronik_app', INVARIANTS],
    ['GRANT UPDATE ON gwg_object_lock_extension TO PUBLIC', INVARIANTS],
    // fibu-Anbindung (F5): Abholung nur für den Worker (Owner), Verweise und
    // ELSTER-Protokoll nie geändert oder gelöscht, Step-up nur Spalte consumed_at.
    ['GRANT SELECT ON fibu_systemakteur TO taxtronik_app', INVARIANTS],
    ['GRANT UPDATE ON fibu_abholung TO PUBLIC', INVARIANTS],
    ['GRANT DELETE ON fibu_document_reference TO taxtronik_app', INVARIANTS],
    ['GRANT TRUNCATE ON fibu_document_reference TO taxtronik_app', INVARIANTS],
    ['GRANT UPDATE ON elster_uebermittlung TO taxtronik_app', INVARIANTS],
    ['GRANT DELETE ON elster_uebermittlung_ereignis TO taxtronik_app', INVARIANTS],
    ['GRANT UPDATE ON staff_step_up_grant TO taxtronik_app', INVARIANTS],
    ['GRANT DELETE ON staff_step_up_grant TO taxtronik_app', INVARIANTS],
    ['GRANT TRUNCATE ON audit_log TO PUBLIC', OWNER_PUBLIC],
    ['GRANT taxtronik TO taxtronik_app WITH INHERIT FALSE, SET TRUE', INVARIANTS],
    ['GRANT EXECUTE ON FUNCTION app.destroy_gwg_check(uuid) TO PUBLIC', INVARIANTS],
    ['GRANT SELECT ON client_reminder_counter TO taxtronik_app', INVARIANTS],
    ['GRANT UPDATE ON client_reminder_counter TO taxtronik_app', INVARIANTS],
    ['GRANT TRUNCATE ON client_reminder_counter TO PUBLIC', OWNER_PUBLIC],
    ['GRANT UPDATE ON client_reminder_reference TO taxtronik_app', INVARIANTS],
    ['GRANT DELETE ON client_reminder_reference TO taxtronik_app', INVARIANTS],
    ['GRANT TRUNCATE ON client_reminder_reference TO PUBLIC', OWNER_PUBLIC],
    ['REVOKE SELECT ON client_reminder_reference FROM taxtronik_app', INVARIANTS],
    ['REVOKE INSERT ON client_reminder_reference FROM taxtronik_app', INVARIANTS],
    ['GRANT EXECUTE ON FUNCTION app.allocate_reminder_ticket_number() TO PUBLIC', INVARIANTS],
    ['GRANT EXECUTE ON FUNCTION app.guard_reminder_ticket_identity() TO taxtronik_app', INVARIANTS],
    ['REVOKE EXECUTE ON FUNCTION app.current_tenant_id() FROM taxtronik_app, PUBLIC', INVARIANTS],
    ['ALTER TABLE client DISABLE ROW LEVEL SECURITY', RLS_MISSING],
    ['ALTER TABLE client NO FORCE ROW LEVEL SECURITY', RLS_MISSING],
    ['CREATE TABLE quality3_restore_unprotected (id integer)', RLS_MISSING],
    ['CREATE TABLE quality3_restore_partitioned (id integer) PARTITION BY RANGE (id)', RLS_MISSING],
    // Altstand-Regel (RESTORE_GATE_LATER_TABLES): Eine Tabelle darf nur zusammen
    // mit ihrer Migration fehlen, beide Abweichungen bleiben ein Abbruch.
    [
      'DROP TABLE staff_step_up_grant CASCADE',
      /Tabellen fehlen trotz angewendeter Migration: staff_step_up_grant\./,
    ],
    [
      "DELETE FROM _prisma_migrations WHERE migration_name = '20261216190200_elster_uebermittlung'",
      /Tabellen ohne angewendete Migration vorhanden: elster_uebermittlung, elster_uebermittlung_ereignis\./,
    ],
    // Tabellen von vor der Owner-Rolle sind immer Pflicht.
    ['DROP TABLE audit_anchor_lease CASCADE', /"public\.audit_anchor_lease" does not exist/],
  ])('rejects unsafe effective state: %s', async (mutation, message) => {
    await expectRejectedAfter(mutation, message);
  });

  // B6 (S-01): the owner role of the containers after pg_restore. These cases
  // run before the 33-invariant probe and therefore also hold on PostgreSQL 16.
  const OWNER_UNSAFE = /Owner-Rolle taxtronik_owner verletzt S-01/;
  const OWNER_EXTRA = /Owner-Rolle taxtronik_owner besitzt unzulässige Rechte/;
  const PRE_S01_DUMP =
    /ohne die Grants der Migration 20261006160000.*mit dem passenden alten Release wiederherstellen und anschließend per \.\/taxtronik update anheben\./;
  it.each([
    ['ALTER ROLE taxtronik_owner SUPERUSER', OWNER_UNSAFE],
    ['ALTER ROLE taxtronik_owner CREATEDB', OWNER_UNSAFE],
    ['ALTER ROLE taxtronik_owner CREATEROLE', OWNER_UNSAFE],
    ['ALTER ROLE taxtronik_owner REPLICATION', OWNER_UNSAFE],
    ['ALTER ROLE taxtronik_owner NOBYPASSRLS', OWNER_UNSAFE],
    ['GRANT taxtronik_app TO taxtronik_owner', OWNER_UNSAFE],
    ['ALTER TABLE client_reminder_counter OWNER TO taxtronik_owner', OWNER_UNSAFE],
    ['GRANT CREATE ON SCHEMA public TO taxtronik_owner', OWNER_UNSAFE],
    ['GRANT CREATE ON SCHEMA app TO taxtronik_owner', OWNER_UNSAFE],
    ['GRANT UPDATE ON audit_log TO taxtronik_owner', OWNER_EXTRA],
    ['GRANT DELETE ON audit_seal TO taxtronik_owner', OWNER_EXTRA],
    ['GRANT TRUNCATE ON audit_anchor TO taxtronik_owner', OWNER_EXTRA],
    ['GRANT DELETE ON audit_archive TO taxtronik_owner', OWNER_EXTRA],
    ['GRANT INSERT ON _prisma_migrations TO taxtronik_owner', OWNER_EXTRA],
    ['GRANT TRUNCATE ON client TO taxtronik_owner', OWNER_EXTRA],
    ['GRANT REFERENCES ON client TO taxtronik_owner', OWNER_EXTRA],
    ['GRANT TRIGGER ON client TO PUBLIC', OWNER_EXTRA],
    [
      `DO $$ BEGIN
         IF current_setting('server_version_num')::int >= 170000 THEN
           EXECUTE 'GRANT MAINTAIN ON client TO taxtronik_owner';
         ELSE
           EXECUTE 'GRANT TRIGGER ON client TO taxtronik_owner';
         END IF;
       END $$`,
      OWNER_EXTRA,
    ],
    ['REVOKE SELECT ON client FROM taxtronik_owner', PRE_S01_DUMP],
    ['REVOKE INSERT ON tenant FROM taxtronik_owner', PRE_S01_DUMP],
    // A dump from before S-01 restores no grant to taxtronik_owner at all.
    ['REVOKE ALL ON ALL TABLES IN SCHEMA public FROM taxtronik_owner', PRE_S01_DUMP],
    [
      'ALTER ROLE taxtronik_owner RENAME TO taxtronik_owner_restore_probe',
      /Owner-Rolle taxtronik_owner fehlt \(S-01\)/,
    ],
  ])('rejects an unsafe owner role after pg_restore: %s', async (mutation, message) => {
    await expectRejectedAfter(mutation, message);
  });

  const PORTAL_UNSAFE = /Portalrolle taxtronik_portal besitzt Clusterrechte/;
  const PORTAL_OPEN = /Portalrolle taxtronik_portal erreicht verschlossene Tabellen/;
  const PORTAL_GRANTS =
    /Portalrolle taxtronik_portal ohne die Grants der Migration 20261231100300.* oder ohne die Sichten von taxtronik_app/;
  it.each([
    ['ALTER ROLE taxtronik_portal SUPERUSER', PORTAL_UNSAFE],
    ['ALTER ROLE taxtronik_portal BYPASSRLS', PORTAL_UNSAFE],
    ['GRANT taxtronik_app TO taxtronik_portal', PORTAL_UNSAFE],
    ['GRANT CREATE ON SCHEMA public TO taxtronik_portal', PORTAL_UNSAFE],
    [
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO taxtronik_portal',
      PORTAL_UNSAFE,
    ],
    [
      'ALTER DEFAULT PRIVILEGES FOR ROLE taxtronik_portal GRANT SELECT ON TABLES TO PUBLIC',
      PORTAL_UNSAFE,
    ],
    ['GRANT SELECT ON staff_user TO taxtronik_portal', PORTAL_OPEN],
    ['GRANT SELECT (signing_otp_hash) ON power_of_attorney TO taxtronik_portal', PORTAL_OPEN],
    ['GRANT INSERT ON mail_outbox TO PUBLIC', PORTAL_OPEN],
    ['GRANT SELECT ON audit_log TO taxtronik_portal', PORTAL_OPEN],
    ['GRANT UPDATE (this_hash) ON audit_log TO taxtronik_portal', PORTAL_OPEN],
    ['GRANT TRUNCATE ON client TO taxtronik_portal', PORTAL_OPEN],
    ['GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO PUBLIC', PORTAL_OPEN],
    [
      `DELETE FROM _prisma_migrations WHERE migration_name = '20261231100300_portalrolle_rechte'`,
      PORTAL_OPEN,
    ],
    ['REVOKE ALL ON ALL TABLES IN SCHEMA public FROM taxtronik_portal', PORTAL_GRANTS],
    // Ein Leserecht an der Tabelle umgeht die Sicht, ein anderer Eigentümer die Policies.
    ['GRANT SELECT (name) ON tenant TO taxtronik_portal', PORTAL_OPEN],
    ['REVOKE SELECT ON portal.tenant FROM taxtronik_portal', PORTAL_GRANTS],
    ['ALTER VIEW portal.client OWNER TO taxtronik', PORTAL_GRANTS],
    ['DROP SCHEMA portal CASCADE', PORTAL_GRANTS],
    [
      'ALTER ROLE taxtronik_portal RENAME TO taxtronik_portal_restore_probe',
      /Rolleneinstellungen der Ziel-Datenbank weichen ab \(fehlend: taxtronik_portal lock_timeout=5s, taxtronik_portal idle_in/,
    ],
  ])('rejects an unsafe portal role after pg_restore: %s', async (mutation, message) => {
    await expectRejectedAfter(mutation, message);
  });

  // Welle 15: pg_db_role_setting ist nicht Teil des Dumps; das Gate verlangt
  // genau die kanonischen Einstellungen (CANONICAL_ROLE_SETTINGS).
  const roleSetting = (statement: string) =>
    `DO $$ BEGIN EXECUTE format('ALTER ROLE ${statement}', current_database()); END $$`;
  it.each([
    [
      roleSetting('taxtronik_app IN DATABASE %I RESET lock_timeout'),
      /Rolleneinstellungen der Ziel-Datenbank weichen ab \(fehlend: taxtronik_app lock_timeout=5s\)/,
    ],
    [
      roleSetting('taxtronik_portal IN DATABASE %I RESET lock_timeout'),
      /fehlend: taxtronik_portal lock_timeout=5s/,
    ],
    [
      roleSetting("taxtronik_app IN DATABASE %I SET lock_timeout = ''10s''"),
      /fehlend: taxtronik_app lock_timeout=5s; abweichend oder zusätzlich: taxtronik_app lock_timeout=10s/,
    ],
    [
      roleSetting("taxtronik_app IN DATABASE %I SET statement_timeout = ''1s''"),
      /abweichend oder zusätzlich: taxtronik_app statement_timeout=1s/,
    ],
    [
      roleSetting("taxtronik_owner IN DATABASE %I SET lock_timeout = ''5s''"),
      /abweichend oder zusätzlich: taxtronik_owner lock_timeout=5s/,
    ],
  ])(
    'rejects missing or deviating role settings after pg_restore: %s',
    async (mutation, message) => {
      await expectRejectedAfter(mutation, message);
    },
  );

  it('leaves the original privilege and RLS state intact after rolled-back probes', async () => {
    await expect(
      mitRollensperre(() => assertRestoreTargetSecurity(url, createProbe)),
    ).resolves.toBeUndefined();
  });
});

describe('Restore: cluster roles must exist with safe attributes before pg_restore (B6)', () => {
  it('accepts the bootstrapped app, owner and portal roles', async () => {
    await expect(assertRestoreRolesPresent(url, createProbe)).resolves.toBeUndefined();
  });

  it.each([
    ['ALTER ROLE taxtronik_app BYPASSRLS', /taxtronik_app existiert nicht oder besitzt/],
    ['ALTER ROLE taxtronik_app CREATEROLE', /taxtronik_app existiert nicht oder besitzt/],
    ['ALTER ROLE taxtronik_owner SUPERUSER', /taxtronik_owner \(S-01\) besitzt unzulässige/],
    ['ALTER ROLE taxtronik_owner CREATEDB', /taxtronik_owner \(S-01\) besitzt unzulässige/],
    ['ALTER ROLE taxtronik_owner CREATEROLE', /taxtronik_owner \(S-01\) besitzt unzulässige/],
    ['ALTER ROLE taxtronik_owner REPLICATION', /taxtronik_owner \(S-01\) besitzt unzulässige/],
    ['ALTER ROLE taxtronik_owner NOBYPASSRLS', /taxtronik_owner \(S-01\) besitzt unzulässige/],
    ['GRANT taxtronik_app TO taxtronik_owner', /taxtronik_owner \(S-01\) besitzt unzulässige/],
    [
      'ALTER ROLE taxtronik_owner RENAME TO taxtronik_owner_restore_probe',
      /taxtronik_owner \(S-01\) existiert nicht.*vor Migration 20261006160000 \(S-01\) mit dem passenden alten Release/,
    ],
    ['ALTER ROLE taxtronik_portal BYPASSRLS', /taxtronik_portal besitzt unzulässige/],
    ['ALTER ROLE taxtronik_portal CREATEROLE', /taxtronik_portal besitzt unzulässige/],
    ['GRANT taxtronik_owner TO taxtronik_portal', /taxtronik_portal besitzt unzulässige/],
    [
      'ALTER ROLE taxtronik_portal RENAME TO taxtronik_portal_restore_probe',
      /taxtronik_portal existiert nicht.*TAXTRONIK_PORTAL_PASSWORD/,
    ],
  ])('stops before pg_restore: %s', async (mutation, message) => {
    const rollback = new Error('ROLLBACK_RESTORE_ROLE_FIXTURE');
    await expect(
      mitRollensperre(() =>
        owner.$transaction(async (tx) => {
          // Fixed local statements only; this transaction is always rolled back.
          await tx.$executeRawUnsafe(mutation);
          await anwendungAbgewiesen(
            assertRestoreRolesPresent(url, () => ({
              $queryRaw: tx.$queryRaw.bind(tx),
              $disconnect: async () => {},
            })),
            message,
          );
          throw rollback;
        }),
      ),
    ).rejects.toBe(rollback);
  });

  it('leaves the roles intact after the rolled-back probes', async () => {
    await expect(assertRestoreRolesPresent(url, createProbe)).resolves.toBeUndefined();
  });
});

async function expectRejectedAfter(mutation: string, message: string | RegExp): Promise<void> {
  const rollback = new Error('ROLLBACK_RESTORE_SECURITY_FIXTURE');
  await expect(
    mitRollensperre(() =>
      owner.$transaction(async (tx) => {
        // Fixed local statements only; this transaction is always rolled back.
        await tx.$executeRawUnsafe(mutation);
        await anwendungAbgewiesen(
          assertRestoreTargetSecurity(url, () => ({
            $queryRaw: tx.$queryRaw.bind(tx),
            $disconnect: async () => {},
          })),
          message,
        );
        throw rollback;
      }),
    ),
  ).rejects.toBe(rollback);
}
