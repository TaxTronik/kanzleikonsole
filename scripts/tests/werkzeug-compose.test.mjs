// Werkzeug-Container der Operator-CLI (ADR 0018, infra/compose/docker-compose.werkzeug.yml).
//
// Maschinell gelten hier:
// - Er läuft aus demselben Image wie der Worker, ohne Rechte, ohne Host-Ports
//   und ohne feste Mounts; nichts startet von selbst oder wird nachgeladen.
// - Er kennt nur die Zugänge, die die Werkzeuge brauchen. Alles Weitere reicht
//   der einzelne Aufruf durch (scripts/ops/werkzeug.sh).
// - Er hängt in den Netzen des Betriebs; den Weg nach außen hat nur der Dienst
//   für einen Restore auf ein fremdes Ziel.
// - Jedes Werkzeug, das die Operator-CLI aufruft, liegt im Image.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { ENTRY_POINTS } from '../../apps/worker/scripts/entry-points.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const lies = (pfad) => readFileSync(join(ROOT, pfad), 'utf8');
const TEXT = lies('infra/compose/docker-compose.werkzeug.yml');
const { services, networks } = yaml.load(TEXT);
const BASIS = yaml.load(lies('infra/compose/docker-compose.yml'));
const APP = yaml.load(lies('infra/compose/docker-compose.app.yml'));

test('läuft aus dem Worker-Image, ohne Rechte, Host-Ports und feste Mounts', () => {
  assert.deepEqual(Object.keys(services), ['werkzeug', 'werkzeug-ausgang']);
  for (const [name, dienst] of Object.entries(services)) {
    assert.equal(dienst.image, `\${TAXTRONIK_WERKZEUG_IMAGE:-${APP.services.worker.image}}`, name);
    assert.equal(dienst.pull_policy, 'never', name);
    assert.equal(dienst.restart, 'no', name);
    assert.equal(dienst.read_only, true, name);
    assert.deepEqual(dienst.cap_drop, ['ALL'], name);
    assert.deepEqual(dienst.security_opt, ['no-new-privileges:true'], name);
    for (const verboten of ['build', 'cap_add', 'ports', 'privileged', 'user', 'volumes']) {
      assert.equal(dienst[verboten], undefined, `${name}: ${verboten}`);
    }
  }
  // Ein Rollback führt die Datei aus dem Speicher aus: relative Pfade zeigten
  // dann in einen anderen Checkout.
  assert.doesNotMatch(TEXT.replace(/^\s*#.*$/gm, ''), /\.\.?\//);
});

test('kennt nur Datenbank, Sicherungszugang, ClamAV und Zeitstempelstelle', () => {
  for (const [name, dienst] of Object.entries(services)) {
    assert.deepEqual(
      Object.keys(dienst.environment).sort(),
      [
        'CLAMAV_HOST',
        'CLAMAV_PORT',
        'DATABASE_APP_URL',
        'DATABASE_URL',
        'HOME',
        'S3_ACCESS_KEY',
        'S3_BUCKET_BACKUPS',
        'S3_ENDPOINT',
        'S3_REGION',
        'S3_SECRET_KEY',
        'TIMESTAMP_AUTHORITY_URL',
        'TSA_TRUSTED_ROOTS_FILE',
      ],
      name,
    );
  }
});

test('verify-deploy bekommt alles, was die Prüfungen lesen', () => {
  const pruefung = ['src', 'scripts']
    .map((ordner) => lies(`packages/storage/${ordner}/deploy-readiness.ts`))
    .join('');
  const gelesen = [
    ...pruefung.matchAll(/process\.env\['([A-Z0-9_]+)'\]|schluessel: '([A-Z0-9_]+)'/g),
  ].map(([, direkt, schluessel]) => direkt ?? schluessel);
  assert.ok(gelesen.includes('S3_SECRET_KEY_WEB'), 'Muster passt nicht mehr');
  const [aufruf] = lies('scripts/ops/werkzeug.sh').match(/^werkzeug_verify_deploy\(\) \{[^}]+/m);
  for (const name of gelesen) {
    const bekannt = name in services.werkzeug.environment || aufruf.includes(`-e ${name}`);
    assert.ok(bekannt, `${name} fehlt im Werkzeug-Container`);
  }
});

test('hängt in den Netzen des Betriebs, nach außen nur der Dienst für fremde Ziele', () => {
  assert.deepEqual(Object.keys(services.werkzeug.networks), ['daten', 'intern-dienste']);
  assert.deepEqual(Object.keys(services['werkzeug-ausgang'].networks), ['daten', 'ausgang']);
  for (const netz of ['daten', 'intern-dienste']) {
    assert.deepEqual(networks[netz], { name: BASIS.networks[netz].name, external: true });
    assert.equal(BASIS.networks[netz].internal, true, netz);
  }
});

test('jedes aufgerufene Werkzeug liegt im Image', () => {
  const ops = readdirSync(join(ROOT, 'scripts/ops')).map((datei) => lies(`scripts/ops/${datei}`));
  const aufrufe = new Set(
    [...ops, lies('scripts/release/smoke-release-images.sh')].flatMap((text) =>
      [...text.matchAll(/dist\/(werkzeug\/[a-z0-9-]+)\.js/g)].map(([, name]) => name),
    ),
  );
  // Der Selbsttest ruft seine Werkzeuge über den Namen auf.
  for (const [, name] of lies('scripts/restore-selftest.sh').matchAll(/^werkzeug ([a-z-]+) /gm)) {
    aufrufe.add(`werkzeug/${name}`);
  }
  const gebaut = Object.keys(ENTRY_POINTS).filter((name) => name.startsWith('werkzeug/'));
  assert.deepEqual([...aufrufe].sort(), gebaut.sort());
});
