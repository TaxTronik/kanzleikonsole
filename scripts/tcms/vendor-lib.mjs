// =============================================================================
// Paketliste der vendorten TCMS-Pakete (TCMS Stufe 2; ab Stufe 3 mehrere
// Pakete).
//
// Jedes Paket in VENDOR_PAKETE ist eine exakte Kopie eines Quellpfads im
// TCMS-Repo ohne Tests und ohne die genannten Ausschlüsse. `VENDOR.json` im
// Paket hält Quell-Repo, Quellpfad, Quell-Commit und je Datei den SHA-256 fest.
// Das Sync-Skript (scripts/tcms/sync-contract.mjs) schreibt beides, der Guard
// (scripts/check-tcms-contract-vendor.mjs) prüft für jedes Paket, dass der
// Arbeitsbaum exakt seinem `VENDOR.json` entspricht: keine lokalen
// Änderungen, keine fehlenden und keine zusätzlichen Dateien, keine Symlinks.
//
// Die Liste ist wortgleich mit PAKETE in scripts/vertrag-export.mjs des
// TCMS-Repos (Quellpfad, Ausschlüsse, Beschreibung): Der Export dort erzeugt
// für denselben Commit dasselbe VENDOR.json wie das Sync-Skript hier.
//
// Prüfung und Übertragung sind seit F5 (fibu) für alle Quellen gemeinsam
// (scripts/vendor/vendor-lib.mjs, scripts/vendor/sync-kern.mjs); dieses Modul
// führt nur noch die TCMS-Liste und gibt die gemeinsamen Bausteine unter den
// bisherigen Namen weiter.
// =============================================================================

import { paketAus } from '../vendor/vendor-lib.mjs';

export {
  VENDOR_DATEI,
  istAusgeschlossen,
  istSichererPfad,
  istTestdatei,
  listeEintraege,
  pruefeVendor,
  pruefeVendorDaten,
  sha256,
} from '../vendor/vendor-lib.mjs';

/** @typedef {import('../vendor/vendor-lib.mjs').VendorPaket} VendorPaket */

/** @type {readonly VendorPaket[]} */
export const VENDOR_PAKETE = Object.freeze([
  Object.freeze({
    name: 'contract',
    quellPfad: 'packages/contract/src',
    zielPaket: 'packages/tcms-contract',
    ausschluesse: Object.freeze([]),
    beschreibung:
      'Exakte Kopie von packages/contract/src des TCMS-Repos ohne Tests. Nicht von Hand ändern: ' +
      'Aktualisieren mit scripts/tcms/sync-contract.mjs, Prüfung mit scripts/check-tcms-contract-vendor.mjs ' +
      '(docs/development/tcms-anbindung.md).',
  }),
  // Labels, Formatierung, Katalog und Profilregeln für die Oberflächen (TCMS
  // Stufe 3). Ohne audit.ts: die Hashkette (node:crypto) rechnet und prüft nur
  // der Dienst (Endpunkt auditPruefen); die kanzleikonsole zeigt das Ergebnis.
  Object.freeze({
    name: 'domain',
    quellPfad: 'packages/domain/src',
    zielPaket: 'packages/tcms-domain',
    ausschluesse: Object.freeze(['audit.ts']),
    beschreibung:
      'Exakte Kopie von packages/domain/src des TCMS-Repos ohne Tests und ohne audit.ts. Nicht von Hand ' +
      'ändern: Aktualisieren mit scripts/tcms/sync-contract.mjs --paket domain, Prüfung mit ' +
      'scripts/check-tcms-contract-vendor.mjs (docs/development/tcms-anbindung.md).',
  }),
]);

/** Paket nach Kurzname oder `null`. */
export function vendorPaket(name) {
  return paketAus(VENDOR_PAKETE, name);
}
