// Angriffe auf das verwaltete Traefik (scripts/ops/traefik.sh): was ein Fremder ohne
// Anmeldung den übrigen Besuchern nehmen kann, und ob Traefik seine Routen lesen darf.
// Braucht bash mit LF-Checkout, läuft also nur unter Linux/macOS.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const skip = process.platform === 'win32' ? 'braucht bash mit LF-Checkout' : false;
const dienst = yaml.load(
  readFileSync(join(ROOT, 'infra/compose/docker-compose.traefik.yml'), 'utf8'),
).services.traefik;

function gerendert() {
  const dir = mkdtempSync(join(tmpdir(), 'angriff-portal-traefik-'));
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
  const lauf = spawnSync('bash', ['-c', skript, 'bash', ROOT, envFile, ziel], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
  assert.equal(lauf.status, 0, lauf.stderr);
  return { http: yaml.load(readFileSync(ziel, 'utf8')).http, modus: statSync(ziel).mode & 0o777 };
}

test('Ein einzelner Absender kann nicht alle Upload-Plätze eines Hosts belegen', { skip }, () => {
  const { http } = gerendert();
  for (const name of ['taxtronik-staff-upload', 'taxtronik-portal-upload']) {
    const jeAbsender = http.routers[name].middlewares
      .map((middleware) => http.middlewares[middleware].inFlightReq)
      .filter((grenze) => grenze?.sourceCriterion?.ipStrategy);
    // nginx-Beispiel: limit_conn taxtronik_absender_upload 2 neben der Gesamtgrenze 6.
    assert.equal(jeAbsender.length, 1, `${name}: keine Grenze je Absender`);
    assert.ok(jeAbsender[0].amount < 6, `${name}: ${jeAbsender[0].amount} je Absender`);
  }
});

test('Traefik darf die Routendatei eines Betreibers ohne root lesen', { skip }, () => {
  // root im Container ohne DAC_OVERRIDE liest fremde Dateien nur über die Rechte für alle.
  const ohneAusnahme =
    dienst.cap_drop?.includes('ALL') && !dienst.cap_add?.includes('DAC_OVERRIDE') && !dienst.user;
  assert.ok(ohneAusnahme, 'Traefik läuft mit anderen Rechten; diese Prüfung anpassen');
  const { modus } = gerendert();
  assert.equal(modus & 0o004, 0o004, `Routendatei hat Modus ${modus.toString(8)}`);
});
