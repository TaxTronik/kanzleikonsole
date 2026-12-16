// fibu-Anbindung F5 (ADR 0016, Entscheidung 6): Worker-Gate „Modul fibu an UND
// FIBU_DEPLOYMENT aktiv“ (isWorkerFibuActive), wie module-gate-tcms.test.ts.
// Fachkatalog: FIBU-NACHWEIS-001
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ modules: {} as Record<string, unknown>, aufrufe: 0 }));
vi.mock('@taxtronik/db', () => ({
  withSystemContext: async (_tenantId: string, fn: (tx: unknown) => unknown) => {
    db.aufrufe += 1;
    return fn({
      tenantSetting: { findUnique: async () => ({ value: db.modules }) },
    });
  },
}));

import { isWorkerFibuActive } from '../module-gate';

const ORIGINAL = process.env;
const FIBU = {
  FIBU_DEPLOYMENT: 'managed',
  FIBU_URL: 'http://fibu-api:3300',
  FIBU_SERVICE_TOKEN: randomBytes(32).toString('base64url'),
  FIBU_ACTOR_PRIVATE_KEY: generateKeyPairSync('ed25519')
    .privateKey.export({ format: 'der', type: 'pkcs8' })
    .toString('base64'),
  FIBU_ACTOR_KEY_ID: 'kk-1',
};

afterEach(() => {
  process.env = ORIGINAL;
  db.aufrufe = 0;
});

describe('isWorkerFibuActive', () => {
  it('verlangt Modulschalter und Deployment', async () => {
    for (const [modulAn, deployt, erwartet] of [
      [true, true, true],
      [false, true, false],
      [true, false, false],
    ] as const) {
      process.env = deployt
        ? { ...ORIGINAL, ...FIBU }
        : { ...ORIGINAL, FIBU_DEPLOYMENT: 'disabled' };
      db.modules = { fibu: modulAn };
      expect(await isWorkerFibuActive('tenant'), `${modulAn}/${deployt}`).toBe(erwartet);
    }
  });

  it('liest ohne Deployment keine Tenant-Einstellung', async () => {
    process.env = { ...ORIGINAL, FIBU_DEPLOYMENT: '' };
    expect(await isWorkerFibuActive('tenant')).toBe(false);
    expect(db.aufrufe).toBe(0);
  });

  it('ist ohne gespeicherten Schalter aus (Standard), auch wenn tcms an ist', async () => {
    process.env = { ...ORIGINAL, ...FIBU };
    db.modules = { tcms: true };
    expect(await isWorkerFibuActive('tenant')).toBe(false);
  });
});
