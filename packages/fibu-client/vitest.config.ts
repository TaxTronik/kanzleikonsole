import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Wie packages/tcms-client: In CI laufen alle Jobs parallel und teilen sich
    // die Runner-CPU; die Vitest-Vorgabe von 5 s ist dort zu knapp.
    testTimeout: 20_000,
    // Unit-Tests ohne Netz außer lokalen Testservern auf 127.0.0.1 und ohne
    // ENV: Schlüssel und Token entstehen im Test. Ein Vertragstest gegen eine
    // laufende fibu-API folgt mit dem Dienst (F3b).
    pool: 'forks',
  },
});
