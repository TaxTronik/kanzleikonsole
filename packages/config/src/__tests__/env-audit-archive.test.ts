// =============================================================================
// Einstellungen der Audit-Archivierung (Worker-Job audit-rotate): Vorgaben,
// Grenzen und die leeren Werte, die Compose für nicht gesetzte Variablen
// durchreicht (`${AUDIT_ARCHIVE_BATCH:-}`).
// Fachkatalog: AUDIT-ARCHIVE-001
// =============================================================================

import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEnvProfileFrom } from '../env-schema';

const WORKER: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgres://owner:pw@localhost:5432/taxtronik',
  DATABASE_APP_URL: 'postgres://app:pw@localhost:5432/taxtronik',
  REDIS_URL: 'redis://localhost:6379',
  AUTH_SECRET: 'a-securely-generated-secret-of-at-least-32-chars',
  SECRET_BOX_KEY: 'a-securely-generated-box-key-of-at-least-32-chars',
  PORTAL_PUBLIC_URL: 'http://localhost:3001/',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'seaweedfs',
  S3_SECRET_KEY: 'seaweedfs12345',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_FROM: 'noreply@taxtronik.local',
};
const VORGABEN = {
  AUDIT_ARCHIVE_BATCH: 5000,
  AUDIT_ARCHIVE_MIN_AGE_DAYS: 90,
  AUDIT_ARCHIVE_MODE: 'SOFT',
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AUDIT-ARCHIVE-001: Einstellungen von audit-rotate', () => {
  it('nutzt die Vorgaben ohne Wert und bei leerem Wert', () => {
    expect(parseEnvProfileFrom('worker', WORKER)).toMatchObject(VORGABEN);
    expect(
      parseEnvProfileFrom('worker', {
        ...WORKER,
        AUDIT_ARCHIVE_BATCH: '',
        AUDIT_ARCHIVE_MIN_AGE_DAYS: '',
        AUDIT_ARCHIVE_MODE: '',
      }),
    ).toMatchObject(VORGABEN);
  });

  it('übernimmt gültige Werte als Zahlen', () => {
    expect(
      parseEnvProfileFrom('worker', {
        ...WORKER,
        AUDIT_ARCHIVE_BATCH: '1000',
        AUDIT_ARCHIVE_MIN_AGE_DAYS: '30',
        AUDIT_ARCHIVE_MODE: 'HARD',
      }),
    ).toMatchObject({
      AUDIT_ARCHIVE_BATCH: 1000,
      AUDIT_ARCHIVE_MIN_AGE_DAYS: 30,
      AUDIT_ARCHIVE_MODE: 'HARD',
    });
  });

  it.each([
    ['AUDIT_ARCHIVE_BATCH', '0'],
    ['AUDIT_ARCHIVE_BATCH', '2.5'],
    ['AUDIT_ARCHIVE_BATCH', '50001'],
    ['AUDIT_ARCHIVE_MIN_AGE_DAYS', '0'],
    ['AUDIT_ARCHIVE_MIN_AGE_DAYS', 'neunzig'],
    ['AUDIT_ARCHIVE_MIN_AGE_DAYS', '3651'],
    ['AUDIT_ARCHIVE_MODE', 'soft'],
  ])('weist %s=%s beim Start ab', (key, value) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => parseEnvProfileFrom('worker', { ...WORKER, [key]: value })).toThrow(
      'ENV-Validierung fehlgeschlagen',
    );
    expect(error.mock.calls.flat().join('\n')).toContain(key);
  });
});
