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
  GetBucketVersioningCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  send: vi.fn(),
  zugaenge: [] as { accessKeyId: string; secretAccessKey: string }[],
  headBucket: vi.fn(),
  portalDatei: vi.fn(),
  clamd: vi.fn(async () => 'COMMAND UNAVAILABLE'),
}));

vi.mock('../clamav-ping', () => ({ askClamAv: h.clamd }));

vi.mock('../client', () => ({
  s3: { send: h.send },
  createS3Client: (credentials: { accessKeyId: string; secretAccessKey: string }) => {
    h.zugaenge.push(credentials);
    return {
      send: (command: HeadBucketCommand | GetObjectCommand | PutObjectCommand) =>
        (command instanceof HeadBucketCommand
          ? h.headBucket(credentials.accessKeyId, command.input.Bucket)
          : h.portalDatei(command)) as Promise<object>,
    };
  },
  EINGANG_BUCKET: 'eingang',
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
/** Buckets, deren Versionierung nicht an ist. */
const versionierung = new Map<string, { Status?: 'Suspended' }>();

/** Object-Store im Speicher; `fehler` lässt einzelne Schritte scheitern. */
function store(fehler: Partial<Record<Schritt, Error>> = {}, gelesen?: Buffer) {
  h.send.mockImplementation((command: unknown) => {
    if (command instanceof GetBucketVersioningCommand) {
      return Promise.resolve(
        versionierung.get(command.input.Bucket ?? '') ?? { Status: 'Enabled' },
      );
    }
    if (command instanceof ListObjectVersionsCommand) {
      const Key = command.input.Prefix ?? '';
      return Promise.resolve({ Versions: objekte.has(Key) ? [{ Key, VersionId: 'v1' }] : [] });
    }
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

/**
 * Rechte wie in infra/scripts/seaweedfs-s3.template.json: Die Kanzlei erreicht weder den
 * Eingang noch die Sicherungen, das Portal darf keinen Bucket auflisten.
 */
const ALLE = ['gobd', 'gwg', 'general', 'staff-private', 'eingang', 'backups'];
const GESPERRT: Record<string, readonly string[]> = {
  'kanzlei-web': ['eingang', 'backups'],
  'kanzlei-portal': ALLE,
};
function rechteWieVorgesehen(zugang: string, bucket: string): Promise<object> {
  return GESPERRT[zugang]?.includes(bucket) ? Promise.reject(verweigert()) : Promise.resolve({});
}
/** Einzelne Dateien: Lesen meldet die fehlende Probe, Ablegen gelingt im Eingang. */
function portalWieVorgesehen(command: GetObjectCommand | PutObjectCommand): Promise<object> {
  if (command instanceof GetObjectCommand) return Promise.reject(verweigert(404));
  objekte.set(command.input.Key ?? '', Buffer.from('Probe'));
  return Promise.resolve({});
}
const verweigert = (status = 403) =>
  Object.assign(new Error('UnknownError'), {
    name: String(status),
    $metadata: { httpStatusCode: status },
  });

beforeEach(() => {
  vi.stubEnv('S3_SECRET_KEY_WEB', 'schluessel-web');
  vi.stubEnv('S3_SECRET_KEY_PORTAL', 'schluessel-portal');
  vi.stubEnv('S3_SECRET_KEY_WORKER', 'schluessel-worker');
  h.zugaenge.length = 0;
  h.headBucket.mockReset().mockImplementation(rechteWieVorgesehen);
  h.portalDatei.mockReset().mockImplementation(portalWieVorgesehen);
  versionierung.clear();
  h.send.mockReset();
  objekte.clear();
  aufrufe = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function zugang(name: 'web' | 'portal' | 'worker') {
  store();
  const report = await checkDeployReadiness({ clamavScanBytes: 1 });
  const check = report.checks.find((c) => c.name === `s3-zugang:${name}`);
  if (!check) throw new Error(`s3-zugang:${name} fehlt`);
  return check;
}

describe('clamav:kommandos', () => {
  const pruefe = async () => {
    store();
    const report = await checkDeployReadiness({ clamavScanBytes: 1 });
    return report.checks.find((c) => c.name === 'clamav:kommandos');
  };

  it('verlangt, dass clamd Betriebskommandos ablehnt', async () => {
    expect(await pruefe()).toMatchObject({ status: 'ok' });
    h.clamd.mockResolvedValueOnce('POOLS: 1');
    expect(await pruefe()).toMatchObject({ status: 'fail' });
  });
});

describe('s3-zugang', () => {
  it('prüft Webdienste und Worker mit deren eigenen Zugangsdaten', async () => {
    expect(await zugang('web')).toMatchObject({
      status: 'ok',
      detail: 'erreicht 4 Buckets, abgewiesen an eingang, backups',
    });
    expect(await zugang('portal')).toMatchObject({
      status: 'ok',
      detail: `liest Dateien, legt nur im Eingang ab, abgewiesen an ${ALLE.join(', ')}`,
    });
    expect(await zugang('worker')).toMatchObject({ status: 'ok', detail: 'erreicht 6 Buckets' });
    expect(h.zugaenge.slice(0, 3)).toEqual([
      { accessKeyId: 'kanzlei-web', secretAccessKey: 'schluessel-web' },
      { accessKeyId: 'kanzlei-portal', secretAccessKey: 'schluessel-portal' },
      { accessKeyId: 'kanzlei-worker', secretAccessKey: 'schluessel-worker' },
    ]);
  });

  it('scheitert, wenn der Webdienst die Sicherungen erreicht', async () => {
    h.headBucket.mockResolvedValue({});
    expect(await zugang('web')).toMatchObject({ status: 'fail' });
    expect((await zugang('web')).detail).toContain('backups ist erreichbar');
  });

  it('scheitert, wenn das Portal einen Bucket auflisten darf', async () => {
    h.headBucket.mockImplementation((name: string, bucket: string) =>
      bucket === 'staff-private' ? Promise.resolve({}) : rechteWieVorgesehen(name, bucket),
    );
    expect(await zugang('web')).toMatchObject({ status: 'ok' });
    const check = await zugang('portal');
    expect(check.status).toBe('fail');
    expect(check.detail).toContain('staff-private ist erreichbar');
  });

  it('scheitert, wenn das Portal keine Datei lesen oder im Eingang ablegen darf', async () => {
    h.portalDatei.mockRejectedValue(verweigert());
    const check = await zugang('portal');
    expect(check.status).toBe('fail');
    expect(check.detail).toContain('Lesen in general abgewiesen');
    expect(check.detail).toContain('Ablegen in eingang abgewiesen');
  });

  it('räumt die Probe des Portals auf und meldet eine liegengebliebene', async () => {
    await zugang('portal');
    expect(objekte.size).toBe(0);
    store({ delete: accessDenied });
    const report = await checkDeployReadiness({ clamavScanBytes: 1 });
    expect(report.checks.find((c) => c.name === 's3-zugang:portal')).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('eingang/tenants/bereitschaft/none/') as string,
    });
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

describe('versionierung', () => {
  const ausgesetzt = { Status: 'Suspended' } as const;
  async function ergebnis(generalAusgesetzt?: boolean) {
    store();
    const { checks } = await checkDeployReadiness({ clamavScanBytes: 1, generalAusgesetzt });
    return Object.fromEntries(
      checks
        .filter((c) => c.name.startsWith('versionierung:'))
        .map(({ name, status }) => [name.slice('versionierung:'.length), status]),
    );
  }

  it.each([
    ['nie eingeschaltet', {}],
    ['ausgesetzt', ausgesetzt],
  ])('scheitert an einem Bucket, in dem Überschreiben die Datei zerstörte (%s)', async (_, st) => {
    versionierung.set('general', st);
    expect(await ergebnis()).toEqual({ general: 'fail', 'staff-private': 'ok', eingang: 'ok' });
  });

  it('verlangt beim Rollback auf einen Stand ohne staff-private das Aussetzen, nur in general', async () => {
    expect(await ergebnis(true)).toMatchObject({ general: 'fail' });
    versionierung.set('general', {});
    expect(await ergebnis(true)).toMatchObject({ general: 'fail' });
    versionierung.set('general', ausgesetzt);
    expect(await ergebnis(true)).toEqual({ general: 'ok', 'staff-private': 'ok', eingang: 'ok' });
    versionierung.set('staff-private', ausgesetzt).set('eingang', ausgesetzt);
    expect(await ergebnis(true)).toEqual({
      general: 'ok',
      'staff-private': 'fail',
      eingang: 'fail',
    });
  });
});

describe('storage:roundtrip', () => {
  // Die Probe des Portals legt hier nichts ab; es zählt nur der Roundtrip.
  beforeEach(() => {
    h.portalDatei.mockRejectedValue(verweigert());
  });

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
