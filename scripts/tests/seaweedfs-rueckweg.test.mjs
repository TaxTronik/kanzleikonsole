// DOC-OBJECT-LOCK-001: Weg zurück auf einen Stand, der den Bucket `staff-private` nicht kennt.
// Er löscht in `general` ohne Angabe der Fassung. Im versionierten Bucket verdeckt das die Datei
// nur; `general_versionierung Suspended` (scripts/ops/werkzeug.sh) sorgt dafür, dass sie weg ist.
// Image und Befehl sind die des Betriebs, der Speicher ist ein Wegwerfcontainer.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import yaml from 'js-yaml';
import { docker, skip, warte } from './redis-container.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { services } = yaml.load(
  readFileSync(join(ROOT, 'infra/compose/docker-compose.yml'), 'utf8'),
);
const SPEICHER = `kk-seaweedfs-rueckweg-${process.pid}`;
const ZUGANG = { AWS_ACCESS_KEY_ID: 'muster', AWS_SECRET_ACCESS_KEY: 'muster-geheim' };
const rechte = {
  identities: [
    {
      name: 'muster',
      credentials: [
        { accessKey: ZUGANG.AWS_ACCESS_KEY_ID, secretKey: ZUGANG.AWS_SECRET_ACCESS_KEY },
      ],
      actions: ['Admin', 'Read', 'Write', 'List'],
    },
  ],
};
const ENDPUNKT = 'http://127.0.0.1:8333';

/** Skript im Image von seaweedfs-init, neben dem Speicher. */
function imInit(skript, ...args) {
  const lauf = docker(
    ...['run', '--rm', '--network', `container:${SPEICHER}`],
    ...Object.entries({
      ...ZUGANG,
      AWS_DEFAULT_REGION: 'us-east-1',
      S3_ENDPOINT: ENDPUNKT,
    }).flatMap(([name, wert]) => ['-e', `${name}=${wert}`]),
    ...['--entrypoint', 'sh', services['seaweedfs-init'].image, '-c', skript, 'sh', ...args],
  );
  assert.equal(lauf.status, 0, lauf.stdout + lauf.stderr);
  return lauf.stdout;
}
const s3 = (befehl) => imInit(`aws --endpoint-url ${ENDPUNKT} s3api ${befehl}`);
const lege = (key) =>
  imInit(
    `echo Inhalt > /tmp/datei && aws --endpoint-url ${ENDPUNKT} s3api put-object --bucket general --key ${key} --body /tmp/datei`,
  );
/** Fassungen mit Inhalt; ein Löschvermerk zählt nicht. */
const fassungen = (key) =>
  JSON.parse(
    s3(`list-object-versions --bucket general --prefix ${key} --query 'Versions || \`[]\`'`),
  ).length;
/** So löscht ein Stand, der keine Fassungen kennt. */
const loesche = (key) => s3(`delete-object --bucket general --key ${key}`);

/** Führt den Befehl aus, den die CLI an seaweedfs-init gibt. */
function versionierung(stand) {
  const { stdout, stderr } = spawnSync(
    'bash',
    [
      '-c',
      `. scripts/ops/werkzeug.sh; compose() { printf '%s\\n' "$@"; }; general_versionierung ${stand}`,
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );
  const zeilen = stdout.trim().split('\n');
  const args = zeilen.slice(zeilen.indexOf('seaweedfs-init') + 1);
  assert.equal(args[0], '--endpoint-url', stdout + stderr);
  imInit('aws "$@"', '--endpoint-url', ENDPUNKT, ...args.slice(2));
}

before(() => {
  if (skip) return;
  const start = docker(
    ...['run', '-d', '--name', SPEICHER, '--network', 'none'],
    ...['-e', `RECHTE=${JSON.stringify(rechte)}`, '--entrypoint', 'sh'],
    ...[services.seaweedfs.image, '-c'],
    `printf '%s' "$RECHTE" > /tmp/s3.json; exec /entrypoint.sh "$@"`,
    'sh',
    ...services.seaweedfs.command.map((teil) =>
      teil.startsWith('-s3.config=') ? '-s3.config=/tmp/s3.json' : teil,
    ),
  );
  assert.equal(start.status, 0, start.stderr);
  const bereit = () => docker('exec', SPEICHER, ...services.seaweedfs.healthcheck.test.slice(1));
  for (let i = 0; i < 120 && bereit().status !== 0; i++) warte(0.5);
  assert.equal(bereit().status, 0, docker('logs', '--tail', '30', SPEICHER).stderr);
});
after(() => void docker('rm', '-f', '-v', SPEICHER));

test('Nach dem Rückweg löscht ein älterer Stand Dateien in general wirklich', { skip }, () => {
  imInit(
    `for i in $(seq 30); do aws --endpoint-url ${ENDPUNKT} s3api create-bucket --bucket general && exit; sleep 1; done; exit 1`,
  );
  for (const key of ['bestand', 'verdeckt']) lege(key);
  versionierung('Enabled'); // wie init-storage.sh
  // Der Grund: Ohne den Befehl bleibt der Inhalt liegen.
  loesche('verdeckt');
  assert.equal(fassungen('verdeckt'), 1);

  versionierung('Suspended');
  lege('zurueckgelegt');
  for (const key of ['bestand', 'zurueckgelegt']) {
    assert.equal(fassungen(key), 1);
    loesche(key);
    assert.equal(fassungen(key), 0, `${key} liegt noch im Speicher`);
  }
});
