// Jede Testdatei unter scripts/ läuft in einem CI-Job, und jedes Shell-Skript
// geht durch shellcheck.
//
// Die Aufrufe stehen einzeln in package.json und in den Workflows. Eine neue
// Datei, die dort fehlt, bliebe sonst unbemerkt liegen: Ihre Tests wären
// vorhanden, aber wirkungslos. Der Guard sammelt die Befehle aller
// Workflow-Schritte, löst `pnpm <skript>` über package.json auf und meldet jede
// Testdatei, die in keinem davon vorkommt.
//
// Der Test des Queue-Bestands wird ohne seine Redis-Adresse still ausgelassen.
// Der Guard verlangt deshalb, dass ein Schritt ihn mit gesetzter Adresse aufruft.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WORKFLOWS = join(ROOT, '.forgejo/workflows');
const json = (pfad) => JSON.parse(readFileSync(join(ROOT, pfad), 'utf8'));

function dateien(verzeichnis) {
  return readdirSync(join(ROOT, verzeichnis), { withFileTypes: true }).flatMap((eintrag) => {
    const pfad = `${verzeichnis}/${eintrag.name}`;
    if (eintrag.isDirectory()) return eintrag.name === 'node_modules' ? [] : dateien(pfad);
    return [pfad];
  });
}

const istTest = (pfad) => /(?:\.test\.(?:mjs|sh|ps1)|\/test_[^/]+\.py)$/.test(pfad);

/** Workflow-Schritte mit ihrem Befehl ohne Kommentarzeilen. */
function workflowSchritte() {
  return readdirSync(WORKFLOWS).flatMap((datei) => {
    const { jobs = {} } = yaml.load(readFileSync(join(WORKFLOWS, datei), 'utf8'));
    return Object.values(jobs)
      .flatMap((job) => job.steps ?? [])
      .map(({ run = '', env = {} }) => ({ env, befehl: run.replace(/^\s*#.*$/gm, '') }));
  });
}

/** package.json-Skripte: im Root nach Namen, in Paketen nach `<paket> <name>`. */
function paketSkripte() {
  const skripte = new Map(Object.entries(json('package.json').scripts));
  for (const ordner of ['apps', 'packages']) {
    for (const { name: verzeichnis } of readdirSync(join(ROOT, ordner), { withFileTypes: true })) {
      const { name, scripts = {} } = json(`${ordner}/${verzeichnis}/package.json`);
      for (const [skript, befehl] of Object.entries(scripts))
        skripte.set(`${name} ${skript}`, befehl);
    }
  }
  return skripte;
}

/** Alle Befehle, die ein CI-Lauf über die Workflows und `pnpm …` erreicht. */
function erreichteBefehle(start, skripte) {
  const befehle = [...start];
  const gesehen = new Set();
  for (const befehl of befehle) {
    for (const [, paket, name] of befehl.matchAll(
      /\bpnpm\s+(?:--filter[ =](\S+)\s+)?(?:run\s+)?([\w:.-]+)/g,
    )) {
      const schluessel = paket ? `${paket} ${name}` : name;
      if (gesehen.has(schluessel) || !skripte.has(schluessel)) continue;
      gesehen.add(schluessel);
      befehle.push(skripte.get(schluessel));
    }
  }
  return befehle;
}

/** Pfade und Muster (`scripts/tests/*.test.ps1`) aus den Befehlen. */
function wirdGenannt(befehle) {
  const worte = new Set(befehle.flatMap((befehl) => befehl.split(/[\s;"']+/)));
  const muster = [...worte]
    .filter((wort) => wort.includes('*') && /^[\w*./-]+$/.test(wort))
    .map((wort) => new RegExp(`^${wort.replaceAll('.', '\\.').replaceAll('*', '[^/]*')}$`));
  return (pfad) => worte.has(pfad) || muster.some((regel) => regel.test(pfad));
}

const schritte = workflowSchritte();
const befehle = erreichteBefehle(
  schritte.map(({ befehl }) => befehl),
  paketSkripte(),
);

test('jede Testdatei unter scripts/ hat einen Aufruf in der CI', () => {
  const tests = dateien('scripts').filter(istTest);
  assert.ok(tests.length > 30, `nur ${tests.length} Testdateien gefunden`);
  const genannt = wirdGenannt(befehle);
  assert.deepEqual(
    tests.filter((pfad) => !genannt(pfad)),
    [],
  );
});

test('jedes Shell-Skript außerhalb der Tests geht durch shellcheck', () => {
  const zeile = befehle.join('\n').match(/^\s*shellcheck (?!--version).*$/m)?.[0];
  assert.ok(zeile, 'shellcheck-Aufruf fehlt');
  const genannt = wirdGenannt([zeile]);
  const skripte = ['scripts', 'infra', 'packages/db/scripts']
    .flatMap(dateien)
    .filter((pfad) => pfad.endsWith('.sh') && !pfad.includes('/tests/'));
  assert.ok(skripte.length > 30);
  assert.deepEqual(
    skripte.filter((pfad) => !genannt(pfad)),
    [],
  );
  assert.ok(genannt('taxtronik'));
});

test('der Abgleich erkennt fehlende, kommentierte und verschachtelte Aufrufe', () => {
  const skripte = new Map([
    ['pruefe', 'node --test scripts/tests/a.test.mjs && pnpm run innen'],
    ['innen', 'bash scripts/tests/b.test.sh'],
    ['ungenutzt', 'node --test scripts/tests/c.test.mjs'],
    ['@x/db probe', 'node --test scripts/tests/d.test.mjs'],
  ]);
  const genannt = wirdGenannt(
    erreichteBefehle(
      ['set -e\npnpm pruefe\nfor t in scripts/tests/*.test.ps1; do', 'pnpm --filter @x/db probe'],
      skripte,
    ),
  );
  for (const pfad of ['a.test.mjs', 'b.test.sh', 'd.test.mjs', 'x.test.ps1']) {
    assert.ok(genannt(`scripts/tests/${pfad}`), pfad);
  }
  for (const pfad of ['c.test.mjs', 'tief/x.test.ps1', 'a.test.mjs.bak']) {
    assert.ok(!genannt(`scripts/tests/${pfad}`), pfad);
  }
});

for (const [paket, ordner, datei] of [
  ['worker', 'apps/worker', 'src/__tests__/queue-bestand.redis.test.ts'],
  ['web', 'apps/web', 'src/server/__tests__/redis-zugang.redis.test.ts'],
]) {
  test(`${datei} läuft in der CI gegen ein echtes Redis`, () => {
    const quelle = readFileSync(join(ROOT, ordner, datei), 'utf8');
    const variable = /const redisUrl = process\.env\['(\w+)'\]/.exec(quelle)?.[1];
    assert.ok(variable, 'Variable mit der Redis-Adresse nicht gefunden');
    const aufrufe = schritte.filter(({ befehl }) =>
      befehl.includes(`@taxtronik/${paket} exec vitest run ${datei}`),
    );
    assert.equal(aufrufe.length, 1);
    assert.match(aufrufe[0].env[variable] ?? '', /^redis:\/\/localhost:6379\/[1-9]\d*$/);
  });
}
