// =============================================================================
// Deploy-Readiness, Speicher-Roundtrip: „put→get→delete ok“ nur, wenn alle drei
// Schritte gelungen sind. Ein abgelehntes Löschen (Zugang ohne Löschrecht) fällt
// sonst erst im Betrieb auf, und je Lauf bleibt ein Testobjekt liegen.
//
// Dazu die Zugänge von Webdienst und Worker (DOC-OBJECT-LOCK-001,
// BACKUP-DRILL-INTEGRITY-001): Sieht der Webdienst die Sicherungen oder fehlt
// ihm ein eigener Bucket, darf der Deploy nicht als bereit gelten.
// =============================================================================

import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  send: vi.fn(),
  zugaenge: [] as { accessKeyId: string; secretAccessKey: string }[],
  headBucket: vi.fn(),
}));

vi.mock('../client', () => ({
  s3: { send: h.send },
  createS3Client: (credentials: { accessKeyId: string; secretAccessKey: string }) => {
    h.zugaenge.push(credentials);
    return {
      send: (command: HeadBucketCommand) =>
        h.headBucket(credentials.accessKeyId, command.input.Bucket) as Promise<object>,
    };
  },
  classificationToTier: vi.fn(() => 'GENERAL'),
  getBucketForTier: vi.fn((tier: string) => tier.toLowerCase()),
}));
vi.mock('../config', () => ({
  storageConfig: () => ({
    S3_ACCESS_KEY: 'kanzlei',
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

/** Rechte wie in infra/scripts/seaweedfs-s3.template.json: web ohne Sicherungen. */
function rechteWieVorgesehen(zugang: string, bucket: string): Promise<object> {
  return zugang === 'kanzlei-web' && bucket === 'backups'
    ? Promise.reject(verweigert())
    : Promise.resolve({});
}
const verweigert = (status = 403) =>
  Object.assign(new Error('UnknownError'), {
    name: String(status),
    $metadata: { httpStatusCode: status },
  });

beforeEach(() => {
  vi.stubEnv('S3_SECRET_KEY_WEB', 'schluessel-web');
  vi.stubEnv('S3_SECRET_KEY_WORKER', 'schluessel-worker');
  h.zugaenge.length = 0;
  h.headBucket.mockReset().mockImplementation(rechteWieVorgesehen);
  h.send.mockReset();
  objekte.clear();
  aufrufe = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function zugang(name: 'web' | 'worker') {
  store();
  const report = await checkDeployReadiness({ clamavScanBytes: 1 });
  const check = report.checks.find((c) => c.name === `s3-zugang:${name}`);
  if (!check) throw new Error(`s3-zugang:${name} fehlt`);
  return check;
}

describe('s3-zugang', () => {
  it('prüft Webdienst und Worker mit deren eigenen Zugangsdaten', async () => {
    expect(await zugang('web')).toMatchObject({
      status: 'ok',
      detail: 'erreicht 4 Buckets, abgewiesen an backups',
    });
    expect(await zugang('worker')).toMatchObject({ status: 'ok', detail: 'erreicht 5 Buckets' });
    expect(h.zugaenge.slice(0, 2)).toEqual([
      { accessKeyId: 'kanzlei-web', secretAccessKey: 'schluessel-web' },
      { accessKeyId: 'kanzlei-worker', secretAccessKey: 'schluessel-worker' },
    ]);
  });

  it('scheitert, wenn der Webdienst die Sicherungen erreicht', async () => {
    h.headBucket.mockResolvedValue({});
    expect(await zugang('web')).toMatchObject({ status: 'fail' });
    expect((await zugang('web')).detail).toContain('backups ist erreichbar');
  });

  it('wertet einen Ausfall am Bucket der Sicherungen nicht als Sperre', async () => {
    h.headBucket.mockImplementation((_zugang: string, bucket: string) =>
      bucket === 'backups' ? Promise.reject(verweigert(503)) : Promise.resolve({}),
    );
    expect(await zugang('web')).toMatchObject({ status: 'fail' });
  });

  it('scheitert, wenn ein Dienst an einem eigenen Bucket abgewiesen wird', async () => {
    h.headBucket.mockImplementation((name: string, bucket: string) =>
      name === 'kanzlei-worker' && bucket === 'gobd'
        ? Promise.reject(verweigert())
        : rechteWieVorgesehen(name, bucket),
    );
    const check = await zugang('worker');
    expect(check.status).toBe('fail');
    expect(check.detail).toContain('gobd');
  });

  it('scheitert ohne eigenen Schlüssel', async () => {
    vi.stubEnv('S3_SECRET_KEY_WEB', '');
    expect(await zugang('web')).toMatchObject({
      status: 'fail',
      detail: 'S3_SECRET_KEY_WEB fehlt (./taxtronik doctor --fix).',
    });
  });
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
