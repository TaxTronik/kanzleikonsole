import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';

const VALID_BASE: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  DATABASE_APP_URL: 'postgres://app:pw@localhost:5432/taxtronik',
  REDIS_URL: 'redis://localhost:6379',
  AUTH_SECRET: 'a-securely-generated-secret-of-at-least-32-chars',
  SECRET_BOX_KEY: 'a-securely-generated-box-key-of-at-least-32-chars',
  NEXTAUTH_URL: 'http://localhost:3000',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'seaweedfs',
  S3_SECRET_KEY: 'seaweedfs12345',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_FROM: 'noreply@taxtronik.local',
};

const PROD_BASE: NodeJS.ProcessEnv = {
  ...VALID_BASE,
  NODE_ENV: 'production',
  TAXTRONIK_PROZESS: 'kanzlei',
  N8N_HMAC_SECRET: 'a-securely-generated-hmac-secret-of-at-least-32-chars',
  NEXTAUTH_URL: 'https://staff.example.de',
  PORTAL_PUBLIC_URL: 'https://portal.example.de',
  NEXTAUTH_TRUST_HOST: 'true',
  S3_ACCESS_KEY: 'prod-storage-access-key',
  S3_SECRET_KEY: 'prod-storage-secret-with-at-least-thirty-two-chars',
  STAFF_COOKIE_DOMAIN: 'staff.example.de',
  PORTAL_COOKIE_DOMAIN: 'portal.example.de',
};

let parseEnvFrom: typeof import('../env').parseEnvFrom;

beforeAll(async () => {
  for (const [k, v] of Object.entries(VALID_BASE)) {
    process.env[k] = v;
  }
  ({ parseEnvFrom } = await import('../env'));
});

describe('ENV production hardening', () => {
  it('akzeptiert ein hartes production-ENV', () => {
    expect(() => parseEnvFrom(PROD_BASE)).not.toThrow();
  });

  it('verwirft NEXTAUTH_TRUST_HOST=false, weil Auth.js damit jede Anfrage blockiert', () => {
    expect(() => parseEnvFrom({ ...PROD_BASE, NEXTAUTH_TRUST_HOST: 'false' })).toThrow();
  });

  it('verlangt HTTPS fuer NEXTAUTH_URL und PORTAL_PUBLIC_URL', () => {
    expect(() => parseEnvFrom({ ...PROD_BASE, NEXTAUTH_URL: 'http://staff.example.de' })).toThrow(
      /NEXTAUTH_URL.*HTTPS/,
    );
    expect(() =>
      parseEnvFrom({ ...PROD_BASE, PORTAL_PUBLIC_URL: 'http://portal.example.de' }),
    ).toThrow(/PORTAL_PUBLIC_URL.*HTTPS/);
  });

  it('blockt bekannte oder kurze S3-Secrets in production', () => {
    expect(() => parseEnvFrom({ ...PROD_BASE, S3_SECRET_KEY: 'seaweedfs12345' })).toThrow(
      /S3_SECRET_KEY.*Dev-Default/,
    );
    expect(() => parseEnvFrom({ ...PROD_BASE, S3_SECRET_KEY: 'short-storage-secret' })).toThrow(
      /S3_SECRET_KEY/,
    );
  });

  it('erlaubt in production keinen test/log n8n-Liefermodus', () => {
    expect(() => parseEnvFrom({ ...PROD_BASE, N8N_DELIVERY_MODE: 'test' })).toThrow(
      /N8N_DELIVERY_MODE/,
    );
    expect(() => parseEnvFrom({ ...PROD_BASE, N8N_DELIVERY_MODE: 'log' })).toThrow(
      /N8N_DELIVERY_MODE/,
    );
  });

  it('verlangt Risk-Layer-URL und Token als Paar', () => {
    expect(() =>
      parseEnvFrom({ ...PROD_BASE, RISK_LAYER_URL: 'https://risk-layer.internal' }),
    ).toThrow(/RISK_LAYER_TOKEN/);
    expect(() =>
      parseEnvFrom({
        ...PROD_BASE,
        RISK_LAYER_TOKEN: 'risk-layer-token-with-at-least-thirty-two-chars',
      }),
    ).toThrow(/RISK_LAYER_URL/);
  });

  it('akzeptiert ein separates Risk-Layer-Operator-Secret mit mindestens 32 Zeichen', () => {
    expect(() =>
      parseEnvFrom({
        ...PROD_BASE,
        RISK_LAYER_URL: 'https://risk-layer.internal',
        RISK_LAYER_TOKEN: 'risk-layer-token-with-at-least-thirty-two-chars',
        RISK_LAYER_OPERATOR_TOKEN: 'operator-token-with-at-least-thirty-two-chars',
      }),
    ).not.toThrow();
    expect(() =>
      parseEnvFrom({
        ...PROD_BASE,
        RISK_LAYER_URL: 'https://risk-layer.internal',
        RISK_LAYER_TOKEN: 'risk-layer-token-with-at-least-thirty-two-chars',
        RISK_LAYER_OPERATOR_TOKEN: 'too-short',
      }),
    ).toThrow(/ENV-Validierung/);
  });

  it('verwirft ein Operator-Secret ohne vollständige Risk-Layer-Basiskonfiguration', () => {
    expect(() =>
      parseEnvFrom({
        ...VALID_BASE,
        RISK_LAYER_OPERATOR_TOKEN: 'operator-token-with-at-least-thirty-two-chars',
      }),
    ).toThrow(/RISK_LAYER_OPERATOR_TOKEN.*Basiskonfiguration/);
  });

  it('verwirft denselben Wert für Bearer- und Operator-Secret', () => {
    const shared = 'shared-risk-layer-token-with-at-least-thirty-two-chars';
    expect(() =>
      parseEnvFrom({
        ...VALID_BASE,
        RISK_LAYER_URL: 'http://risk-layer:8000',
        RISK_LAYER_TOKEN: shared,
        RISK_LAYER_OPERATOR_TOKEN: shared,
      }),
    ).toThrow(/muss sich von RISK_LAYER_TOKEN unterscheiden/);
  });

  it('TCMS: in Produktion HTTPS, http nur managed zum Compose-Dienst (TCMS Stufe 2)', () => {
    const tcms = {
      TCMS_DEPLOYMENT: 'managed',
      TCMS_URL: 'http://tcms-api:3200',
      TCMS_SERVICE_TOKEN: randomBytes(32).toString('base64url'),
      TCMS_ACTOR_PRIVATE_KEY: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'der', type: 'pkcs8' })
        .toString('base64'),
      TCMS_ACTOR_KEY_ID: 'kk-1',
    };
    expect(() => parseEnvFrom({ ...PROD_BASE, ...tcms })).not.toThrow();
    expect(() =>
      parseEnvFrom({ ...PROD_BASE, ...tcms, TCMS_URL: 'https://tcms.intern.example' }),
    ).not.toThrow();
    expect(() => parseEnvFrom({ ...PROD_BASE, ...tcms, TCMS_DEPLOYMENT: 'external' })).toThrow(
      /TCMS_URL muss bei TCMS_DEPLOYMENT=external in Produktion https:\/\/ verwenden/,
    );
    expect(() =>
      parseEnvFrom({ ...PROD_BASE, ...tcms, TCMS_URL: 'http://tcms.intern.example:3200' }),
    ).toThrow(/nur zum verwalteten Compose-Dienst tcms-api:3200/);
    expect(() => parseEnvFrom({ ...PROD_BASE, ...tcms, TCMS_SERVICE_TOKEN: '' })).toThrow(
      /TCMS_DEPLOYMENT managed\/external verlangt TCMS_SERVICE_TOKEN/,
    );
  });

  it('blockt Parent-Domain-Cookie-Scope', () => {
    expect(() => parseEnvFrom({ ...PROD_BASE, STAFF_COOKIE_DOMAIN: '.example.de' })).toThrow(
      /Parent-Domain/,
    );
  });

  it('verlangt getrennte Hosts fuer Kanzlei und Portal', () => {
    const broken = { ...PROD_BASE };
    delete broken.PORTAL_PUBLIC_URL;
    expect(() => parseEnvFrom(broken)).toThrow(/PORTAL_PUBLIC_URL ist in Produktion Pflicht/);
    // Ein anderer Port trennt keine Cookies.
    for (const portal of ['https://staff.example.de', 'https://staff.example.de:8443']) {
      expect(() =>
        parseEnvFrom({ ...PROD_BASE, PORTAL_PUBLIC_URL: portal, PORTAL_COOKIE_DOMAIN: '' }),
      ).toThrow(/nennen denselben Host/);
    }
  });

  it('blockt Cookie-Domains, die nicht der eigene Host sind', () => {
    expect(() => parseEnvFrom({ ...PROD_BASE, STAFF_COOKIE_DOMAIN: 'example.de' })).toThrow(
      /STAFF_COOKIE_DOMAIN muss der Host aus NEXTAUTH_URL sein/,
    );
    expect(() => parseEnvFrom({ ...PROD_BASE, PORTAL_COOKIE_DOMAIN: 'example.de' })).toThrow(
      /PORTAL_COOKIE_DOMAIN muss der Host aus PORTAL_PUBLIC_URL sein/,
    );
  });

  it('blockt Cookie-Domains mit Protokoll, Pfad oder Port', () => {
    expect(() =>
      parseEnvFrom({ ...PROD_BASE, STAFF_COOKIE_DOMAIN: 'https://staff.example.de' }),
    ).toThrow(/Hostnamen/);
    expect(() =>
      parseEnvFrom({ ...PROD_BASE, PORTAL_COOKIE_DOMAIN: 'portal.example.de:443' }),
    ).toThrow(/Hostnamen/);
    expect(() =>
      parseEnvFrom({ ...PROD_BASE, PORTAL_COOKIE_DOMAIN: 'portal.example.de/login' }),
    ).toThrow(/Hostnamen/);
  });
});
