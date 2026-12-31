import { configDefaults, defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  // Next erhält JSX im Build; SSR-Komponententests brauchen direkt ausführbares JSX.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    // Reine Unit-Tests — keine DB. Standardumgebung bleibt Node; Render- und
    // Verhaltenstests mit DOM wählen jsdom je Datei per Kopfkommentar
    // `// @vitest-environment jsdom` (B-08). Das Setup räumt dort nach jedem
    // Test auf und lädt in Node-Dateien nichts.
    pool: 'forks',
    // CI führt mehrere Jobs gleichzeitig auf einem Runner-Host aus; repo-weite
    // Quelltextprüfungen und erschöpfende Schleifen brauchen dort 2-5 s statt
    // lokal 1-2 s (Lauf 3908: kontrollbuch-seite nach 5,3 s abgebrochen).
    // 20 s lassen genug Reserve und beenden einen hängenden Test trotzdem.
    testTimeout: 20_000,
    // Wie packages/db (b182ba03): Hooks der DB-Suiten (auch vitest.db.config.ts
    // erbt diesen Wert) legen Fixtures mit Dutzenden Abfragen nacheinander an.
    // invoice-overdue-check-db.test.ts braucht dafür lokal 0,4 s und grün in CI 1,7
    // bis 4,5 s; in Lauf 1797 riss der Hook die Vitest-Vorgabe von 10 s, ohne dass
    // er auf eine Sperre warten konnte.
    hookTimeout: 60_000,
    exclude: [...configDefaults.exclude, '**/.next/**'],
    setupFiles: ['./src/__tests__/dom-setup.ts'],
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      // Das Paket wirft außerhalb der react-server-Bedingung. Ob ein Servermodul im
      // Client landet, prüft der Build; hier genügt die leere Fassung.
      'server-only': resolve(__dirname, '../../node_modules/server-only/empty.js'),
    },
  },
});
