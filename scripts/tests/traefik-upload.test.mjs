// Uploads über das verwaltete Traefik (docker-compose.traefik.yml und die von
// scripts/ops/traefik.sh erzeugten Routen).
//
// Maschinell gelten hier:
// - Lesezeitlimit: Traefik bricht eine Anfrage ohne Vorgabe nach 60 s ab. Ein
//   Upload von 25 MB über eine langsame Leitung braucht länger.
// - Puffer: Das Buffering-Middleware legt jeden Upload vollständig in /tmp ab.
//   Der tmpfs muss alle gleichzeitig zugelassenen Uploads aufnehmen, sonst
//   scheitern sie mit HTTP 500. Was darüber hinausgeht, weist Traefik mit 429 ab.
//   Der tmpfs zählt zum Speicher des Containers.
// - Downloads laufen nicht durch das Buffering: Es puffert auch Antworten, eine
//   Datei über der tmpfs-Größe käme nie an.
//
// Die Routen rendert die echte Funktion der Operator-CLI; das braucht bash und
// LF-Zeilenenden und läuft deshalb nur unter Linux/macOS (CI: Operator-CLI-Job).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TRAEFIK = join(ROOT, 'infra/compose/docker-compose.traefik.yml');
const LIMITS = join(ROOT, 'apps/web/src/lib/upload-limits.mjs');
const MIB = 1024 * 1024;

const service = yaml.load(readFileSync(TRAEFIK, 'utf8')).services.traefik;
const inMib = (value) => {
  const [, zahl, einheit] = /^(\d+)([mg])$/.exec(value) ?? [];
  assert.ok(zahl, `Größe nicht lesbar: ${value}`);
  return Number(zahl) * (einheit === 'g' ? 1024 : 1);
};
const tmpfsMib = () => {
  const eintrag = service.tmpfs.find((zeile) => zeile.startsWith('/tmp:'));
  return inMib(/size=([^,]+)/.exec(eintrag)?.[1]);
};

function gerenderteRouten() {
  const dir = mkdtempSync(join(tmpdir(), 'traefik-upload-'));
  const envFile = join(dir, 'test.env');
  const ziel = join(dir, 'dynamic.yml');
  writeFileSync(
    envFile,
    [
      'DEPLOYMENT_METHOD=traefik',
      'NEXTAUTH_URL=https://staff.example.de',
      'PORTAL_PUBLIC_URL=https://portal.example.de',
      'N8N_HOST=n8n.example.de',
      'TRAEFIK_ACME_EMAIL=admin@example.de',
      '',
    ].join('\n'),
  );
  const skript =
    'set +u; . "$1/scripts/ops-lib.sh"; ENVFILE="$2"; TRAEFIK_DYNAMIC="$3"; render_traefik_dynamic_config';
  const env = { PATH: process.env.PATH, HOME: process.env.HOME };
  const lauf = spawnSync('bash', ['-c', skript, 'bash', ROOT, envFile, ziel], {
    encoding: 'utf8',
    env,
  });
  assert.equal(lauf.status, 0, lauf.stderr);
  return yaml.load(readFileSync(ziel, 'utf8')).http;
}

const gerendert = { skip: process.platform === 'win32' ? 'braucht bash mit LF-Checkout' : false };

test('Lesezeitlimit reicht für große Uploads über langsame Leitungen', () => {
  const praefix = '--entrypoints.websecure.transport.respondingtimeouts.readtimeout=';
  const wert = service.command.find((arg) => arg.toLowerCase().startsWith(praefix));
  assert.ok(wert, 'readTimeout fehlt; Traefik bricht nach 60 s ab');
  assert.equal(wert.slice(praefix.length), '300s');
});

test('Traefik hängt nur im Proxy-Netz', () => {
  assert.deepEqual(Object.keys(service.networks ?? { default: null }), ['proxy']);
});

test('Upload-Puffer fasst alle zugelassenen Uploads, der Speicher den Puffer', gerendert, () => {
  const { middlewares, routers } = gerenderteRouten();
  const koerper = middlewares['taxtronik-app-body-limit'].buffering.maxRequestBodyBytes;
  let summe = 0;
  for (const [name, router] of Object.entries(routers)) {
    if (!(router.middlewares ?? []).includes('taxtronik-app-body-limit')) continue;
    const grenze = (router.middlewares ?? [])
      .map((mw) => middlewares[mw].inFlightReq)
      .find(Boolean);
    assert.ok(grenze, `${name} puffert ohne Grenze für gleichzeitige Uploads`);
    // Traefik führt den Zähler je Router.
    summe += grenze.amount;
  }
  assert.ok(summe >= 2, 'Staff und Portal brauchen je einen Upload-Router');
  const bedarf = (summe * koerper) / MIB;
  assert.ok(tmpfsMib() >= bedarf, `/tmp ${tmpfsMib()} MiB < ${summe} Uploads = ${bedarf} MiB`);
  assert.ok(
    inMib(service.mem_limit) >= tmpfsMib() + 128,
    'mem_limit lässt neben dem Puffer keinen Arbeitsspeicher',
  );
});

test('Zähler für gleichzeitige Uploads hängt nicht an einem Wert des Clients', gerendert, () => {
  const { middlewares, routers } = gerenderteRouten();
  for (const name of ['taxtronik-staff-upload', 'taxtronik-portal-upload']) {
    const kette = routers[name].middlewares.map((mw) => middlewares[mw]);
    const kopf = kette[1].inFlightReq.sourceCriterion.requestHeaderName;
    // Die vorangehende Middleware überschreibt den Header mit einem festen Wert.
    assert.equal(typeof kette[0].headers.customRequestHeaders[kopf], 'string', name);
    assert.ok(kette[0].headers.customRequestHeaders[kopf].length > 0, name);
  }
});

test('nur Uploads laufen durch das Buffering, Downloads nicht', gerendert, async () => {
  const { SERVER_ACTION_BODY_LIMIT_BYTES } = await import(LIMITS);
  const { middlewares, routers } = gerenderteRouten();
  assert.equal(
    middlewares['taxtronik-app-body-limit'].buffering.maxRequestBodyBytes,
    SERVER_ACTION_BODY_LIMIT_BYTES,
  );
  for (const host of ['staff', 'portal']) {
    const upload = routers[`taxtronik-${host}-upload`];
    assert.ok(upload.rule.startsWith(`Host(\`${host}.example.de\`) && `), upload.rule);
    // Große oder unbekannte Länge; kleine Formulare und Server Actions zählen nicht mit.
    assert.match(upload.rule, /HeaderRegexp\(`Content-Length`, `\^\[0-9\]\{7,\}\$`\)/);
    assert.match(upload.rule, /!HeaderRegexp\(`Content-Length`, `\^\[0-9\]`\)/);
    assert.equal(routers[`taxtronik-${host}`].middlewares, undefined, `${host} ohne Buffering`);
    // Die Anmelderouten behalten Vorrang vor dem Upload-Router.
    for (const login of ['taxtronik-staff-password-login', 'taxtronik-staff-login-action']) {
      assert.ok(routers[login].priority > upload.priority, login);
    }
  }
});
