// =============================================================================
// Deploy-Readiness, Speicher-Roundtrip: „put→get→delete ok“ nur, wenn alle drei
// Schritte gelungen sind. Ein abgelehntes Löschen (Zugang ohne Löschrecht) fällt
// sonst erst im Betrieb auf, und je Lauf bleibt ein Testobjekt liegen.
// =============================================================================

import { Readable } from 'node:stream';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock('../client', () => ({
  s3: { send: h.send },
  classificationToTier: vi.fn(() => 'GENERAL'),
  getBucketForTier: vi.fn((tier: string) => tier.toLowerCase()),
}));
vi.mock('../config', () => ({
  storageConfig: () => ({
    S3_BUCKET_GOBD: 'gobd',
    S3_BUCKET_GWG: 'gwg',
    S3_BUCKET_GENERAL: 'general',
    S3_BUCKET_STAFF_PRIVATE: 'staff-private',
  }),
}));
vi.mock('../service', async (original) => ({
  ...(await original<typeof import('../service')>()),
  scanBytes: vi.fn(() => Promise.resolve('CLEAN')),
}));

import { checkDeployReadiness } from '../deploy-readiness';

type Schritt = 'put' | 'get' | 'delete';
const objekte = new Map<string, Buffer>();
let aufrufe: Schritt[] = [];

/** Object-Store im Speicher; `fehler` lässt einzelne Schritte scheitern. */
function store(fehler: Partial<Record<Schritt, Error>> = {}, gelesen?: Buffer) {
  h.send.mockImplementation((command: unknown) => {
    const schritt = ausfuehren(command, gelesen);
    if (!schritt) return Promise.resolve({});
    aufrufe.push(schritt.name);
    const error = fehler[schritt.name];
    return error ? Promise.reject(error) : Promise.resolve(schritt.antwort());
  });
}

function ausfuehren(
  command: unknown,
  gelesen?: Buffer,
): { name: Schritt; antwort: () => object } | null {
  if (command instanceof PutObjectCommand) {
    const { Key, Body } = command.input;
    return {
      name: 'put',
      antwort: () => (objekte.set(Key ?? '', Buffer.from(Body as Uint8Array)), {}),
    };
  }
  if (command instanceof GetObjectCommand) {
    const inhalt = gelesen ?? objekte.get(command.input.Key ?? '') ?? Buffer.alloc(0);
    return {
      name: 'get',
      antwort: () => ({ Body: Readable.from([inhalt]), ContentLength: inhalt.length }),
    };
  }
  if (command instanceof DeleteObjectCommand) {
    const key = command.input.Key ?? '';
    return { name: 'delete', antwort: () => (objekte.delete(key), {}) };
  }
  return null;
}

async function roundtrip() {
  const report = await checkDeployReadiness({ clamavScanBytes: 1 });
  const check = report.checks.find((c) => c.name === 'storage:roundtrip');
  if (!check) throw new Error('storage:roundtrip fehlt');
  return { report, check };
}

const accessDenied = Object.assign(new Error('Access Denied.'), { name: 'AccessDenied' });

beforeEach(() => {
  h.send.mockReset();
  objekte.clear();
  aufrufe = [];
});

describe('storage:roundtrip', () => {
  it('meldet put→get→delete ok und hinterlässt nichts', async () => {
    store();
    const { check } = await roundtrip();
    expect(check).toMatchObject({ status: 'ok', detail: 'put→get→delete ok (general)' });
    expect(aufrufe).toEqual(['put', 'get', 'delete']);
    expect(objekte.size).toBe(0);
  });

  it('scheitert bei abgelehntem Löschen und nennt das liegengebliebene Testobjekt', async () => {
    store({ delete: accessDenied });
    const { report, check } = await roundtrip();
    expect(check.status).toBe('fail');
    expect(check.detail).not.toContain('delete ok');
    expect(check.detail).toContain('AccessDenied');
    expect(objekte.size).toBe(1);
    expect(check.detail).toContain(`general/${[...objekte.keys()][0]}`);
    expect(report.ok).toBe(false);
  });

  it('räumt auch nach abweichenden Bytes auf', async () => {
    store({}, Buffer.from('etwas anderes'));
    const { check } = await roundtrip();
    expect(check).toMatchObject({ status: 'fail' });
    expect(check.detail).toContain('weichen');
    expect(aufrufe).toEqual(['put', 'get', 'delete']);
    expect(objekte.size).toBe(0);
  });

  it('nennt Lese- und Löschfehler, wenn beides abgelehnt wird', async () => {
    store({ get: new Error('Lesen abgelehnt'), delete: accessDenied });
    const { check } = await roundtrip();
    expect(check.status).toBe('fail');
    expect(check.detail).toContain('Lesen abgelehnt');
    expect(check.detail).toContain('AccessDenied');
  });

  it('meldet einen Schreibfehler, ohne zu lesen oder zu löschen', async () => {
    store({ put: new Error('kein Schreibrecht') });
    const { check } = await roundtrip();
    expect(check).toMatchObject({ status: 'fail', detail: 'kein Schreibrecht' });
    expect(aufrufe).toEqual(['put']);
  });
});
