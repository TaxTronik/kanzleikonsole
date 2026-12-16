#!/usr/bin/env node
// =============================================================================
// Aktualisiert die vendorten fibu-Pakete (F5; Liste FIBU_VENDOR_PAKETE in
// scripts/fibu/vendor-lib.mjs, derzeit nur der Vertrag).
//
//   node scripts/fibu/sync-contract.mjs --from <fibu-checkout> --commit <rev> [--paket contract]
//
// `--commit` ist Pflicht: Übernommen wird der ausdrücklich genannte Commit
// (in der Regel `origin/main` des fibu-Repos nach `git fetch`), unabhängig
// davon, welcher Zweig im Checkout steht und ob dessen Arbeitsbaum sauber ist.
// VENDOR.json erhält den vollständigen SHA. Gelesen werden nur Git-Blobs des
// Commits; Symlinks, ausführbare Dateien und Submodule unter dem Quellpfad
// brechen ab (RT2-K-01), bevor etwas geschrieben wird. Ablauf, Tests als
// Ausschluss und die Testoptionen `--ziel`/`--wurzel` wie beim TCMS-Sync; die
// Ausführung steht im gemeinsamen Kern scripts/vendor/sync-kern.mjs.
// =============================================================================

import { fuehreSyncAus } from '../vendor/sync-kern.mjs';
import { FIBU_VENDOR_PAKETE } from './vendor-lib.mjs';

fuehreSyncAus({
  argv: process.argv.slice(2),
  pakete: FIBU_VENDOR_PAKETE,
  kennung: 'fibu/sync-contract',
  aufruf: 'node scripts/fibu/sync-contract.mjs --from <fibu-checkout> --commit <rev>',
  standardRepo: 'fibu',
  commitArgument: 'pflicht',
});
