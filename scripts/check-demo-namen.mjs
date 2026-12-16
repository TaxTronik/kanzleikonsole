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
// ersetzen keine Durchsicht. Fehltreffer kommen mit Grund in ERLAUBT.
//
// Nicht geprüft werden vendorte Kopien (Verzeichnisse mit VENDOR.json): Für
// sie gilt die Quelle und deren Regel.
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
const VORNAMEN_KLEIN = new Set([...VORNAMEN].map(umschrift));
const NACHNAMEN_KLEIN = new Set([...NACHNAMEN].map(umschrift));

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

/** Alle Treffer eines Textes: `{ zeile, treffer }` (Zeile ab 1). */
export function findeNamen(text) {
  const befunde = [];
  const zeilen = text.split(/\r?\n/);
  zeilen.forEach((zeile, index) => {
    const nummer = index + 1;
    for (const m of zeile.matchAll(MUSTER_VOLL)) {
      const vorname = m[1].split('-');
      if (vorname.every((teil) => VORNAMEN.has(teil)) && NACHNAMEN.has(m[2])) {
        befunde.push({ zeile: nummer, treffer: `${m[1]} ${m[2]}` });
      }
    }
    for (const m of zeile.matchAll(MUSTER_ANREDE)) {
      if (NACHNAMEN.has(m[3])) befunde.push({ zeile: nummer, treffer: `${m[1]} ${m[2]}${m[3]}` });
    }
    for (const m of zeile.matchAll(MUSTER_ZUSATZ)) {
      const partner = m[2].startsWith('& ') && !/^& (Partner|Co|Söhne|Sohn)/.test(m[2]);
      if (NACHNAMEN.has(m[1]) && (!partner || NACHNAMEN.has(m[2].slice(2)))) {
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

/**
 * Der Guard selbst und sein Test enthalten die verbotenen Muster als
 * Prüfgegenstand; sie sind keine Demodaten.
 */
export const EIGENE_DATEIEN = Object.freeze([
  'scripts/check-demo-namen.mjs',
  'scripts/tests/check-demo-namen.test.mjs',
]);

const TEXT_ENDUNG = /\.(?:[cm]?[jt]sx?|json|sql|md|txt|ya?ml|csv|html?|xml|sh|ps1|py|env)$/;

/** Seeds, Fixtures, Tests und E2E (Pfad relativ zum Repository, mit `/`). */
export function istDemoDatei(pfad) {
  if (!TEXT_ENDUNG.test(pfad) || EIGENE_DATEIEN.includes(pfad)) return false;
  const teile = pfad.split('/');
  const name = teile.at(-1);
  if (pfad.startsWith('apps/e2e/')) return true;
  if (pfad.startsWith('packages/db/seeds/')) return true;
  if (
    teile.some((teil) =>
      ['__tests__', 'fixtures', 'tcms-fixtures', 'testing', 'demo'].includes(teil),
    )
  ) {
    return true;
  }
  return /\.(?:test|spec)\.|fixture|sample|seed/i.test(name);
}

/**
 * Begründete Fehltreffer: `pfad` genau, `treffer` wörtlich. Jeder Eintrag muss
 * noch treffen; ein überholter Eintrag ist ein Befund.
 */
export const ERLAUBT = Object.freeze([]);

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

/** Befunde des Repositorys `root`; leer = in Ordnung. */
export function pruefeDemoNamen(root, { erlaubt = ERLAUBT, dateien } = {}) {
  const alle = dateien ?? versionierteDateien(root);
  const vendort = alle
    .filter((pfad) => posix.basename(pfad) === 'VENDOR.json')
    .map((pfad) => `${posix.dirname(pfad)}/`);
  const genutzt = new Set();
  const befunde = [];
  for (const pfad of alle) {
    if (!istDemoDatei(pfad) || vendort.some((wurzel) => pfad.startsWith(wurzel))) continue;
    let text;
    try {
      text = readFileSync(join(root, pfad), 'utf8');
    } catch {
      continue; // gelöscht, aber noch im Index: nichts zu prüfen
    }
    for (const { zeile, treffer } of findeNamen(text)) {
      const ausnahme = erlaubt.findIndex((e) => e.pfad === pfad && e.treffer === treffer);
      if (ausnahme >= 0) {
        genutzt.add(ausnahme);
        continue;
      }
      befunde.push(`${pfad}:${zeile}: „${treffer}“`);
    }
  }
  erlaubt.forEach((eintrag, index) => {
    if (!eintrag.grund?.trim())
      befunde.push(`ERLAUBT ohne Grund: ${eintrag.pfad} „${eintrag.treffer}“`);
    if (!genutzt.has(index)) {
      befunde.push(`ERLAUBT überholt (trifft nicht mehr): ${eintrag.pfad} „${eintrag.treffer}“`);
    }
  });
  return befunde;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const befunde = pruefeDemoNamen(root);
  if (befunde.length > 0) {
    process.stderr.write(
      'check-demo-namen: realistische Namen in Seeds, Fixtures, Tests oder E2E:\n' +
        befunde.map((b) => `  - ${b}\n`).join('') +
        'Nur Platzhalter verwenden (Anna Muster, Max Mustermann, Erika Musterfrau, Beispiel GmbH);\n' +
        'Fehltreffer mit Grund in ERLAUBT (scripts/check-demo-namen.mjs) aufnehmen.\n',
    );
    process.exit(1);
  }
  process.stdout.write('check-demo-namen: keine realistischen Namen in Demodaten gefunden.\n');
}
