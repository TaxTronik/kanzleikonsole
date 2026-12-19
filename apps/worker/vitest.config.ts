import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Wie apps/web und packages/config: In CI laufen alle Jobs parallel und
    // teilen sich die Runner-CPU; die Vitest-Vorgabe von 5 s riss dort Tests,
    // die allein rund 2 s brauchen (Lauf 1263/1267, 2026-11-20).
    testTimeout: 20_000,
    // Wie packages/db (b182ba03): Hooks der DB-Suiten (auch vitest.db.config.ts
    // und der isolierte Mandats-Schritt erben diesen Wert) legen Fixtures mit
    // Dutzenden Abfragen nacheinander an. invoice-overdue-check-db.test.ts braucht
    // dafür lokal 0,4 s und grün in CI 1,7 bis 4,5 s; in Lauf 1797 riss der Hook
    // die Vitest-Vorgabe von 10 s, ohne dass er auf eine Sperre warten konnte.
    hookTimeout: 60_000,
    // Reine Unit-Tests — bullmq/Redis/Prisma werden vollständig gemockt
    // (siehe src/jobs/__tests__/mocks), kein Infrastruktur-Setup nötig.
    pool: 'forks',
  },
});
