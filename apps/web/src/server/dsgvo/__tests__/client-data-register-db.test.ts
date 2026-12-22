// Fachkatalog: DSGVO-MANDATE-ANONYMIZATION-001
//
// Gleicht das Register der Mandantendaten mit dem echten Schema ab: Jede Tabelle,
// die über Fremdschlüssel (auch mittelbar) an einem Mandanten oder Kontakt hängt
// und Text, JSON, Netzwerkadressen oder Bytes aufnehmen kann, braucht eine
// Entscheidung. Eine neue Freitextspalte schlägt hier fehl, wenn die Tabelle
// spaltenweise entschieden ist (anonymisiert oder wegen ihres Inhalts ausgenommen).
// In einer als Ganzes ausgenommenen Tabelle folgt sie dem Grund der Tabelle.
//
//   DB_TESTS=1 pnpm exec vitest run --config vitest.db.config.ts \
//     src/server/dsgvo/__tests__/client-data-register-db.test.ts
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';

vi.mock('server-only', () => ({}));

import {
  CLIENT_DATA_REGISTER,
  EXEMPT_TABLE_PREFIXES,
  UNLINKED_CLIENT_DATA,
} from '../client-data-register';

const enabled = process.env['DSGVO_REGISTER_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'DSGVO_REGISTER_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const isPrefixExempt = (table: string) =>
  Object.keys(EXEMPT_TABLE_PREFIXES).some((prefix) => table.startsWith(prefix));

(enabled ? describe : describe.skip)('Register der Mandantendaten (PostgreSQL)', () => {
  let owner!: PrismaClient;
  /** Tabelle → Spalten, die Angaben aufnehmen können. */
  const linked = new Map<string, string[]>();
  let tables: string[] = [];

  beforeAll(async () => {
    owner = (await import('@taxtronik/db')).prismaOwner;
    const rows = await owner.$queryRaw<{ table_name: string; column_name: string }[]>`
      WITH RECURSIVE reference AS (
        SELECT conrelid AS child, confrelid AS parent FROM pg_constraint
         WHERE contype = 'f' AND connamespace = 'public'::regnamespace AND conrelid <> confrelid
      ), linked AS (
        -- Ausgangspunkt: Mandant und Kontakt selbst sowie Spalten, die sie auch ohne
        -- Fremdschlüssel nennen (client_id, contact_id, created_by_contact_id, …).
        SELECT c.oid AS tbl FROM pg_class c
         WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
           AND (c.relname IN ('client', 'client_contact') OR EXISTS (
             SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND NOT a.attisdropped
                AND a.atttypid = 'uuid'::regtype
                AND a.attname ~ '(^|_)(client_id|contact_id|by_contact)$'))
        UNION
        SELECT r.child FROM reference r JOIN linked l ON l.tbl = r.parent
         WHERE r.parent NOT IN ('public.tenant'::regclass, 'public.staff_user'::regclass)
      )
      SELECT c.relname AS table_name, a.attname AS column_name
        FROM linked l JOIN pg_class c ON c.oid = l.tbl
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        JOIN pg_type t ON t.oid = a.atttypid
       WHERE t.typname IN ('text', 'varchar', 'bpchar', 'citext', 'json', 'jsonb', 'inet', 'bytea')
          OR t.typelem <> 0 AND t.typcategory = 'A' AND t.typname NOT LIKE 'pg_%'
       ORDER BY 1, 2`;
    for (const { table_name: table, column_name: column } of rows) {
      linked.set(table, [...(linked.get(table) ?? []), column]);
    }
    tables = (
      await owner.$queryRaw<{ relname: string }[]>`
        SELECT relname FROM pg_class
         WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'`
    ).map((row) => row.relname);
  });

  afterAll(async () => {
    await owner?.$disconnect();
  });

  it('leitet den Mandantenbezug auch über mehrere Stufen aus dem Schema ab', () => {
    expect([...linked.keys()]).toEqual(
      expect.arrayContaining([
        'client',
        'client_reminder_note',
        'risk_research_result',
        'workflow_item_comment',
      ]),
    );
  });

  it('kennt für jede verbundene Tabelle eine Entscheidung', () => {
    const missing = [...linked.keys()].filter(
      (table) => !isPrefixExempt(table) && !CLIENT_DATA_REGISTER[table],
    );
    expect(missing, 'Neue Tabelle: Entscheidung in client-data-register.ts ergänzen').toEqual([]);
  });

  it('kennt für jede Spalte einer anonymisierten Tabelle eine Entscheidung', () => {
    const undecided: string[] = [];
    for (const [table, columns] of linked) {
      const entry = CLIENT_DATA_REGISTER[table];
      if (entry?.handling !== 'redacted') continue;
      const decided = new Set([...entry.redacted, ...(entry.neutral ?? [])]);
      undecided.push(...columns.filter((c) => !decided.has(c)).map((c) => `${table}.${c}`));
    }
    expect(undecided, 'Neue Spalte: redacted oder neutral festlegen').toEqual([]);
  });

  /** Wegen ihres Inhalts ausgenommene Tabellen führen ihre Spalten einzeln. */
  function contentColumns(table: string): readonly string[] | null {
    const entry = CLIENT_DATA_REGISTER[table];
    return entry?.handling === 'exempt' && 'columns' in entry ? entry.columns : null;
  }

  it('kennt jede Spalte einer Tabelle, die wegen ihres Inhalts ausgenommen ist', () => {
    const undecided: string[] = [];
    let checked = 0;
    for (const [table, columns] of linked) {
      const decided = contentColumns(table);
      if (!decided) continue;
      checked += 1;
      undecided.push(...columns.filter((c) => !decided.includes(c)).map((c) => `${table}.${c}`));
    }
    expect(checked).toBeGreaterThan(0);
    expect(undecided, 'Neue Spalte: Ausnahme gilt nur für die genannten Spalten').toEqual([]);
  });

  it('enthält keine Einträge ohne Entsprechung im Schema', () => {
    const orphaned: string[] = [];
    for (const [table, entry] of Object.entries(CLIENT_DATA_REGISTER)) {
      const columns = linked.get(table);
      if (!columns) orphaned.push(table);
      else if (entry.handling === 'redacted') {
        const named = [...entry.redacted, ...(entry.neutral ?? [])];
        orphaned.push(...named.filter((c) => !columns.includes(c)).map((c) => `${table}.${c}`));
        expect(new Set(named).size, `doppelte Spalte in ${table}`).toBe(named.length);
      } else {
        const named = contentColumns(table) ?? [];
        orphaned.push(...named.filter((c) => !columns.includes(c)).map((c) => `${table}.${c}`));
      }
    }
    expect(orphaned).toEqual([]);
    expect(Object.keys(UNLINKED_CLIENT_DATA).filter((table) => !tables.includes(table))).toEqual(
      [],
    );
    expect(Object.keys(UNLINKED_CLIENT_DATA).filter((table) => linked.has(table))).toEqual([]);
  });
});
