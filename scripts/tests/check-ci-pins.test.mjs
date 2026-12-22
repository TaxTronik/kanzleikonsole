// Pin-Guards für CI: Actions per Commit-SHA (check-ci-actions-pinned.sh) und
// Images per Digest (check-ci-images-pinned.sh).
//
// Beide Guards laufen vor der Installation und lesen die Workflows als Text.
// Eine Schreibweise, die ihr Muster nicht kennt, ist für sie unsichtbar, und
// sie melden trotzdem „OK“. Die Tests gleichen deshalb die gezählten Einträge
// der echten Workflows mit dem YAML-Parser ab und prüfen jede Schreibweise mit
// einer Gegenprobe.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WORKFLOWS = join(ROOT, '.forgejo/workflows');
const SHA = '11d5960a326750d5838078e36cf38b85af677262';
const DIGEST = `sha256:${'a'.repeat(64)}`;
const temp = mkdtempSync(join(tmpdir(), 'ci-pins-'));
after(() => rmSync(temp, { recursive: true, force: true }));
let laufnummer = 0;

/** Guard gegen einen Workflow-Text in einer Kopie der Verzeichnisstruktur. */
function guard(skript, workflow) {
  const root = join(temp, `fall-${++laufnummer}`);
  mkdirSync(join(root, 'scripts'), { recursive: true });
  mkdirSync(join(root, '.forgejo/workflows'), { recursive: true });
  for (const datei of [skript, 'workflow-werte.awk']) {
    copyFileSync(join(ROOT, 'scripts', datei), join(root, 'scripts', datei));
  }
  if (workflow !== undefined) writeFileSync(join(root, '.forgejo/workflows/ci.yml'), workflow);
  return spawnSync('sh', [join(root, 'scripts', skript).replaceAll('\\', '/')], {
    encoding: 'utf8',
    input: '',
  });
}

function guardImRepo(skript) {
  return spawnSync('sh', [`scripts/${skript}`], { cwd: ROOT, encoding: 'utf8', input: '' });
}

/** Alle Werte unter einem der Schlüssel, unabhängig von Schreibweise und Tiefe. */
function werte(knoten, schluessel) {
  if (Array.isArray(knoten)) return knoten.flatMap((wert) => werte(wert, schluessel));
  if (knoten === null || typeof knoten !== 'object') return [];
  return Object.entries(knoten).flatMap(([name, wert]) =>
    schluessel.includes(name) && typeof wert === 'string' ? [wert] : werte(wert, schluessel),
  );
}

const alleWorkflows = readdirSync(WORKFLOWS).map((datei) =>
  yaml.load(readFileSync(join(WORKFLOWS, datei), 'utf8')),
);

describe('check-ci-actions-pinned.sh', () => {
  const skript = 'check-ci-actions-pinned.sh';
  const schritt = (zeilen) => `jobs:\n  a:\n    steps:\n${zeilen}\n`;

  test('erfasst jede Action der echten Workflows', () => {
    const lauf = guardImRepo(skript);
    const actions = alleWorkflows
      .flatMap((workflow) => werte(workflow, ['uses']))
      .filter((wert) => !wert.startsWith('./'));
    assert.ok(actions.length > 50);
    assert.equal(lauf.status, 0, lauf.stderr);
    assert.match(lauf.stdout, new RegExp(`^OK: alle ${actions.length} CI-Actions `));
  });

  for (const [form, zeilen] of [
    ['eigene Zeile', '      - name: x\n        uses: fremd/action@REF'],
    ['Listenform', '      - uses: fremd/action@REF'],
    ['Listenform mit Kommentar', '      - uses: fremd/action@REF # v4'],
    ['Listenform mit Anführungszeichen', "      - uses: 'fremd/action@REF'"],
    ['Schlüssel in Anführungszeichen', '      - "uses": "fremd/action@REF"'],
    ['Leerraum vor dem Doppelpunkt', '      - uses : fremd/action@REF'],
    ['Flow-Form', '      - { name: x, uses: fremd/action@REF, with: { a: b } }'],
    ['Reusable-Workflow eines fremden Repos', '      - uses: fremd/repo/.github/w.yml@REF'],
  ]) {
    test(`${form}: Tag und Branch abgewiesen, Commit-SHA angenommen`, () => {
      for (const ref of ['v4', 'main', SHA.slice(0, 12)]) {
        const lauf = guard(skript, schritt(zeilen.replace('REF', ref)));
        assert.equal(lauf.status, 1, `${ref}: ${lauf.stdout}`);
        assert.match(lauf.stderr, /fremd\//);
      }
      const gepinnt = guard(skript, schritt(zeilen.replace('REF', SHA)));
      assert.equal(gepinnt.status, 0, gepinnt.stderr);
      assert.match(gepinnt.stdout, /^OK: alle 1 CI-Actions /);
    });
  }

  test('eine Action ohne jede Referenz ist nicht gepinnt', () => {
    assert.equal(guard(skript, schritt('      - uses: fremd/action')).status, 1);
  });

  test('Kommentare und lokale Workflows zählen nicht', () => {
    const lauf = guard(
      skript,
      schritt(
        `      # - uses: fremd/action@v4\n      - uses: ./.forgejo/x.yml\n      - uses: a/b@${SHA}`,
      ),
    );
    assert.equal(lauf.status, 0, lauf.stderr);
    assert.match(lauf.stdout, /^OK: alle 1 /);
  });

  test('ohne Workflow oder ohne Action keine Erfolgsmeldung', () => {
    assert.equal(guard(skript).status, 1);
    assert.equal(guard(skript, 'jobs: {}\n').status, 1);
  });
});

describe('check-ci-images-pinned.sh', () => {
  const skript = 'check-ci-images-pinned.sh';

  test('erfasst jedes Image der echten Workflows', () => {
    const lauf = guardImRepo(skript);
    const images = alleWorkflows.flatMap((workflow) => werte(workflow, ['image', 'container']));
    assert.ok(images.length >= 7);
    assert.equal(lauf.status, 0, lauf.stderr);
    assert.match(lauf.stdout, new RegExp(`^OK: alle ${images.length} CI-Service-Images `));
  });

  for (const [form, zeilen] of [
    ['Service', 'services:\n      db:\n        image: postgres:18REF'],
    ['Service mit Anführungszeichen', 'services:\n      db:\n        image: "postgres:18REF"'],
    ['Flow-Form', 'services: { db: { image: postgres:18REF, ports: [] } }'],
    ['Job-Container', 'container:\n      image: node:24REF'],
    ['Job-Container, Flow-Form', 'container: { image: node:24REF }'],
    ['Job-Container, Kurzform', 'container: node:24REF # Kurzform'],
  ]) {
    test(`${form}: Tag abgewiesen, Digest angenommen`, () => {
      const text = `jobs:\n  a:\n    ${zeilen}\n`;
      const offen = guard(skript, text.replace('REF', ''));
      assert.equal(offen.status, 1, offen.stdout);
      const gepinnt = guard(skript, text.replace('REF', `@${DIGEST}`));
      assert.equal(gepinnt.status, 0, gepinnt.stderr);
      assert.match(gepinnt.stdout, /^OK: alle 1 /);
    });
  }

  test('ein Digest im Kommentar zählt nicht', () => {
    const text = `jobs:\n  a:\n    container: node:24 # @${DIGEST}\n`;
    assert.equal(guard(skript, text).status, 1);
  });
});
