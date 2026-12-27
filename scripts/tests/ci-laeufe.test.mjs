// Workflows mit festen Host-Ports laufen nacheinander.
//
// Der Runner startet Service-Container im Host-Netz. Derselbe Job zweier Läufe
// belegt denselben Port; der spätere scheitert vor dem ersten Schritt, und im
// Protokoll steht nur „is not healthy“. Alle Workflows mit `services:` und alle,
// die ci.yml oder release.yml aufrufen, teilen sich deshalb eine Gruppe ohne
// github.ref. Mit `cancel-in-progress: false` und gesetzter Gruppe reiht Forgejo
// weitere Läufe ein; ohne den Schlüssel oder mit `true` bricht er die anderen ab.
// Bricht jemand einen Lauf von Hand ab, bleiben die fibu-Container stehen; der
// nächste Lauf muss sie entfernen.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WORKFLOWS = join(ROOT, '.forgejo/workflows');
const GRUPPE = 'ci-dienste';

const lies = (datei) => yaml.load(readFileSync(join(WORKFLOWS, datei), 'utf8'));
const jobs = (workflow) => Object.entries(workflow.jobs ?? {});
const belegtPorts = (workflow) =>
  jobs(workflow).some(([, job]) => job.services || /\/(ci|release)\.yml(@|$)/.test(job.uses));

/**
 * Kann der Gruppenname `ci-dienste` ergeben? Forgejo unterscheidet Groß- und
 * Kleinschreibung nicht, und ein Ausdruck kann jeden Wert haben.
 */
function trifftGruppe(concurrency) {
  const name = String(concurrency?.group ?? concurrency ?? '');
  const muster = name.split(/\$\{\{.*?\}\}/).map((teil) => teil.replace(/\W/g, '\\$&'));
  return new RegExp(`^${muster.join('.*')}$`, 'i').test(GRUPPE);
}

function fehler(datei, workflow) {
  const meldungen = jobs(workflow)
    .filter(([, job]) => job.concurrency !== undefined)
    .map(([name]) => `${datei}: Forgejo ignoriert concurrency am Job ${name}`);
  const { group, 'cancel-in-progress': abbruch } = workflow.concurrency ?? {};
  if (
    (belegtPorts(workflow) || trifftGruppe(workflow.concurrency)) &&
    (group !== GRUPPE || abbruch !== false)
  ) {
    meldungen.push(`${datei}: braucht group: ${GRUPPE} mit cancel-in-progress: false`);
  }
  return meldungen;
}

test('Workflows mit festen Host-Ports laufen nacheinander', () => {
  const dateien = readdirSync(WORKFLOWS);
  assert.deepEqual(
    dateien.filter((datei) => belegtPorts(lies(datei))),
    ['ci.yml', 'release.yml'],
  );
  assert.deepEqual(
    dateien.flatMap((datei) => fehler(datei, lies(datei))),
    [],
  );
});

test('meldet jede Einstellung, mit der zwei Läufe gleichzeitig liefen oder sich abbrächen', () => {
  for (const concurrency of [
    undefined,
    GRUPPE,
    { group: GRUPPE },
    { group: GRUPPE, 'cancel-in-progress': true },
    { group: 'quality-${{ github.ref }}', 'cancel-in-progress': false },
    { 'cancel-in-progress': false },
  ]) {
    for (const datei of ['ci.yml', 'release.yml']) {
      assert.deepEqual(fehler(datei, { ...lies(datei), concurrency }), [
        `${datei}: braucht group: ${GRUPPE} mit cancel-in-progress: false`,
      ]);
    }
  }
});

test('meldet einen anderen Workflow, der die Gruppe abbrechen könnte', () => {
  const jobsOhnePorts = { bauen: {} };
  for (const concurrency of [
    GRUPPE,
    { group: GRUPPE, 'cancel-in-progress': true },
    { group: 'CI-Dienste', 'cancel-in-progress': true },
    { group: '${{ vars.GRUPPE }}', 'cancel-in-progress': true },
    { group: 'ci-${{ inputs.name }}', 'cancel-in-progress': true },
  ]) {
    assert.deepEqual(fehler('neu.yml', { concurrency, jobs: jobsOhnePorts }), [
      `neu.yml: braucht group: ${GRUPPE} mit cancel-in-progress: false`,
    ]);
  }
  for (const concurrency of [undefined, 'bau', { group: 'bau-${{ github.ref }}' }]) {
    assert.deepEqual(fehler('neu.yml', { concurrency, jobs: jobsOhnePorts }), []);
  }
});

test('meldet Aufrufe von ci.yml und release.yml ohne die Gruppe und concurrency am Job', () => {
  for (const uses of [
    './.forgejo/workflows/ci.yml',
    './.forgejo/workflows/release.yml',
    'https://forge.example/a/b/.forgejo/workflows/ci.yml@main',
  ]) {
    assert.equal(fehler('neu.yml', { jobs: { aufruf: { uses } } }).length, 1, uses);
  }
  assert.deepEqual(fehler('neu.yml', { jobs: { bauen: { concurrency: GRUPPE } } }), [
    'neu.yml: Forgejo ignoriert concurrency am Job bauen',
  ]);
});

test('der fibu-Dienst entfernt vor dem Start Reste eines abgebrochenen Laufs', () => {
  // Nur ein fester Name trifft die Reste des vorigen Laufs.
  const schritt = lies('ci.yml').jobs['fibu-vertrag'].steps.find(
    ({ env }) => env?.FIBU_VERTRAG_PRAEFIX,
  );
  assert.equal(schritt.env.FIBU_VERTRAG_PRAEFIX, 'fibu-vertrag-ci');

  const tmp = mkdtempSync(join(tmpdir(), 'ci-laeufe-'));
  try {
    const [bin, quelle, protokoll] = ['bin', 'fibu', 'docker.log'].map((name) => join(tmp, name));
    mkdirSync(bin);
    writeFileSync(join(bin, 'docker'), '#!/bin/sh\necho "$*" >> "$PROTOKOLL"\n', { mode: 0o755 });
    const git = (...args) =>
      execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.test', ...args], {
        encoding: 'utf8',
      }).trim();
    git('init', '-q', quelle);
    writeFileSync(join(quelle, 'Dockerfile'), 'ARG POSTGRES_IMAGE=postgres:18-alpine@sha256:0\n');
    git('-C', quelle, 'add', '.');
    git('-C', quelle, 'commit', '-qm', 'x');
    const commit = git('-C', quelle, 'rev-parse', 'HEAD');
    const aufruf = 'source "$1"; fibu_vorbereiten "$2" "$3" rest';
    const lib = join(ROOT, 'scripts/fibu/dienst-lib.sh');
    const PATH = `${bin}${delimiter}${process.env.PATH}`;
    execFileSync('bash', ['-euo', 'pipefail', '-c', aufruf, '-', lib, quelle, commit], {
      env: { ...process.env, PATH, PROTOKOLL: protokoll },
    });
    const befehle = readFileSync(protokoll, 'utf8');
    for (const erwartet of [
      /^rm -f(?=.* rest-api\b)(?=.* rest-worker\b)(?=.* rest-db\b)(?=.* rest-migrate\b)/m,
      /^volume rm rest-geheim$/m,
      /^network rm rest-netz$/m,
    ]) {
      assert.match(befehle, erwartet);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
