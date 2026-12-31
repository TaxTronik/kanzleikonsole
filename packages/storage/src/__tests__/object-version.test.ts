import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';

const h = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock('../client', () => ({
  s3: { send: h.send },
  getBucketForTier: vi.fn((tier: string) => `bucket-${tier.toLowerCase()}`),
}));

import {
  commitPreparedBytes,
  deleteObjectVersion,
  NULL_VERSION_ID,
  prepareBytesCommitWithTier,
  recoverPreparedBytesCommit,
  fetchObjectBytes,
  streamVerifiedObject,
} from '../service';

beforeEach(() => {
  vi.clearAllMocks();
});

/** Vorbereiten und Schreiben eines selbst erzeugten Belegs, ohne Journal dazwischen. */
async function commitBytes(fileData: Buffer, classification?: string) {
  const prepared = await prepareBytesCommitWithTier({
    fileData,
    tier: 'GOBD',
    tenantId: 'tenant-1',
    skipScan: true,
    classification,
  });
  return commitPreparedBytes({ fileData, prepared });
}

describe('S3-Objektversionen', () => {
  it.each(['bytes', 'stream'])(
    'DOC-VERSION-IMMUTABILITY-001: liest gebundene Bytes trotz neuerer S3-Version (%s)',
    async (mode) => {
      const original = Buffer.from('bound original');
      h.send.mockImplementation(async (command: GetObjectCommand) => {
        const bytes =
          command.input.VersionId === 'bound-version'
            ? original
            : Buffer.from('new malicious version');
        return { Body: Readable.from([bytes]), ContentLength: bytes.length };
      });
      const bytes =
        mode === 'bytes'
          ? await fetchObjectBytes('gobd', 'same-key', 'bound-version')
          : Buffer.from(
              await new Response(
                (
                  await streamVerifiedObject(
                    { bucket: 'gobd', key: 'same-key', versionId: 'bound-version' },
                    { sizeBytes: original.length },
                  )
                ).body,
              ).arrayBuffer(),
            );
      expect(bytes).toEqual(original);
      expect(h.send.mock.calls[0]![0].input).toEqual({
        Bucket: 'gobd',
        Key: 'same-key',
        VersionId: 'bound-version',
      });
    },
  );

  it.each(['bytes', 'stream'])(
    'DOC-VERSION-IMMUTABILITY-001: kein Fallback bei fehlender gebundener Version (%s)',
    async (mode) => {
      h.send.mockRejectedValueOnce(new Error('NoSuchVersion'));
      await expect(
        mode === 'bytes'
          ? fetchObjectBytes('gobd', 'same-key', 'missing-version')
          : streamVerifiedObject({ bucket: 'gobd', key: 'same-key', versionId: 'missing-version' }),
      ).rejects.toThrow('NoSuchVersion');
      expect(h.send).toHaveBeenCalledTimes(1);
    },
  );

  it('übernimmt die VersionId eines geschützten Uploads in das Commit-Ergebnis', async () => {
    h.send.mockResolvedValueOnce({ VersionId: 'version-123' });

    const result = await commitBytes(Buffer.from('intern erzeugter Beleg'), 'GOBD_INVOICE');

    expect(result.storageVersionId).toBe('version-123');
    expect(h.send.mock.calls[0]![0]).toBeInstanceOf(PutObjectCommand);
  });

  it('persistiert einen vorbereitbaren Schlüssel vor dem eigentlichen Upload', async () => {
    const bytes = Buffer.from('%PDF-1.7\nVollmacht');
    const prepared = await prepareBytesCommitWithTier({
      fileData: bytes,
      tier: 'GOBD',
      tenantId: 'tenant-1',
      skipScan: true,
      classification: 'GOBD_CONTRACT',
    });

    expect(h.send).not.toHaveBeenCalled();
    expect(prepared.targetKey).toMatch(/^tenants\/tenant-1\/gobd\//);

    h.send.mockResolvedValueOnce({ VersionId: 'version-prepared' });
    const result = await commitPreparedBytes({ fileData: bytes, prepared });

    const put = h.send.mock.calls[0]![0] as PutObjectCommand;
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect(put.input.Bucket).toBe(prepared.targetBucket);
    expect(put.input.Key).toBe(prepared.targetKey);
    expect(put.input.Body).toBe(bytes);
    expect(put.input.IfNoneMatch).toBe('*');
    expect(put.input.ObjectLockMode).toBe('COMPLIANCE');
    expect(put.input.ObjectLockRetainUntilDate).toEqual(prepared.retentionUntil);
    expect(result).toEqual(
      expect.objectContaining({
        targetKey: prepared.targetKey,
        storageVersionId: 'version-prepared',
      }),
    );
  });

  it('weist nach dem Prepare veränderte Bytes vor dem Object Store ab', async () => {
    const prepared = await prepareBytesCommitWithTier({
      fileData: Buffer.from('%PDF-1.7\nOriginal'),
      tier: 'GOBD',
      tenantId: 'tenant-1',
      skipScan: true,
    });

    await expect(
      commitPreparedBytes({ fileData: Buffer.from('%PDF-1.7\nManipuliert'), prepared }),
    ).rejects.toThrow('PREPARED_UPLOAD_MISMATCH');
    expect(h.send).not.toHaveBeenCalled();
  });

  it('übernimmt nach verlorener PUT-Antwort exakt die bereits gespeicherte Version', async () => {
    const bytes = Buffer.from('%PDF-1.7\nVollmacht');
    const prepared = await prepareBytesCommitWithTier({
      fileData: bytes,
      tier: 'GOBD',
      tenantId: 'tenant-1',
      skipScan: true,
    });
    h.send
      .mockRejectedValueOnce(new Error('PUT response lost'))
      .mockResolvedValueOnce({
        IsTruncated: false,
        Versions: [{ Key: prepared.targetKey, VersionId: 'version-recovered', IsLatest: true }],
      })
      .mockResolvedValueOnce({
        ContentLength: bytes.length,
        Body: Readable.from([bytes]),
      });

    const result = await commitPreparedBytes({ fileData: bytes, prepared });

    expect(result.storageVersionId).toBe('version-recovered');
    const put = h.send.mock.calls[0]![0] as PutObjectCommand;
    expect(put.input.IfNoneMatch).toBe('*');
    const get = h.send.mock.calls[2]![0] as { input: Record<string, unknown> };
    expect(get.input).toEqual({
      Bucket: prepared.targetBucket,
      Key: prepared.targetKey,
      VersionId: 'version-recovered',
    });
  });

  it('bricht bei mehreren Versionen unter demselben Intent-Key fail-closed ab', async () => {
    const prepared = await prepareBytesCommitWithTier({
      fileData: Buffer.from('%PDF-1.7\nVollmacht'),
      tier: 'GOBD',
      tenantId: 'tenant-1',
      skipScan: true,
    });
    h.send.mockResolvedValueOnce({
      IsTruncated: false,
      Versions: [
        { Key: prepared.targetKey, VersionId: 'version-1' },
        { Key: prepared.targetKey, VersionId: 'version-2' },
      ],
    });

    await expect(recoverPreparedBytesCommit(prepared)).rejects.toThrow(
      'PREPARED_UPLOAD_MULTIPLE_VERSIONS',
    );
  });

  // Fachkatalog: DOC-UPLOAD-JOURNAL-001
  // `general` war bis Ende 2026 nicht versioniert: S3 nennt für Dateien aus dieser Zeit die
  // Nullversion. Unter dem Intent-Key liegt höchstens ein Objekt.
  it('findet den Upload im nicht versionierten Bucket und prüft seine Bytes', async () => {
    const bytes = Buffer.from('%PDF-1.7\nAnlage');
    const prepared = await prepareBytesCommitWithTier({
      fileData: bytes,
      tier: 'NONE',
      tenantId: 'tenant-1',
      skipScan: true,
    });
    const listed = { Versions: [{ Key: prepared.targetKey, VersionId: 'null', IsLatest: true }] };
    h.send.mockResolvedValueOnce(listed).mockResolvedValueOnce({
      ContentLength: bytes.length,
      Body: Readable.from([bytes]),
    });

    const recovered = await recoverPreparedBytesCommit(prepared);

    expect(recovered).toMatchObject({ targetKey: prepared.targetKey, storageVersionId: null });
    expect((h.send.mock.calls[1]![0] as { input: object }).input).toEqual({
      Bucket: prepared.targetBucket,
      Key: prepared.targetKey,
    });

    h.send.mockResolvedValueOnce(listed).mockResolvedValueOnce({
      ContentLength: bytes.length,
      Body: Readable.from([Buffer.from('%PDF-1.7\nFremde')]),
    });
    await expect(recoverPreparedBytesCommit(prepared)).rejects.toThrow('PREPARED_UPLOAD_MISMATCH');
  });

  it('verlangt für geschützte Uploads weiterhin eine echte Version', async () => {
    const prepared = await prepareBytesCommitWithTier({
      fileData: Buffer.from('%PDF-1.7\nVollmacht'),
      tier: 'GOBD',
      tenantId: 'tenant-1',
      skipScan: true,
    });
    h.send.mockResolvedValueOnce({ Versions: [{ Key: prepared.targetKey, VersionId: 'null' }] });

    await expect(recoverPreparedBytesCommit(prepared)).rejects.toThrow(
      'STORAGE_VERSION_ID_MISSING',
    );
  });

  it('findet die Upload-Version auch auf einer paginierten Folgeseite', async () => {
    h.send
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        IsTruncated: true,
        NextKeyMarker: 'tenant/document.bin',
        NextVersionIdMarker: 'older-version',
        Versions: [],
      })
      .mockImplementationOnce(async (command: ListObjectVersionsCommand) => ({
        IsTruncated: false,
        Versions: [
          {
            Key: command.input.Prefix,
            IsLatest: true,
            VersionId: 'version-from-page-2',
          },
        ],
      }));

    const result = await commitBytes(Buffer.from('intern erzeugter Beleg'));

    expect(result.storageVersionId).toBe('version-from-page-2');
    const secondList = h.send.mock.calls[2]![0] as ListObjectVersionsCommand;
    expect(secondList.input.KeyMarker).toBe('tenant/document.bin');
    expect(secondList.input.VersionIdMarker).toBe('older-version');
  });

  it('löscht exakt per VersionId und verifiziert die vollständige Abwesenheit', async () => {
    h.send.mockResolvedValueOnce({}).mockResolvedValueOnce({ Versions: [], DeleteMarkers: [] });

    await deleteObjectVersion('gwg', 'tenant/document.bin', 'version-123', {
      bypassGovernanceRetention: true,
    });

    const deleteCommand = h.send.mock.calls[0]![0] as DeleteObjectCommand;
    expect(deleteCommand).toBeInstanceOf(DeleteObjectCommand);
    expect(deleteCommand.input).toEqual({
      Bucket: 'gwg',
      Key: 'tenant/document.bin',
      VersionId: 'version-123',
      BypassGovernanceRetention: true,
    });
    expect(h.send.mock.calls[1]![0]).toBeInstanceOf(ListObjectVersionsCommand);
  });

  it('löscht im nicht versionierten Bucket die Nullversion und belegt die Abwesenheit', async () => {
    h.send.mockResolvedValueOnce({}).mockResolvedValueOnce({});
    await deleteObjectVersion('general', 'tenant/anlage.bin', NULL_VERSION_ID);
    expect((h.send.mock.calls[0]![0] as DeleteObjectCommand).input).toEqual({
      Bucket: 'general',
      Key: 'tenant/anlage.bin',
      VersionId: 'null',
    });

    h.send.mockResolvedValueOnce({}).mockResolvedValueOnce({
      Versions: [{ Key: 'tenant/anlage.bin', VersionId: 'null' }],
    });
    await expect(
      deleteObjectVersion('general', 'tenant/anlage.bin', NULL_VERSION_ID),
    ).rejects.toThrow('STORAGE_DELETE_INCOMPLETE');
  });

  it('akzeptiert andere legitime Versionen desselben Schlüssels', async () => {
    h.send.mockResolvedValueOnce({}).mockResolvedValueOnce({
      Versions: [{ Key: 'tenant/document.bin', VersionId: 'older-version' }],
      DeleteMarkers: [],
    });

    await expect(
      deleteObjectVersion('gwg', 'tenant/document.bin', 'version-123'),
    ).resolves.toBeUndefined();
  });

  it('prüft auch Folgeseiten auf die verbliebene Zielversion', async () => {
    h.send
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        IsTruncated: true,
        NextKeyMarker: 'tenant/document.bin',
        NextVersionIdMarker: 'older-version',
        Versions: [],
        DeleteMarkers: [],
      })
      .mockResolvedValueOnce({
        IsTruncated: false,
        Versions: [{ Key: 'tenant/document.bin', VersionId: 'version-123' }],
      });

    await expect(deleteObjectVersion('gwg', 'tenant/document.bin', 'version-123')).rejects.toThrow(
      'STORAGE_DELETE_INCOMPLETE',
    );
  });
});
