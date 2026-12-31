// Das verwaltete Traefik mit den Routen der Operator-CLI (scripts/ops/traefik.sh): was ein
// Absender den übrigen nehmen kann. Das Programm kommt aus dem gepinnten Image und läuft hier
// ohne Container, nur die Ports prüft ein echter. Braucht Docker; in CI Pflicht.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { Agent, request } from 'node:https';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { connect as connectTls } from 'node:tls';
import { fileURLToPath, URL } from 'node:url';
import yaml from 'js-yaml';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { image, command, environment, ports } = yaml.load(
  readFileSync(join(ROOT, 'infra/compose/docker-compose.traefik.yml'), 'utf8'),
).services.traefik;
const HOSTS = { 'staff.example.de': 'app', 'portal.example.de': 'portal' };
// Lang, weil Traefik ohne Angabe die längere Regel vorzieht.
const N8N = `n8n.${'lange-'.repeat(8)}domain.${'lange-'.repeat(8)}domain.example.de`;

const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8' });
const available = process.platform === 'linux' && docker('version').status === 0;
const skip = available || process.env.CI === 'true' ? false : 'Docker fehlt (in CI Pflicht)';

let dir;
let port;
let port80;
let traefik;
const backends = {};
/** Was die Webprozesse zu sehen bekommen haben. */
const angekommen = [];

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port: free } = probe.address();
  probe.close();
  await once(probe, 'close');
  return free;
}

function geprueft(lauf) {
  assert.equal(lauf.status, 0, `${lauf.error ?? ''}${lauf.stderr}`);
  return lauf.stdout.trim();
}

/** Routen der Operator-CLI; geändert nur, was auf Container und Zertifikatsstelle zeigt. */
function routen() {
  writeFileSync(
    join(dir, 'test.env'),
    [
      'DEPLOYMENT_METHOD=traefik',
      'NEXTAUTH_URL=https://staff.example.de',
      'PORTAL_PUBLIC_URL=https://portal.example.de',
      `N8N_HOST=${N8N}`,
      'TRAEFIK_ACME_EMAIL=admin@example.de',
      '',
    ].join('\n'),
  );
  const skript =
    'set +u; . "$1/scripts/ops-lib.sh"; ENVFILE="$2"; TRAEFIK_DYNAMIC="$3"; render_traefik_dynamic_config';
  geprueft(
    spawnSync(
      'bash',
      ['-c', skript, 'bash', ROOT, join(dir, 'test.env'), join(dir, 'dynamic.yml')],
      { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } },
    ),
  );
  const config = yaml.load(readFileSync(join(dir, 'dynamic.yml'), 'utf8'));
  for (const router of Object.values(config.http.routers)) router.tls = {};
  for (const [dienst, backend] of Object.entries(backends)) {
    config.http.services[`taxtronik-${dienst}`].loadBalancer.servers = [
      { url: `http://127.0.0.1:${backend.address().port}` },
    ];
  }
  writeFileSync(join(dir, 'dynamic.yml'), yaml.dump(config));
}

/** `antwort` ist der Status; ohne `inhalt` bleibt eine POST-Anfrage nach den Kopfzeilen stehen. */
function sende(host, absender, headers, inhalt, path = '/', method = 'POST', agent = false) {
  const client = request({
    ...{ host: '127.0.0.1', port, path, method, servername: host, agent },
    ...{ localAddress: absender, rejectUnauthorized: false, headers: { Host: host, ...headers } },
  });
  const antwort = once(client, 'response').then(([response]) => response.resume().statusCode);
  antwort.catch(() => undefined);
  client.on('error', () => undefined);
  if (inhalt === undefined && method === 'POST') client.flushHeaders();
  else client.end(inhalt);
  return { antwort, schreibe: (text) => client.write(text), ende: () => client.destroy() };
}

before(async () => {
  if (skip) return;
  dir = mkdtempSync(join(tmpdir(), 'traefik-echt-'));
  const container = geprueft(docker('create', image));
  try {
    geprueft(docker('cp', `${container}:/usr/local/bin/traefik`, join(dir, 'traefik')));
  } finally {
    docker('rm', '-f', container);
  }
  for (const dienst of Object.values(HOSTS)) {
    // Node wiese große Kopfzeilen selbst ab; hier soll es Traefik sein.
    backends[dienst] = createHttpServer({ maxHeaderSize: 1024 * 1024 }, (incoming, response) => {
      angekommen.push(`${incoming.method} ${incoming.url}`);
      // Unter /langsam bleibt die Antwort stehen wie bei einem Empfänger, der nicht liest.
      if (incoming.url === '/langsam') response.write(dienst);
      else incoming.resume().on('end', () => response.end(dienst));
    }).listen(0, '127.0.0.1');
    await once(backends[dienst], 'listening');
  }
  routen();
  port = await freePort();
  port80 = await freePort();
  const uebernommen = command.filter((arg) => /^--entrypoints\.\w+\.(?!address)/.test(arg));
  traefik = spawn(
    join(dir, 'traefik'),
    [
      `--entrypoints.websecure.address=127.0.0.1:${port}`,
      `--entrypoints.web.address=127.0.0.1:${port80}`,
      ...uebernommen,
      `--providers.file.filename=${join(dir, 'dynamic.yml')}`,
      '--global.checknewversion=false',
      '--global.sendanonymoususage=false',
    ],
    { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...environment } },
  );
  let ausgabe = '';
  for (const strom of [traefik.stdout, traefik.stderr]) strom.on('data', (t) => (ausgabe += t));
  for (let versuch = 0; versuch < 200; versuch++) {
    assert.equal(traefik.exitCode, null, `Traefik beendet: ${ausgabe}`);
    const bereit = await sende('staff.example.de', '127.0.0.1', {}, 'a').antwort.catch(() => 0);
    if (bereit === 200) return;
    await pause(50);
  }
  assert.fail(`Traefik nicht bereit: ${ausgabe}`);
});

after(async () => {
  if (traefik && traefik.exitCode === null) {
    traefik.kill();
    await once(traefik, 'exit');
  }
  for (const backend of Object.values(backends)) backend.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const UPLOAD = { 'Content-Length': 1_000_000 };

for (const host of Object.keys(HOSTS)) {
  test(`${host}: ein Absender lädt höchstens zwei Dateien zugleich hoch`, { skip }, async () => {
    const offen = [];
    const oeffne = async (absender, headers) => {
      const upload = sende(host, absender, headers);
      offen.push(upload);
      return Promise.race([upload.antwort, pause(200, 'offen')]);
    };
    try {
      // X-Forwarded-For vom Client macht aus einem Absender keine zwei.
      for (const [index, soll] of ['offen', 'offen', 429, 429].entries()) {
        const gefaelscht = { 'X-Forwarded-For': `203.0.113.${index}` };
        assert.equal(await oeffne('127.0.0.2', { ...UPLOAD, ...gefaelscht }), soll);
      }
      assert.equal(await oeffne('127.0.0.2', { 'Transfer-Encoding': 'chunked' }), 429);
      // Kleine Formulare desselben Absenders und Uploads der übrigen gehen durch.
      assert.equal(await sende(host, '127.0.0.2', {}, 'a=1').antwort, 200);
      for (const absender of [3, 3, 4, 4, 5, 5, 6, 6].map((n) => `127.0.0.${n}`)) {
        assert.equal(await oeffne(absender, UPLOAD), 'offen');
      }
      const inhalt = Buffer.alloc(1_000_000);
      assert.equal(await sende(host, '127.0.0.7', UPLOAD, inhalt).antwort, 200);
    } finally {
      for (const upload of offen) upload.ende();
    }
  });
}

test(
  'ein Absender hält je Adresse höchstens 30 Anfragen offen, Skripte und /api/ zählen extra',
  { skip },
  async () => {
    const offen = [];
    try {
      for (let i = 0; i < 30; i++) {
        offen.push(sende('portal.example.de', '127.0.0.2', {}, 'a=1', '/langsam'));
      }
      const status = await Promise.all(offen.map(({ antwort }) => antwort));
      assert.deepEqual([...new Set(status)], [200]);
      assert.equal(await sende('portal.example.de', '127.0.0.2', {}, 'a=1').antwort, 429);
      // Pfade mit `..` führen nicht über die Skripte an der Grenze vorbei.
      for (const path of ['/_next/static/../../x', '/_next/static/%2e%2e/%2e%2e/x']) {
        assert.equal(
          await sende('portal.example.de', '127.0.0.2', {}, undefined, path, 'GET').antwort,
          429,
        );
      }
      const skript = sende(
        'portal.example.de',
        '127.0.0.2',
        {},
        undefined,
        '/_next/static/a.js',
        'GET',
      );
      assert.equal(await skript.antwort, 200);
      const abruf = sende('portal.example.de', '127.0.0.2', {}, undefined, '/api/live', 'GET');
      assert.equal(await abruf.antwort, 200, 'Downloads und Seiten zählen getrennt');
      assert.equal(await sende('portal.example.de', '127.0.0.3', {}, 'a=1').antwort, 200);
    } finally {
      for (const anfrage of offen) anfrage.ende();
    }
  },
);

// Wer auflegt, hat nichts mehr offen: Tausende abgebrochene Anfragen je Sekunde kamen an den
// Grenzen für offene Anfragen vorbei und ließen die übrigen bis zu 28 Sekunden warten.
test('begrenzt die Anfragen je Sekunde und je Verbindung', { skip }, async () => {
  const agent = new Agent({ keepAlive: true, maxSockets: 20 });
  try {
    const frage = () =>
      sende('portal.example.de', '127.0.0.8', {}, undefined, '/takt', 'GET', agent).antwort;
    const status = [];
    while (status.length < 5000 && !status.includes(429)) {
      status.push(...(await Promise.all(Array.from({ length: 20 }, frage))));
    }
    assert.ok(status.includes(429), 'kein 429');
    assert.ok(status.indexOf(429) >= 1000, `schon nach ${status.indexOf(429)} Anfragen`);
    assert.equal(await sende('portal.example.de', '127.0.0.9', {}, 'a=1').antwort, 200);
  } finally {
    agent.destroy();
  }
});

/** Schickt `text` über eine eigene Verbindung und liest, bis Traefik sie schließt. */
async function roh(verbindung, text) {
  verbindung.end(text);
  let antwort = '';
  for await (const stueck of verbindung) antwort += stueck.toString('latin1');
  return antwort;
}

test('beantwortet je Verbindung 30 Anfragen, auf Port 80 eine', { skip }, async () => {
  const frage = 'GET /viele HTTP/1.1\r\nHost: portal.example.de\r\n\r\n'.repeat(40);
  const antworten = (text) => text.match(/HTTP\/1\.1 \d{3} /g).length;
  const tls = connectTls({
    ...{ host: '127.0.0.1', port, localAddress: '127.0.0.10' },
    ...{ servername: 'portal.example.de', rejectUnauthorized: false },
  });
  await once(tls, 'secureConnect');
  assert.equal(antworten(await roh(tls, frage)), 30);
  assert.equal(antworten(await roh(connect(port80, '127.0.0.1'), frage)), 1);
});

// Über HTTP/2 hielt ein Absender so viele Anfragen und angefangene Rahmen offen, dass Traefik
// seinen Speicher füllte; Port 80 nahm es auch ohne TLS an.
test('spricht auf beiden Ports nur HTTP/1.1', { skip }, async () => {
  const vorspann = 'PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n\0\0\0\x04\0\0\0\0\0';
  const tls = connectTls({
    ...{ host: '127.0.0.1', port, ALPNProtocols: ['h2', 'http/1.1'] },
    ...{ servername: 'portal.example.de', rejectUnauthorized: false },
  });
  await once(tls, 'secureConnect');
  assert.equal(tls.alpnProtocol, 'http/1.1');
  assert.match(await roh(tls, vorspann), /^HTTP\/1\.1 /);
  assert.match(await roh(connect(port80, '127.0.0.1'), vorspann), /^HTTP\/1\.1 /);
});

// P-521 kostet den Server ein Vielfaches der übrigen Kurven, den Absender nichts.
test('rechnet den Handschlag nicht mit P-521', { skip }, async () => {
  const verbinde = (ecdhCurve) => {
    const tls = connectTls({
      ...{ host: '127.0.0.1', port, ecdhCurve },
      ...{ servername: 'portal.example.de', rejectUnauthorized: false },
    });
    return once(tls, 'secureConnect').finally(() => tls.destroy());
  };
  await assert.rejects(verbinde('P-521'));
  for (const kurve of ['X25519MLKEM768', 'X25519', 'P-256']) await verbinde(kurve);
});

test('eine halbe Anfrage erreicht den Webprozess nicht, eine ganze sofort', { skip }, async () => {
  const offen = [];
  try {
    const formen = {
      '/halb-klein': { 'Content-Length': 100 },
      '/halb-gross': UPLOAD,
      '/halb-ohne-laenge': { 'Transfer-Encoding': 'chunked' },
    };
    for (const [path, headers] of Object.entries(formen)) {
      const anfrage = sende('staff.example.de', '127.0.0.6', headers, undefined, path);
      anfrage.schreibe('Anfang');
      offen.push(anfrage);
    }
    await pause(300);
    assert.equal(await sende('staff.example.de', '127.0.0.6', {}, 'a=1', '/ganz').antwort, 200);
    assert.deepEqual(
      angekommen.filter((zeile) => /halb|ganz/.test(zeile)),
      ['POST /ganz'],
    );
  } finally {
    for (const anfrage of offen) anfrage.ende();
  }
});

test(
  'n8n bekommt seinen ersten Eigentümer nicht über die öffentliche Adresse',
  { skip },
  async () => {
    // Der Dienst dahinter fehlt hier: Was Traefik durchlässt, endet mit 502.
    const n8n = (path) => sende(N8N, '127.0.0.8', {}, '{}', path).antwort;
    for (const path of [
      '/rest/owner/setup',
      '/rest/owner/setup/',
      '/REST/Owner/Setup',
      '/rest/owner/%73etup',
      '//rest/owner/setup',
      '/rest/owner/setup?x=1',
    ]) {
      assert.equal(await n8n(path), 403, path);
    }
    for (const path of ['/rest/login', '/webhook/abc']) assert.equal(await n8n(path), 502, path);
  },
);

test('weist Kopfzeilen ab, die Node nicht annähme', { skip }, async () => {
  const kopf = { 'X-Lang': 'a'.repeat(24 * 1024) };
  assert.equal(await sende('staff.example.de', '127.0.0.7', kopf, 'a').antwort, 431);
});

test('veröffentlicht nur IPv4: Hinter dem Netz ohne IPv6 wären alle ein Absender', { skip }, () => {
  // Freie Host-Ports statt 80 und 443; die Adresse davor bleibt.
  const bindungen = ports.flatMap((eintrag) => ['-p', eintrag.replace(/\d+:(\d+)$/, ':$1')]);
  const container = geprueft(docker('run', '-d', '--rm', ...bindungen, image, '--ping=true'));
  try {
    const stand = geprueft(docker('inspect', '-f', '{{json .NetworkSettings.Ports}}', container));
    const adressen = Object.values(JSON.parse(stand)).flatMap((b) => b?.map((x) => x.HostIp) ?? []);
    assert.deepEqual(adressen, ['0.0.0.0', '0.0.0.0']);
  } finally {
    docker('rm', '-f', container);
  }
});
