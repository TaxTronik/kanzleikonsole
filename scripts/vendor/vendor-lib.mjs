// =============================================================================
// Gemeinsame Bausteine für vendorte Pakete aus anderen Repositories (TCMS ab
// Stufe 2, fibu ab F5).
//
// Jede Quelle führt ihre eigene Paketliste (scripts/tcms/vendor-lib.mjs:
// VENDOR_PAKETE, scripts/fibu/vendor-lib.mjs: FIBU_VENDOR_PAKETE); Prüfung und
// Übertragung sind für alle Quellen dieselben und stehen nur hier bzw. in
// scripts/vendor/sync-kern.mjs. So gilt eine Härtung (etwa RT2-K-01: nur
// Git-Blobs, keine Symlinks) für jede Quelle zugleich, und die Listen bleiben
// je Quelle getrennt: Ein TCMS-Paket kann nicht über das fibu-Werkzeug
// übertragen werden und umgekehrt.
//
// Jedes Paket ist eine exakte Kopie eines Quellpfads im Quell-Repo ohne Tests
// und ohne die genannten Ausschlüsse. `VENDOR.json` im Paket hält Quell-Repo,
// Quellpfad, Quell-Commit und je Datei den SHA-256 fest. Der Guard prüft für
// jedes Paket, dass der Arbeitsbaum exakt seinem `VENDOR.json` entspricht:
// keine lokalen Änderungen, keine fehlenden und keine zusätzlichen Dateien,
// keine Symlinks.
// =============================================================================

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

/**
 * @typedef {object} VendorPaket
 * @property {string} name        Kurzname für `--paket` (`contract`, `domain`).
 * @property {string} quellPfad   Pfad im Quell-Repo.
 * @property {string} zielPaket   Paketverzeichnis der Kopie relativ zum Repository.
 * @property {readonly string[]} ausschluesse Exakte Pfade relativ zu `quellPfad`, die nicht kopiert werden.
 * @property {string} beschreibung Feld `beschreibung` in VENDOR.json.
 * @property {string} [quellRepo] Name des Quell-Repos; gesetzt, muss `quelle.repo`
 *   genau so lauten (fibu). Die TCMS-Liste lässt es weg, weil sie wortgleich
 *   mit der Liste im TCMS-Repo bleibt; dort bindet die Beschreibung.
 */

export const VENDOR_DATEI = 'VENDOR.json';
/**
 * Neben `VENDOR.json` eines Vertragspakets: `stand` ist der Vertragsstand der
 * Kopie, `fruehere` sind die Stände, die der Vertrag vor dem übernommenen Commit
 * hatte. Damit sagt die Konsole, ob ein Dienst mit anderem Stand älter ist. Eine
 * eigene Datei, weil `scripts/vertrag-export.mjs` im TCMS-Repo dasselbe
 * `VENDOR.json` erzeugt wie das Sync-Skript hier.
 */
export const VERTRAGSSTAND_DATEI = 'vertragsstand.json';

const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const SEGMENT = /^[A-Za-z0-9._-]+$/;

/** Paket nach Kurzname aus einer Liste oder `null` (kein Zugriff über den Prototyp). */
export function paketAus(pakete, name) {
  return pakete.find((paket) => paket.name === name) ?? null;
}

/** Testdateien gehören nicht zur Kopie (`__tests__/`, `*.test.*`, `*.spec.*`). */
export function istTestdatei(pfad) {
  return (
    pfad.split('/').includes('__tests__') ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(posix.basename(pfad))
  );
}

/** Testdatei oder ausdrücklicher Ausschluss des Pakets: wird nicht kopiert. */
export function istAusgeschlossen(pfad, paket) {
  return istTestdatei(pfad) || paket.ausschluesse.includes(pfad);
}

/** Relativer POSIX-Pfad ohne leere, `.`- oder `..`-Segmente und ohne Sonderzeichen. */
export function istSichererPfad(pfad) {
  if (typeof pfad !== 'string' || pfad.length === 0 || pfad.length > 300) return false;
  return pfad
    .split('/')
    .every((segment) => segment !== '.' && segment !== '..' && SEGMENT.test(segment));
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Nur ein Vertrag hat einen Stand, den der Dienst in `/v1/health` nennt. */
export function hatVertragsstand(paket) {
  return paket.name === 'contract';
}

/**
 * Vertragsstand aus den Dateien `{ pfad, sha256 }` einer Kopie. Dieselbe
 * Rechnung wie `apps/api/src/vertragsstand.ts` im TCMS-Repo (fibu führt eine
 * Kopie): SHA-256 über die Zeilen `<sha256>  <pfad>` der TypeScript-Quellen.
 */
export function vertragsstand(dateien) {
  const quellen = dateien.filter(({ pfad }) => pfad.endsWith('.ts'));
  return sha256(quellen.map((d) => `${d.sha256}  ${d.pfad}\n`).join(''));
}

/** Prüft `vertragsstand.json` gegen die Dateien von VENDOR.json; liefert Befunde. */
function pruefeVertragsstand(paketDir, dateien) {
  let daten;
  try {
    daten = JSON.parse(readFileSync(join(paketDir, VERTRAGSSTAND_DATEI), 'utf8'));
  } catch {
    return [`${VERTRAGSSTAND_DATEI} fehlt oder ist kein gültiges JSON`];
  }
  if (daten?.stand !== vertragsstand(dateien)) {
    return [`${VERTRAGSSTAND_DATEI}: stand passt nicht zu den Dateien der Kopie`];
  }
  const { fruehere } = daten;
  const gueltig =
    Object.keys(daten).join(',') === 'stand,fruehere' &&
    Array.isArray(fruehere) &&
    fruehere.every((stand) => SHA256.test(String(stand)) && stand !== daten.stand) &&
    new Set(fruehere).size === fruehere.length;
  return gueltig ? [] : [`${VERTRAGSSTAND_DATEI}: fruehere ist keine Liste anderer Stände`];
}

/**
 * Hash der Datei, wie Git sie führt: Ein Windows-Checkout hat CRLF im
 * Arbeitsbaum (`*.ts text` in .gitattributes), committet wird LF.
 */
function sha256ImRepository(pfad) {
  const inhalt = readFileSync(pfad).toString('latin1');
  return sha256(Buffer.from(inhalt.replaceAll('\r\n', '\n'), 'latin1'));
}

/**
 * Alle Einträge unter `wurzel`, rekursiv, als sortierte POSIX-Pfade. Symlinks
 * und andere Nicht-Dateien werden gemeldet statt verfolgt.
 */
export function listeEintraege(wurzel) {
  const dateien = [];
  const fremd = [];
  const besuche = (relativ) => {
    for (const name of readdirSync(join(wurzel, relativ)).sort()) {
      const pfad = relativ ? `${relativ}/${name}` : name;
      const info = lstatSync(join(wurzel, pfad));
      if (info.isDirectory()) besuche(pfad);
      else if (info.isFile()) dateien.push(pfad);
      else fremd.push(pfad);
    }
  };
  besuche('');
  return { dateien: dateien.sort(), fremd: fremd.sort() };
}

/** Prüft `quelle` von VENDOR.json gegen das Paket; hängt Befunde an. */
function pruefeQuelle(q, paket, befunde) {
  if (!q || typeof q !== 'object' || Object.keys(q).sort().join(',') !== 'commit,pfad,repo') {
    befunde.push('quelle hat nicht genau die Felder repo, pfad, commit');
    return;
  }
  if (!REPO.test(String(q.repo))) befunde.push('quelle.repo ist ungültig');
  else if (paket.quellRepo !== undefined && q.repo !== paket.quellRepo) {
    befunde.push(`quelle.repo muss ${paket.quellRepo} sein`);
  }
  if (q.pfad !== paket.quellPfad) befunde.push(`quelle.pfad muss ${paket.quellPfad} sein`);
  if (!COMMIT.test(String(q.commit))) befunde.push('quelle.commit ist kein vollständiger SHA-1');
}

/** Prüft Aufbau und Werte von VENDOR.json für `paket`; liefert Befunde (leer = gültig). */
export function pruefeVendorDaten(daten, paket) {
  const befunde = [];
  if (!daten || typeof daten !== 'object' || Array.isArray(daten)) {
    return ['VENDOR.json ist kein Objekt'];
  }
  const schluessel = Object.keys(daten).sort().join(',');
  if (schluessel !== 'beschreibung,dateien,quelle') {
    befunde.push('VENDOR.json hat nicht genau die Felder beschreibung, quelle, dateien');
  }
  if (daten.beschreibung !== paket.beschreibung) {
    befunde.push(`beschreibung entspricht nicht dem Paket ${paket.name}`);
  }
  pruefeQuelle(daten.quelle, paket, befunde);
  if (!Array.isArray(daten.dateien) || daten.dateien.length === 0) {
    befunde.push('dateien ist leer oder keine Liste');
    return befunde;
  }
  let vorher = '';
  daten.dateien.forEach((eintrag, index) => {
    const nr = `dateien[${index}]`;
    if (
      !eintrag ||
      typeof eintrag !== 'object' ||
      Object.keys(eintrag).sort().join(',') !== 'pfad,sha256'
    ) {
      befunde.push(`${nr} hat nicht genau die Felder pfad, sha256`);
      return;
    }
    if (!istSichererPfad(eintrag.pfad)) befunde.push(`${nr}: unsicherer oder ungültiger Pfad`);
    else if (istTestdatei(eintrag.pfad)) befunde.push(`${nr}: Testdatei gehört nicht zur Kopie`);
    else if (paket.ausschluesse.includes(eintrag.pfad)) {
      befunde.push(`${nr}: ${eintrag.pfad} ist für ${paket.name} ausgeschlossen`);
    }
    if (!SHA256.test(String(eintrag.sha256))) befunde.push(`${nr}: sha256 ist ungültig`);
    if (typeof eintrag.pfad === 'string') {
      if (eintrag.pfad <= vorher) befunde.push(`${nr}: nicht aufsteigend sortiert oder doppelt`);
      vorher = eintrag.pfad;
    }
  });
  return befunde;
}

/**
 * Prüft ein Paketverzeichnis gegen sein VENDOR.json. Liefert Befunde als
 * Texte (Pfade relativ zu `src/`), nie Dateiinhalte.
 */
export function pruefeVendor(paketDir, paket) {
  const vendorPfad = join(paketDir, VENDOR_DATEI);
  if (!existsSync(vendorPfad)) return [`${VENDOR_DATEI} fehlt`];
  let daten;
  try {
    daten = JSON.parse(readFileSync(vendorPfad, 'utf8'));
  } catch {
    return [`${VENDOR_DATEI} ist kein gültiges JSON`];
  }
  const befunde = pruefeVendorDaten(daten, paket);
  if (befunde.length > 0) return befunde;
  if (hatVertragsstand(paket)) befunde.push(...pruefeVertragsstand(paketDir, daten.dateien));

  const srcDir = join(paketDir, 'src');
  if (!existsSync(srcDir)) return ['src/ fehlt'];
  const { dateien, fremd } = listeEintraege(srcDir);
  for (const pfad of fremd) befunde.push(`src/${pfad}: weder Datei noch Verzeichnis (Symlink?)`);
  const erwartet = new Map(daten.dateien.map((eintrag) => [eintrag.pfad, eintrag.sha256]));
  for (const pfad of dateien) {
    const hash = erwartet.get(pfad);
    if (hash === undefined)
      befunde.push(`src/${pfad}: nicht in ${VENDOR_DATEI} (zusätzliche Datei)`);
    else if (sha256ImRepository(join(srcDir, pfad)) !== hash) {
      befunde.push(`src/${pfad}: Inhalt weicht vom Quell-Commit ab (lokale Änderung)`);
    }
  }
  const vorhanden = new Set(dateien);
  for (const pfad of erwartet.keys()) {
    if (!vorhanden.has(pfad)) befunde.push(`src/${pfad}: fehlt`);
  }
  return befunde;
}

/** Befunde aller Pakete einer Liste, je Befund mit Paketverzeichnis davor; leer = in Ordnung. */
export function pruefePakete(repoRoot, pakete) {
  return pakete.flatMap((paket) =>
    pruefeVendor(join(repoRoot, paket.zielPaket), paket).map(
      (befund) => `${paket.zielPaket}: ${befund}`,
    ),
  );
}
