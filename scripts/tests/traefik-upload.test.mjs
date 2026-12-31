// Uploads über das verwaltete Traefik (docker-compose.traefik.yml und die von
// scripts/ops/traefik.sh erzeugten Routen).
//
// Maschinell gelten hier:
// - Lesezeitlimit: Traefik bricht eine Anfrage ohne Vorgabe nach 60 s ab. Ein
//   Upload von 25 MB über eine langsame Leitung braucht länger.
// - Puffer: Das Buffering-Middleware legt jeden Upload vollständig in /tmp ab.
//   Ist der tmpfs voll, scheitern Uploads mit HTTP 500; ein Absender darf ihn nicht füllen.
//   Der tmpfs zählt zum Speicher des Containers.
// - Antworten laufen am Puffer vorbei: Eine Datei über der tmpfs-Größe käme sonst nie an.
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

/** `anwendung`: Compose-Datei des Stands, dessen Dienste die Routen bekommen. */
function gerenderteRouten(anwendung = '') {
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
    'set +u; . "$1/scripts/ops-lib.sh"; ENVFILE="$2"; TRAEFIK_DYNAMIC="$3"; APP="${4:-$APP}"; render_traefik_dynamic_config';
  const env = { PATH: process.env.PATH, HOME: process.env.HOME };
  const lauf = spawnSync('bash', ['-c', skript, 'bash', ROOT, envFile, ziel, anwendung], {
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
  assert.equal(wert.slice(praefix.length), '360s');
});

test('Kopfzeilen belegen je Anfrage höchstens 16 KiB, auch auf Port 80', () => {
  for (const eingang of ['web', 'websecure']) {
    const praefix = `--entrypoints.${eingang}.http.maxheaderbytes=`;
    const wert = service.command.find((arg) => arg.toLowerCase().startsWith(praefix));
    assert.equal(wert?.slice(praefix.length), '16384', eingang);
  }
});

test('Traefik hängt nur in den Netzen von Kanzlei und Portal', () => {
  assert.deepEqual(Object.keys(service.networks ?? { default: null }), ['proxy', 'portal-proxy']);
});

// Eine gemeinsame Zahl für alle Absender gibt es nicht: Uploads, die auf einen stehenden
// Virenscanner warteten, sperrten damit die Importe aller übrigen aus.
test('Upload-Puffer reicht für mehrere Absender, der Speicher für den Puffer', gerendert, () => {
  const { middlewares, routers } = gerenderteRouten();
  const { inFlightReq } = middlewares['taxtronik-upload-absender'];
  assert.deepEqual(inFlightReq, {
    amount: 2,
    sourceCriterion: { ipStrategy: { ipv6Subnet: 64 } },
  });
  const uploads = Object.values(routers).filter(({ middlewares: eigene = [] }) =>
    eigene.includes('taxtronik-upload'),
  );
  assert.equal(uploads.length, 2);
  for (const router of uploads) {
    assert.deepEqual(router.middlewares, ['taxtronik-upload-absender', 'taxtronik-upload']);
  }
  const koerper = middlewares['taxtronik-upload'].buffering.maxRequestBodyBytes;
  const jeAbsender = (uploads.length * inFlightReq.amount * koerper) / MIB;
  assert.ok(tmpfsMib() >= 4 * jeAbsender, `/tmp ${tmpfsMib()} MiB, je Absender ${jeAbsender} MiB`);
  assert.ok(
    inMib(service.mem_limit) >= tmpfsMib() + 512,
    'mem_limit lässt neben dem Puffer keinen Arbeitsspeicher',
  );
});

test('jede Route begrenzt, was ein Absender offen hält', gerendert, () => {
  const praefix = '--entrypoints.websecure.http.middlewares=';
  const fuerAlle = service.command.find((arg) => arg.startsWith(praefix));
  assert.equal(fuerAlle, `${praefix}taxtronik-takt@file,taxtronik-absender@file`);
  const { middlewares, routers } = gerenderteRouten();
  assert.deepEqual(middlewares['taxtronik-takt'].rateLimit, {
    ...{ average: 200, burst: 1000 },
    sourceCriterion: { ipStrategy: { ipv6Subnet: 64 } },
  });
  const jeAbsender = (name) => {
    const { inFlightReq } = middlewares[name];
    if (inFlightReq) {
      assert.deepEqual(inFlightReq.sourceCriterion, { ipStrategy: { ipv6Subnet: 64 } }, name);
    }
    return inFlightReq?.amount ?? Infinity;
  };
  // So viel Speicher belegt eine Anfrage, deren Antwort niemand abholt: Puffer zum Empfänger,
  // Puffer vom Webprozess und rund 250 KB in Traefik. Der Kernel nutzt die Puffer nicht ganz.
  const leitung = ['net.ipv4.tcp_wmem', 'net.ipv4.tcp_rmem'].map((name) =>
    Number(service.sysctls[name].split(' ')[2]),
  );
  let bedarf = 0;
  for (const { middlewares: eigene = [] } of Object.values(routers)) {
    // Diese Route weist jeden ab, bevor ein Webprozess antwortet oder Traefik puffert.
    if (eigene.some((name) => middlewares[name].ipAllowList)) continue;
    // Traefik zählt je Route.
    const anzahl = Math.min(...['taxtronik-absender', ...eigene].map(jeAbsender));
    const inhalt = Math.max(
      0,
      ...eigene.map((name) => middlewares[name].buffering?.memRequestBodyBytes ?? 0),
    );
    bedarf += anzahl * (leitung[0] + leitung[1] + 250 * 1024 + inhalt);
  }
  // Mehrere Absender zugleich; einer allein belegt nicht mehr als ein Drittel.
  const frei = (inMib(service.mem_limit) - tmpfsMib()) * MIB;
  assert.ok(3 * bedarf <= frei, `${bedarf / MIB} MiB je Absender`);
});

test(
  'Webprozesse bekommen nur vollständige Anfragen, Antworten laufen durch',
  gerendert,
  async () => {
    const { SERVER_ACTION_BODY_LIMIT_BYTES } = await import(LIMITS);
    const { middlewares, routers } = gerenderteRouten();
    const puffer = (name) =>
      (routers[name].middlewares ?? []).map((mw) => middlewares[mw].buffering).filter(Boolean);
    for (const [name, router] of Object.entries(routers)) {
      if (router.service === 'taxtronik-n8n') continue;
      if (name.endsWith('-skripte')) {
        // Ohne Puffer, also nur Anfragen, die keinen Inhalt haben dürfen.
        assert.match(router.rule, / && \(Method\(`GET`\) \|\| Method\(`HEAD`\)\)$/, name);
        assert.match(router.rule, / && PathPrefix\(`\/_next\/static\/`\) && /, name);
        assert.equal(router.middlewares, undefined, name);
        continue;
      }
      assert.equal(puffer(name).length, 1, `${name} reicht halbe Anfragen weiter`);
      assert.equal(puffer(name)[0].disableResponseBuffer, true, name);
    }
    for (const host of ['staff', 'portal']) {
      const upload = routers[`taxtronik-${host}-upload`];
      assert.ok(upload.rule.startsWith(`Host(\`${host}.example.de\`) && `), upload.rule);
      // Große oder unbekannte Länge; kleine Formulare und Server Actions zählen nicht mit.
      assert.match(upload.rule, /HeaderRegexp\(`Content-Length`, `\^\[0-9\]\{7,\}\$`\)/);
      assert.match(upload.rule, /!HeaderRegexp\(`Content-Length`, `\^\[0-9\]`\)/);
      const [gross] = puffer(`taxtronik-${host}-upload`);
      assert.equal(gross.maxRequestBodyBytes, SERVER_ACTION_BODY_LIMIT_BYTES);
      // Was der Upload-Router nicht nimmt, passt in den Speicher: Er greift ab 1.000.000 Byte.
      const [klein] = puffer(`taxtronik-${host}`);
      assert.equal(klein.maxRequestBodyBytes, klein.memRequestBodyBytes);
      assert.ok(klein.maxRequestBodyBytes >= 999_999);
      assert.ok(upload.priority > routers[`taxtronik-${host}`].priority);
      assert.ok(
        routers[`taxtronik-${host}-skripte`].priority > routers[`taxtronik-${host}`].priority,
      );
    }
  },
);

test('jede Adresse führt zu ihrem Webprozess, der Prüflink zur Kanzlei', gerendert, () => {
  const { routers, services } = gerenderteRouten();
  assert.equal(
    services['taxtronik-portal'].loadBalancer.servers[0].url,
    'http://portal:3000',
    'Portalprozess',
  );
  assert.equal(services['taxtronik-app'].loadBalancer.servers[0].url, 'http://app:3000');
  for (const [name, router] of Object.entries(routers)) {
    const host = /^Host\(`([a-z0-9]+)\.example\.de`\)/.exec(router.rule)?.[1];
    const soll =
      name === 'taxtronik-portal-prueflink'
        ? 'taxtronik-app'
        : { staff: 'taxtronik-app', portal: 'taxtronik-portal', n8n: 'taxtronik-n8n' }[host];
    assert.equal(router.service, soll, name);
  }
  const prueflink = routers['taxtronik-portal-prueflink'];
  assert.equal(
    prueflink.rule,
    'Host(`portal.example.de`) && PathPrefix(`/audit-verify/`) && (Method(`GET`) || Method(`HEAD`))',
  );
  const andere = Object.entries(routers).filter(([name]) => name !== 'taxtronik-portal-prueflink');
  assert.ok(andere.every(([, { priority = 0 }]) => priority < prueflink.priority));
});

test('ein Stand ohne Portaldienst bedient beide Adressen im Dienst app', gerendert, () => {
  const alt = join(mkdtempSync(join(tmpdir(), 'traefik-alt-')), 'app.yml');
  writeFileSync(alt, 'services:\n  app:\n    image: a\n');
  const { routers, services } = gerenderteRouten(alt);
  assert.deepEqual(Object.keys(services), ['taxtronik-app', 'taxtronik-n8n']);
  assert.ok(Object.values(routers).every((router) => services[router.service]));
  assert.equal(routers['taxtronik-portal'].service, 'taxtronik-app');
});
