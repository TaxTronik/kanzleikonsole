// Was wurde aus einer Migration, deren Lauf abbrach (Strg-C, Rechner aus, Container beendet)?
//
// Prisma trägt eine Migration vor dem Lauf in sein Journal ein und erst danach als fertig.
// Bricht der Prozess dazwischen ab, sperrt der offene Eintrag jede weitere Migration. Ist das
// Skript eine einzige Transaktion, hat die Datenbank es ganz oder gar nicht übernommen. Beides
// kommt vor: PostgreSQL führt eine laufende Anweisung auch ohne den Client zu Ende.

/** Anweisungen ohne Kommentare, Zeichenketten, Namen in Anführungszeichen und Funktionstexte. */
function statements(sql) {
  return sql
    .replace(
      /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|(\$\w*\$)[\s\S]*?\1/g,
      (treffer) => (treffer.startsWith('--') || treffer.startsWith('/*') ? ' ' : "''"),
    )
    .split(';')
    .map((statement) => statement.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

const TRANSACTION =
  /^(BEGIN|START TRANSACTION|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE|PREPARE TRANSACTION)\b/i;

/**
 * Übernimmt PostgreSQL das Skript ganz oder gar nicht? Prisma führt jede Anweisung einzeln aus.
 * Ohne eigene Transaktion gilt das deshalb nur für eine einzelne Anweisung, sonst muss alles
 * zwischen BEGIN und dem abschließenden COMMIT stehen. Davor sind nur DO-Blöcke zulässig: Sie
 * prüfen und brechen mit eigener Meldung ab (migrate-deploy.node-test.mjs).
 */
export function isSingleTransaction(sql) {
  const all = statements(sql);
  if (all.length === 1) return !TRANSACTION.test(all[0]);
  const begin = all.findIndex((statement) => !/^DO\b/i.test(statement));
  const control = all.filter((statement) => TRANSACTION.test(statement));
  return (
    control.length === 2 && /^BEGIN$/i.test(all[begin]) && /^COMMIT$/i.test(all[all.length - 1])
  );
}

const OPEN = `
  SELECT id, migration_name, checksum, logs, applied_steps_count
    FROM public._prisma_migrations
   WHERE finished_at IS NULL AND rolled_back_at IS NULL`;

// Prisma trägt die Migration in einer eigenen, früheren Transaktion ein. Alles, was die Migration
// angelegt oder geändert hat, trägt deshalb eine jüngere Transaktionsnummer als ihr Eintrag.
const NEWER_OBJECTS = `
  SELECT DISTINCT name::text AS name
    FROM (
      SELECT proname AS name, xmin FROM pg_catalog.pg_proc
      UNION ALL SELECT polname, xmin FROM pg_catalog.pg_policy
      UNION ALL SELECT tgname, xmin FROM pg_catalog.pg_trigger
      UNION ALL SELECT relname, xmin FROM pg_catalog.pg_class
      UNION ALL SELECT conname, xmin FROM pg_catalog.pg_constraint
      -- Eine gelöschte Spalte verliert ihren Namen.
      UNION ALL SELECT CASE WHEN attisdropped THEN 'COLUMN' ELSE attname END, xmin
                  FROM pg_catalog.pg_attribute
      UNION ALL SELECT typname, xmin FROM pg_catalog.pg_type
      UNION ALL SELECT enumlabel, xmin FROM pg_catalog.pg_enum
    ) object
   WHERE age(object.xmin) BETWEEN 0
     AND age((SELECT xmin FROM public._prisma_migrations WHERE id = $1)) - 1`;

/**
 * Tabellen und Indizes, die das Skript bedingungslos löscht und sonst nirgends nennt. Vor dem Lauf
 * gab es sie, sonst scheiterte er; fehlen sie, ist er übernommen. An ihnen bleibt keine
 * Transaktionsnummer zurück.
 */
function droppedRelations(sql) {
  const code = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
  const words = code.match(/\w+/g) ?? [];
  return [...code.matchAll(/\bDROP\s+(?:TABLE|INDEX)\s+(?!IF\b)(?:"?public"?\.)?"?(\w+)/gi)]
    .map(([, name]) => name)
    .filter((name) => words.indexOf(name) === words.lastIndexOf(name));
}

const MISSING_RELATIONS = `
  SELECT name FROM unnest($1::text[]) AS name
   WHERE NOT EXISTS (SELECT FROM pg_catalog.pg_class WHERE relname = name)`;

/**
 * Ergebnis für den einen offenen Eintrag des Journals: `rolled-back` (nichts übernommen),
 * `applied` (ganz übernommen, nur der Eintrag fehlt) oder `unclear` mit Grund; ohne offenen
 * Eintrag null. `readMigration` liefert zu einem Namen Prüfsumme und SQL.
 */
export async function inspectOpenMigration(client, readMigration) {
  const open = (await client.query(OPEN)).rows;
  if (open.length === 0) return null;
  const [row] = open;
  const name = row.migration_name;
  const unclear = (reason) => ({ name, verdict: 'unclear', reason });
  if (open.length > 1) return unclear('mehrere offene Einträge');
  const file = readMigration(name);
  if (!file || file.checksum !== row.checksum) return unclear('Datei fehlt oder wurde geändert');
  if (!isSingleTransaction(file.sql)) return unclear('mehrere Transaktionen');
  if (row.applied_steps_count > 0) return { name, verdict: 'applied' };

  // Einen Fehler innerhalb der Transaktion notiert Prisma nicht (seine Verbindung nimmt danach
  // nichts mehr an), deshalb entscheidet auch dort das Schema.
  const words = new Set(file.sql.match(/\w+/g));
  const newer = (await client.query(NEWER_OBJECTS, [row.id])).rows.map((object) => object.name);
  if (newer.some((object) => words.has(object))) return { name, verdict: 'applied' };
  const missing = await client.query(MISSING_RELATIONS, [droppedRelations(file.sql)]);
  if (missing.rows.length > 0) return { name, verdict: 'applied' };
  if (newer.length > 0) return unclear('Schema seit dem Beginn von anderer Seite geändert');
  return { name, verdict: 'rolled-back' };
}
