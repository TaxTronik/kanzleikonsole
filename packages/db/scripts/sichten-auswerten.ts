// =============================================================================
// pnpm --filter @taxtronik/db sichten:auswerten <ordner> [ausnahmen.json]
//
// Liest die Meldungen eines Laufs mit DB_SICHTEN=vergleich (docs/development/testkonzept.md)
// und beendet sich mit 1, wenn ein Unterschied weder gewollt noch als Wortlaut eingetragen
// ist oder die Ausnahmeliste einen Eintrag zu viel hat.
// =============================================================================

import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { auswerten, type Ausnahme, type Gruppe } from '../src/testing/sichten/auswertung';
import { standDesLaufs, type Meldung } from '../src/testing/sichten/lauf';
import { mandantentabellen } from '../src/testing/schutzziel';

const [ordner, ausnahmeliste] = process.argv.slice(2);
if (!ordner) {
  console.error('Aufruf: sichten:auswerten <ordner> [ausnahmen.json]');
  process.exit(2);
}

const stand = standDesLaufs(ordner);
const meldungen = globSync('*.jsonl', { cwd: ordner }).flatMap((datei) =>
  readFileSync(join(ordner, datei), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((zeile) => JSON.parse(zeile) as Meldung),
);
const ausnahmen = ausnahmeliste
  ? (JSON.parse(readFileSync(ausnahmeliste, 'utf8')) as Ausnahme[])
  : [];
const ergebnis = auswerten(meldungen, stand.tabellen, ausnahmen);

function zeigen(g: Gruppe): void {
  const verworfen = g.verworfen > 0 ? `, ${g.verworfen} danach zurückgerollt` : '';
  console.log(
    `\n${g.rot ? 'ROT' : 'ok '} ${g.urteil}: ${g.richtung}, ${g.akteursart}, ${g.anzahl}×${verworfen}` +
      `${g.codes.length > 0 ? ` (${g.codes.join('; ')})` : ''}`,
  );
  console.log(`    ${g.fingerabdruck}  ${(ergebnis.texte[g.fingerabdruck] ?? '').slice(0, 220)}`);
  for (const test of g.tests.slice(0, 5)) console.log(`    – ${test}`);
  if (g.tests.length > 5) console.log(`    – und ${g.tests.length - 5} weitere`);
}

console.log(
  `${ergebnis.suiten} Suiten, ${ergebnis.verglichen} Anweisungen verglichen, ` +
    `${ergebnis.unbestaendig} unbeständig, ${ergebnis.ohneKontext} ohne Kontext nicht verglichen.`,
);
console.log(`Verschieden: ${[...stand.tabellen, ...stand.funktionen].join(', ')}`);
if (stand.nichtUmgeschaltet.length > 0) {
  console.log(`Nicht umgeschaltet: ${stand.nichtUmgeschaltet.join(', ')}`);
}
ergebnis.gruppen.forEach(zeigen);

const mandant = new Set(mandantentabellen());
const nie = ergebnis.nieVerborgen;
console.log('\nNie mit verborgenen Zeilen gelaufen:');
console.log(`  Tabellen: ${nie.tabellen.filter((t) => mandant.has(t)).join(', ') || 'keine'}`);
for (const { tabelle, anzahl } of nie.anweisungen) {
  console.log(`  ${tabelle}: ${anzahl} Anweisungen`);
}
for (const a of ergebnis.ueberfluessigeAusnahmen) {
  console.log(`\nROT Ausnahme ohne Unterschied: ${a.fingerabdruck} ${a.suite ?? ''} (${a.grund})`);
}
const rot = ergebnis.gruppen.filter((g) => g.rot).length + ergebnis.ueberfluessigeAusnahmen.length;
console.log(`\n${rot === 0 ? 'Bestanden' : `${rot} Befunde`}.`);
process.exitCode = rot === 0 ? 0 : 1;
