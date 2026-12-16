// =============================================================================
// Paketliste der vendorten fibu-Pakete (F5, ADR 0001 des fibu-Repos:
// „Eine Quelle“, Muster Tax-CMS).
//
// Warum eine eigene Liste neben der TCMS-Liste und kein gemeinsames Register:
// Prüfung und Übertragung sind für beide Quellen dieselben
// (scripts/vendor/vendor-lib.mjs, scripts/vendor/sync-kern.mjs), die Listen
// aber nicht. Die TCMS-Liste bleibt wortgleich mit der Liste im TCMS-Repo, und
// je Quelle gibt es genau ein Sync-Skript und einen Guard. So kann der
// fibu-Sync kein TCMS-Paket überschreiben (beide Verträge heißen in ihrer
// Quelle packages/contract/src), und ein Werkzeug für eine Quelle bleibt
// unberührt, wenn sich die andere ändert.
//
// Die fibu-Liste bindet zusätzlich das Quell-Repo (`quellRepo: 'fibu'`): Ein
// VENDOR.json mit anderem `quelle.repo` ist ein Befund.
//
// packages/fibu-contract ist eine exakte Kopie von packages/contract/src des
// fibu-Repos ohne Tests. Darin liegt unter src/basis/ die von fibu aus dem
// TCMS-Repo vendorte Vertragsbasis mit ihrem eigenen basis/VENDOR.json; beide
// gehören hier als normale Dateien zur Kopie (Herkunft und Prüfung jener
// Kopie verantwortet das fibu-Repo mit scripts/pruefe-vendor.mjs).
// =============================================================================

import { paketAus } from '../vendor/vendor-lib.mjs';

/** @typedef {import('../vendor/vendor-lib.mjs').VendorPaket} VendorPaket */

/** @type {readonly VendorPaket[]} */
export const FIBU_VENDOR_PAKETE = Object.freeze([
  Object.freeze({
    name: 'contract',
    quellRepo: 'fibu',
    quellPfad: 'packages/contract/src',
    zielPaket: 'packages/fibu-contract',
    ausschluesse: Object.freeze([]),
    beschreibung:
      'Exakte Kopie von packages/contract/src des fibu-Repos ohne Tests (mit der von fibu aus dem ' +
      'TCMS-Repo vendorten Basis src/basis/ samt deren VENDOR.json). Nicht von Hand ändern: ' +
      'Aktualisieren mit scripts/fibu/sync-contract.mjs, Prüfung mit ' +
      'scripts/check-fibu-contract-vendor.mjs (docs/development/fibu-anbindung.md).',
  }),
]);

/** fibu-Paket nach Kurzname oder `null`. */
export function fibuVendorPaket(name) {
  return paketAus(FIBU_VENDOR_PAKETE, name);
}
