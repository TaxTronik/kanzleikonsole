import { defineConfig } from 'vitest/config';
import { dbSuiteLauf, warnUnstableNode } from '../../scripts/ci/db-suites.mjs';

warnUnstableNode();

const requiredDatabaseVariables = ['DATABASE_URL', 'DATABASE_APP_URL'] as const;
const missingDatabaseVariables = requiredDatabaseVariables.filter(
  (name) => !process.env[name]?.trim(),
);

if (missingDatabaseVariables.length > 0) {
  throw new Error(
    `DB-Tests benötigen ${missingDatabaseVariables.join(', ')}. ` +
      'Ohne Owner- und App-Verbindung werden Integrations- und RLS-Tests nicht ausgeführt.',
  );
}

export default defineConfig({
  test: {
    // Jeder Testprozess hat eine eigene Kopie der Datenbank (dbSuiteLauf). Innerhalb
    // einer Datei bleiben Tests nacheinander, auch wenn test.concurrent hinzukommt.
    pool: 'forks',
    ...dbSuiteLauf(process.env, true),
    maxConcurrency: 1,
    // Vitest kennt nur testTimeout; „timeout“ wurde still ignoriert (Vorgabe 5 s).
    testTimeout: 30_000,
    // beforeAll/afterAll legen teils Hunderte Zeilen einzeln an; unter Runner-Last
    // riss staff-search-candidates (grün ~7 s) mehrfach die Vitest-Vorgabe von 10 s.
    hookTimeout: 60_000,
  },
});
