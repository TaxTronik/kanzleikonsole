#!/usr/bin/env node
// =============================================================================
// Rückstandslauf: meldet vendorte Kopien, deren Quelle sich seit dem
// übernommenen Commit geändert hat, in beiden Richtungen (Kopien in der
// Konsole und Kopien aus der Konsole in tcms und fibu).
//
//   node scripts/vendor/rueckstand.mjs [--repo <name>=<pfad oder URL>]…
//
// Die Guards belegen nur, dass eine Kopie ihrem VENDOR.json entspricht. Eine
// Korrektur in der Quelle bemerken sie nicht: fibu prüfte Zeitstempel noch ohne
// eine Korrektur, die in der Konsole schon galt.
//
// Ablauf: Je Repository alle VENDOR.json des Standes HEAD lesen, dann im
// Quell-Repo die Commits seit `quelle.commit` suchen, die eine der genannten
// Dateien berühren. Heben sie sich auf oder ist die Kopie dem Hauptzweig der Quelle
// voraus, ist sie aktuell. Eine URL wird ohne Blobs in ein Wegwerfverzeichnis
// geklont, ohne Anmeldung.
//
// Ohne erreichbare Quelle gibt es kein Urteil, sondern „NICHT GEPRÜFT“ mit
// Grund. Exit 1 bei mindestens einer veralteten Kopie, 2 bei falschem Aufruf.
// Eine neue Datei in der Quelle allein gilt nicht als Rückstand: Die Kopie
// braucht sie erst, wenn eine ihrer Dateien sie nutzt, und die ändert sich dann.
// =============================================================================

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VENDOR_DATEI, istSichererPfad } from './vendor-lib.mjs';

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVER = 'https://git.hirschmann-koxha.de/TaxTronik';
/** Repositories der Kopien und ihrer Quellen. */
const STANDARD = {
  kanzleikonsole: WURZEL,
  tcms: `${SERVER}/tcms.git`,
  fibu: `${SERVER}/fibu.git`,
  taxone: `${SERVER}/taxone.git`,
};
const COMMIT = /^[0-9a-f]{40}$/;

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim();
}
const zeilen = (text) => text.split('\n').filter(Boolean);

/** Checkout zu einer Adresse oder der Grund, warum es keinen gibt. */
function oeffne(name, adresse, ablage) {
  try {
    if (existsSync(adresse)) return { ordner: git(adresse, 'rev-parse', '--show-toplevel') };
    const ziel = join(ablage, name);
    git(ablage, 'clone', '-q', '--filter=blob:none', '--no-checkout', '--', adresse, ziel);
    return { ordner: ziel };
  } catch {
    return { grund: `Repository ${name} nicht lesbar` };
  }
}

/** Alle Manifeste des Standes HEAD; ein unbrauchbares ist ein Eintrag ohne Quelle. */
function manifeste(repo, ordner) {
  return zeilen(git(ordner, 'ls-tree', '-r', '--name-only', '--full-tree', 'HEAD'))
    .filter((pfad) => pfad.split('/').at(-1) === VENDOR_DATEI)
    .map((pfad) => {
      const kopie = `${repo}: ${dirname(pfad)}`;
      try {
        const { quelle, dateien } = JSON.parse(git(ordner, 'show', `HEAD:${pfad}`));
        const pfade = dateien.map((d) => d.pfad);
        const gueltig =
          COMMIT.test(quelle.commit) && [quelle.pfad, ...pfade].every(istSichererPfad);
        return gueltig ? { kopie, quelle, pfade } : { kopie };
      } catch {
        return { kopie };
      }
    });
}

function urteil({ kopie, quelle, pfade }, quellen) {
  if (!quelle) return { kopie, stand: 'NICHT GEPRÜFT', grund: `${VENDOR_DATEI} unbrauchbar` };
  const herkunft = `${kopie} ← ${quelle.repo}@${quelle.commit.slice(0, 8)} ${quelle.pfad}`;
  const offen = (grund) => ({ kopie: herkunft, stand: 'NICHT GEPRÜFT', grund });
  const { ordner, grund } = Object.hasOwn(quellen, quelle.repo)
    ? quellen[quelle.repo]
    : { grund: `Repository ${quelle.repo} nicht angegeben` };
  if (!ordner) return offen(grund);
  try {
    git(ordner, 'cat-file', '-e', `${quelle.commit}^{commit}`);
  } catch {
    return offen(`Commit ${quelle.commit.slice(0, 8)} in ${quelle.repo} nicht erreichbar`);
  }
  const auswahl = pfade.map((pfad) => `:(literal)${quelle.pfad}/${pfad}`);
  const bereich = `${quelle.commit}..HEAD`;
  // Ein Commit von einem Zweig kann dem Hauptzweig voraus sein: Als Änderung der Quelle zählt nur,
  // was auch ein Commit nach dem übernommenen berührt.
  const inQuelleBeruehrt = (datei) =>
    git(ordner, 'log', '-1', '--format=%h', bereich, '--', `:(literal)${datei}`) !== '';
  const geaendert = zeilen(
    git(ordner, 'diff', '--name-only', '--no-renames', bereich, '--', ...auswahl),
  ).filter(inQuelleBeruehrt);
  if (geaendert.length === 0) return { kopie: herkunft, stand: 'aktuell' };
  const format = '--format=%h %cs %s';
  const commits = zeilen(git(ordner, 'log', '--no-merges', format, bereich, '--', ...auswahl));
  return { kopie: herkunft, stand: 'VERALTET', geaendert, commits };
}

/** Urteile über alle Kopien der Repositories `{ name: pfad oder URL }`. */
export function rueckstand(repos) {
  const ablage = mkdtempSync(join(tmpdir(), 'vendor-rueckstand-'));
  try {
    const quellen = Object.fromEntries(
      Object.entries(repos).map(([name, adresse]) => [name, oeffne(name, adresse, ablage)]),
    );
    return Object.entries(quellen).flatMap(([name, { ordner, grund }]) =>
      ordner
        ? manifeste(name, ordner).map((m) => urteil(m, quellen))
        : [{ kopie: `${name}: Kopien dieses Repositories`, stand: 'NICHT GEPRÜFT', grund }],
    );
  } finally {
    rmSync(ablage, { recursive: true, force: true });
  }
}

/** Bericht: Rückstände mit Dateien und Commits, dann Ungeprüftes, dann Aktuelles. */
export function bericht(urteile) {
  const mit = (stand) => urteile.filter((u) => u.stand === stand);
  return [
    ...mit('VERALTET').flatMap((u) => [
      `VERALTET       ${u.kopie}`,
      ...u.geaendert.map((datei) => `                 geändert: ${datei}`),
      ...u.commits.map((commit) => `                 ${commit}`),
    ]),
    ...mit('NICHT GEPRÜFT').map((u) => `NICHT GEPRÜFT  ${u.kopie}: ${u.grund}`),
    ...mit('aktuell').map((u) => `aktuell        ${u.kopie}`),
    `Ergebnis: ${mit('VERALTET').length} veraltet, ${mit('aktuell').length} aktuell, ` +
      `${mit('NICHT GEPRÜFT').length} nicht geprüft`,
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repos = { ...STANDARD };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) {
    const [, name, adresse] = /^([a-z][a-z0-9-]*)=([^-].*)$/.exec(argv[i + 1] ?? '') ?? [];
    if (argv[i] !== '--repo' || !name) {
      process.stderr.write('Aufruf: rueckstand.mjs [--repo <name>=<pfad oder URL>]…\n');
      process.exit(2);
    }
    repos[name] = adresse;
  }
  const urteile = rueckstand(repos);
  process.stdout.write(`${bericht(urteile)}\n`);
  if (urteile.some((u) => u.stand === 'VERALTET')) process.exitCode = 1;
}
