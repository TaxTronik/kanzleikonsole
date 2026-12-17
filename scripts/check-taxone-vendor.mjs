#!/usr/bin/env node
// =============================================================================
// Guard für die vendorten taxone-Pakete (seit 16.12.2026, E-Rechnung).
//
// packages/taxone-core/src ist eine exakte Kopie aus dem taxone-Repository.
// Geändert wird sie nur dort; übertragen mit
// `node scripts/sync-to-konsole.mjs --to <dieser-checkout>` im
// taxone-Repository. Das Skript überträgt nur die Pakete, die die Konsole
// führt (Zielpaket mit package.json). Seit F6 der fibu-Anbindung (17.12.2026)
// führt die Konsole auch die Oberfläche (packages/ui/src → packages/taxone-ui)
// für das Portal. Ein taxone-Paket unter packages/, das hier nicht registriert
// ist, ist ein Befund.
//
// Dieser Guard prüft je Paket, dass der Arbeitsbaum seinem
// `VENDOR.json` entspricht: Herkunft mit vollständigem Commit, jede Datei mit
// ihrem SHA-256, keine fehlenden und keine zusätzlichen Dateien, keine Symlinks
// und keine Tests außer den ausdrücklich eingeschlossenen (der Vertrag des
// Speicher-Ports, gegen den der Adapter der Konsole läuft).
//
// Wie bei den TCMS-Paketen (scripts/check-tcms-contract-vendor.mjs) gibt es
// keine Kopie ohne Commit: `quelle.commit` muss ein 40-stelliger Commit sein.
// =============================================================================

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Die Pakete, die die Konsole führt; jeder Eintrag wortgleich mit dem Eintrag
 * desselben Zielpakets in PAKETE von scripts/sync-to-konsole.mjs des
 * taxone-Repositories.
 */
export const TAXONE_PAKETE = Object.freeze([
  Object.freeze({
    quellPfad: 'packages/core/src',
    zielPaket: 'packages/taxone-core',
    ausschluesse: Object.freeze([]),
    einschluesse: Object.freeze(['__tests__/store-contract.ts']),
    beschreibung:
      'Exakte Kopie von packages/core/src des taxone-Repositories ohne Tests, mit dem Vertrag des ' +
      'Speicher-Ports (__tests__/store-contract.ts). Nicht von Hand ändern: ' +
      'Aktualisieren mit scripts/sync-to-konsole.mjs im taxone-Repository, Prüfung mit ' +
      'scripts/check-taxone-vendor.mjs (docs/development/module/taxone.md).',
  }),
  Object.freeze({
    quellPfad: 'packages/ui/src',
    zielPaket: 'packages/taxone-ui',
    ausschluesse: Object.freeze(['styles/portal-base.css', 'styles/theme.css']),
    einschluesse: Object.freeze([]),
    beschreibung:
      'Exakte Kopie von packages/ui/src des taxone-Repositories ohne styles/portal-base.css und ' +
      'styles/theme.css. Nicht von Hand ändern: Aktualisieren mit scripts/sync-to-konsole.mjs im ' +
      'taxone-Repository, Prüfung mit scripts/check-taxone-vendor.mjs (docs/development/module/taxone.md).',
  }),
]);

const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const SEGMENT = /^[A-Za-z0-9._-]+$/;

function istSichererPfad(pfad) {
  return (
    typeof pfad === 'string' &&
    pfad.length > 0 &&
    pfad.split('/').every((teil) => SEGMENT.test(teil) && teil !== '.' && teil !== '..')
  );
}

/** Wie `istTest` im Übertragungsskript: Testverzeichnis oder *.test.* / *.spec.*. */
function istTest(pfad) {
  return pfad.split('/').includes('__tests__') || /\.(test|spec)\.[^/]+$/.test(pfad);
}

function dateienUnter(wurzel, unter, fehler) {
  const liste = [];
  for (const eintrag of readdirSync(join(wurzel, unter), { withFileTypes: true })) {
    const pfad = unter ? posix.join(unter, eintrag.name) : eintrag.name;
    if (lstatSync(join(wurzel, pfad)).isSymbolicLink()) fehler.push(`Symlink: src/${pfad}`);
    else if (eintrag.isDirectory()) liste.push(...dateienUnter(wurzel, pfad, fehler));
    else liste.push(pfad);
  }
  return liste;
}

function pruefeKopf(vendor, paket, fehler) {
  if (vendor.beschreibung !== paket.beschreibung) fehler.push('beschreibung weicht ab');
  const quelle = vendor.quelle ?? {};
  if (quelle.repo !== 'taxone') fehler.push('quelle.repo muss "taxone" sein');
  if (quelle.pfad !== paket.quellPfad) fehler.push(`quelle.pfad muss ${paket.quellPfad} sein`);
  if (!COMMIT.test(String(quelle.commit))) {
    fehler.push('quelle.commit muss ein 40-stelliger Commit sein');
  }
  if (!Array.isArray(vendor.dateien) || vendor.dateien.length === 0) {
    fehler.push('dateien fehlt oder ist leer');
  }
}

function pruefeEintraege(vendor, paket, fehler) {
  const erwartet = new Map();
  for (const eintrag of vendor.dateien) {
    if (!istSichererPfad(eintrag?.pfad) || !SHA256.test(String(eintrag?.sha256))) {
      fehler.push(`ungültiger Eintrag: ${JSON.stringify(eintrag)}`);
    } else if (erwartet.has(eintrag.pfad)) {
      fehler.push(`doppelter Eintrag: ${eintrag.pfad}`);
    } else if (istTest(eintrag.pfad) && !paket.einschluesse.includes(eintrag.pfad)) {
      fehler.push(`Test ohne Einschluss: ${eintrag.pfad}`);
    } else if (paket.ausschluesse.includes(eintrag.pfad)) {
      fehler.push(`ausgeschlossene Datei: ${eintrag.pfad}`);
    } else {
      erwartet.set(eintrag.pfad, eintrag.sha256);
    }
  }
  for (const pfad of paket.einschluesse) {
    if (!erwartet.has(pfad)) fehler.push(`eingeschlossene Datei fehlt in VENDOR.json: ${pfad}`);
  }
  return erwartet;
}

/**
 * taxone-Pakete unter packages/, die die Konsole nicht führt (nicht in
 * TAXONE_PAKETE), etwa aus einem Übertragungsskript ohne Auswahl der Pakete.
 */
export function nichtGefuehrteTaxonePakete(wurzel) {
  const packages = join(wurzel, 'packages');
  if (!existsSync(packages)) return [];
  const gefuehrt = new Set(TAXONE_PAKETE.map((paket) => paket.zielPaket));
  return readdirSync(packages, { withFileTypes: true })
    .filter((eintrag) => eintrag.isDirectory() && eintrag.name.startsWith('taxone-'))
    .map((eintrag) => `packages/${eintrag.name}`)
    .filter((zielPaket) => !gefuehrt.has(zielPaket))
    .sort();
}

/** Abweichungen eines Pakets von seinem VENDOR.json; leer heißt unverändert. */
export function pruefeTaxonePaket(wurzel, paket) {
  const fehler = [];
  if (!existsSync(join(wurzel, paket.zielPaket, 'package.json'))) {
    fehler.push('package.json fehlt (die Konsole führt das Paket nicht)');
  }
  const vendorDatei = join(wurzel, paket.zielPaket, 'VENDOR.json');
  if (!existsSync(vendorDatei)) return ['VENDOR.json fehlt'];
  let vendor;
  try {
    vendor = JSON.parse(readFileSync(vendorDatei, 'utf8'));
  } catch {
    return ['VENDOR.json ist kein gültiges JSON'];
  }
  pruefeKopf(vendor, paket, fehler);
  if (fehler.length > 0) return fehler;

  const erwartet = pruefeEintraege(vendor, paket, fehler);
  const src = join(wurzel, paket.zielPaket, 'src');
  const vorhanden = existsSync(src) ? dateienUnter(src, '', fehler) : [];
  for (const pfad of vorhanden) {
    const soll = erwartet.get(pfad);
    if (!soll) {
      fehler.push(`zusätzliche Datei: src/${pfad}`);
      continue;
    }
    // Zeilenenden wie beim Übertragen vereinheitlichen (Checkout mit autocrlf).
    const inhalt = readFileSync(join(src, pfad), 'utf8').replace(/\r\n/g, '\n');
    if (createHash('sha256').update(inhalt).digest('hex') !== soll) {
      fehler.push(`lokal geändert: src/${pfad}`);
    }
    erwartet.delete(pfad);
  }
  for (const pfad of erwartet.keys()) fehler.push(`fehlende Datei: src/${pfad}`);
  return fehler;
}

function main() {
  const wurzel = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  let fehlerhaft = false;
  for (const zielPaket of nichtGefuehrteTaxonePakete(wurzel)) {
    fehlerhaft = true;
    process.stderr.write(
      `check-taxone-vendor: ${zielPaket}\n  - nicht geführtes taxone-Paket (nicht in TAXONE_PAKETE)\n`,
    );
  }
  for (const paket of TAXONE_PAKETE) {
    const fehler = pruefeTaxonePaket(wurzel, paket);
    if (fehler.length === 0) continue;
    fehlerhaft = true;
    process.stderr.write(`check-taxone-vendor: ${paket.zielPaket}\n`);
    for (const zeile of fehler) process.stderr.write(`  - ${zeile}\n`);
  }
  if (fehlerhaft) {
    process.stderr.write(
      'Die taxone-Pakete nicht hier ändern. Im taxone-Repository ändern und mit ' +
        'scripts/sync-to-konsole.mjs übertragen.\n',
    );
    process.exit(1);
  }
  process.stdout.write('check-taxone-vendor: Kopien unverändert.\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
