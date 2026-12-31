// =============================================================================
// Bekannte Grenze: Ausführungspläne verraten Werte gesperrter Mandanten
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// `EXPLAIN ANALYZE` nennt, wie viele Zeilen die Policy entfernt hat („Rows Removed by
// Filter“). Auf indizierten Spalten grenzt eine Bedingung der Person diese Zahl ein.
// PostgreSQL kennt kein Recht, das EXPLAIN entzieht. Die Anwendung setzt keinen solchen Befehl
// ab; ausnutzen kann das nur, wer eigenes SQL ausführt. Schlägt der Test fehl, ist die Grenze
// gefallen und der Text der Regel anzupassen.
// =============================================================================

import { expect, it } from 'vitest';
import { angriff } from '../testing/angriff';
import { errateMandantennamen } from '../testing/planverrat';
import { KONTEXT, text, uuid } from '../testing/probewelt';

/** Bei dieser Größe zieht PostgreSQL von sich aus einen Index ohne den Namen vor. */
const HUNDERT_KANZLEIEN = [
  'SET LOCAL session_replication_role = replica',
  `INSERT INTO client (tenant_id, kind, name, updated_at)
   SELECT gen_random_uuid(), 'JURPERS', md5(nr::text), now() FROM generate_series(1, 100) nr`,
  'SET LOCAL session_replication_role = origin',
];

it.each([
  ['wenigen', []],
  ['hundert weiteren', HUNDERT_KANZLEIEN],
])(
  'der Name eines gesperrten Mandanten lässt sich über EXPLAIN ANALYZE erraten, bei %s Mandanten',
  (_, vorher) =>
    angriff(vorher, async ({ tx, sql }) => {
      const [{ name }] = await tx.$queryRawUnsafe<[{ name: string }]>(
        `SELECT name FROM client WHERE id = ${text(uuid('vertraulich', 'client'))}`,
      );
      const [tenant, person, art] = KONTEXT.fremd;
      await sql(`SELECT set_config('app.current_tenant_id', ${text(tenant)}, true),
        set_config('app.current_actor_id', ${text(person)}, true),
        set_config('app.current_actor_type', ${text(art)}, true)`);
      await sql('SET LOCAL ROLE taxtronik_app');
      expect(await errateMandantennamen(tx, name.length)).toBe(name);
    }),
);
