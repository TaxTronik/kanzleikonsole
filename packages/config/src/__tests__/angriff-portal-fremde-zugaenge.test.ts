// Fachkatalog: ACCESS-TENANT-RLS-001
// Kanzlei und Portal unterscheiden sich in der Datenbank nur durch die Rolle, mit der sie
// sich anmelden. Steht in DATABASE_APP_URL des Portals die Rolle der Kanzlei oder der
// Eigentümer (BYPASSRLS), läuft es ohne Meldung und ohne die Trennung aus ADR 0027.
import { beforeAll, describe, expect, it } from 'vitest';

const STARK = 'nur-fuer-tests-erzeugt-0123456789abcdef';
const GEMEINSAM = {
  NODE_ENV: 'production',
  REDIS_URL: 'redis://localhost:6379',
  NEXTAUTH_TRUST_HOST: 'true',
  PORTAL_PUBLIC_URL: 'https://portal.example.de',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'probe-storage-access-key',
  S3_SECRET_KEY: 'probe-storage-secret-with-at-least-32-chars',
} as const;
const PORTAL: NodeJS.ProcessEnv = {
  ...GEMEINSAM,
  TAXTRONIK_PROZESS: 'portal',
  DATABASE_APP_URL: 'postgres://taxtronik_portal:pw@localhost:5432/taxtronik',
  AUTH_SECRET: `portal-${STARK}`,
  NEXTAUTH_URL: 'https://portal.example.de',
  PORTAL_COOKIE_DOMAIN: 'portal.example.de',
};
const KANZLEI: NodeJS.ProcessEnv = {
  ...GEMEINSAM,
  TAXTRONIK_PROZESS: 'kanzlei',
  DATABASE_APP_URL: 'postgres://taxtronik_app:pw@localhost:5432/taxtronik',
  AUTH_SECRET: `kanzlei-${STARK}`,
  SECRET_BOX_KEY: `box-${STARK}`,
  N8N_HMAC_SECRET: `hmac-${STARK}`,
  NEXTAUTH_URL: 'https://staff.example.de',
  STAFF_COOKIE_DOMAIN: 'staff.example.de',
  PORTAL_COOKIE_DOMAIN: 'portal.example.de',
  SMTP_HOST: 'mail.example.de',
  SMTP_PORT: '587',
  SMTP_FROM: 'noreply@example.de',
};
const fremderZugang = (prozess: string): Array<[string, NodeJS.ProcessEnv]> => [
  ['REDIS_URL', { REDIS_URL: `redis://${prozess}:pw@localhost:6379` }],
  ['S3_ACCESS_KEY', { S3_ACCESS_KEY: `probe-${prozess}` }],
];
const alsRolle = (rolle: string) => ({
  DATABASE_APP_URL: `postgres://${rolle}:pw@localhost:5432/taxtronik`,
});

let parse: typeof import('../env-schema').parseEnvProfileFrom;
beforeAll(async () => {
  ({ parseEnvProfileFrom: parse } = await import('../env-schema'));
});

describe('Portal mit fremden Zugängen', () => {
  it('läuft mit seiner eigenen Rolle', () => {
    expect(() => parse('portal', PORTAL)).not.toThrow();
  });

  it.each(['taxtronik_app', 'taxtronik_owner'])('weist die Datenbankrolle %s ab', (rolle) => {
    expect(() => parse('portal', { ...PORTAL, ...alsRolle(rolle) })).toThrow(/DATABASE_APP_URL/);
  });

  it.each([...fremderZugang('web'), ...fremderZugang('worker')])(
    'weist den fremden Zugang in %s ab',
    (feld, fremd) => {
      expect(() => parse('portal', { ...PORTAL, ...fremd })).toThrow(feld);
    },
  );

  it.each(fremderZugang('portal'))('läuft mit dem eigenen Zugang in %s', (_, eigener) => {
    expect(() => parse('portal', { ...PORTAL, ...eigener })).not.toThrow();
  });
});

describe('Kanzlei mit fremden Zugängen', () => {
  it('läuft mit ihrer eigenen Rolle', () => {
    expect(() => parse('web', KANZLEI)).not.toThrow();
  });

  it('weist den Datenbankeigentümer ab', () => {
    expect(() => parse('web', { ...KANZLEI, ...alsRolle('taxtronik_owner') })).toThrow(
      /DATABASE_APP_URL/,
    );
  });

  it.each(fremderZugang('portal'))('weist den Zugang des Portals in %s ab', (feld, fremd) => {
    expect(() => parse('web', { ...KANZLEI, ...fremd })).toThrow(feld);
  });

  it.each([
    'PORTAL_AUTH_SECRET',
    'TAXTRONIK_PORTAL_PASSWORD',
    'TAXTRONIK_APP_PASSWORD',
    'S3_SECRET_KEY_WORKER',
    'REDIS_PASSWORD_WORKER',
  ])('weist %s ab, das sie nicht braucht', (name) => {
    expect(() => parse('web', { ...KANZLEI, [name]: `fremd-${STARK}` })).toThrow(name);
  });
});
