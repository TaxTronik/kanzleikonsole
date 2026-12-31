// Welcher Dienst mit welchen Rechten auf den Object Store zugreift.
//
// Bis Dezember 2026 teilten sich Webdienst, Worker, Bucket-Init und Betrieb
// einen Zugang mit Admin-Recht: Wer den Webprozess übernahm, konnte Sicherungen
// lesen und löschen und die Sperren neuer Dokumente abschalten (Befund SP-06).
// Maschinell gelten hier:
// - Nur der Zugang der Einrichtung trägt Admin; alle übrigen Rechte nennen ihren
//   Bucket.
// - Die Webdienste haben kein Recht am Bucket der Sicherungen, das Portal auch keins
//   an den internen Dateien der Kanzlei.
// - Kein Dienst außer SeaweedFS selbst erhält den Schlüssel eines anderen.
// Dass SeaweedFS die Rechte durchsetzt, belegt packages/storage/scripts/
// s3-zugaenge.ts am laufenden Speicher (CI-Job deploy-readiness).
// Fachkatalog: DOC-OBJECT-LOCK-001, BACKUP-DRILL-INTEGRITY-001
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const COMPOSE_DIR = join(ROOT, 'infra/compose');
const VORLAGE = join(ROOT, 'infra/scripts/seaweedfs-s3.template.json');
const ENTRYPOINT = join(ROOT, 'infra/scripts/seaweedfs-entrypoint.sh');

const SCHEMA = yaml.DEFAULT_SCHEMA.extend(
  ['scalar', 'sequence', 'mapping'].flatMap((kind) =>
    ['!override', '!reset'].map((tag) => new yaml.Type(tag, { kind, construct: (v) => v })),
  ),
);
const dienste = readdirSync(COMPOSE_DIR)
  .filter((name) => /^docker-compose.*\.yml$/.test(name))
  .flatMap((name) => {
    const datei = yaml.load(readFileSync(join(COMPOSE_DIR, name), 'utf8'), { schema: SCHEMA });
    return Object.entries(datei.services ?? {}).map(([dienst, service]) => ({ dienst, service }));
  });

/** environment als Objekt, gleich ob Liste oder Zuordnung. */
const umgebung = ({ environment = {} }) =>
  Array.isArray(environment)
    ? Object.fromEntries(
        environment.map((zeile) => {
          const [name, ...wert] = zeile.split('=');
          return [name, wert.length > 0 ? wert.join('=') : `\${${name}}`];
        }),
      )
    : environment;

const NAMEN = ['betrieb', 'init', 'portal', 'web', 'worker'];
const vorlage = JSON.parse(readFileSync(VORLAGE, 'utf8'));
const zugaenge = Object.fromEntries(vorlage.identities.map((i) => [i.name, i]));
const regeln = Object.fromEntries(
  vorlage.policies.map(({ name, content }) => [name, JSON.parse(content).Statement]),
);
/** Rechte eines Dienstes an einem Bucket, je Recht mit dem Schlüsselbereich dahinter; `!` verbietet. */
const rechteAn = (name, bucket) =>
  [
    ...zugaenge[name].actions
      .filter((recht) => recht.endsWith(`:${bucket}`))
      .map((recht) => recht.split(':')[0]),
    ...(zugaenge[name].policyNames ?? []).flatMap((regel) =>
      regeln[regel].flatMap(({ Effect, Action, Resource }) => {
        assert.match(Effect, /^(Allow|Deny)$/);
        const vor = Effect === 'Deny' ? '!' : '';
        return Resource.map((ziel) => ziel.replace('arn:aws:s3:::', ''))
          .filter((ziel) => ziel === bucket || ziel.startsWith(`${bucket}/`))
          .flatMap((ziel) =>
            Action.map((recht) => vor + recht.replace('s3:', '') + ziel.slice(bucket.length)),
          );
      }),
    ),
  ].sort();

const ABLAGE = ['List', 'Read', 'Write'];
const FRISTEN = ['GetObjectRetention', 'PutObjectRetention'];
const GESPERRT = [...ABLAGE, ...FRISTEN].sort();
const mit = (...rechte) => [...GESPERRT, ...rechte].sort();
const auf = (bereich, ...rechte) => rechte.map((recht) => `${recht}${bereich}`);
const LESEN = ['GetObject', 'GetObjectVersion'];
const LOESCHEN = ['DeleteObject', 'DeleteObjectVersion'];
const WEB = [...auf('/*', ...LESEN, 'PutObject'), 'ListBucket', 'ListBucketVersions'];

test('fünf Zugänge, nur die Einrichtung verwaltet Buckets', () => {
  assert.deepEqual(Object.keys(zugaenge).sort(), NAMEN);
  assert.deepEqual(zugaenge.init.actions, ['Admin']);
  assert.deepEqual(Object.keys(regeln).sort(), ['portal', 'web']);
  for (const name of ['betrieb', 'worker']) {
    for (const recht of zugaenge[name].actions) {
      assert.match(recht, /^[A-Za-z]+:(gobd|gwg|general|staff-private|eingang|backups)$/, name);
      assert.doesNotMatch(recht, /^Admin/, name);
    }
  }
  for (const name of ['portal', 'web']) {
    assert.deepEqual(zugaenge[name].policyNames, [name]);
    assert.deepEqual(zugaenge[name].actions, []);
    assert.doesNotMatch(JSON.stringify(regeln[name]), /s3:\*|NotAction|NotResource/);
  }
});

test('Rechte je Bucket', () => {
  const soll = {
    // Nichts in der Kanzlei löscht im Bucket für GoBD-Unterlagen.
    web: {
      gobd: [...WEB, ...auf('/*', ...FRISTEN)].sort(),
      gwg: [...WEB, ...auf('/*', ...FRISTEN, ...LOESCHEN, 'BypassGovernanceRetention')].sort(),
      general: [...WEB, ...auf('/*', ...LOESCHEN)].sort(),
      'staff-private': [...WEB, ...auf('/*', ...LOESCHEN)].sort(),
      eingang: [],
      backups: [],
    },
    // Einzelne Dateien im Bereich der Dokumente lesen, neue nur im Eingang ablegen. Dort
    // nichts, was SeaweedFS in keiner Liste nennt: Der Worker räumte es nie weg.
    portal: {
      gobd: auf('/tenants/*/gobd/*', ...LESEN),
      gwg: auf('/tenants/*/gwg/*', ...LESEN),
      general: auf('/tenants/*', ...LESEN),
      'staff-private': [],
      eingang: [
        '!CreateMultipartUpload/*',
        '!PutObject/*.versions/*',
        '!PutObject/*/.*',
        'PutObject/tenants/*',
      ],
      backups: [],
    },
    worker: {
      gobd: GESPERRT,
      gwg: mit('BypassGovernanceRetention'),
      general: ABLAGE,
      'staff-private': ABLAGE,
      eingang: ABLAGE,
      backups: ABLAGE,
    },
    betrieb: {
      gobd: mit('GetBucketObjectLockConfiguration'),
      gwg: mit('BypassGovernanceRetention', 'GetBucketObjectLockConfiguration'),
      general: ABLAGE,
      'staff-private': ABLAGE,
      eingang: ABLAGE,
      backups: ABLAGE,
    },
  };
  for (const [name, buckets] of Object.entries(soll)) {
    for (const [bucket, rechte] of Object.entries(buckets)) {
      assert.deepEqual(rechteAn(name, bucket), rechte, `${name} an ${bucket}`);
    }
  }
});

test('jeder Zugang hat eigene Zugangsdaten, und der Entrypoint setzt sie alle ein', () => {
  const daten = Object.fromEntries(
    Object.entries(zugaenge).map(([name, { credentials }]) => {
      assert.equal(credentials.length, 1, name);
      return [name, `${credentials[0].accessKey} ${credentials[0].secretKey}`];
    }),
  );
  assert.deepEqual(daten, {
    init: '__S3_ACCESS_KEY__-init __S3_SECRET_KEY_INIT__',
    web: '__S3_ACCESS_KEY__-web __S3_SECRET_KEY_WEB__',
    portal: '__S3_ACCESS_KEY__-portal __S3_SECRET_KEY_PORTAL__',
    worker: '__S3_ACCESS_KEY__-worker __S3_SECRET_KEY_WORKER__',
    betrieb: '__S3_ACCESS_KEY__ __S3_SECRET_KEY__',
  });
  const entrypoint = readFileSync(ENTRYPOINT, 'utf8');
  for (const [, name] of Object.values(daten)
    .join(' ')
    .matchAll(/__(S3_[A-Z_]+?)__/g)) {
    assert.ok(entrypoint.includes(`s|__${name}__|$${name}|g`), `${name} wird nicht eingesetzt`);
    assert.ok(entrypoint.includes(`\${${name}:?`), `${name} ist im Entrypoint nicht Pflicht`);
  }
});

// Ohne das tmpfs aus Compose (CI-Job e2e-paranoid) legt der Entrypoint das Verzeichnis
// selbst an. Unter umask 077 käme der Prozess mit UID 1000 nicht hinein.
test('der Entrypoint gibt das Verzeichnis frei, bevor er die Datei schreibt', () => {
  const zeilen = readFileSync(ENTRYPOINT, 'utf8').split('\n');
  const freigabe = zeilen.indexOf('chmod 0755 /run/seaweedfs');
  assert.ok(freigabe > zeilen.indexOf('mkdir -p /run/seaweedfs'));
  assert.ok(freigabe < zeilen.indexOf('umask 077'));
});

test('jeder Dienst erhält nur seinen eigenen Zugang', () => {
  const gefunden = {};
  for (const { dienst, service } of dienste) {
    for (const [variable, wert] of Object.entries(umgebung(service))) {
      const quelle = /\$\{(S3_(?:ACCESS|SECRET)_KEY[A-Z_]*)[^}]*\}(.*)/.exec(String(wert));
      if (quelle) (gefunden[dienst] ??= {})[variable] = `${quelle[1]}${quelle[2]}`;
    }
  }
  assert.deepEqual(gefunden, {
    seaweedfs: {
      S3_ACCESS_KEY: 'S3_ACCESS_KEY',
      S3_SECRET_KEY: 'S3_SECRET_KEY',
      S3_SECRET_KEY_WEB: 'S3_SECRET_KEY_WEB',
      S3_SECRET_KEY_PORTAL: 'S3_SECRET_KEY_PORTAL',
      S3_SECRET_KEY_WORKER: 'S3_SECRET_KEY_WORKER',
      S3_SECRET_KEY_INIT: 'S3_SECRET_KEY_INIT',
    },
    'seaweedfs-init': {
      AWS_ACCESS_KEY_ID: 'S3_ACCESS_KEY-init',
      AWS_SECRET_ACCESS_KEY: 'S3_SECRET_KEY_INIT',
    },
    app: { S3_ACCESS_KEY: 'S3_ACCESS_KEY-web', S3_SECRET_KEY: 'S3_SECRET_KEY_WEB' },
    portal: { S3_ACCESS_KEY: 'S3_ACCESS_KEY-portal', S3_SECRET_KEY: 'S3_SECRET_KEY_PORTAL' },
    worker: { S3_ACCESS_KEY: 'S3_ACCESS_KEY-worker', S3_SECRET_KEY: 'S3_SECRET_KEY_WORKER' },
    // Einmal-Container der Operator-CLI (ADR 0018): Zugang des Betriebs.
    werkzeug: { S3_ACCESS_KEY: 'S3_ACCESS_KEY', S3_SECRET_KEY: 'S3_SECRET_KEY' },
    'werkzeug-ausgang': { S3_ACCESS_KEY: 'S3_ACCESS_KEY', S3_SECRET_KEY: 'S3_SECRET_KEY' },
  });
  // env_file gäbe einem Dienst die ganze .env samt fremder Schlüssel.
  assert.deepEqual(
    dienste.filter(({ service }) => service.env_file).map(({ dienst }) => dienst),
    [],
  );
});

test('die Benutzerverwaltung auf dem S3-Port ist abgeschaltet', () => {
  // Das CI-Override nennt kein eigenes command; es gilt das der Basisdatei.
  const befehle = dienste
    .filter(({ dienst, service }) => dienst === 'seaweedfs' && service.command)
    .map(({ service }) => service.command);
  assert.equal(befehle.length, 1);
  assert.ok(befehle[0].includes('-s3.iam=false'));
});
