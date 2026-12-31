// nginx-Vorlage (infra/nginx/taxtronik.conf.example) mit echtem nginx und einem
// Echo-Backend je Webprozess. nginx vererbt proxy_set_header nur an location-Blöcke ohne eigene
// proxy_set_header; ein einziger zusätzlicher Header entfernt dort Host und alle
// X-Forwarded-Werte, und Angaben des Clients laufen durch. Geprüft wird deshalb
// jeder location-Block beider VHosts, auch gegen den richtigen Prozess. nginx und openssl sind in CI Pflicht.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, get } from 'node:http';
import { request } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { URL } from 'node:url';

const TEMPLATE = readFileSync(
  new URL('../../infra/nginx/taxtronik.conf.example', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n');
/** Vorlage mit dem auskommentierten n8n-VHost am Dateiende, wie ihn ein Betreiber einschaltet. */
const N8N_AB = TEMPLATE.indexOf('\n# server {\n') + 1;
const MIT_N8N = TEMPLATE.slice(0, N8N_AB) + TEMPLATE.slice(N8N_AB).replace(/^# ?/gm, '');
const IMMUTABLE = 'public, max-age=31536000, immutable';

/** Je VHost Beispielpfad und Prozess jedes location-Blocks; ein neuer Block ohne Eintrag lässt den Test scheitern. */
const VHOSTS = {
  'kanzlei.example.com': {
    '= /api/health': ['/api/health', 'kanzlei'],
    '~ ^/staff/login(?:/password)?$': ['/staff/login/password', 'kanzlei'],
    '^~ /api/n8n/': ['/api/n8n/callback', 'kanzlei'],
    '~ ^/api/staff/documents(?:/[^/]+/new-version)?/commit$': [
      '/api/staff/documents/commit',
      'kanzlei',
    ],
    '/api/': ['/api/health/client-ip', 'kanzlei'],
    '/': ['/staff/dashboard', 'kanzlei'],
  },
  'mandanten.example.com': {
    '= /api/health': ['/api/health', 'portal'],
    '~ ^/portal/login(?:/verify)?$': ['/portal/login/verify', 'portal'],
    '= /api/portal/documents/commit': ['/api/portal/documents/commit', 'portal'],
    '/api/': ['/api/health/client-ip', 'portal'],
    '^~ /audit-verify/': ['/audit-verify/abc', 'kanzlei'],
    '/': ['/portal/dashboard', 'portal'],
  },
};
const [KANZLEI] = Object.keys(VHOSTS);

const available =
  spawnSync('nginx', ['-v']).status === 0 && spawnSync('openssl', ['version']).status === 0;
const skip =
  available || process.env.CI === 'true' ? false : 'nginx oder openssl fehlt (in CI Pflicht)';

/** `server`-Blöcke in der Reihenfolge der Vorlage; auskommentierte zählen nicht. */
const servers = [...TEMPLATE.matchAll(/^server \{\n[\s\S]*?^\}$/gm)].map(([text]) => text);
const https = (host) => {
  const treffer = servers.filter(
    (text) => text.includes('listen 443 ') && text.includes(`server_name ${host};`),
  );
  assert.equal(treffer.length, 1, `ein HTTPS-VHost für ${host}`);
  return treffer[0];
};
const blocks = (text) => [...text.matchAll(/^ {4}location (.+) \{$/gm)].map((match) => match[1]);

let dir;
const backends = {};
let nginx;
let port;

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port: free } = probe.address();
  probe.close();
  await once(probe, 'close');
  return free;
}

/** Vorlage unverändert bis auf Ports, Zertifikate, OCSP und einen Merker je Block. */
function renderTemplate(httpPort, httpsPort, ports) {
  let index = 0;
  return MIT_N8N.replace(/^ {4}server 127\.0\.0\.1:3000;$/m, `server 127.0.0.1:${ports.kanzlei};`)
    .replace(/^ {4}server 127\.0\.0\.1:5678;$/m, `server 127.0.0.1:${ports.kanzlei};`)
    .replace(/^ {4}server 127\.0\.0\.1:3001;$/m, `server 127.0.0.1:${ports.portal};`)
    .replace(/^ {4}listen \[::\].*\n/gm, '')
    .replaceAll('listen 80;', `listen 127.0.0.1:${httpPort};`)
    .replaceAll('    listen 443 ssl http2;', `    listen 127.0.0.1:${httpsPort} ssl;`)
    .replace(/^( {4}ssl_certificate +).*$/gm, `$1${dir}/cert.pem;`)
    .replace(/^( {4}ssl_certificate_key +).*$/gm, `$1${dir}/key.pem;`)
    .replace(/^ {4}ssl_stapling.*\n/gm, '')
    .replace(
      /^ {4}location .+ \{$/gm,
      (line) => `${line}\n        add_header X-Test-Block ${index++} always;`,
    );
}

function call(path, headers = {}, servername = KANZLEI) {
  return new Promise((resolve, reject) => {
    const client = request(
      {
        host: '127.0.0.1',
        port,
        path,
        servername,
        rejectUnauthorized: false,
        agent: false,
        headers,
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => (body += chunk));
        response.on('end', () => resolve({ response, body }));
      },
    );
    client.on('error', reject);
    client.end();
  });
}

/** Rahmen um eine Datei der Vorlage: Ablage, Protokoll und PID-Datei im eigenen Ordner. */
function huelle(name) {
  const temp = ['client_body', 'proxy', 'fastcgi', 'uwsgi', 'scgi']
    .map((art) => `${art}_temp_path ${dir}/temp/${art};`)
    .join(' ');
  return (
    `pid ${dir}/${name}.pid; error_log stderr warn;\n` +
    `events {}\nhttp { access_log off; ${temp} include ${dir}/${name}.conf; }\n`
  );
}

before(async () => {
  if (skip) return;
  dir = mkdtempSync(join(tmpdir(), 'nginx-vorlage-'));
  mkdirSync(join(dir, 'temp'));
  const cert = spawnSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${KANZLEI}`],
      ...['-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')],
    ],
    { encoding: 'utf8' },
  );
  assert.equal(cert.status, 0, cert.stderr);
  for (const prozess of ['kanzlei', 'portal']) {
    backends[prozess] = createHttpServer((incoming, response) => {
      if (incoming.url.startsWith('/_next/static/')) response.setHeader('Cache-Control', IMMUTABLE);
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ prozess, headers: incoming.headers }));
    }).listen(0, '127.0.0.1');
    await once(backends[prozess], 'listening');
  }
  port = await freePort();
  writeFileSync(
    join(dir, 'vorlage.conf'),
    renderTemplate(await freePort(), port, {
      kanzlei: backends.kanzlei.address().port,
      portal: backends.portal.address().port,
    }),
  );
  writeFileSync(join(dir, 'nginx.conf'), `daemon off; master_process off; ${huelle('vorlage')}`);
  nginx = spawn('nginx', ['-p', dir, '-c', join(dir, 'nginx.conf')], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  nginx.stderr.on('data', (chunk) => (stderr += chunk));
  for (let attempt = 0; attempt < 100; attempt++) {
    assert.equal(nginx.exitCode, null, `nginx beendet: ${stderr}`);
    try {
      await call('/');
      return;
    } catch {
      await pause(50);
    }
  }
  assert.fail(`nginx nicht erreichbar: ${stderr}`);
});

after(async () => {
  if (nginx && nginx.exitCode === null) {
    nginx.kill();
    await once(nginx, 'exit');
  }
  for (const backend of Object.values(backends)) backend.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test('jeder location-Block hat einen Beispielpfad', () => {
  for (const [host, samples] of Object.entries(VHOSTS)) {
    assert.deepEqual(blocks(https(host)).sort(), Object.keys(samples).sort(), host);
  }
});

test('beide Adressen leiten von HTTP auf ihr eigenes HTTPS um', () => {
  for (const host of Object.keys(VHOSTS)) {
    const http = servers.filter(
      (text) => text.includes('listen 80;') && text.includes(`server_name ${host};`),
    );
    assert.equal(http.length, 1, host);
    assert.match(http[0], /return 301 https:\/\/\$server_name\$request_uri;/);
  }
});

test('Seiten und Formularaktionen dürfen länger warten als die App auf ihre Dienste', () => {
  const client = readFileSync(
    new URL('../../packages/risk-layer/src/client.ts', import.meta.url),
    'utf8',
  );
  const longest = Number(client.match(/LOS_TIMEOUT_MS = (\d+)_000/)?.[1]);
  assert.ok(longest >= 60);
  for (const host of Object.keys(VHOSTS)) {
    const vhost = https(host);
    const root = vhost.slice(vhost.indexOf('\n    location / {'));
    const limit = Number(root.match(/proxy_read_timeout (\d+)s;/)?.[1]);
    assert.ok(limit >= 2 * longest, `${host}: proxy_read_timeout ${limit}s`);
  }
});

const FAELLE = Object.entries(VHOSTS).flatMap(([host, samples]) =>
  Object.entries(samples).map(([block, [path, prozess]]) => ({ host, block, path, prozess })),
);
for (const { host, block, path, prozess } of FAELLE) {
  test(`${host} ${block}: Host und X-Forwarded-Werte kommen vom Proxy`, { skip }, async () => {
    // nginx wählt den VHost nach dem Host-Header; der Port gehört nicht zum Namen.
    const { response, body } = await call(
      path,
      {
        Host: `${host}:4711`,
        'X-Forwarded-For': '203.0.113.99',
        'X-Real-IP': '203.0.113.99',
        'X-Forwarded-Host': 'angreifer.example',
        'X-Forwarded-Proto': 'http',
      },
      host,
    );
    assert.equal(response.statusCode, 200);
    const vhost = https(host);
    const offset = TEMPLATE.slice(0, TEMPLATE.indexOf(vhost)).match(/^ {4}location /gm).length;
    assert.equal(
      response.headers['x-test-block'],
      String(offset + blocks(vhost).indexOf(block)),
      `${path} trifft einen anderen location-Block`,
    );
    const { prozess: bedient, headers: seen } = JSON.parse(body);
    assert.equal(bedient, prozess);
    assert.deepEqual(
      {
        host: seen.host,
        forwardedFor: seen['x-forwarded-for'],
        realIp: seen['x-real-ip'],
        forwardedHost: seen['x-forwarded-host'],
        forwardedProto: seen['x-forwarded-proto'],
      },
      {
        host,
        forwardedFor: '127.0.0.1',
        realIp: '127.0.0.1',
        forwardedHost: host,
        forwardedProto: 'https',
      },
    );
  });
}

/** Upload, dessen Inhalt nicht kommt; `status` erfüllt sich nur bei einer Ablehnung. */
function haengenderUpload(host, absender, kopf = { 'Content-Length': 1_000_000 }) {
  const client = request({
    ...{ host: '127.0.0.1', port, path: '/', method: 'POST', servername: host, agent: false },
    ...{ localAddress: absender, rejectUnauthorized: false, headers: { Host: host, ...kopf } },
  });
  client.on('error', () => undefined);
  client.flushHeaders();
  const status = once(client, 'response').then(([response]) => response.resume().statusCode);
  status.catch(() => undefined);
  return { status, ende: () => client.destroy() };
}

for (const host of Object.keys(VHOSTS)) {
  test(`${host}: ein Absender lädt höchstens zwei Dateien zugleich hoch`, { skip }, async () => {
    const offen = [];
    const oeffne = async (absender, kopf) => {
      const upload = haengenderUpload(host, absender, kopf);
      offen.push(upload);
      return Promise.race([upload.status, pause(150, 'offen')]);
    };
    try {
      for (const soll of ['offen', 'offen', 503, 503]) {
        assert.equal(await oeffne('127.0.0.2'), soll);
      }
      // Ohne Längenangabe zählt die Anfrage ebenso, Seiten und kleine Formulare nicht.
      assert.equal(await oeffne('127.0.0.2', { 'Transfer-Encoding': 'chunked' }), 503);
      assert.equal(await oeffne('127.0.0.2', { 'Content-Length': 999_999 }), 'offen');
      assert.equal((await call('/', { Host: host }, host)).response.statusCode, 200);
      for (const absender of [3, 3, 4, 4, 5, 5, 6, 6].map((n) => `127.0.0.${n}`)) {
        assert.equal(await oeffne(absender), 'offen');
      }
    } finally {
      for (const upload of offen) upload.ende();
    }
  });
}

test(
  'ein Absender hält je VHost höchstens 30 Anfragen offen, Skripte und /api/ zählen extra',
  { skip },
  async () => {
    const [, PORTAL] = Object.keys(VHOSTS);
    const offen = [];
    const hole = async (path, host = KANZLEI) =>
      (await call(path, { Host: host }, host)).response.statusCode;
    try {
      for (let i = 0; i < 30; i++) {
        offen.push(haengenderUpload(KANZLEI, '127.0.0.1', { 'Content-Length': 100 }));
      }
      await pause(300);
      assert.equal(await hole('/'), 503);
      assert.equal(await hole('/_next/static/../../staff/login'), 503, 'aufgelöster Pfad zählt');
      assert.equal(await hole('/_next/static/a.js'), 200);
      assert.equal(
        await hole('/api/health/client-ip'),
        200,
        'Downloads und Seiten zählen getrennt',
      );
      assert.equal(await hole('/', PORTAL), 200, 'je VHost');
    } finally {
      for (const anfrage of offen) anfrage.ende();
    }
  },
);

// Abgebrochene Anfragen sind nicht mehr offen; nur ihre Zahl je Sekunde begrenzt sie.
test('begrenzt je VHost die Anfragen je Sekunde', { skip }, async () => {
  for (const host of Object.keys(VHOSTS)) {
    const status = [];
    while (status.length < 5000 && !status.includes(503)) {
      const stoss = Array.from({ length: 20 }, () => call('/', { Host: host }, host));
      status.push(...(await Promise.all(stoss)).map(({ response }) => response.statusCode));
    }
    assert.ok(status.includes(503), `${host}: nie abgewiesen`);
    // Der Vorrat gilt je Absender; der zweite VHost beginnt mit dem Rest des ersten.
    if (host === KANZLEI) assert.ok(status.indexOf(503) >= 1000, `${status.indexOf(503)}`);
  }
  await pause(500);
});

test('ein fremder Host-Header erreicht keinen Prozess unter seinem Namen', { skip }, async () => {
  const { body } = await call('/staff/dashboard', { Host: 'angreifer.example' });
  assert.equal(JSON.parse(body).headers.host, KANZLEI);
});

// n8n macht den ersten Aufrufer seiner Einrichtung zum Eigentümer, ohne nach einem Zugang zu fragen.
test('n8n bekommt seinen Eigentümer nicht über die öffentliche Adresse', { skip }, async () => {
  assert.notEqual(N8N_AB, 0, 'auskommentierter n8n-VHost fehlt');
  const status = async (path) =>
    (await call(path, { Host: 'n8n.example.com' }, 'n8n.example.com')).response.statusCode;
  for (const path of [
    '/rest/owner/setup',
    '/rest/owner/setup/',
    '/REST/Owner/Setup',
    '/rest/owner/%73etup',
    '//rest//owner/setup',
    '/rest/owner/setup?x=1',
  ]) {
    assert.equal(await status(path), 403, path);
  }
  for (const path of ['/rest/login', '/webhook/abc']) assert.equal(await status(path), 200, path);
});

test('Cache-Control der App kommt genau einmal an', { skip }, async () => {
  const { response } = await call('/_next/static/chunks/app.js');
  const values = response.rawHeaders.filter(
    (_, index, all) => index % 2 === 1 && all[index - 1].toLowerCase() === 'cache-control',
  );
  assert.deepEqual(values, [IMMUTABLE]);
});

// Ein Betreiber legt die neue Vorlage über die alte und lädt neu. Hat eine Zone gleichen Namens und
// gleicher Größe einen anderen Schlüssel, lehnt der laufende nginx das ab: `nginx -t` und das
// Neuladen melden Erfolg, die alte Konfiguration gilt weiter, und das Portal bleibt unerreichbar.
test('lässt sich über die Vorlage von 0.3.0 neu laden', { skip }, async () => {
  const eigener = await freePort();
  const alt =
    'limit_req_zone $binary_remote_addr zone=taxtronik_health:1m rate=20r/s;\n' +
    'limit_req_zone $binary_remote_addr zone=taxtronik_login:1m rate=5r/s;\n' +
    'limit_req_zone $binary_remote_addr zone=taxtronik_api:10m rate=50r/s;\n' +
    'limit_conn_zone $binary_remote_addr zone=taxtronik_upload_per_ip:10m;\n' +
    'limit_conn_zone $server_name zone=taxtronik_upload_global:1m;\n' +
    `server { listen 127.0.0.1:${eigener}; location / { return 200 alt; } }\n`;
  writeFileSync(join(dir, 'neuladen.conf'), alt);
  writeFileSync(join(dir, 'neuladen-nginx.conf'), huelle('neuladen'));
  const lauf = spawn(
    'nginx',
    ['-p', dir, '-c', join(dir, 'neuladen-nginx.conf'), '-g', 'daemon off;'],
    {
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  let stderr = '';
  lauf.stderr.on('data', (chunk) => (stderr += chunk));
  const hole = () =>
    new Promise((resolve) => {
      get({ host: '127.0.0.1', port: eigener, agent: false }, (antwort) => {
        antwort.resume();
        resolve(antwort.statusCode);
      }).on('error', () => resolve(0));
    });
  const warte = async (soll) => {
    let ist;
    for (let i = 0; i < 100 && (ist = await hole()) !== soll; i++) await pause(50);
    assert.equal(ist, soll, stderr);
  };
  try {
    await warte(200);
    const neu = renderTemplate(eigener, await freePort(), {
      kanzlei: backends.kanzlei.address().port,
      portal: backends.portal.address().port,
    });
    writeFileSync(join(dir, 'neuladen.conf'), neu);
    lauf.kill('SIGHUP');
    await warte(301);
    assert.doesNotMatch(stderr, /\[emerg\]/);
  } finally {
    lauf.kill();
    await once(lauf, 'exit');
  }
});
