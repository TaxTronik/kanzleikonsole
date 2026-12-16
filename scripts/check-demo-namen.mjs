#!/usr/bin/env node
// =============================================================================
// Guard: Demodaten nur mit Platzhalternamen (AGENTS.md, Abschnitt
// „Demodaten nur mit Platzhalternamen“).
//
// Seeds, Fixtures, Tests und E2E dürfen keine Namen tragen, die wie echte
// Personen, Mandanten oder Kanzleien wirken. Erlaubt sind erkennbare
// Platzhalter (Muster, Mustermann, Musterfrau, Beispiel, Probe; „Beispiel
// GmbH“). Ein Vorname allein ist kein Befund („Anna Muster“ ist in Ordnung).
//
// Erkannt wird, was wie ein echter Name aussieht:
//   1. Vorname + häufiger Nachname           „Anna Roth“, „Hans-Peter Müller“
//   2. Anrede oder Bezeichnung + Nachname     „Kanzlei Müller“, „Familie Weber“,
//                                             „Frau Schmidt“, „Dr. Roth“
//   3. Nachname + Rechtsform oder Partner    „Schmidt GmbH“, „Meier & Partner“,
//                                             „Müller & Schulz“
//   4. E-Mail oder Domain aus Namen           „anna.roth@…“, „kanzlei-mueller.de“
// Die Listen sind bewusst klein und decken die häufigsten Namen ab; sie
// ersetzen keine Durchsicht.
//
// Was geprüft wird, steht in der Konfiguration (Standard
// scripts/demo-namen.config.json, sonst --config <pfad>): Dateiendungen,
// Pfadpräfixe, Verzeichnisnamen und ein Muster für Dateinamen, ausgenommene
// Dateien, begründete Fehltreffer („erlaubt“) und optional weitere Vor- und
// Nachnamen. Fehlt die Konfiguration oder ist sie ungültig, bricht der Guard
// mit Exit 2 ab; Befunde geben Exit 1.
//
// Nicht geprüft werden vendorte Kopien (Verzeichnisse mit VENDOR.json): Für
// sie gilt die Quelle und deren Regel.
//
// Die Datei braucht nur Node und git, keine Workspace-Pakete: Andere
// Repositories (etwa der Dienst fibu) übernehmen sie unverändert als vendorte
// Kopie und bringen ihre eigene Konfiguration mit.
// =============================================================================

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Häufige Vornamen in Deutschland (mehrere Generationen, auch zugewanderte). */
export const VORNAMEN = new Set(
  `Alexander Andreas Anton Armin Benjamin Ben Bernd Bruno Burak Can Carl Christian Christoph
  Daniel David Dennis Detlef Dieter Dietmar Dirk Dominik Eckhard Elias Emil Emre Erik Erwin
  Fabian Felix Finn Florian Frank Friedrich Fritz Georg Gerd Gerhard Gregor Günter Günther
  Gustav Hannes Hans Harald Hartmut Hasan Heiko Heinrich Heinz Helmut Henrik Herbert Hermann
  Holger Horst Hubert Hüseyin Ibrahim Ingo Jakob Jan Jannik Jens Joachim Johann Johannes Jonas
  Jörg Josef Joseph Julian Jürgen Kai Karl Kemal Kevin Klaus Konrad Konstantin Krzysztof Kurt
  Lars Lennard Leo Leon Lothar Luca Ludwig Lukas Łukasz Manfred Marc Marcel Marco Marcus Mario
  Markus Martin Mats Matthias Max Maximilian Mehmet Michael Mohammed Moritz Murat Mustafa
  Niklas Nico Noah Norbert Oliver Omar Otto Patrick Paul Paweł Peter Philipp Piotr Rainer Ralf
  Ralph Reinhard René Robert Roland Rolf Rudolf Sascha Sebastian Serkan Siegfried Simon Stefan
  Steffen Stephan Sven Theo Thomas Thorsten Tim Timo Tobias Tom Tomasz Torsten Ulf Ulrich Uwe
  Volker Walter Werner Wilhelm Willi Wolfgang Yannick Yusuf Ömer
  Agnieszka Andrea Angelika Anja Anke Anna Anne Annika Antje Ayşe Barbara Bettina Birgit
  Brigitte Carina Carolin Charlotte Christa Christiane Christina Clara Claudia Cornelia Dagmar
  Daniela Doris Elena Elif Elisabeth Ella Emilia Emine Emma Erika Eva Ewa Fatma Franziska Frieda
  Gabriele Gisela Greta Hanna Hannah Heike Helga Ida Ilse Ines Ingrid Irina Iris Jana Janina
  Jasmin Jessica Johanna Julia Juliane Jutta Karin Katarzyna Katharina Katja Kerstin Klara
  Kristina Laura Lea Lena Leyla Lina Lisa Lotte Luisa Magdalena Maja Manuela Maria Marie Marina
  Marion Marlene Martina Melanie Merve Mia Michaela Mila Miriam Monika Nadine Nadja Natalie
  Natascha Nicole Nina Olga Paula Petra Pia Renate Ronja Sabine Sandra Sara Sarah Selin Silke
  Simone Sofia Sonja Sophie Stefanie Stephanie Susanne Svenja Svetlana Tanja Theresa Ulrike
  Ursula Ute Vanessa Vera Verena Yvonne Zeynep`.split(/\s+/),
);

/** Deutsche Umschrift mit großem Anfangsbuchstaben (Müller → Mueller). */
function umschreibe(name) {
  return name
    .replace(/Ä/g, 'Ae')
    .replace(/Ö/g, 'Oe')
    .replace(/Ü/g, 'Ue')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
}

/**
 * Häufige Nachnamen in Deutschland (auch türkische und polnische), jeweils
 * auch in deutscher Umschrift („Mueller GmbH“).
 */
const NACHNAMEN_LISTE =
  `Adler Albrecht Arnold Arslan Aslan Aydin Aydın Barth Bauer Baumann Beck Becker Behrens Berg Berger
  Bergmann Beyer Böhm Böhme Böttcher Brandt Braun Brinkmann Busch Celik Çelik Çetin Demir
  Dietrich Dittrich Dogan Doğan Ebert Engel Ernst Fiedler Fischer Franke Frey Friedrich Fritz
  Fuchs Gerlach Götz Graf Groß Günther Haas Haase Hafner Hahn Hansen Hartmann Hauser Hein Heinrich
  Heinz Herrmann Herzog Hesse Hoffmann Hofmann Horn Huber Hübner Jäger Jansen Jung Kaiser Kaminski
  Kamiński Kara Kaufmann Kaya Keller Kern Kessler Keßler Klein Koch Köhler König Kowalczyk
  Kowalski Kraft Kramer Krämer Kraus Krause Krüger Kuhn Kühn Kühne Kunz Kurt Lang Lange Lehmann
  Lewandowski Lindner Lorenz Ludwig Maier Martens Mayer Mayr Meier Meyer Michel Möller Moser
  Müller Nagel Neumann Nowak Otto Özdemir Öztürk Ozturk Peters Petersen Pfeiffer Pohl Reuter
  Richter Riedel Ritter Roth Sahin Şahin Sander Sauer Schade Schäfer Schilling Schmid Schmidt
  Schmitt Schmitz Schneider Scholz Schröder Schubert Schulte Schulz Schulze Schumacher Schuster
  Schütz Schwarz Seidel Seifert Seitz Sommer Stark Stein Thiel Ulrich Vogel Vogt Voigt Wagner
  Walter Walther Weber Weiss Weiß Weller Wendt Wenzel Werner Wilhelm Winkler Winter Wolf Wolff Wolter
  Yildiz Yıldız Yilmaz Yılmaz Ziegler Zimmermann`.split(/\s+/);
export const NACHNAMEN = new Set([...NACHNAMEN_LISTE, ...NACHNAMEN_LISTE.map(umschreibe)]);

/** Wörter vor einem Nachnamen, die ihn als Person, Familie oder Kanzlei ausweisen. */
const ANREDEN = [
  'Kanzlei',
  'Familie',
  'Herr',
  'Herrn',
  'Frau',
  'Dr\\.',
  'Prof\\.',
  'StB',
  'Steuerberater',
  'Steuerberaterin',
  'Rechtsanwalt',
  'Rechtsanwältin',
  'Steuerbüro',
];
/** Rechtsformen und Zusätze nach einem Nachnamen. */
const ZUSAETZE = [
  'GmbH',
  'AG',
  'KG',
  'OHG',
  'GbR',
  'UG',
  'e\\.K\\.',
  'PartG',
  'mbB',
  '& Partner',
  '& Co\\.?',
  '& Söhne',
  '& Sohn',
];

const BUCHSTABE = '[A-Za-zÀ-ÖØ-öø-ſ]';
const WORT = `${BUCHSTABE}+`;
const VORNAME = `${WORT}(?:-${WORT})?`;

/** Kleinschreibung mit deutscher Umschrift (ä → ae, ß → ss), für Adressen. */
function umschrift(name) {
  return name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
}
/** Kleingeschriebene Fassung einer Namensliste, je Liste einmal gebildet. */
const KLEIN = new WeakMap();
function klein(namen) {
  let menge = KLEIN.get(namen);
  if (!menge) {
    menge = new Set([...namen].map(umschrift));
    KLEIN.set(namen, menge);
  }
  return menge;
}

// Das zweite Wort steht im Lookahead: So überlappen Treffer, und in „Leon
// Brandt oder Thomas Weber“ wird auch das zweite Paar gefunden.
const MUSTER_VOLL = new RegExp(
  `(?<!${BUCHSTABE})(${VORNAME})[ \\u00a0]+(?=(${WORT})(?!${BUCHSTABE}))`,
  'gu',
);
const MUSTER_ANREDE = new RegExp(
  `(?<!${BUCHSTABE})(${ANREDEN.join('|')})[ \\u00a0]+(?=((?:Dr\\.[ \\u00a0]+)?)(${WORT})(?!${BUCHSTABE}))`,
  'gu',
);
const MUSTER_ZUSATZ = new RegExp(
  `(?<!${BUCHSTABE})(${WORT})[ \\u00a0]+(?=(${ZUSAETZE.join('|')}|& ${WORT})(?!${BUCHSTABE}))`,
  'gu',
);
const MUSTER_ADRESSE =
  /(?<![a-z0-9])([a-z]+)[._-]([a-z]+)(?=@|\.(?:de|com|org|net|test|example)\b)/g;
const MUSTER_KANZLEI_DOMAIN = /(?<![a-z0-9])(?:kanzlei|stb|steuerbuero)[-.]?([a-z]+)(?=[.@])/g;

/**
 * Alle Treffer eines Textes: `{ zeile, treffer }` (Zeile ab 1). Ohne Angabe
 * gelten die eingebauten Listen; eine geladene Konfiguration bringt dieselben
 * Listen samt ihren weiteren Namen mit.
 */
export function findeNamen(text, { vornamen = VORNAMEN, nachnamen = NACHNAMEN } = {}) {
  const VORNAMEN_KLEIN = klein(vornamen);
  const NACHNAMEN_KLEIN = klein(nachnamen);
  const befunde = [];
  const zeilen = text.split(/\r?\n/);
  zeilen.forEach((zeile, index) => {
    const nummer = index + 1;
    for (const m of zeile.matchAll(MUSTER_VOLL)) {
      const vorname = m[1].split('-');
      if (vorname.every((teil) => vornamen.has(teil)) && nachnamen.has(m[2])) {
        befunde.push({ zeile: nummer, treffer: `${m[1]} ${m[2]}` });
      }
    }
    for (const m of zeile.matchAll(MUSTER_ANREDE)) {
      if (nachnamen.has(m[3])) befunde.push({ zeile: nummer, treffer: `${m[1]} ${m[2]}${m[3]}` });
    }
    for (const m of zeile.matchAll(MUSTER_ZUSATZ)) {
      const partner = m[2].startsWith('& ') && !/^& (Partner|Co|Söhne|Sohn)/.test(m[2]);
      if (nachnamen.has(m[1]) && (!partner || nachnamen.has(m[2].slice(2)))) {
        befunde.push({ zeile: nummer, treffer: `${m[1]} ${m[2]}` });
      }
    }
    const klein = zeile.toLowerCase();
    for (const m of klein.matchAll(MUSTER_ADRESSE)) {
      if (VORNAMEN_KLEIN.has(m[1]) && NACHNAMEN_KLEIN.has(m[2])) {
        befunde.push({ zeile: nummer, treffer: m[0] });
      }
    }
    for (const m of klein.matchAll(MUSTER_KANZLEI_DOMAIN)) {
      if (NACHNAMEN_KLEIN.has(m[1])) befunde.push({ zeile: nummer, treffer: m[0] });
    }
  });
  return befunde;
}

/** Konfiguration des Guards, relativ zur Wurzel des Repositorys. */
export const STANDARD_KONFIGURATION = 'scripts/demo-namen.config.json';

const KONFIG_FELDER = new Set([
  'beschreibung',
  'pruefbereich',
  'ausgenommen',
  'erlaubt',
  'weitereVornamen',
  'weitereNachnamen',
]);
const BEREICH_FELDER = new Set(['endungen', 'praefixe', 'verzeichnisse', 'dateinamen']);

function konfigFehler(quelle, text) {
  return new Error(`check-demo-namen: Konfiguration ${quelle}: ${text}`);
}

function istTextliste(wert) {
  return Array.isArray(wert) && wert.every((x) => typeof x === 'string' && x.trim() !== '');
}

function istObjekt(wert) {
  return Boolean(wert) && typeof wert === 'object' && !Array.isArray(wert);
}

/**
 * Prüft eine eingelesene Konfiguration und liefert die Form, mit der der Guard
 * arbeitet. Jeder Fehler nennt das Feld; unbekannte Felder sind ein Fehler,
 * damit sich kein Tippfehler still als „nicht gesetzt“ auswirkt.
 */
export function pruefeKonfiguration(roh, quelle = '(im Speicher)') {
  if (!istObjekt(roh)) throw konfigFehler(quelle, 'muss ein JSON-Objekt sein');
  for (const feld of Object.keys(roh)) {
    if (!KONFIG_FELDER.has(feld)) throw konfigFehler(quelle, `unbekanntes Feld „${feld}“`);
  }
  const bereich = roh.pruefbereich;
  if (!istObjekt(bereich)) throw konfigFehler(quelle, '„pruefbereich“ fehlt');
  for (const feld of Object.keys(bereich)) {
    if (!BEREICH_FELDER.has(feld)) {
      throw konfigFehler(quelle, `unbekanntes Feld „pruefbereich.${feld}“`);
    }
  }
  for (const feld of ['endungen', 'praefixe', 'verzeichnisse']) {
    if (!istTextliste(bereich[feld])) {
      throw konfigFehler(quelle, `„pruefbereich.${feld}“ muss eine Liste nicht leerer Texte sein`);
    }
  }
  // Ohne Endung prüfte der Guard nichts; Präfixe und Verzeichnisse dürfen fehlen.
  if (bereich.endungen.length === 0) {
    throw konfigFehler(quelle, '„pruefbereich.endungen“ darf nicht leer sein');
  }
  if (typeof bereich.dateinamen !== 'string' || bereich.dateinamen === '') {
    throw konfigFehler(quelle, '„pruefbereich.dateinamen“ muss ein regulärer Ausdruck sein');
  }
  let dateinamen;
  try {
    dateinamen = new RegExp(bereich.dateinamen, 'i');
  } catch {
    throw konfigFehler(quelle, '„pruefbereich.dateinamen“ ist kein gültiger regulärer Ausdruck');
  }
  for (const feld of ['ausgenommen', 'weitereVornamen', 'weitereNachnamen']) {
    if (roh[feld] !== undefined && !istTextliste(roh[feld])) {
      throw konfigFehler(quelle, `„${feld}“ muss eine Liste nicht leerer Texte sein`);
    }
  }
  if (!Array.isArray(roh.erlaubt)) throw konfigFehler(quelle, '„erlaubt“ muss eine Liste sein');
  roh.erlaubt.forEach((eintrag, index) => {
    const gueltig =
      istObjekt(eintrag) &&
      ['pfad', 'treffer', 'grund'].every(
        (feld) => typeof eintrag[feld] === 'string' && eintrag[feld].trim() !== '',
      ) &&
      Object.keys(eintrag).every((feld) => ['pfad', 'treffer', 'grund'].includes(feld));
    if (!gueltig) {
      throw konfigFehler(quelle, `„erlaubt[${index}]“ braucht genau pfad, treffer und einen Grund`);
    }
  });
  const weitereNachnamen = roh.weitereNachnamen ?? [];
  return Object.freeze({
    quelle,
    endungen: new Set(bereich.endungen.map((endung) => endung.toLowerCase())),
    praefixe: [...bereich.praefixe],
    verzeichnisse: new Set(bereich.verzeichnisse),
    dateinamen,
    ausgenommen: new Set(roh.ausgenommen ?? []),
    erlaubt: roh.erlaubt.map(({ pfad, treffer, grund }) => ({ pfad, treffer, grund })),
    vornamen: new Set([...VORNAMEN, ...(roh.weitereVornamen ?? [])]),
    nachnamen: new Set([...NACHNAMEN, ...weitereNachnamen, ...weitereNachnamen.map(umschreibe)]),
  });
}

/** Liest und prüft die Konfiguration; fehlt sie oder ist sie ungültig, gibt es einen Fehler. */
export function ladeKonfiguration(pfad) {
  let text;
  try {
    text = readFileSync(pfad, 'utf8');
  } catch {
    throw konfigFehler(pfad, 'fehlt oder ist nicht lesbar');
  }
  let roh;
  try {
    roh = JSON.parse(text);
  } catch (fehler) {
    throw konfigFehler(pfad, `kein gültiges JSON (${fehler.message})`);
  }
  return pruefeKonfiguration(roh, pfad);
}

/** Gehört die Datei zum Prüfbereich der Konfiguration? Pfad relativ, mit `/`. */
export function istDemoDatei(pfad, konfig) {
  const teile = pfad.split('/');
  const name = teile.at(-1) ?? '';
  const punkt = name.lastIndexOf('.');
  if (punkt < 0 || !konfig.endungen.has(name.slice(punkt + 1).toLowerCase())) return false;
  if (konfig.ausgenommen.has(pfad)) return false;
  if (konfig.praefixe.some((praefix) => pfad.startsWith(praefix))) return true;
  if (teile.some((teil) => konfig.verzeichnisse.has(teil))) return true;
  return konfig.dateinamen.test(name);
}

/** Versionierte Dateien unter `root` (über git, damit Ignoriertes nicht zählt). */
function versionierteDateien(root) {
  const r = spawnSync('git', ['-C', root, 'ls-files', '-z', '--cached'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) {
    throw new Error(`git ls-files in ${root} fehlgeschlagen: ${(r.stderr ?? '').trim()}`);
  }
  return r.stdout.split('\0').filter(Boolean);
}

/**
 * Befunde des Repositorys `root`; leer = in Ordnung. Ohne `konfig` gilt die
 * Konfiguration unter STANDARD_KONFIGURATION. Jede Ausnahme muss noch treffen;
 * eine überholte Ausnahme ist ein Befund.
 */
export function pruefeDemoNamen(root, { konfig, dateien } = {}) {
  const k = konfig ?? ladeKonfiguration(join(root, STANDARD_KONFIGURATION));
  const alle = dateien ?? versionierteDateien(root);
  const vendort = alle
    .filter((pfad) => posix.basename(pfad) === 'VENDOR.json')
    .map((pfad) => `${posix.dirname(pfad)}/`);
  const genutzt = new Set();
  const befunde = [];
  for (const pfad of alle) {
    if (!istDemoDatei(pfad, k) || vendort.some((wurzel) => pfad.startsWith(wurzel))) continue;
    let text;
    try {
      text = readFileSync(join(root, pfad), 'utf8');
    } catch {
      continue; // gelöscht, aber noch im Index: nichts zu prüfen
    }
    for (const { zeile, treffer } of findeNamen(text, k)) {
      const ausnahme = k.erlaubt.findIndex((e) => e.pfad === pfad && e.treffer === treffer);
      if (ausnahme >= 0) {
        genutzt.add(ausnahme);
        continue;
      }
      befunde.push(`${pfad}:${zeile}: „${treffer}“`);
    }
  }
  k.erlaubt.forEach((eintrag, index) => {
    if (!genutzt.has(index)) {
      befunde.push(`„erlaubt“ überholt (trifft nicht mehr): ${eintrag.pfad} „${eintrag.treffer}“`);
    }
  });
  return befunde;
}

/** Aufruf: node check-demo-namen.mjs [--root <pfad>] [--config <pfad>] */
export function leseArgumente(argv) {
  const werte = { root: null, config: null };
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i];
    const wert = argv[i + 1];
    if ((name === '--root' || name === '--config') && wert && !wert.startsWith('--')) {
      werte[name.slice(2)] = resolve(wert);
      i += 1;
    } else {
      throw new Error(
        `check-demo-namen: unbekanntes Argument „${name}“ (Aufruf: [--root <pfad>] [--config <pfad>])`,
      );
    }
  }
  return werte;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let root;
  let konfig;
  try {
    const argumente = leseArgumente(process.argv.slice(2));
    root = argumente.root ?? resolve(dirname(fileURLToPath(import.meta.url)), '..');
    konfig = ladeKonfiguration(argumente.config ?? join(root, STANDARD_KONFIGURATION));
  } catch (fehler) {
    process.stderr.write(`${fehler.message}\n`);
    process.exit(2);
  }
  const befunde = pruefeDemoNamen(root, { konfig });
  if (befunde.length > 0) {
    process.stderr.write(
      'check-demo-namen: realistische Namen in Seeds, Fixtures, Tests oder E2E:\n' +
        befunde.map((b) => `  - ${b}\n`).join('') +
        'Nur Platzhalter verwenden (Anna Muster, Max Mustermann, Erika Musterfrau, Beispiel GmbH);\n' +
        `Fehltreffer mit Grund unter „erlaubt“ in ${konfig.quelle} aufnehmen.\n`,
    );
    process.exit(1);
  }
  process.stdout.write('check-demo-namen: keine realistischen Namen in Demodaten gefunden.\n');
}
