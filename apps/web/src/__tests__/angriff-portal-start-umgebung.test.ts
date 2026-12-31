// Fachkatalog: ACCESS-TENANT-RLS-001
// ADR 0027: Das Umgebungsprofil `portal` bricht den Start ab, wenn Zugänge der Kanzlei
// gesetzt sind. Die Prüfung läuft erst beim Laden von @taxtronik/config. register() lädt es
// im Portal nicht; der Prozess steht dann mit fremden Zugängen da, /api/live meldet 200 und
// das Image gilt als gesund.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/server/prozess-start', () => ({ pruefeProzessmanifest: async () => 'portal' }));

const STARK = 'nur-fuer-tests-erzeugt-0123456789abcdef';
const PORTAL_PROD: Record<string, string> = {
  NEXT_RUNTIME: 'nodejs',
  NODE_ENV: 'production',
  TAXTRONIK_PROZESS: 'portal',
  DATABASE_APP_URL: 'postgres://portal:pw@localhost:5432/taxtronik',
  REDIS_URL: 'redis://localhost:6379',
  AUTH_SECRET: `portal-${STARK}`,
  NEXTAUTH_URL: 'https://portal.example.de',
  PORTAL_PUBLIC_URL: 'https://portal.example.de',
  NEXTAUTH_TRUST_HOST: 'true',
  TRUST_PROXY_REQUIRED: 'true',
  PORTAL_COOKIE_DOMAIN: 'portal.example.de',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'portal-storage-access-key',
  S3_SECRET_KEY: 'portal-storage-secret-with-at-least-32-chars',
};
const vorher = { ...process.env };

function umgebung(werte: Record<string, string>) {
  for (const name of Object.keys(process.env)) delete process.env[name];
  Object.assign(process.env, { PATH: vorher['PATH'], HOME: vorher['HOME'] }, werte);
}

beforeEach(() => vi.resetModules());
afterEach(() => umgebung(vorher as Record<string, string>));

const starten = async (werte: Record<string, string>) => {
  umgebung(werte);
  const { register } = await import('../instrumentation');
  await register();
};

describe('Start des Portalprozesses', () => {
  it('gelingt mit der eigenen Umgebung', async () => {
    await expect(starten(PORTAL_PROD)).resolves.toBeUndefined();
  });

  it.each([
    ['DATABASE_URL', 'postgres://owner:pw@localhost:5432/taxtronik'],
    ['TAXTRONIK_OWNER_PASSWORD', `owner-${STARK}`],
    ['SECRET_BOX_KEY', `box-${STARK}`],
    ['PORTAL_AUTH_SECRET', `portal-${STARK}`],
  ])('scheitert, wenn %s gesetzt ist', async (name, wert) => {
    await expect(starten({ ...PORTAL_PROD, [name]: wert })).rejects.toThrow(name);
  });

  it.each(['AUTH_SECRET', 'REDIS_URL', 'S3_SECRET_KEY'])(
    'scheitert, wenn %s fehlt',
    async (name) => {
      const { [name]: _weg, ...rest } = PORTAL_PROD;
      await expect(starten(rest)).rejects.toThrow(/ENV-Validierung/);
    },
  );
});
