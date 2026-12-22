// Fachkatalog: ACCESS-TENANT-RLS-001
// =============================================================================
// Gefüllte Datenbank beim Restore ersetzen
//
// `pg_restore --clean` löscht nur Objekte, die im Dump stehen. Hat die Ziel-DB
// ein neueres Schema als der Dump (Rückweg über Migrationen hinweg), hängen
// spätere Tabellen und Constraints an diesen Objekten, und das Löschen scheitert
// („cannot drop … because other objects depend on it“). Der wiederhergestellte
// Stand entsteht deshalb in einer neuen, leeren Datenbank desselben Servers.
// Erst wenn Einspielen und Abnahme bestanden sind, tauschen zwei Umbenennungen
// in einer Transaktion die Namen. Bis dahin ist die bisherige Datenbank
// unverändert, auch bei Absturz oder Abbruch; danach bleibt sie als Kopie
// ohne Verbindungsrecht erhalten, bis der Betreiber sie löscht.
//
// Eigenschaften, die pg_dump ohne --create nicht enthält (Eigentümer, Locale,
// Tablespace, Verbindungsgrenze, Datenbankrechte und -einstellungen), übernimmt
// die neue Datenbank von der bisherigen. Die Einstellungen der Dienstrollen
// setzt applyCanonicalRoleSettings (restore-security.ts).
// =============================================================================
import { randomBytes } from 'node:crypto';
import { databaseErrorInfo } from './database-error';
import type { PrismaClient } from './prisma-client';
import { ROLE_SETTING_ROLES } from './restore-security';

type DatabaseAdmin = Pick<
  InstanceType<typeof PrismaClient>,
  '$queryRaw' | '$executeRawUnsafe' | '$transaction' | '$disconnect'
>;

export interface ReplaceDatabaseOptions {
  /** Verbindung zur gefüllten Datenbank, die ersetzt wird. */
  targetUrl: string;
  createAdmin(url: string): DatabaseAdmin;
  /**
   * Spielt den Dump in die neue, leere Datenbank ein und nimmt sie ab. Ein
   * Fehler verwirft die neue Datenbank, die bisherige bleibt unverändert.
   */
  fill(url: string): Promise<void>;
  log(message: string): void;
}

/** Verwaltungsverbindung: Eine Datenbank lässt sich nicht aus sich selbst heraus umbenennen. */
const MAINTENANCE_DATABASE = 'postgres';
/** Kommentar der neuen Datenbank bis zum Austausch; kennzeichnet Reste eines Abbruchs. */
const UNFINISHED_MARK = 'TaxTronik-Restore: noch nicht übernommener Stand für ';
/** Neue Verbindungen können zwischen Trennen und Umbenennen ankommen. */
const SWAP_ATTEMPTS = 5;
const OBJECT_IN_USE = '55006';
const MAX_IDENTIFIER_BYTES = 63;

const ident = (name: string): string => `"${name.replaceAll('"', '""')}"`;
const literal = (value: string): string => `'${value.replaceAll("'", "''")}'`;

function databaseName(url: string): string {
  const parsed = new URL(url);
  return decodeURIComponent(parsed.pathname.slice(1)) || decodeURIComponent(parsed.username);
}

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${encodeURIComponent(database)}`;
  return parsed.toString();
}

/** Postgres ist auf dem Host nur über Loopback erreichbar; alle Schreibweisen meinen ihn. */
const LOOPBACK_HOSTS = new Set(['', 'localhost', '127.0.0.1', '[::1]']);

function serverAddress(url: string): string {
  const { hostname, port } = new URL(url);
  const host = hostname.toLowerCase();
  return `${LOOPBACK_HOSTS.has(host) ? 'localhost' : host}:${port || '5432'}`;
}

/** Zeigen beide Adressen auf dieselbe Datenbank? Zugangsdaten und Parameter zählen nicht. */
export function isSameDatabase(first: string, second: string): boolean {
  return (
    serverAddress(first) === serverAddress(second) && databaseName(first) === databaseName(second)
  );
}

/** Name mit Zusatz; PostgreSQL kürzte längere Bezeichner sonst selbst und ohne Fehler. */
function derivedName(base: string, suffix: string): string {
  let kept = base;
  while (Buffer.byteLength(kept + suffix) > MAX_IDENTIFIER_BYTES) {
    kept = [...kept].slice(0, -1).join('');
  }
  return kept + suffix;
}

/** Nur die Angabe der Datenbank, nicht die Prisma-Meldung mit Codeausschnitt. */
function reason(error: unknown): string {
  return error instanceof Error ? error.message.trim() : String(error);
}

/** Reste abgebrochener Läufe für dieselbe Ziel-DB; ein laufender Restore hält seine DB offen. */
async function dropAbandoned(
  admin: DatabaseAdmin,
  target: string,
  log: (message: string) => void,
): Promise<void> {
  const rows = await admin.$queryRaw<Array<{ name: string }>>`
SELECT d.datname AS "name" FROM pg_catalog.pg_database d
 WHERE pg_catalog.shobj_description(d.oid, 'pg_database') = ${UNFINISHED_MARK + target}
 ORDER BY d.datname;
  `;
  for (const { name } of rows) {
    try {
      await admin.$executeRawUnsafe(`DROP DATABASE ${ident(name)}`);
      log(`Rest eines abgebrochenen Restores entfernt: ${name}`);
    } catch (error) {
      if (databaseErrorInfo(error)?.sqlState !== OBJECT_IN_USE) throw error;
      log(`Datenbank ${name} eines anderen Restore-Laufs ist in Benutzung und bleibt bestehen.`);
    }
  }
}

/** Neue, leere Datenbank mit den Eigenschaften der bisherigen. */
async function createSibling(admin: DatabaseAdmin, target: string, sibling: string): Promise<void> {
  const create = await admin.$queryRaw<Array<{ statement: string }>>`
SELECT pg_catalog.format(
    'CREATE DATABASE %I WITH TEMPLATE template0 OWNER %I ENCODING %L LOCALE_PROVIDER %s '
      || 'LC_COLLATE %L LC_CTYPE %L%s%s TABLESPACE %I CONNECTION LIMIT %s',
    ${sibling}::text, pg_catalog.pg_get_userbyid(d.datdba),
    pg_catalog.pg_encoding_to_char(d.encoding),
    CASE d.datlocprovider WHEN 'i' THEN 'icu' WHEN 'b' THEN 'builtin' ELSE 'libc' END,
    d.datcollate, d.datctype,
    CASE d.datlocprovider
      WHEN 'i' THEN pg_catalog.format(' ICU_LOCALE %L', d.datlocale)
      WHEN 'b' THEN pg_catalog.format(' BUILTIN_LOCALE %L', d.datlocale)
      ELSE '' END,
    CASE WHEN d.daticurules IS NULL THEN ''
      ELSE pg_catalog.format(' ICU_RULES %L', d.daticurules) END,
    t.spcname, d.datconnlimit) AS "statement"
  FROM pg_catalog.pg_database d
  JOIN pg_catalog.pg_tablespace t ON t.oid = d.dattablespace
 WHERE d.datname = ${target};
  `;
  if (create.length !== 1) throw new Error(`Datenbank ${target} nicht gefunden.`);
  await admin.$executeRawUnsafe(create[0]!.statement);
  await admin.$executeRawUnsafe(
    `COMMENT ON DATABASE ${ident(sibling)} IS ${literal(UNFINISHED_MARK + target)}`,
  );

  // Listenwerte (search_path u. a.) speichert PostgreSQL bereits als SQL-Liste,
  // alle anderen als einfachen Text (wie pg_dump, GUC_LIST_QUOTE).
  const copied = await admin.$queryRaw<Array<{ statement: string }>>`
WITH source AS (
  SELECT d.oid, d.datacl FROM pg_catalog.pg_database d WHERE d.datname = ${target}
), settings AS (
  SELECT s.setrole, pg_catalog.split_part(cfg, '=', 1) AS name,
         pg_catalog.substr(cfg, pg_catalog.strpos(cfg, '=') + 1) AS value
    FROM source
    JOIN pg_catalog.pg_db_role_setting s ON s.setdatabase = source.oid
    CROSS JOIN LATERAL pg_catalog.unnest(s.setconfig) AS cfg
)
SELECT c."statement" FROM (
  SELECT 1 AS step, pg_catalog.format('REVOKE ALL ON DATABASE %I FROM PUBLIC', ${sibling}::text)
           AS "statement"
    FROM source WHERE source.datacl IS NOT NULL
  UNION ALL
  SELECT 2, pg_catalog.format('GRANT %s ON DATABASE %I TO %s%s', acl.privilege_type,
           ${sibling}::text,
           CASE WHEN acl.grantee = 0 THEN 'PUBLIC'
             ELSE pg_catalog.quote_ident(pg_catalog.pg_get_userbyid(acl.grantee)) END,
           CASE WHEN acl.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END)
    FROM source CROSS JOIN LATERAL pg_catalog.aclexplode(source.datacl) acl
  UNION ALL
  SELECT 3, pg_catalog.format('ALTER %s SET %I TO %s',
           CASE WHEN st.setrole = 0 THEN pg_catalog.format('DATABASE %I', ${sibling}::text)
             ELSE pg_catalog.format('ROLE %I IN DATABASE %I',
               pg_catalog.pg_get_userbyid(st.setrole), ${sibling}::text) END,
           st.name,
           CASE WHEN pg_catalog.lower(st.name) IN ('search_path', 'temp_tablespaces',
               'local_preload_libraries', 'session_preload_libraries')
             THEN st.value ELSE pg_catalog.quote_literal(st.value) END)
    FROM settings st
   WHERE st.setrole = 0
      OR pg_catalog.pg_get_userbyid(st.setrole)::text <> ALL (${[...ROLE_SETTING_ROLES]}::text[])
) c ORDER BY c.step;
  `;
  for (const { statement } of copied) await admin.$executeRawUnsafe(statement);
}

/**
 * Tauscht die Namen in einer Transaktion: Zu jedem Zeitpunkt trägt genau eine
 * vollständige Datenbank den Zielnamen. Umbenennen verlangt, dass niemand mit
 * den Datenbanken verbunden ist; offene Sitzungen werden vorher beendet.
 */
async function swapNames(
  admin: DatabaseAdmin,
  names: { target: string; sibling: string; retained: string },
): Promise<void> {
  const [{ comment } = { comment: null }] = await admin.$queryRaw<
    Array<{ comment: string | null }>
  >`
SELECT pg_catalog.shobj_description(d.oid, 'pg_database') AS "comment"
  FROM pg_catalog.pg_database d WHERE d.datname = ${names.target};
  `;
  const target = ident(names.target);
  const retained = ident(names.retained);
  for (let attempt = 1; ; attempt++) {
    await admin.$queryRaw`
SELECT pg_catalog.pg_terminate_backend(a.pid) FROM pg_catalog.pg_stat_activity a
 WHERE a.datname IN (${names.target}, ${names.sibling}) AND a.pid <> pg_catalog.pg_backend_pid();
    `;
    try {
      await admin.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(`ALTER DATABASE ${target} RENAME TO ${retained}`);
          await tx.$executeRawUnsafe(`ALTER DATABASE ${ident(names.sibling)} RENAME TO ${target}`);
          await tx.$executeRawUnsafe(`ALTER DATABASE ${retained} WITH ALLOW_CONNECTIONS false`);
          await tx.$executeRawUnsafe(
            `COMMENT ON DATABASE ${retained} IS 'TaxTronik: Stand vor dem Restore'`,
          );
          await tx.$executeRawUnsafe(
            `COMMENT ON DATABASE ${target} IS ${comment === null ? 'NULL' : literal(comment)}`,
          );
        },
        { maxWait: 10_000, timeout: 60_000 },
      );
      return;
    } catch (error) {
      const busy = databaseErrorInfo(error)?.sqlState === OBJECT_IN_USE;
      if (!busy || attempt >= SWAP_ATTEMPTS) throw error;
    }
  }
}

/** Verwirft die neue Datenbank und beschreibt den tatsächlichen Zustand der bisherigen. */
async function discard(
  admin: DatabaseAdmin,
  names: { target: string; sibling: string; retained: string },
): Promise<string> {
  try {
    const rows = await admin.$queryRaw<Array<{ swapped: boolean }>>`
SELECT EXISTS (
  SELECT 1 FROM pg_catalog.pg_database d WHERE d.datname = ${names.retained}
) AS "swapped";
    `;
    if (rows[0]?.swapped === true) {
      return `Der Austausch ist bereits erfolgt; der bisherige Stand liegt in ${names.retained}.`;
    }
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${ident(names.sibling)} WITH (FORCE)`);
    return `Die bisherige Datenbank ${names.target} ist unverändert.`;
  } catch (error) {
    return (
      `Die Datenbank ${names.sibling} konnte nicht geprüft oder entfernt werden ` +
      `(${reason(error)}); der nächste Restore-Lauf entfernt sie. ` +
      `Ausgetauscht wurde ${names.target} nur, wenn ${names.retained} existiert.`
    );
  }
}

/**
 * Ersetzt die gefüllte Datenbank aus `targetUrl` durch einen neu eingespielten
 * Stand. Rückgabe: Name der Datenbank mit dem bisherigen Stand.
 */
export async function replaceDatabase(options: ReplaceDatabaseOptions): Promise<string> {
  const target = databaseName(options.targetUrl);
  if (target === MAINTENANCE_DATABASE) {
    throw new Error(`Die Wartungsdatenbank ${MAINTENANCE_DATABASE} ist kein Restore-Ziel.`);
  }
  const run = randomBytes(4).toString('hex');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').toLowerCase();
  const names = {
    target,
    sibling: derivedName(target, `_restore_neu_${run}`),
    retained: derivedName(target, `_vor_restore_${stamp}_${run}`),
  };
  const admin = options.createAdmin(withDatabase(options.targetUrl, MAINTENANCE_DATABASE));
  try {
    try {
      await dropAbandoned(admin, target, options.log);
      await createSibling(admin, target, names.sibling);
      await options.fill(withDatabase(options.targetUrl, names.sibling));
      await swapNames(admin, names);
    } catch (error) {
      throw new Error(`${reason(error)} ${await discard(admin, names)}`, { cause: error });
    }
    return names.retained;
  } finally {
    await admin.$disconnect();
  }
}
