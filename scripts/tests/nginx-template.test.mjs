// nginx-Vorlage (infra/nginx/taxtronik.conf.example) mit echtem nginx und einem
// Echo-Backend. nginx vererbt proxy_set_header nur an location-Blöcke ohne eigene
// proxy_set_header; ein einziger zusätzlicher Header entfernt dort Host und alle
// X-Forwarded-Werte, und Angaben des Clients laufen durch. Geprüft wird deshalb
// jeder location-Block des Haupt-VHosts. nginx und openssl sind in CI Pflicht.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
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
const HOST = 'kanzlei.example.com';
const IMMUTABLE = 'public, max-age=31536000, immutable';

/** Beispielpfad je location-Block; ein neuer Block ohne Eintrag lässt den Test scheitern. */
const SAMPLES = {
  '= /api/health': '/api/health',
  '~ ^/staff/login(?:/password)?$': '/staff/login/password',
  '~ ^/api/auth/(staff|portal)/callback/': '/api/auth/staff/callback/credentials',
  '~ ^/portal/login(?:/verify)?$': '/portal/login/verify',
  '^~ /api/n8n/': '/api/n8n/callback',
  '~ ^/api/(staff/documents(?:/[^/]+/new-version)?|portal/documents)/commit$':
    '/api/staff/documents/commit',
  '/api/': '/api/health/client-ip',
  '/': '/staff/dashboard',
};

const available =
  spawnSync('nginx', ['-v']).status === 0 && spawnSync('openssl', ['version']).status === 0;
const skip =
  available || process.env.CI === 'true' ? false : 'nginx oder openssl fehlt (in CI Pflicht)';

const mainVhost = TEMPLATE.slice(TEMPLATE.indexOf('\nserver {\n    listen 443'));
const blocks = [...mainVhost.matchAll(/^ {4}location (.+) \{$/gm)].map((match) => match[1]);

let dir;
let backend;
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
function renderTemplate(httpPort, httpsPort, backendPort) {
  let index = 0;
  return TEMPLATE.replace('server 127.0.0.1:3000;', `server 127.0.0.1:${backendPort};`)
    .replace(/^ {4}listen \[::\].*\n/gm, '')
    .replace('listen 80;', `listen 127.0.0.1:${httpPort};`)
    .replace('listen 443 ssl http2;', `listen 127.0.0.1:${httpsPort} ssl;`)
    .replace(/^( {4}ssl_certificate +).*$/m, `$1${dir}/cert.pem;`)
    .replace(/^( {4}ssl_certificate_key +).*$/m, `$1${dir}/key.pem;`)
    .replace(/^ {4}ssl_stapling.*\n/gm, '')
    .replace(
      /^ {4}location .+ \{$/gm,
      (line) => `${line}\n        add_header X-Test-Block ${index++} always;`,
    );
}

function call(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const client = request(
      {
        host: '127.0.0.1',
        port,
        path,
        servername: HOST,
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

before(async () => {
  if (skip) return;
  dir = mkdtempSync(join(tmpdir(), 'nginx-vorlage-'));
  mkdirSync(join(dir, 'temp'));
  const cert = spawnSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${HOST}`],
      ...['-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')],
    ],
    { encoding: 'utf8' },
  );
  assert.equal(cert.status, 0, cert.stderr);
  backend = createHttpServer((incoming, response) => {
    if (incoming.url.startsWith('/_next/static/')) response.setHeader('Cache-Control', IMMUTABLE);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(incoming.headers));
  }).listen(0, '127.0.0.1');
  await once(backend, 'listening');
  port = await freePort();
  writeFileSync(
    join(dir, 'vorlage.conf'),
    renderTemplate(await freePort(), port, backend.address().port),
  );
  const temp = ['client_body', 'proxy', 'fastcgi', 'uwsgi', 'scgi']
    .map((name) => `${name}_temp_path ${dir}/temp/${name};`)
    .join(' ');
  writeFileSync(
    join(dir, 'nginx.conf'),
    `daemon off; master_process off; pid ${dir}/nginx.pid; error_log stderr warn;\n` +
      `events {}\nhttp { access_log off; ${temp} include ${dir}/vorlage.conf; }\n`,
  );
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
  backend?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test('jeder location-Block hat einen Beispielpfad', () => {
  assert.deepEqual([...blocks].sort(), Object.keys(SAMPLES).sort());
});

test('Seiten und Formularaktionen dürfen länger warten als die App auf ihre Dienste', () => {
  const client = readFileSync(
    new URL('../../packages/risk-layer/src/client.ts', import.meta.url),
    'utf8',
  );
  const longest = Number(client.match(/LOS_TIMEOUT_MS = (\d+)_000/)?.[1]);
  assert.ok(longest >= 60);
  const root = mainVhost.slice(mainVhost.indexOf('\n    location / {'));
  const limit = Number(root.match(/proxy_read_timeout (\d+)s;/)?.[1]);
  assert.ok(limit >= 2 * longest, `proxy_read_timeout ${limit}s`);
});

for (const [block, path] of Object.entries(SAMPLES)) {
  test(`location ${block}: Host und X-Forwarded-Werte kommen vom Proxy`, { skip }, async () => {
    const { response, body } = await call(path, {
      Host: 'angreifer.example',
      'X-Forwarded-For': '203.0.113.99',
      'X-Real-IP': '203.0.113.99',
      'X-Forwarded-Host': 'angreifer.example',
      'X-Forwarded-Proto': 'http',
    });
    assert.equal(response.statusCode, 200);
    const offset = TEMPLATE.slice(0, TEMPLATE.indexOf(mainVhost)).match(/^ {4}location /gm).length;
    assert.equal(
      response.headers['x-test-block'],
      String(offset + blocks.indexOf(block)),
      `${path} trifft einen anderen location-Block`,
    );
    const seen = JSON.parse(body);
    assert.deepEqual(
      {
        host: seen.host,
        forwardedFor: seen['x-forwarded-for'],
        realIp: seen['x-real-ip'],
        forwardedHost: seen['x-forwarded-host'],
        forwardedProto: seen['x-forwarded-proto'],
      },
      {
        host: HOST,
        forwardedFor: '127.0.0.1',
        realIp: '127.0.0.1',
        forwardedHost: HOST,
        forwardedProto: 'https',
      },
    );
  });
}

test('Cache-Control der App kommt genau einmal an', { skip }, async () => {
  const { response } = await call('/_next/static/chunks/app.js');
  const values = response.rawHeaders.filter(
    (_, index, all) => index % 2 === 1 && all[index - 1].toLowerCase() === 'cache-control',
  );
  assert.deepEqual(values, [IMMUTABLE]);
});
