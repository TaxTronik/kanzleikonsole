// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001, REMINDER-TICKET-001.
import type { PrismaClient } from './prisma-client';

type SecurityProbe = Pick<InstanceType<typeof PrismaClient>, '$queryRaw' | '$disconnect'>;
type RoleSettingsWriter = Pick<
  InstanceType<typeof PrismaClient>,
  '$queryRaw' | '$executeRawUnsafe' | '$disconnect'
>;

export interface CanonicalRoleSetting {
  /** Rolle, für die die Einstellung in der Ziel-Datenbank gilt. */
  readonly role: (typeof ROLE_SETTING_ROLES)[number];
  /** Name des PostgreSQL-Parameters. */
  readonly name: string;
  /** Wert exakt wie in der Migration (pg_db_role_setting speichert den Text). */
  readonly value: string;
  /** Migration, die die Einstellung setzt (Prüfung in role-settings.test.ts). */
  readonly migration: string;
}

/**
 * Rollen der Dienste, deren Einstellungen in der Ziel-Datenbank das Restore-Gate
 * vollständig kennt: Dort gelten genau die kanonischen, nicht mehr und nicht
 * weniger; für den ganzen Server hat keine Dienstrolle eigene. Die Owner-Rolle hat
 * bewusst keine (Wartungsjobs dürfen warten, Migration 20261007140000).
 */
export const ROLE_SETTING_ROLES = ['taxtronik_app', 'taxtronik_owner', 'taxtronik_portal'] as const;

/**
 * Welle 15 (Hinweis aus Welle 14): einzige Quelle der kanonischen
 * datenbankbezogenen Rolleneinstellungen. `ALTER ROLE … IN DATABASE … SET`
 * schreibt nach pg_db_role_setting; das gehört zum Cluster, nicht zum pg_dump
 * einer Datenbank. Nach einem Restore in eine neu angelegte Datenbank oder
 * einen neuen Cluster fehlen die Einstellungen deshalb, obwohl das
 * Migrationsledger die Migration als angewendet führt. Die Restore-CLI setzt sie
 * aus dieser Liste vor pg_restore, das Restore-Gate verlangt sie danach.
 * `role-settings.test.ts` prüft die Liste gegen alle Migrationen (jedes
 * `ALTER ROLE … SET` muss hier stehen) und gegen eine frisch migrierte
 * Datenbank.
 */
export const CANONICAL_ROLE_SETTINGS: readonly CanonicalRoleSetting[] = [
  {
    role: 'taxtronik_app',
    name: 'lock_timeout',
    value: '5s',
    migration: '20261007140000_app_role_lock_timeout',
  },
  {
    role: 'taxtronik_portal',
    name: 'lock_timeout',
    value: '5s',
    migration: '20261231100000_portalrolle',
  },
  {
    role: 'taxtronik_portal',
    name: 'idle_in_transaction_session_timeout',
    value: '4s',
    migration: '20261231100000_portalrolle',
  },
  {
    role: 'taxtronik_portal',
    name: 'transaction_timeout',
    value: '20s',
    migration: '20261231100000_portalrolle',
  },
];

/** Darstellung wie in pg_db_role_setting.setconfig, mit vorangestellter Rolle. */
function roleSettingEntry(setting: Pick<CanonicalRoleSetting, 'role' | 'name' | 'value'>): string {
  return `${setting.role} ${setting.name}=${setting.value}`;
}

const SQL_IDENTIFIER = /^[a-z_][a-z0-9_]*$/;
const SETTING_VALUE = /^[A-Za-z0-9_.]+$/;

/**
 * Statisches ALTER ROLE für eine kanonische Einstellung. Rolle, Name und Wert
 * stammen ausschließlich aus CANONICAL_ROLE_SETTINGS und werden zusätzlich
 * geprüft; den Datenbanknamen quotet PostgreSQL selbst (format %I).
 */
export function alterRoleSettingStatement(setting: CanonicalRoleSetting): string {
  if (
    !SQL_IDENTIFIER.test(setting.role) ||
    !SQL_IDENTIFIER.test(setting.name) ||
    !SETTING_VALUE.test(setting.value)
  ) {
    throw new Error(`Ungültige kanonische Rolleneinstellung: ${roleSettingEntry(setting)}`);
  }
  return (
    'DO $taxtronik_role_setting$ BEGIN EXECUTE pg_catalog.format(' +
    `'ALTER ROLE %I IN DATABASE %I SET %I = %L', '${setting.role}', ` +
    `pg_catalog.current_database(), '${setting.name}', '${setting.value}'); ` +
    'END $taxtronik_role_setting$'
  );
}

/** Rolleneinstellungen der Dienstrollen in der verbundenen Datenbank und serverweit, sortiert. */
async function readServiceRoleSettings(probe: Pick<SecurityProbe, '$queryRaw'>): Promise<string[]> {
  const rows = await probe.$queryRaw<Array<{ role: string; setting: string }>>`
SELECT r.rolname AS "role", cfg AS "setting"
  FROM pg_catalog.pg_db_role_setting s
  JOIN pg_catalog.pg_roles r ON r.oid = s.setrole
  CROSS JOIN LATERAL pg_catalog.unnest(s.setconfig) AS cfg
 WHERE s.setdatabase IN (0, (
   SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname = pg_catalog.current_database()
 ));
  `;
  if (!Array.isArray(rows)) {
    throw new Error('Rolleneinstellungen der Ziel-Datenbank nicht lesbar.');
  }
  const managed = new Set<string>(ROLE_SETTING_ROLES);
  return rows
    .filter((row) => managed.has(row.role))
    .map((row) => `${row.role} ${row.setting}`)
    .sort();
}

/** Abweichung vom kanonischen Satz als Text; null, wenn genau kanonisch. */
function roleSettingsDeviation(actual: readonly string[]): string | null {
  const expected = CANONICAL_ROLE_SETTINGS.map(roleSettingEntry);
  const missing = expected.filter((entry) => !actual.includes(entry));
  const unexpected = actual.filter((entry) => !expected.includes(entry));
  if (missing.length === 0 && unexpected.length === 0) return null;
  return [
    missing.length > 0 ? `fehlend: ${missing.join(', ')}` : '',
    unexpected.length > 0 ? `abweichend oder zusätzlich: ${unexpected.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('; ');
}

const ROLE_SETTINGS_REMEDY =
  'Kanonisch (Migrationen): ' +
  CANONICAL_ROLE_SETTINGS.map(roleSettingEntry).join(', ') +
  `; für ${ROLE_SETTING_ROLES.join(', ')} keine weiteren Einstellungen.`;

/**
 * Jede Anmelderolle darf eigene Vorgaben setzen (`ALTER ROLE … SET`), auch die eines
 * übernommenen Webprozesses. Entfernt alle Vorgaben der Dienstrollen in der Ziel-Datenbank
 * und serverweit; die kanonischen folgen danach.
 */
export const RESET_ROLE_SETTINGS_STATEMENT = `DO $taxtronik_role_reset$
DECLARE vorgabe record;
BEGIN
  FOR vorgabe IN
    SELECT r.rolname, d.datname
      FROM pg_catalog.pg_db_role_setting s
      JOIN pg_catalog.pg_roles r ON r.oid = s.setrole
      LEFT JOIN pg_catalog.pg_database d ON d.oid = s.setdatabase
     WHERE r.rolname IN (${ROLE_SETTING_ROLES.map((role) => `'${role}'`).join(', ')})
       AND (s.setdatabase = 0 OR d.datname = pg_catalog.current_database())
  LOOP
    EXECUTE pg_catalog.format('ALTER ROLE %I', vorgabe.rolname)
      || COALESCE(' IN DATABASE ' || pg_catalog.quote_ident(vorgabe.datname), '') || ' RESET ALL';
  END LOOP;
END $taxtronik_role_reset$`;

/**
 * Auch dieses Recht hängt an der Datenbank und fehlt im Dump: PUBLIC legt in jeder neuen
 * Datenbank temporäre Tabellen an (Migration 20261230234600_auskunft_nur_zugaengliches).
 */
export const REVOKE_TEMPORARY_STATEMENT =
  'DO $taxtronik_temporary$ BEGIN EXECUTE pg_catalog.format(' +
  "'REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', pg_catalog.current_database()); " +
  'END $taxtronik_temporary$';

/**
 * Welle 15: setzt vor pg_restore die kanonischen Rolleneinstellungen der
 * Ziel-Datenbank und verlangt danach genau den kanonischen Satz. Läuft mit der
 * Restore-Verbindung (Migrationsrolle bzw. Superuser); eine Rolle ohne Recht auf
 * ALTER ROLE scheitert hier, bevor pg_restore die Ziel-DB verändert. Zusätzliche
 * Einstellungen der Dienstrollen nennt sie `melde` und entfernt sie. Danach
 * entzieht sie PUBLIC das Recht auf temporäre Tabellen.
 * Rückgabe: die Einstellungen, die vorher fehlten (leer, wenn alle da waren).
 */
export async function applyCanonicalRoleSettings(
  targetUrl: string,
  createWriter: (url: string) => RoleSettingsWriter,
  melde: (text: string) => void = () => undefined,
): Promise<string[]> {
  const writer = createWriter(targetUrl);
  try {
    const before = await readServiceRoleSettings(writer);
    const canonical = CANONICAL_ROLE_SETTINGS.map(roleSettingEntry);
    const missing = canonical.filter((entry) => !before.includes(entry));
    const extra = before.filter((entry) => !canonical.includes(entry));
    if (extra.length > 0) {
      melde(`Zusätzliche Rolleneinstellungen entfernt: ${extra.join(', ')}`);
      await writer.$executeRawUnsafe(RESET_ROLE_SETTINGS_STATEMENT);
    }
    for (const setting of CANONICAL_ROLE_SETTINGS) {
      if (extra.length > 0 || missing.includes(roleSettingEntry(setting))) {
        await writer.$executeRawUnsafe(alterRoleSettingStatement(setting));
      }
    }
    const deviation = roleSettingsDeviation(await readServiceRoleSettings(writer));
    if (deviation) throw new Error(deviation);
    await writer.$executeRawUnsafe(REVOKE_TEMPORARY_STATEMENT);
    return missing;
  } catch (error) {
    throw new Error(
      'Rolleneinstellungen der Ziel-Datenbank konnten nicht kanonisch gesetzt werden: ' +
        (error instanceof Error ? error.message : 'Prüfung nicht möglich.') +
        ' Abbruch vor pg_restore: Daten und Rechte der Ziel-DB sind unverändert ' +
        '(höchstens bereits kanonisch gesetzte Rolleneinstellungen). Restore mit der ' +
        'Migrationsrolle bzw. als Superuser ausführen. ' +
        ROLE_SETTINGS_REMEDY,
      { cause: error },
    );
  } finally {
    await writer.$disconnect();
  }
}

/** Eine Anweisung, damit sie auch bei einem Abbruch ganz oder gar nicht gilt. */
export const PORTAL_VIEW_OWNER_STATEMENT = `DO $$
DECLARE v name;
BEGIN
  FOR v IN SELECT c.relname FROM pg_catalog.pg_class c
            WHERE c.relnamespace = pg_catalog.to_regnamespace('portal') AND c.relkind = 'v' LOOP
    EXECUTE format('ALTER VIEW portal.%I OWNER TO taxtronik_app', v);
  END LOOP;
END $$`;

/**
 * Jede Rolle darf festlegen, welche Rechte ihre künftigen Objekte tragen, auch wenn sie keine
 * anlegen darf. pg_dump sichert das mit, und die Abnahme lehnt es ab. Wortgleich
 * `_default_privileges_sql` in scripts/ops/postgres.sh.
 */
export const RESET_DEFAULT_PRIVILEGES_STATEMENT = `DO $taxtronik_default_privileges$
DECLARE eintrag record;
BEGIN
  FOR eintrag IN
    SELECT format('ALTER DEFAULT PRIVILEGES FOR ROLE %I', pg_get_userbyid(a.defaclrole))
             || coalesce(' IN SCHEMA ' || quote_ident(n.nspname), '') AS vorgabe,
           CASE a.defaclobjtype WHEN 'r' THEN 'TABLES' WHEN 'S' THEN 'SEQUENCES'
             WHEN 'f' THEN 'ROUTINES' WHEN 'T' THEN 'TYPES' WHEN 'n' THEN 'SCHEMAS'
             WHEN 'L' THEN 'LARGE OBJECTS' END AS art,
           a.defaclnamespace = 0 AS ueberall,
           pg_get_userbyid(a.defaclrole) AS rolle,
           ARRAY(SELECT DISTINCT CASE e.grantee WHEN 0 THEN 'PUBLIC'
                                   ELSE quote_ident(pg_get_userbyid(e.grantee)) END
                   FROM aclexplode(a.defaclacl) e) AS empfaenger
      FROM pg_default_acl a
      LEFT JOIN pg_namespace n ON n.oid = a.defaclnamespace
     WHERE pg_get_userbyid(a.defaclrole) IN
             ('taxtronik_app', 'taxtronik_portal', 'taxtronik_owner', 'taxtronik_drill', 'n8n')
  LOOP
    IF eintrag.empfaenger <> '{}' THEN
      EXECUTE format('%s REVOKE ALL ON %s FROM %s', eintrag.vorgabe, eintrag.art,
                     array_to_string(eintrag.empfaenger, ', '));
    END IF;
    -- Ein Eintrag ohne Schema verschwindet erst, wenn er dem Auslieferungszustand gleicht.
    IF eintrag.ueberall THEN
      EXECUTE format('%s GRANT ALL ON %s TO %I%s', eintrag.vorgabe, eintrag.art, eintrag.rolle,
                     CASE WHEN eintrag.art IN ('ROUTINES', 'TYPES') THEN ', PUBLIC' ELSE '' END);
    END IF;
  END LOOP;
END $taxtronik_default_privileges$`;

/**
 * Nach `pg_restore --no-owner`: Die Sichten des Portals gehören wieder der App-Rolle, eigene
 * Default-Privilegien der Dienstrollen aus dem Dump entfallen (ACCESS-TENANT-RLS-001). Vorher
 * gehören die Sichten dem Superuser und bleiben leer; mit ihm als Eigentümer gälte keine
 * Policy. Ein Dump ohne beides bleibt unverändert.
 */
export async function settleRestoredRoles(
  targetUrl: string,
  createWriter: (url: string) => RoleSettingsWriter,
): Promise<void> {
  const writer = createWriter(targetUrl);
  try {
    await writer.$executeRawUnsafe(PORTAL_VIEW_OWNER_STATEMENT);
    await writer.$executeRawUnsafe(RESET_DEFAULT_PRIVILEGES_STATEMENT);
  } finally {
    await writer.$disconnect();
  }
}

/**
 * B6 (S-01): Dumps von vor der Migration 20261006160000_owner_role_least_privilege
 * enthalten weder Grants noch Default-Privilegien der Owner-Rolle taxtronik_owner.
 * Wie andere Altdumps werden sie mit dem passenden alten Release wiederhergestellt
 * und anschließend per Update (Migration) angehoben.
 */
export const PRE_OWNER_ROLE_DUMP_PROCEDURE =
  'Dumps von vor Migration 20261006160000 (S-01) mit dem passenden alten Release ' +
  'wiederherstellen und anschließend per ./taxtronik update anheben.';

/**
 * Tabellen der Sicherheitsabnahme, die erst nach der Owner-Rolle (S-01)
 * entstanden sind, mit der anlegenden Migration. Der Dump eines Vor-Releases
 * (Rollback über Migrationen hinweg, docs/operations/disaster-recovery.md 9.2)
 * enthält sie noch nicht. Die Abnahme lässt eine fehlende Tabelle nur zu, wenn
 * das wiederhergestellte Migrationsledger ihre Migration nicht als angewendet
 * führt; jede andere Abweichung bleibt ein Abbruch. Ältere Tabellen der Abnahme
 * sind immer Pflicht. `restore-security.test.ts` bindet die Liste an die
 * SQL-Abfrage, `restore-security-altstand.test.ts` an die Migrationen.
 */
export const RESTORE_GATE_LATER_TABLES: ReadonlyArray<{
  readonly table: string;
  readonly migration: string;
}> = [
  { table: 'tcms_systemakteur', migration: '20261019150100_tcms_nachrichten_zustellung' },
  { table: 'tcms_nachricht_zustellung', migration: '20261019150100_tcms_nachrichten_zustellung' },
  { table: 'tcms_document_reference', migration: '20261019180000_tcms_document_reference' },
  { table: 'tcms_portal_report', migration: '20261020200200_tcms_portal_report' },
  { table: 'gwg_object_lock_extension', migration: '20261021171200_gwg_object_lock_extension' },
  { table: 'staff_step_up_grant', migration: '20261216180200_staff_step_up_grant' },
  { table: 'fibu_document_reference', migration: '20261216190000_fibu_document_reference' },
  { table: 'fibu_systemakteur', migration: '20261216190100_fibu_systemakteur_abholung' },
  { table: 'fibu_abholung', migration: '20261216190100_fibu_systemakteur_abholung' },
  { table: 'elster_uebermittlung', migration: '20261216190200_elster_uebermittlung' },
  { table: 'elster_uebermittlung_ereignis', migration: '20261216190200_elster_uebermittlung' },
];

/**
 * Vor pg_restore: ACLs/REVOKEs sind Teil des Backups. PostgreSQL kann sie nur
 * einspielen, wenn die referenzierten Rollen clusterweit bereits existieren. Der
 * Operator-Wrapper synchronisiert sie aus der .env; direkte CLI-Aufrufe erhalten
 * hier einen klaren Fehler statt eines halben Restore-Versuchs. Die Owner-Rolle
 * muss die Attribute aus 20261006160000 tragen (NOSUPERUSER NOCREATEDB
 * NOCREATEROLE NOREPLICATION BYPASSRLS) und darf keiner Rolle angehören. Die
 * Portalrolle muss auch für einen Dump von vor ihrer Migration bestehen: Das
 * Update danach legt sonst eine Rolle ohne Passwort an.
 */
export async function assertRestoreRolesPresent(
  targetUrl: string,
  createProbe: (url: string) => SecurityProbe,
): Promise<void> {
  const probe = createProbe(targetUrl);
  try {
    const rows = await probe.$queryRaw<
      Array<{
        appPresent: boolean;
        appSafe: boolean;
        ownerPresent: boolean;
        ownerSafe: boolean;
        portalPresent: boolean;
        portalSafe: boolean;
      }>
    >`
SELECT
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'taxtronik_app'
  ) AS "appPresent",
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
     WHERE rolname = 'taxtronik_app'
       AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
       AND NOT rolreplication AND NOT rolbypassrls
  ) AS "appSafe",
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'taxtronik_owner'
  ) AS "ownerPresent",
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r
     WHERE r.rolname = 'taxtronik_owner'
       AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
       AND NOT r.rolreplication AND r.rolbypassrls
       AND NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid
       )
  ) AS "ownerSafe",
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'taxtronik_portal'
  ) AS "portalPresent",
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r
     WHERE r.rolname = 'taxtronik_portal'
       AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
       AND NOT r.rolreplication AND NOT r.rolbypassrls
       AND NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_auth_members m WHERE r.oid IN (m.member, m.roleid)
       )
  ) AS "portalSafe";
    `;
    const row = rows.length === 1 ? rows[0] : undefined;
    if (row?.appPresent !== true || row.appSafe !== true) {
      throw new Error(
        'Restore-Voraussetzung fehlt: PostgreSQL-Rolle taxtronik_app existiert nicht ' +
          'oder besitzt unzulässige Clusterrechte. Zuerst ./taxtronik restore verwenden ' +
          'oder die Rolle aus der .env sicher bootstrapen.',
      );
    }
    if (row.ownerPresent !== true || row.ownerSafe !== true) {
      throw new Error(
        'Restore-Voraussetzung fehlt: PostgreSQL-Rolle taxtronik_owner (S-01) ' +
          (row.ownerPresent === true
            ? 'besitzt unzulässige Clusterrechte oder Rollenmitgliedschaften'
            : 'existiert nicht') +
          ' (erwartet: NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS, ' +
          'keine Mitgliedschaften). Zuerst ./taxtronik restore verwenden, das die Rolle ' +
          'aus TAXTRONIK_OWNER_PASSWORD der .env anlegt, oder die Rolle sicher bootstrapen. ' +
          PRE_OWNER_ROLE_DUMP_PROCEDURE,
      );
    }
    if (row.portalPresent !== true || row.portalSafe !== true) {
      throw new Error(
        'Restore-Voraussetzung fehlt: PostgreSQL-Rolle taxtronik_portal ' +
          (row.portalPresent === true
            ? 'besitzt unzulässige Clusterrechte oder Rollenmitgliedschaften'
            : 'existiert nicht') +
          ' (erwartet: NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS, ' +
          'keine Mitgliedschaften). Zuerst ./taxtronik restore verwenden, das die Rolle ' +
          'aus TAXTRONIK_PORTAL_PASSWORD der .env anlegt, oder die Rolle sicher bootstrapen.',
      );
    }
  } finally {
    await probe.$disconnect();
  }
}

/** Anzahl der Rollen-/ACL-Invarianten der Abnahme (wie scripts/restore-selftest.sh). */
const RESTORE_GATE_INVARIANTS = 41;

/**
 * Zählt die Tabellen aus RESTORE_GATE_LATER_TABLES, die im wiederhergestellten
 * Stand zu Recht fehlen. Tabelle und Migrationsledger müssen übereinstimmen:
 * Fehlt eine Tabelle trotz angewendeter Migration, ist der Restore
 * unvollständig; existiert sie ohne Migration, stammt sie nicht aus dem Dump.
 */
async function countAbsentLaterTables(probe: Pick<SecurityProbe, '$queryRaw'>): Promise<number> {
  const rows = await probe.$queryRaw<Array<{ table: string; present: boolean; applied: boolean }>>`
SELECT t."table" AS "table",
  pg_catalog.to_regclass('public.' || t."table") IS NOT NULL AS "present",
  EXISTS (
    SELECT 1 FROM public._prisma_migrations m
     WHERE m.migration_name = t."migration"
       AND m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL
  ) AS "applied"
FROM pg_catalog.jsonb_to_recordset(${JSON.stringify(RESTORE_GATE_LATER_TABLES)}::jsonb)
  AS t("table" text, "migration" text);
  `;
  if (rows.length !== RESTORE_GATE_LATER_TABLES.length) {
    throw new Error('Migrationsstand der wiederhergestellten Datenbank nicht lesbar.');
  }
  const missing = rows.filter((row) => !row.present && row.applied !== false);
  if (missing.length > 0) {
    throw new Error(
      `Tabellen fehlen trotz angewendeter Migration: ${missing.map((row) => row.table).join(', ')}.`,
    );
  }
  const foreign = rows.filter((row) => row.present && row.applied !== true);
  if (foreign.length > 0) {
    throw new Error(
      `Tabellen ohne angewendete Migration vorhanden: ${foreign.map((row) => row.table).join(', ')}.`,
    );
  }
  return rows.filter((row) => !row.present).length;
}

/** Folge einer gescheiterten Abnahme, wenn direkt in die Ziel-DB eingespielt wurde. */
export const RESTORE_APPLIED_IN_PLACE =
  'Der Restore wurde bereits angewendet und nicht zurückgerollt. ' +
  'Dienste nicht starten; Zielrechte/RLS prüfen und erneut sicher wiederherstellen.';

/**
 * Required after pg_restore, including when the optional data smoke is disabled.
 * `consequence` nennt den Zustand der Ziel-DB nach einer gescheiterten Abnahme;
 * restore.ts prüft beim Ersetzen einer gefüllten DB noch vor dem Austausch.
 *
 * `drill`: Die Drill-Rolle darf weder Vorgaben anderer Rollen setzen noch Sichten
 * übereignen. Beides holt erst der Restore nach (applyCanonicalRoleSettings,
 * settleRestoredRoles); alles, was aus der Sicherung stammt, gilt auch hier.
 */
export async function assertRestoreTargetSecurity(
  targetUrl: string,
  createProbe: (url: string) => SecurityProbe,
  consequence: string = RESTORE_APPLIED_IN_PLACE,
  { drill = false }: { drill?: boolean } = {},
): Promise<void> {
  const probe = createProbe(targetUrl);
  try {
    // B6: zuerst die Owner-Rolle der Container (S-01). Ein Altdump ohne ihre
    // Grants erhält so die Anweisung zum Wiederherstellen mit dem alten Release.
    await assertOwnerRoleRestored(probe);
    // Welle 15: pg_db_role_setting gehört nicht zum Dump. Fehlt etwa das
    // lock_timeout der App-Rolle (F-06), warten Requests wieder unbegrenzt auf
    // Sperren; deshalb fail-closed wie fehlende Grants. Vor den 41 Invarianten,
    // damit die Prüfung auch auf PostgreSQL 16 (ohne MAINTAIN) greift.
    const deviation = drill ? null : roleSettingsDeviation(await readServiceRoleSettings(probe));
    if (deviation) {
      throw new Error(
        `Rolleneinstellungen der Ziel-Datenbank weichen ab (${deviation}). ` + ROLE_SETTINGS_REMEDY,
      );
    }
    // Dump eines Vor-Releases: spätere Tabellen dürfen fehlen, wenn auch ihre
    // Migration fehlt. Je Tabelle genau eine Invariante: to_regclass ergibt dann
    // NULL, concat_ws lässt sie aus, und die erwartete Anzahl sinkt um eins.
    const absent = await countAbsentLaterTables(probe);
    // Same 41 effective privilege invariants as scripts/restore-selftest.sh:
    // the original 17, five for the counter and permanent ticket links, seven
    // for the append-only rolling anchors (audit_anchor) and the owner-only
    // verification checkpoints (audit_verify_checkpoint), one for the
    // owner-only anchor lease (audit_anchor_lease), two for the owner-only
    // tax-cms delivery tables of the worker (tcms_systemakteur,
    // tcms_nachricht_zustellung; TCMS stage 4, MAIL-OUTBOX-001), one for
    // the encrypted portal report payloads (tcms_portal_report: no TRUNCATE,
    // which would bypass RLS, TCMS-NACHWEIS-001) and one for
    // the tax-cms document references, the anchor of the evidence locks and of
    // the tax retention of gwg evidence (tcms_document_reference: no DELETE and
    // no TRUNCATE, which would bypass the row trigger; RT3D-K-01)
    // and one for the owner-only object lock state of that evidence
    // (gwg_object_lock_extension, worker job gwg-object-lock-extend).
    // fibu connection (F5, ADR 0016): two for the owner-only pickup tables of
    // the worker (fibu_systemakteur, fibu_abholung; FIBU-NACHWEIS-001), one for
    // the fibu document references (no DELETE and no TRUNCATE, which would
    // bypass the row trigger), two for the append-only ELSTER transmission
    // protocol (elster_uebermittlung, elster_uebermittlung_ereignis; no
    // table-level UPDATE; FIBU-ELSTER-USTVA-001) and one for the step-up grants
    // (staff_step_up_grant: only the column grant on consumed_at; FIBU-AKTEUR-001).
    // Target default privileges may re-grant permissions while pg_restore
    // recreates tables; a successful process exit does not prove safe ACLs.
    const rows = await probe.$queryRaw<Array<{ aclState: string }>>`
SELECT concat_ws('|',
  (EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
     WHERE rolname = 'taxtronik_app'
       AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
       AND NOT rolreplication AND NOT rolbypassrls
       AND NOT EXISTS (
         SELECT 1 FROM pg_catalog.pg_roles elevated
          WHERE pg_catalog.pg_has_role('taxtronik_app', elevated.oid, 'SET')
            AND (elevated.rolsuper OR elevated.rolcreatedb OR elevated.rolcreaterole
              OR elevated.rolreplication OR elevated.rolbypassrls
              OR EXISTS (
                SELECT 1 FROM pg_catalog.pg_class owned
                JOIN pg_catalog.pg_namespace ns ON ns.oid = owned.relnamespace
                WHERE owned.relowner = elevated.oid AND ns.nspname = 'public'
                  AND owned.relkind IN ('r', 'p')
              ))
       )
  ))::text,
  has_schema_privilege('taxtronik_app', 'app', 'USAGE')::text,
  has_function_privilege('taxtronik_app', 'app.current_tenant_id()', 'EXECUTE')::text,
  has_function_privilege('taxtronik_app', 'app.destroy_gwg_check(uuid)', 'EXECUTE')::text,
  has_function_privilege('taxtronik_app', 'app.destroy_gwg_document_versions(uuid)', 'EXECUTE')::text,
  has_table_privilege('taxtronik_app', 'public.audit_log', 'SELECT')::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_log', 'UPDATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_log', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_log', 'TRUNCATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_seal', 'UPDATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_seal', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_seal', 'TRUNCATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_archive', 'UPDATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_archive', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_archive', 'TRUNCATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_anchor', 'UPDATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_anchor', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_anchor', 'TRUNCATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'INSERT'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'UPDATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_verify_checkpoint', 'TRUNCATE'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.audit_anchor_lease',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_systemakteur'),
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_nachricht_zustellung'),
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_portal_report'),
    'TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.document_version', 'DELETE'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.tcms_document_reference'),
    'DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.gwg_object_lock_extension'),
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.fibu_systemakteur'),
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.fibu_abholung'),
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.fibu_document_reference'),
    'DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.elster_uebermittlung'),
    'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.elster_uebermittlung_ereignis'),
    'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_table_privilege('taxtronik_app', to_regclass('public.staff_step_up_grant'),
    'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(
        COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
      ) acl
     WHERE p.oid IN (
       'app.destroy_gwg_check(uuid)'::regprocedure,
       'app.assert_gwg_document_destruction_due(uuid)'::regprocedure,
       'app.destroy_gwg_document_versions(uuid)'::regprocedure,
       'app.allocate_reminder_ticket_number()'::regprocedure,
       'app.guard_reminder_ticket_identity()'::regprocedure
     )
       AND acl.grantee = 0
       AND acl.privilege_type = 'EXECUTE'
  ))::text,
  (NOT has_table_privilege('taxtronik_app', 'public.client_reminder_counter',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  has_table_privilege('taxtronik_app', 'public.client_reminder_reference', 'SELECT')::text,
  has_table_privilege('taxtronik_app', 'public.client_reminder_reference', 'INSERT')::text,
  (NOT has_table_privilege('taxtronik_app', 'public.client_reminder_reference',
    'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN'))::text,
  (NOT has_function_privilege('taxtronik_app', 'app.allocate_reminder_ticket_number()', 'EXECUTE')
    AND NOT has_function_privilege('taxtronik_app', 'app.guard_reminder_ticket_identity()', 'EXECUTE'))::text
) AS "aclState";
    `;
    const expected = RESTORE_GATE_INVARIANTS - absent;
    if (rows.length !== 1 || rows[0]?.aclState !== Array(expected).fill('true').join('|')) {
      throw new Error('Rollen-/Grant-/REVOKE-Invarianten verletzt.');
    }
    // Match verify-rls.ts's documented global exceptions. Include partitioned
    // tables so introducing a partitioned tenant root cannot bypass this gate.
    // tax_news_item (public news, no tenant) has RLS only since migration
    // 20261229200000; older backups must stay restorable.
    const rls = await probe.$queryRaw<Array<{ checked: number; violations: number }>>`
SELECT count(*)::int AS "checked",
  count(*) FILTER (WHERE NOT c.relrowsecurity OR NOT c.relforcerowsecurity
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid))::int AS "violations"
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p') AND n.nspname = 'public'
  AND c.relname NOT IN ('_prisma_migrations', 'tax_news_item', 'fido_mds_trust_state');
    `;
    if (
      rls.length !== 1 ||
      !Number.isInteger(rls[0]?.checked) ||
      rls[0]!.checked <= 0 ||
      rls[0]?.violations !== 0
    ) {
      throw new Error('ENABLE/FORCE-RLS oder Policies fehlen.');
    }
    await assertPortalRoleRestored(probe, drill ? 'taxtronik_drill' : 'taxtronik_app');
  } catch (error) {
    throw new Error(
      'Restore-Sicherheitsabnahme fehlgeschlagen: ' +
        (error instanceof Error ? error.message : 'Prüfung nicht möglich.') +
        ` ${consequence}`,
      { cause: error },
    );
  } finally {
    await probe.$disconnect();
  }
}

/**
 * B6 (S-01): effektiver Zustand der Owner-Rolle der Container nach pg_restore.
 * Attribute wie vor dem Restore, kein Objektbesitz und kein CREATE; die Grants
 * der Migration 20261006160000 stammen aus dem Dump (fehlen sie, ist es ein
 * Altdump). Wie bei der App-Rolle gelten die Audit-Schreibsperren und das Verbot
 * von TRUNCATE/REFERENCES/TRIGGER/MAINTAIN auch dann, wenn Default-Privilegien
 * des Ziels beim Neuanlegen der Tabellen Rechte vergeben haben.
 */
async function assertOwnerRoleRestored(probe: SecurityProbe): Promise<void> {
  const rows = await probe.$queryRaw<
    Array<{ roleSafe: boolean; grantsPresent: boolean; writeLocks: boolean }>
  >`
WITH owner_role AS (
  SELECT r.oid, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls
    FROM pg_catalog.pg_roles r
   WHERE r.rolname = 'taxtronik_owner'
), public_tables AS (
  SELECT c.oid
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
)
SELECT
  (NOT o.rolsuper AND NOT o.rolcreatedb AND NOT o.rolcreaterole
    AND NOT o.rolreplication AND o.rolbypassrls
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = o.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.relowner = o.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.proowner = o.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace ns WHERE ns.nspowner = o.oid)
    AND NOT pg_catalog.has_database_privilege(o.oid, pg_catalog.current_database(), 'CREATE')
    AND NOT pg_catalog.has_schema_privilege(o.oid, 'public', 'CREATE')
    AND NOT pg_catalog.has_schema_privilege(o.oid, 'app', 'CREATE')) AS "roleSafe",
  (pg_catalog.has_schema_privilege(o.oid, 'public', 'USAGE')
    AND pg_catalog.has_schema_privilege(o.oid, 'app', 'USAGE')
    AND pg_catalog.has_table_privilege(o.oid, 'public.tenant', 'INSERT')
    AND pg_catalog.has_table_privilege(o.oid, 'public.tenant', 'UPDATE')
    AND pg_catalog.has_table_privilege(o.oid, 'public.tenant', 'DELETE')
    AND NOT EXISTS (
      SELECT 1 FROM public_tables t
       WHERE NOT pg_catalog.has_table_privilege(o.oid, t.oid, 'SELECT')
    )) AS "grantsPresent",
  (NOT pg_catalog.has_table_privilege(o.oid, 'public.audit_log', 'UPDATE,DELETE,TRUNCATE')
    AND NOT pg_catalog.has_table_privilege(o.oid, 'public.audit_seal', 'UPDATE,DELETE,TRUNCATE')
    AND NOT pg_catalog.has_table_privilege(o.oid, 'public.audit_anchor', 'UPDATE,DELETE,TRUNCATE')
    AND NOT pg_catalog.has_table_privilege(o.oid, 'public.audit_archive', 'DELETE,TRUNCATE')
    AND NOT pg_catalog.has_table_privilege(o.oid, 'public._prisma_migrations',
      'INSERT,UPDATE,DELETE,TRUNCATE')
    AND NOT EXISTS (
      SELECT 1 FROM public_tables t
       WHERE pg_catalog.has_table_privilege(o.oid, t.oid, 'TRUNCATE,REFERENCES,TRIGGER')
          OR CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 170000
                  THEN pg_catalog.has_table_privilege(o.oid, t.oid, 'MAINTAIN')
                  ELSE false END
    )) AS "writeLocks"
FROM owner_role o;
  `;
  if (rows.length === 0) {
    throw new Error('Owner-Rolle taxtronik_owner fehlt (S-01). ' + PRE_OWNER_ROLE_DUMP_PROCEDURE);
  }
  const owner = rows.length === 1 ? rows[0] : undefined;
  if (owner?.roleSafe !== true) {
    throw new Error(
      'Owner-Rolle taxtronik_owner verletzt S-01 (Superuser-/Clusterrechte, ' +
        'Rollenmitgliedschaften, Objektbesitz oder CREATE-Rechte).',
    );
  }
  if (owner.grantsPresent !== true) {
    throw new Error(
      'Owner-Rolle taxtronik_owner ohne die Grants der Migration 20261006160000 (S-01); ' +
        'der Dump stammt vermutlich von vor S-01. ' +
        PRE_OWNER_ROLE_DUMP_PROCEDURE,
    );
  }
  if (owner.writeLocks !== true) {
    throw new Error(
      'Owner-Rolle taxtronik_owner besitzt unzulässige Rechte (Schreibsperren der ' +
        'Audit-Tabellen, Migrationsledger oder TRUNCATE/REFERENCES/TRIGGER/MAINTAIN).',
    );
  }
}

/** Migration, ab der die Portalrolle Rechte hat; davor darf sie keine Tabelle erreichen. */
const PORTAL_GRANTS_MIGRATION = '20261231100300_portalrolle_rechte';

/** Migration, ab der sie Inhalte nur noch über die Sichten im Schema portal liest. */
const PORTAL_VIEWS_MIGRATION = '20261231330000_portal_liest_ueber_sichten';

/** Tabellen mit Geheimnissen oder Aufträgen, die der Portalrolle ganz verschlossen sind. */
const PORTAL_CLOSED_TABLES = [
  '_prisma_migrations',
  'mail_outbox',
  'n8n_connection',
  'portal_session',
  'power_of_attorney',
  'staff_user',
  'storage_orphan',
  'tenant_setting',
];

/**
 * ACCESS-TENANT-RLS-001: Portalrolle nach pg_restore. Die Grants je Spalte stammen aus dem
 * Dump; die vollständige Liste prüft portalrolle-rechte.test.ts. Hier zählt, was ein Ziel
 * mit eigenen Default-Privilegien aufreißen könnte: ganze Tabellen statt Spalten, das
 * Protokoll, die verschlossenen Tabellen und Funktionen für PUBLIC. Dazu der Eigentümer der
 * Sichten: Nur mit taxtronik_app gelten ihre Policies.
 */
async function assertPortalRoleRestored(probe: SecurityProbe, viewOwner: string): Promise<void> {
  const rows = await probe.$queryRaw<
    Array<{ roleSafe: boolean; grantsPresent: boolean; locked: boolean }>
  >`
WITH portal AS (
  SELECT r.oid, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls,
         EXISTS (
           SELECT 1 FROM public._prisma_migrations m
            WHERE m.migration_name = ${PORTAL_GRANTS_MIGRATION}
              AND m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL
         ) AS migrated,
         EXISTS (
           SELECT 1 FROM public._prisma_migrations m
            WHERE m.migration_name = ${PORTAL_VIEWS_MIGRATION}
              AND m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL
         ) AS with_views
    FROM pg_catalog.pg_roles r
   WHERE r.rolname = 'taxtronik_portal'
), public_tables AS (
  SELECT c.oid, c.relname
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
)
SELECT
  (NOT p.rolsuper AND NOT p.rolcreatedb AND NOT p.rolcreaterole
    AND NOT p.rolreplication AND NOT p.rolbypassrls
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_auth_members m WHERE p.oid IN (m.member, m.roleid))
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.relowner = p.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc f WHERE f.proowner = p.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace ns WHERE ns.nspowner = p.oid)
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_default_acl a
      CROSS JOIN LATERAL pg_catalog.aclexplode(a.defaclacl) e WHERE e.grantee = p.oid)
    AND NOT pg_catalog.has_database_privilege(p.oid, pg_catalog.current_database(), 'CREATE')
    AND NOT pg_catalog.has_schema_privilege(p.oid, 'public', 'CREATE')
    AND NOT pg_catalog.has_schema_privilege(p.oid, 'app', 'CREATE')) AS "roleSafe",
  (NOT p.migrated OR (
    pg_catalog.has_schema_privilege(p.oid, 'public', 'USAGE')
    AND pg_catalog.has_schema_privilege(p.oid, 'app', 'USAGE')
    AND pg_catalog.has_column_privilege(p.oid, 'public.document', 'title', 'INSERT')
    AND pg_catalog.has_function_privilege(p.oid, 'app.current_actor_type()', 'EXECUTE')
  )) AND (NOT p.with_views OR (
    COALESCE(pg_catalog.has_schema_privilege(
      p.oid, pg_catalog.to_regnamespace('portal'), 'USAGE'), false)
    AND COALESCE(pg_catalog.has_table_privilege(
      p.oid, pg_catalog.to_regclass('portal.tenant'), 'SELECT'), false)
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class v
       WHERE v.relnamespace = pg_catalog.to_regnamespace('portal')
         AND pg_catalog.pg_get_userbyid(v.relowner) <> ${viewOwner})
  )) AS "grantsPresent",
  (NOT EXISTS (
      SELECT 1 FROM public_tables t
       WHERE pg_catalog.has_table_privilege(p.oid, t.oid, 'TRUNCATE,REFERENCES,TRIGGER')
          OR CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 170000
                  THEN pg_catalog.has_table_privilege(p.oid, t.oid, 'MAINTAIN')
                  ELSE false END
          OR ((NOT p.migrated OR t.relname = ANY (${PORTAL_CLOSED_TABLES}))
              AND (pg_catalog.has_any_column_privilege(p.oid, t.oid, 'SELECT,INSERT,UPDATE')
                OR pg_catalog.has_table_privilege(p.oid, t.oid, 'DELETE'))))
    AND NOT pg_catalog.has_table_privilege(p.oid, 'public.tenant', 'SELECT')
    AND NOT (p.with_views
      AND pg_catalog.has_column_privilege(p.oid, 'public.tenant', 'name', 'SELECT'))
    AND NOT pg_catalog.has_table_privilege(p.oid, 'public.audit_log', 'SELECT,DELETE')
    AND NOT pg_catalog.has_any_column_privilege(p.oid, 'public.audit_log', 'INSERT,UPDATE')
    AND NOT (p.migrated AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc f
      CROSS JOIN LATERAL pg_catalog.aclexplode(
        COALESCE(f.proacl, pg_catalog.acldefault('f', f.proowner))) e
       WHERE f.pronamespace = 'app'::regnamespace AND e.grantee = 0
    ))) AS "locked"
FROM portal p;
  `;
  if (rows.length === 0) throw new Error('Portalrolle taxtronik_portal fehlt.');
  const portal = rows.length === 1 ? rows[0] : undefined;
  if (portal?.roleSafe !== true) {
    throw new Error(
      'Portalrolle taxtronik_portal besitzt Clusterrechte, Mitgliedschaften, eigene Objekte, ' +
        'Default-Privilegien oder CREATE-Rechte.',
    );
  }
  if (portal.grantsPresent !== true) {
    throw new Error(
      `Portalrolle taxtronik_portal ohne die Grants der Migration ${PORTAL_GRANTS_MIGRATION} ` +
        `oder ohne die Sichten von taxtronik_app aus ${PORTAL_VIEWS_MIGRATION}.`,
    );
  }
  if (portal.locked !== true) {
    throw new Error(
      'Portalrolle taxtronik_portal erreicht verschlossene Tabellen oder Spalten, oder ' +
        'Funktionen im Schema app sind für PUBLIC ausführbar.',
    );
  }
}
