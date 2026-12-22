// Was der Worker aus seiner Umgebung liest, muss Compose ihm auch geben.
//
// Der Worker-Container erhält nur die Variablen aus dem environment-Block von
// docker-compose.app.yml. Liest der Code eine weitere, ist die Einstellung in
// Produktion wirkungslos, ohne dass etwas fehlschlägt. Der Test sammelt die im
// Worker-Quelltext gelesenen Namen (`process.env[…]` und `env.…` aus src/env.ts)
// und gleicht sie mit dem Block ab.
// Fachkatalog: AUDIT-ARCHIVE-001
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WORKER = join(ROOT, 'apps/worker/src');
const COMPOSE = join(ROOT, 'infra/compose/docker-compose.app.yml');
const ANBINDUNG = join(ROOT, 'infra/compose/docker-compose.fibu-anbindung.yml');
const BEISPIEL = join(ROOT, '.env.example');

// Bewusst nicht einstellbar, mit Grund.
const AUSNAHMEN = {
  EVIDENCE_REQUIRE_TSA:
    'erzwingt die externe TSA außerhalb von Produktion; mit NODE_ENV=production gilt sie immer',
};

function quelldateien(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : quelldateien(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

/** Name der Variable → erste lesende Datei. */
function geleseneVariablen() {
  const gelesen = new Map();
  for (const datei of quelldateien(WORKER)) {
    const text = readFileSync(datei, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    const direkt = text.matchAll(
      /process\.env(?:\.([A-Z][A-Z0-9_]*)|\[['"]([A-Z][A-Z0-9_]*)['"]\])/g,
    );
    const geprueft = text.matchAll(/(?<![.\w])env\.([A-Z][A-Z0-9_]+)/g);
    for (const treffer of [...direkt, ...geprueft]) {
      const name = treffer[1] ?? treffer[2];
      if (!gelesen.has(name)) gelesen.set(name, relative(ROOT, datei));
    }
  }
  return gelesen;
}

const umgebung = (datei) =>
  Object.keys(yaml.load(readFileSync(datei, 'utf8')).services.worker?.environment ?? {});

test('jede im Worker gelesene Variable kommt im Container an', () => {
  const gelesen = geleseneVariablen();
  // Beleg, dass beide Lesewege erkannt werden.
  for (const name of ['LOG_LEVEL', 'S3_BUCKET_GOBD', 'BACKUP_DRILL_TMP_DIR']) {
    assert.ok(gelesen.has(name), `${name} nicht erkannt`);
  }
  const vorhanden = new Set([...umgebung(COMPOSE), ...umgebung(ANBINDUNG)]);
  const fehlend = [...gelesen]
    .filter(([name]) => !vorhanden.has(name) && !Object.hasOwn(AUSNAHMEN, name))
    .map(([name, datei]) => `${name} (${datei})`);
  assert.deepEqual(fehlend, []);
  for (const name of Object.keys(AUSNAHMEN)) {
    assert.ok(gelesen.has(name) && !vorhanden.has(name), `${name}: Ausnahme überholt`);
  }
});

test('Einstellungen der Audit-Archivierung: aus der .env, dort beschrieben', () => {
  const { app, worker } = yaml.load(readFileSync(COMPOSE, 'utf8')).services;
  const env = worker.environment;
  // Die Archivseite der Konsole nennt das Mindestalter des Workers.
  assert.equal(app.environment.AUDIT_ARCHIVE_MIN_AGE_DAYS, env.AUDIT_ARCHIVE_MIN_AGE_DAYS);
  const beispiel = readFileSync(BEISPIEL, 'utf8');
  for (const name of ['AUDIT_ARCHIVE_BATCH', 'AUDIT_ARCHIVE_MIN_AGE_DAYS', 'AUDIT_ARCHIVE_MODE']) {
    // Leer heißt Vorgabe; die Werte stehen nur in packages/config/src/env-schema.ts.
    assert.equal(env[name], `\${${name}:-}`);
    assert.match(beispiel, new RegExp(`^# ${name}=`, 'm'), `${name} in .env.example`);
  }
});
