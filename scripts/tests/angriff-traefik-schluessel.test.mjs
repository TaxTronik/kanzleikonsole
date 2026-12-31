// Traefik erzeugt über ACME ohne Vorgabe RSA-4096-Schlüssel. Jeder TLS-Handschlag kostet den Server
// damit mehrere Millisekunden Rechenzeit, den Absender fast nichts: Einer allein ließ alle anderen
// auf vier Kernen bis zu 15 Sekunden warten, auf acht bis zu 6,7; mit EC256 auf vier unter zwei.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

test('Das verwaltete Traefik holt sich Zertifikate mit EC-Schlüssel', () => {
  const { command } = yaml.load(
    readFileSync(join(ROOT, 'infra/compose/docker-compose.traefik.yml'), 'utf8'),
  ).services.traefik;
  const typ = command.find((zeile) => /acme\.keytype=/i.test(zeile))?.split('=')[1];
  assert.match(typ ?? 'RSA4096 (Vorgabe von Traefik)', /^EC(256|384)$/);
});
