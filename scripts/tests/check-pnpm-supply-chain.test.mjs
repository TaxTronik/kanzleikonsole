// Ausnahmen der pnpm-Lieferkettenregeln (scripts/check-pnpm-supply-chain.sh).
//
// trustPolicyExclude und minimumReleaseAgeExclude nehmen einzelne Versionen von
// einer Prüfung aus. Steht eine Version nicht mehr im Lockfile, ist ihre
// Ausnahme überholt: Sie ließe dieselbe Version später ungeprüft zurück. Der
// Test ändert Kopien der Eingabedateien des Guards.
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
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GUARD = 'scripts/check-pnpm-supply-chain.sh';
const temp = mkdtempSync(join(tmpdir(), 'supply-chain-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const EINGABEN = [
  GUARD,
  'package.json',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  'packages/crypto/src/certificate-path.ts',
  'packages/crypto/src/crl-fetch.ts',
  'apps/web/src/server/auth/webauthn-attestation.ts',
  'apps/worker/src/jobs/fido-mds-verify.ts',
  ...['apps', 'packages'].flatMap((ordner) =>
    readdirSync(join(ROOT, ordner)).map((name) => `${ordner}/${name}/package.json`),
  ),
];
let laufnummer = 0;

/** Guard auf einer Kopie; `aendern` ersetzt Texte je Datei (alt muss vorkommen). */
function guard(aendern = {}) {
  const root = join(temp, `fall-${++laufnummer}`);
  for (const datei of EINGABEN) {
    mkdirSync(dirname(join(root, datei)), { recursive: true });
    copyFileSync(join(ROOT, datei), join(root, datei));
  }
  for (const [datei, paare] of Object.entries(aendern)) {
    let text = readFileSync(join(root, datei), 'utf8').replaceAll('\r\n', '\n');
    for (const [alt, neu] of paare) {
      assert.ok(text.includes(alt), `${datei}: ${alt}`);
      text = text.replaceAll(alt, neu);
    }
    writeFileSync(join(root, datei), text);
  }
  const lauf = spawnSync('sh', [GUARD], { cwd: root, encoding: 'utf8' });
  return { status: lauf.status, ausgabe: `${lauf.stdout}${lauf.stderr}` };
}

/** Dieselbe Ausnahme in Workspace-Datei und Soll-Liste ergänzen. */
const mitVertrauensausnahme = (eintrag) => ({
  'pnpm-workspace.yaml': [['  - tinyexec@1.2.2\n', `  - tinyexec@1.2.2\n  - ${eintrag}\n`]],
  [GUARD]: [['\ntinyexec@1.2.2\n', `\ntinyexec@1.2.2\n${eintrag}\n`]],
});

test('der Stand im Repository ist sauber', () => {
  const lauf = guard();
  assert.equal(lauf.status, 0, lauf.ausgabe);
});

test('eine Vertrauensausnahme ohne Eintrag im Lockfile wird gemeldet', () => {
  const lauf = guard(mitVertrauensausnahme('semver@6.3.1'));
  assert.equal(lauf.status, 1, lauf.ausgabe);
  assert.match(lauf.ausgabe, /semver@6\.3\.1/);
  assert.doesNotMatch(lauf.ausgabe, /trustPolicyExclude wurde geaendert/);
});

test('fällt die Version aus dem Lockfile, ist die vorhandene Ausnahme überholt', () => {
  const lauf = guard({ 'pnpm-lock.yaml': [['tinyexec@1.2.2', 'tinyexec@9.9.9']] });
  assert.equal(lauf.status, 1, lauf.ausgabe);
  assert.match(lauf.ausgabe, /tinyexec@1\.2\.2/);
});

test('in einer Union muss jede Version im Lockfile stehen', () => {
  const beide = guard(mitVertrauensausnahme('semver@6.3.2 || 7.8.6'));
  assert.equal(beide.status, 0, beide.ausgabe);
  for (const [union, fehlt, vorhanden] of [
    ['semver@6.3.1 || 7.8.6', /semver@6\.3\.1 steht nicht/, /semver@7\.8\.6 steht nicht/],
    ['semver@6.3.2||7.0.0', /semver@7\.0\.0 steht nicht/, /semver@6\.3\.2 steht nicht/],
  ]) {
    const eine = guard(mitVertrauensausnahme(union));
    assert.equal(eine.status, 1, eine.ausgabe);
    assert.match(eine.ausgabe, fehlt);
    assert.doesNotMatch(eine.ausgabe, vorhanden);
  }
});

test('Pakete mit Scope werden erkannt, Ausnahmen ohne Version abgewiesen', () => {
  const scope = guard(mitVertrauensausnahme("'@simplewebauthn/server@13.3.3'"));
  // Die Soll-Liste führt Einträge ohne Anführungszeichen; geprüft wird nur das Lockfile.
  assert.doesNotMatch(scope.ausgabe, /nicht im Lockfile/);
  for (const eintrag of ['semver', "'@simplewebauthn/server'"]) {
    const lauf = guard(mitVertrauensausnahme(eintrag));
    assert.equal(lauf.status, 1, lauf.ausgabe);
    assert.match(lauf.ausgabe, /ohne Version/);
  }
});

test('auch eine Quarantäne-Ausnahme muss im Lockfile stehen', () => {
  const lauf = guard({
    'pnpm-workspace.yaml': [
      ['minimumReleaseAgeExclude: []', 'minimumReleaseAgeExclude:\n  - semver@6.3.1'],
    ],
    [GUARD]: [
      [
        "min-age-exclude-expected\" <<'EOF'\n",
        "min-age-exclude-expected\" <<'EOF'\nsemver@6.3.1\n",
      ],
    ],
  });
  assert.equal(lauf.status, 1, lauf.ausgabe);
  assert.match(lauf.ausgabe, /minimumReleaseAgeExclude.*semver@6\.3\.1/);
});
