// =============================================================================
// Gemeinsamer Kern der Sync-Skripte für vendorte Pakete (TCMS ab Stufe 2:
// scripts/tcms/sync-contract.mjs; fibu ab F5: scripts/fibu/sync-contract.mjs).
//
// Je Paket der übergebenen Liste: alle versionierten Dateien unter seinem
// Quellpfad außer Tests (`__tests__/`, `*.test.*`) und den Ausschlüssen des
// Pakets nach <zielPaket>/src, dort alles andere entfernen, VENDOR.json mit
// Quell-Commit und SHA-256 je Datei schreiben, bei einem Vertrag dazu
// vertragsstand.json (Stand der Kopie und die früheren Stände aus der Historie
// der Quelle). Ohne `--paket` alle Pakete der Liste aus demselben Commit.
//
// Quell-Commit:
//   - `commitArgument: 'nein'` (TCMS): `HEAD` des Checkouts. Verweigert bei
//     schmutzigem Quellbaum (geänderte, gestagte oder unversionierte Dateien):
//     Der Commit in VENDOR.json soll den Stand reproduzieren, den die Person
//     vor sich sieht.
//   - `commitArgument: 'pflicht'` (fibu): `--commit <rev>` nennt den Commit
//     ausdrücklich (etwa `origin/main`, während der Checkout auf einem
//     Arbeitszweig steht). Der Arbeitsbaum spielt dann keine Rolle und wird
//     nicht geprüft; VENDOR.json erhält den vollständigen SHA.
//
// Gelesen wird ausschließlich aus der Objektdatenbank des Commits
// (`git ls-tree` + `git cat-file blob`), nie aus dem Arbeitsbaum: Die Kopie ist
// damit byte-genau der auditierbare Git-Blob. Jeder Eintrag, der keine normale
// Datei ist (Symlink 120000, ausführbar 100755, Submodul 160000), bricht ab –
// sonst ließe sich über einen harmlos aussehenden Symlink-Blob Fremdinhalt
// vendoren, den weder Guard noch Quellabgleich sehen (Red Team RT2-K-01).
// Alle Pakete werden vor dem ersten Schreibzugriff geprüft. Nur für Tests:
// `--ziel <dir>` (nur zusammen mit `--paket`) setzt ein anderes
// Paketverzeichnis, `--wurzel <dir>` eine andere Repository-Wurzel für alle
// Pakete. Der Checkout wird nur gelesen.
// =============================================================================

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VENDOR_DATEI,
  VERTRAGSSTAND_DATEI,
  hatVertragsstand,
  istAusgeschlossen,
  istSichererPfad,
  paketAus,
  pruefeVendorDaten,
  sha256,
  vertragsstand,
} from './vendor-lib.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * @typedef {object} SyncOptionen
 * @property {readonly string[]} argv Argumente ohne `node` und Skriptpfad.
 * @property {readonly import('./vendor-lib.mjs').VendorPaket[]} pakete Paketliste der Quelle.
 * @property {string} kennung Präfix jeder Meldung (z. B. `sync-contract`).
 * @property {string} aufruf Aufruftext für die Meldung bei fehlenden Pflichtargumenten.
 * @property {string} standardRepo Wert von `quelle.repo` ohne `--repo`.
 * @property {'nein' | 'pflicht'} commitArgument Ob `--commit <rev>` verlangt wird (siehe Kopf).
 */

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
}

function blob(wurzel, objekt) {
  return execFileSync('git', ['-C', wurzel, 'cat-file', 'blob', objekt], {
    maxBuffer: 16 * 1024 * 1024,
  });
}

function schreibeJson(pfad, daten) {
  writeFileSync(pfad, `${JSON.stringify(daten, null, 2)}\n`);
}

/** Führt den Sync aus; beendet den Prozess mit Code 1 bei jedem Fehler. */
export function fuehreSyncAus(/** @type {SyncOptionen} */ opts) {
  const fehler = (meldung) => {
    process.stderr.write(`${opts.kennung}: ${meldung}\n`);
    process.exit(1);
  };
  const args = argumente(opts, fehler);
  let wurzel;
  try {
    wurzel = git(args.from, ['rev-parse', '--show-toplevel']).trim();
  } catch {
    fehler('--from ist kein Git-Checkout');
  }
  // In einem flachen Klon fehlten frühere Vertragsstände, ohne dass es auffiele.
  if (git(wurzel, ['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    fehler('--from ist ein flacher Klon; die Historie des Vertrags fehlt (git fetch --unshallow)');
  }
  const commit = quellCommit(wurzel, args.commit, fehler);
  const pakete = args.paket === null ? opts.pakete : [paketAus(opts.pakete, args.paket)];

  // Erst alle Pakete lesen und prüfen (Blobs, VENDOR.json), dann schreiben: ein
  // abgewiesenes Paket lässt auch die anderen unverändert.
  const plaene = pakete.map((paket) => {
    const dateien = baumDesPakets(wurzel, commit, paket, fehler).map(({ pfad, objekt }) => ({
      pfad,
      bytes: blob(wurzel, objekt),
    }));
    const vendor = {
      beschreibung: paket.beschreibung,
      quelle: { repo: args.repo, pfad: paket.quellPfad, commit },
      dateien: dateien.map(({ pfad, bytes }) => ({ pfad, sha256: sha256(bytes) })),
    };
    const befunde = pruefeVendorDaten(vendor, paket);
    if (befunde.length > 0) fehler(`${paket.name}: ${befunde.join('; ')}`);
    const ziel = args.ziel ?? join(args.wurzel, paket.zielPaket);
    const staende = hatVertragsstand(paket) ? vertragsstaende(wurzel, commit, paket, vendor) : null;
    return { paket, ziel, dateien, vendor, staende };
  });

  for (const { paket, ziel, dateien, vendor, staende } of plaene) {
    const srcZiel = join(ziel, 'src');
    rmSync(srcZiel, { recursive: true, force: true });
    for (const { pfad, bytes } of dateien) {
      mkdirSync(dirname(join(srcZiel, pfad)), { recursive: true });
      writeFileSync(join(srcZiel, pfad), bytes);
    }
    schreibeJson(join(ziel, VENDOR_DATEI), vendor);
    if (staende) schreibeJson(join(ziel, VERTRAGSSTAND_DATEI), staende);
    process.stdout.write(
      `${opts.kennung}: ${paket.name}: ${dateien.length} Dateien aus ${args.repo}@${commit.slice(0, 12)} übernommen.\n`,
    );
  }
}

function argumente(opts, fehler) {
  const werte = {
    from: null,
    repo: opts.standardRepo,
    paket: null,
    ziel: null,
    commit: null,
    wurzel: REPO_ROOT,
  };
  const argv = opts.argv;
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i];
    const wert = argv[i + 1];
    if (wert === undefined || wert.startsWith('--')) fehler(`${name} braucht einen Wert`);
    if (name === '--from') werte.from = resolve(wert);
    else if (name === '--repo') werte.repo = wert;
    else if (name === '--paket') werte.paket = wert;
    else if (name === '--ziel') werte.ziel = resolve(wert);
    else if (name === '--wurzel') werte.wurzel = resolve(wert);
    else if (name === '--commit' && opts.commitArgument === 'pflicht') werte.commit = wert;
    else fehler(`unbekanntes Argument ${name}`);
  }
  if (!werte.from) fehler(`Aufruf: ${opts.aufruf}`);
  if (opts.commitArgument === 'pflicht' && werte.commit === null) {
    fehler(`--commit fehlt. Aufruf: ${opts.aufruf}`);
  }
  if (werte.paket !== null && !paketAus(opts.pakete, werte.paket)) {
    fehler(`--paket muss einer von ${opts.pakete.map((p) => p.name).join(', ')} sein`);
  }
  if (werte.ziel !== null && werte.paket === null) fehler('--ziel nur zusammen mit --paket');
  return werte;
}

/** Vollständiger SHA des Quell-Commits (siehe Kopf: HEAD mit sauberem Baum oder `--commit`). */
function quellCommit(wurzel, rev, fehler) {
  if (rev === null) {
    const schmutzig = git(wurzel, ['status', '--porcelain=v1', '--untracked-files=all']);
    if (schmutzig.trim() !== '') {
      fehler(
        'Quellbaum hat ungesicherte Änderungen oder unversionierte Dateien – erst committen oder verwerfen',
      );
    }
    return git(wurzel, ['rev-parse', 'HEAD']).trim();
  }
  // Kein Optionswert (`-…`) und kein Bereich: genau ein Commit.
  if (rev.startsWith('-') || rev.includes('..')) fehler('--commit ist kein einzelner Commit');
  try {
    return git(wurzel, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`])
      .trim()
      .toLowerCase();
  } catch {
    return fehler('--commit ist im Checkout kein Commit');
  }
}

/**
 * Stand der Kopie und alle früheren Stände des Vertrags, aus der Historie statt
 * aus der vorigen Datei: So fehlt auch kein Stand, den die Konsole übersprungen
 * hat. Die Suche beginnt, wo der Vertrag das Feld `vertragsstand` einführt; ein
 * älterer Dienst nennt keinen Stand.
 */
function vertragsstaende(wurzel, commit, paket, vendor) {
  const suche = (...args) => {
    const pfad = ['--', paket.quellPfad];
    return git(wurzel, ['log', '--format=%H', ...args, ...pfad])
      .split('\n')
      .filter(Boolean);
  };
  const stand = vertragsstand(vendor.dateien);
  const beginn = suche('-S', 'VertragsstandSchema', commit).at(-1);
  if (!beginn) return { stand, fruehere: [] };
  const hashes = new Map();
  const standVon = (rev) =>
    vertragsstand(
      eintraege(wurzel, rev, paket).map(({ pfad, objekt }) => {
        if (!hashes.has(objekt)) hashes.set(objekt, sha256(blob(wurzel, objekt)));
        return { pfad, sha256: hashes.get(objekt) };
      }),
    );
  const fruehere = new Set([...suche(`${beginn}..${commit}`), beginn].map(standVon));
  fruehere.delete(stand);
  return { stand, fruehere: [...fruehere] };
}

/** Einträge eines Commits unter dem Quellpfad, ohne Tests und Ausschlüsse, nach Pfad sortiert. */
function eintraege(wurzel, commit, paket) {
  return git(wurzel, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', paket.quellPfad])
    .split('\0')
    .filter(Boolean)
    .map((zeile) => {
      const tab = zeile.indexOf('\t');
      const [modus, typ, objekt] = zeile.slice(0, tab).split(' ');
      return {
        modus,
        typ,
        objekt,
        pfad: zeile.slice(tab + 1).slice(paket.quellPfad.length + 1),
      };
    })
    .filter((eintrag) => !istAusgeschlossen(eintrag.pfad, paket))
    .sort((a, b) => (a.pfad < b.pfad ? -1 : a.pfad > b.pfad ? 1 : 0));
}

/** Einträge des übernommenen Commits; bricht bei allem ab, was keine normale Datei ist. */
function baumDesPakets(wurzel, commit, paket, fehler) {
  const baum = eintraege(wurzel, commit, paket);
  if (baum.length === 0) fehler(`${paket.quellPfad} enthält keine Dateien`);
  for (const eintrag of baum) {
    if (!istSichererPfad(eintrag.pfad)) fehler(`unzulässiger Dateiname unter ${paket.quellPfad}`);
    if (
      eintrag.modus !== '100644' ||
      eintrag.typ !== 'blob' ||
      !/^[0-9a-f]{40,64}$/.test(eintrag.objekt)
    ) {
      fehler(
        `${paket.quellPfad}/${eintrag.pfad} ist keine normale Datei (Modus ${eintrag.modus}); Symlinks, ausführbare Dateien und Submodule werden nicht übernommen`,
      );
    }
  }
  return baum;
}
