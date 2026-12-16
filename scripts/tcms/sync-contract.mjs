#!/usr/bin/env node
// =============================================================================
// Aktualisiert die vendorten TCMS-Pakete (TCMS Stufe 2; ab Stufe 3 mehrere
// Pakete, Liste VENDOR_PAKETE in scripts/tcms/vendor-lib.mjs).
//
//   node scripts/tcms/sync-contract.mjs --from <tcms-checkout> [--paket <name>] [--repo <name>]
//
// Ohne `--paket` werden alle Pakete aus demselben Commit übernommen; mit
// `--paket contract` bzw. `--paket domain` nur dieses eine. Je Paket: alle
// versionierten Dateien unter seinem Quellpfad außer Tests (`__tests__/`,
// `*.test.*`) und den Ausschlüssen des Pakets nach <zielPaket>/src, dort alles
// andere entfernen, VENDOR.json mit Quell-Commit (`git rev-parse HEAD`) und
// SHA-256 je Datei schreiben. Verweigert bei schmutzigem Quellbaum (geänderte,
// gestagte oder unversionierte Dateien): Der Commit in VENDOR.json soll den
// kopierten Stand exakt reproduzieren. Nur für Tests: `--ziel <dir>` (nur
// zusammen mit `--paket`) setzt ein anderes Paketverzeichnis, `--wurzel <dir>`
// eine andere Repository-Wurzel für alle Pakete. Der Checkout wird nur gelesen.
//
// Gelesen wird ausschließlich aus der Objektdatenbank des Commits
// (`git ls-tree` + `git cat-file blob`), nie aus dem Arbeitsbaum: Die Kopie ist
// damit byte-genau der auditierbare Git-Blob. Jeder Eintrag, der keine normale
// Datei ist (Symlink 120000, ausführbar 100755, Submodul 160000), bricht ab –
// sonst ließe sich über einen harmlos aussehenden Symlink-Blob Fremdinhalt
// vendoren, den weder Guard noch Quellabgleich sehen (Red Team RT2-K-01).
// Alle Pakete werden vor dem ersten Schreibzugriff geprüft.
//
// Seit F5 (fibu) steht die Ausführung im gemeinsamen Kern
// scripts/vendor/sync-kern.mjs; dieses Skript bindet ihn an die TCMS-Liste,
// ohne Aufruf, Meldungen oder Verhalten zu ändern.
// =============================================================================

import { fuehreSyncAus } from '../vendor/sync-kern.mjs';
import { VENDOR_PAKETE } from './vendor-lib.mjs';

fuehreSyncAus({
  argv: process.argv.slice(2),
  pakete: VENDOR_PAKETE,
  kennung: 'sync-contract',
  aufruf: 'node scripts/tcms/sync-contract.mjs --from <tcms-checkout>',
  standardRepo: 'tcms',
  commitArgument: 'nein',
});
