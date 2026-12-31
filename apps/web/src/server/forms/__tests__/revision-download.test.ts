// Fachkatalog: FORM-SCHEMA-SNAPSHOT-001, DOC-VERSION-IMMUTABILITY-001, DOC-PORTAL-SHARING-001.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
const h = vi.hoisted(() => ({
  context: vi.fn(),
  guard: vi.fn(),
  source: vi.fn(),
  send: vi.fn(),
  rate: vi.fn(),
  evidence: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));
vi.mock('@taxtronik/db', () => ({ withTenantContext: h.context }));
// R-05: S3 am Storage-Client mocken — der gemeinsame, prüfende Leseweg
// (fetchVerifiedObjectBytes) läuft echt mit.
vi.mock('@taxtronik/storage/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage/client')>()),
  s3: { send: h.send },
}));
vi.mock('@/server/actions/portal-action', () => ({ portalActionGuard: h.guard }));
vi.mock('@/server/rate-limit', () => ({ checkRateLimit: h.rate }));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.evidence } }));
vi.mock('@/server/logger', () => ({ log: { warn: h.logWarn, error: h.logError } }));
import { portalAccess } from '@/server/actions/portal-access';
import { formRevisionDownload } from '../revision-download';
const id = '11111111-1111-4111-8111-111111111111';
const bytes = Buffer.from('original');
const hash = createHash('sha256').update(bytes).digest();
const source = () => ({
  id,
  revisionId: 'revision',
  fieldKey: 'file',
  sha256: hash.toString('hex'),
  revision: {
    submission: { clientId: 'client' },
    answers: { file: { documentId: '11111111-1111-4111-8111-111111111111', fileName: 'old.pdf' } },
  },
  documentVersion: {
    id: 'old-version',
    storageBucket: 'bucket',
    storageKey: 'old-key',
    storageVersionId: 'old-storage-version',
    sha256: hash,
    sizeBytes: BigInt(bytes.length),
    scanStatus: 'CLEAN',
    scanCompletedAt: new Date() as Date | null,
    immutable: false,
    document: {
      id: 'document',
      clientId: 'client',
      deletedAt: null,
      sharedWithClientAt: new Date(),
      title: 'new.png',
      mimeType: 'image/png',
    },
  },
});
const guard = {
  ok: true,
  clientId: 'client',
  tenantId: 'tenant',
  ctx: { tenantId: 'tenant', actorType: 'CLIENT_CONTACT', actorId: 'contact' },
};
function body(value: Buffer) {
  return {
    Body: (async function* () {
      yield value;
    })(),
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  h.context.mockImplementation((_ctx, run) =>
    run({ formSubmissionRevisionFile: { findUnique: h.source } }),
  );
  h.guard.mockResolvedValue(guard);
  h.source.mockImplementation(async () => source());
  h.send.mockImplementation(async () => body(bytes));
  h.rate.mockResolvedValue({ ok: true });
});
describe('FORM-SCHEMA-SNAPSHOT-001 historical file delivery', () => {
  it('delivers the exact old storage version with frozen filename and checks authorization twice', async () => {
    const result = await formRevisionDownload(portalAccess, id);
    expect(result.status).toBe(200);
    expect(Buffer.from(await result.arrayBuffer())).toEqual(bytes);
    expect(h.send.mock.calls[0]![0].input).toEqual({
      Bucket: 'bucket',
      Key: 'old-key',
      VersionId: 'old-storage-version',
    });
    expect(result.headers.get('content-disposition')).toBe('attachment; filename="old.pdf"');
    expect(result.headers.get('content-type')).toBe('application/octet-stream');
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(h.guard).toHaveBeenCalledTimes(2);
    expect(h.evidence).toHaveBeenCalledOnce();
  });
  // Dateien der Stufe Ohne liegen im Bucket `general`; S3 vergibt dort keine Objektversion.
  it.each([
    { storageVersionId: null, immutable: false, status: 200 },
    { storageVersionId: null, immutable: true, status: 404 },
    { storageVersionId: ' ', immutable: false, status: 404 },
  ])(
    'Objektversion $storageVersionId, geschützt $immutable: Status $status',
    async ({ status, ...binding }) => {
      h.source.mockImplementation(async () => ({
        ...source(),
        documentVersion: { ...source().documentVersion, ...binding },
      }));

      const result = await formRevisionDownload(portalAccess, id);

      expect(result.status).toBe(status);
      if (status === 200) {
        expect(Buffer.from(await result.arrayBuffer())).toEqual(bytes);
        expect(h.send.mock.calls[0]![0].input).toEqual({ Bucket: 'bucket', Key: 'old-key' });
        expect(h.evidence).toHaveBeenCalledOnce();
      } else {
        expect(h.send).not.toHaveBeenCalled();
        expect(h.evidence).not.toHaveBeenCalled();
      }
    },
  );
  it('withholds bytes if access is revoked while storage is read', async () => {
    h.guard.mockResolvedValueOnce(guard).mockResolvedValueOnce({ ok: false });
    const result = await formRevisionDownload(portalAccess, id);
    expect(result.status).toBe(404);
    expect(await result.text()).toBe('');
    expect(h.evidence).not.toHaveBeenCalled();
  });
  it.each(['wrong hash', 'wrong size', 'oversized stream'])(
    'rejects %s without recording a completed download',
    async (kind) => {
      if (kind === 'wrong size')
        h.source.mockResolvedValue({
          ...source(),
          documentVersion: { ...source().documentVersion, sizeBytes: 3n },
        });
      else
        h.send.mockImplementation(async () =>
          body(kind === 'wrong hash' ? Buffer.from('modified') : Buffer.alloc(17)),
        );
      expect((await formRevisionDownload(portalAccess, id)).status).toBe(404);
      expect(h.evidence).not.toHaveBeenCalled();
      // F-05: eine nicht bestätigte Fassung bleibt für den Nutzer ein 404,
      // steht aber im Log (ohne Dateiname).
      expect(h.logWarn).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ component: 'form-revision-download', revisionFileId: id }),
        'form-revision-download: Fassung nicht lesbar',
      );
      expect(JSON.stringify(h.logWarn.mock.calls)).not.toContain('old.pdf');
    },
  );
  it('F-05: meldet und loggt einen Speicherausfall, aber keine fehlende Freigabe', async () => {
    h.send.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const response = await formRevisionDownload(portalAccess, id);
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: 'storage_unavailable',
      message: 'Die Datei ist derzeit nicht abrufbar. Bitte versuchen Sie es später erneut.',
    });
    expect(h.logError).toHaveBeenCalledWith(
      expect.objectContaining({ revisionFileId: id, err: 'connect ECONNREFUSED' }),
      'Objektspeicher: Datei nicht lesbar',
    );

    h.logError.mockClear();
    h.guard.mockResolvedValueOnce({ ok: false });
    expect((await formRevisionDownload(portalAccess, id)).status).toBe(404);
    expect(h.logError).not.toHaveBeenCalled();
    expect(h.logWarn).not.toHaveBeenCalled();
  });
  it.each(['unshared', 'deleted', 'quarantined', 'unfinished'])(
    'does not fetch an %s historical source',
    async (kind) => {
      const row = source();
      if (kind === 'quarantined') row.documentVersion.scanStatus = 'INFECTED';
      if (kind === 'unfinished') row.documentVersion.scanCompletedAt = null;
      h.source.mockResolvedValue({
        ...row,
        documentVersion: {
          ...row.documentVersion,
          document: {
            ...row.documentVersion.document,
            ...(kind === 'unshared' ? { sharedWithClientAt: null } : {}),
            ...(kind === 'deleted' ? { deletedAt: new Date() } : {}),
          },
        },
      });
      expect((await formRevisionDownload(portalAccess, id)).status).toBe(404);
      expect(h.send).not.toHaveBeenCalled();
    },
  );
});
