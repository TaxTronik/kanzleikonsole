#!/usr/bin/env node
// =============================================================================
// Guard: jedes vendorte fibu-Paket (FIBU_VENDOR_PAKETE in
// scripts/fibu/vendor-lib.mjs: packages/fibu-contract) entspricht exakt seinem
// VENDOR.json (F5). Keine lokalen Änderungen, keine fehlenden oder
// zusätzlichen Dateien, kein VENDOR.json eines anderen Pakets oder Repos.
// Änderungen entstehen im fibu-Repo und kommen ausschließlich über
// scripts/fibu/sync-contract.mjs herein. Prüfung wie beim TCMS-Guard aus
// scripts/vendor/vendor-lib.mjs.
// =============================================================================

import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FIBU_VENDOR_PAKETE } from './fibu/vendor-lib.mjs';
import { pruefePakete } from './vendor/vendor-lib.mjs';

/** Befunde aller fibu-Pakete, je Befund mit Paketverzeichnis davor; leer = alles in Ordnung. */
export function pruefeFibuVendor(repoRoot) {
  return pruefePakete(repoRoot, FIBU_VENDOR_PAKETE);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const befunde = pruefeFibuVendor(repoRoot);
  if (befunde.length > 0) {
    process.stderr.write(
      'check-fibu-contract-vendor: vendorte fibu-Pakete weichen von VENDOR.json ab:\n' +
        befunde.map((b) => `  - ${b}\n`).join('') +
        'Pakete nur über scripts/fibu/sync-contract.mjs aktualisieren (docs/development/fibu-anbindung.md).\n',
    );
    process.exit(1);
  }
  process.stdout.write(
    `check-fibu-contract-vendor: ${FIBU_VENDOR_PAKETE.map((p) => p.zielPaket).join(', ')} entsprechen VENDOR.json.\n`,
  );
}
