// =============================================================================
// Einschaltung der PostgreSQL-Suiten (*-db.test.ts, *-db.test.tsx).
//
// Sie laufen nur mit DB_TESTS=1 und nur gegen einen lokalen Server, lokal zum
// Beispiel mit `DB_TESTS=1 pnpm --filter @taxtronik/web run test:db <datei>`.
// In CI scheitert eine Suite ohne den Schalter, statt still übersprungen zu
// werden (Review-Befund B-02; Verdrahtung: scripts/ci/db-suites.mjs).
// =============================================================================

import { describe } from 'vitest';
import { eingeschaltet } from './prozess-datenbank';

/** `describe` für eine PostgreSQL-Suite. */
export const dbSuite: typeof describe = eingeschaltet(process.env)
  ? describe
  : (describe.skip as typeof describe);
