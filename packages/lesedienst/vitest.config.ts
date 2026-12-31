import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Jeder Auftrag startet einen eigenen Prozess, der seinen Parser lädt; in CI
    // teilen sich alle Jobs die CPU des Runners.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    pool: 'forks',
  },
});
