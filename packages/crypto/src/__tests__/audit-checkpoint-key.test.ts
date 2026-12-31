// Fachkatalog: AUDIT-VERIFY-ALERT-001
// Schlüssel der HMAC-Prüfsumme für Prüf-Checkpoints der Audit-Kettenprüfung:
// HKDF aus SECRET_BOX_KEY mit eigenem Info-Label, ohne AUTH_SECRET.
import { describe, expect, it, vi, afterEach } from 'vitest';
import { hkdfSync } from 'node:crypto';

const { TEST_SECRET } = vi.hoisted(() => ({
  TEST_SECRET: 'unit-test-secret-box-key-with-at-least-32-chars',
}));

vi.mock('@taxtronik/config', () => ({
  env: {
    get AUTH_SECRET(): never {
      throw new Error('Die Prüfsumme hängt nicht an AUTH_SECRET.');
    },
    SECRET_BOX_KEY: TEST_SECRET,
    SECRET_BOX_KEYRING: [],
  },
}));

import { deriveAuditCheckpointMacKey } from '../index';
import { env } from '@taxtronik/config';

type MockEnv = {
  SECRET_BOX_KEY: string;
  SECRET_BOX_KEYRING: string[];
};
const SALT = Buffer.from('taxtronik-secret-box-v2-salt', 'utf8');

function expected(ikm: string, info: string): Buffer {
  return Buffer.from(hkdfSync('sha256', ikm, SALT, Buffer.from(info, 'utf8'), 32));
}

afterEach(() => {
  (env as MockEnv).SECRET_BOX_KEY = TEST_SECRET;
  (env as MockEnv).SECRET_BOX_KEYRING = [];
});

describe('deriveAuditCheckpointMacKey', () => {
  it('leitet per HKDF mit eigenem Info-Label ab, getrennt vom Secret-Box-Schlüssel', () => {
    const key = deriveAuditCheckpointMacKey();
    expect(key).toHaveLength(32);
    expect(key.equals(expected(TEST_SECRET, 'taxtronik-audit-verify-checkpoint-mac-v1'))).toBe(
      true,
    );
    expect(key.equals(expected(TEST_SECRET, 'taxtronik-secret-box-v2'))).toBe(false);
    expect(deriveAuditCheckpointMacKey().equals(key)).toBe(true);
  });

  it('wechselt mit SECRET_BOX_KEY', () => {
    const vorher = deriveAuditCheckpointMacKey();
    (env as MockEnv).SECRET_BOX_KEY = 'dedicated-secret-box-key-with-32-chars!!';
    const key = deriveAuditCheckpointMacKey();
    expect(key.equals(vorher)).toBe(false);
    expect(
      key.equals(
        expected(
          'dedicated-secret-box-key-with-32-chars!!',
          'taxtronik-audit-verify-checkpoint-mac-v1',
        ),
      ),
    ).toBe(true);
  });

  it('S-08: bleibt bei einer Rotation der Datenschlüssel über SECRET_BOX_KEYRING stabil', () => {
    (env as MockEnv).SECRET_BOX_KEY = 'dedicated-secret-box-key-with-32-chars!!';
    const before = deriveAuditCheckpointMacKey();
    (env as MockEnv).SECRET_BOX_KEYRING = ['rotated-data-key-one-with-more-than-32-chars'];
    expect(deriveAuditCheckpointMacKey().equals(before)).toBe(true);
    (env as MockEnv).SECRET_BOX_KEYRING = [
      'rotated-data-key-two-with-more-than-32-chars',
      'rotated-data-key-one-with-more-than-32-chars',
    ];
    expect(deriveAuditCheckpointMacKey().equals(before)).toBe(true);
  });
});
