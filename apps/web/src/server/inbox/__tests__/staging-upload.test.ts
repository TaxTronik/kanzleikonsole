// Fachkatalog: DOC-UPLOAD-JOURNAL-001, PORTAL-INBOX-SUBMISSION-001
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JournaledUploadError } from '@taxtronik/db/journaled-upload';

const h = vi.hoisted(() => ({
  prepare: vi.fn(),
  store: vi.fn(),
  kick: vi.fn(),
  withTenant: vi.fn(),
  assertIdentity: vi.fn(),
  queryRaw: vi.fn(),
  batchFindFirst: vi.fn(),
  attachmentCreate: vi.fn(),
}));

vi.mock('@taxtronik/storage', () => ({
  prepareBytesCommitWithTier: h.prepare,
  legeInEingang: h.store,
}));
vi.mock('@taxtronik/db', () => ({ withTenantContext: h.withTenant }));
vi.mock('@/server/db/prisma-bytes', () => ({ prismaBytes: (value: Buffer) => value }));
vi.mock('@/server/mail/kick', () => ({ kickJob: h.kick }));
vi.mock('../access', () => ({ assertActivePortalInboxIdentityTx: h.assertIdentity }));

import { InboxUploadPolicyError, stageInboxAttachment } from '../staging-upload';

const prepared = {
  tier: 'NONE' as const,
  tenantId: 'tenant-1',
  targetBucket: 'general',
  targetKey: 'tenants/tenant-1/none/key-1',
  sha256: Buffer.from('abcd', 'hex'),
  sizeBytes: 4n,
  immutable: false,
  retentionUntil: null,
  detectedMime: 'application/pdf',
};
const actor = {
  context: { tenantId: 'tenant-1', actorId: 'contact-1', actorType: 'CLIENT_CONTACT' as const },
  tenantId: 'tenant-1',
  clientId: 'client-1',
  contactId: 'contact-1',
};
const lege = (inhalt = '%PDF-1.7', originalName = 'beleg.pdf') =>
  stageInboxAttachment({
    actor,
    batchId: 'batch-1',
    fileData: Buffer.from(inhalt),
    originalName,
  });
const reihenfolge = (mock: { mock: { invocationCallOrder: number[] } }) =>
  mock.mock.invocationCallOrder[0]!;

describe('Anlagen der Mandantenpost', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    h.withTenant.mockImplementation(async (_context, callback) =>
      callback({
        $queryRaw: h.queryRaw,
        portalInboxUploadBatch: { findFirst: h.batchFindFirst },
        portalInboxAttachment: { create: h.attachmentCreate },
      }),
    );
    h.prepare.mockResolvedValue(prepared);
    h.queryRaw.mockResolvedValue([{ id: 'batch-1' }]);
    h.batchFindFirst.mockResolvedValue({
      id: 'batch-1',
      attachments: [{ sizeBytes: 1n, position: 4 }],
    });
    h.attachmentCreate.mockResolvedValue({ id: 'attachment-1' });
  });

  it('legt die geprüfte Datei erst ab und trägt sie dann ohne Prüfergebnis ein', async () => {
    await expect(lege('%PDF-1.7', '../beleg.pdf')).resolves.toEqual({
      attachmentId: 'attachment-1',
      originalName: '.._beleg.pdf',
      mimeType: 'application/pdf',
      sizeBytes: '4',
    });

    expect(h.attachmentCreate).toHaveBeenCalledExactlyOnceWith({
      data: {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        batchId: 'batch-1',
        originalName: '.._beleg.pdf',
        mimeType: 'application/pdf',
        storageBucket: prepared.targetBucket,
        storageKey: prepared.targetKey,
        sha256: prepared.sha256,
        sizeBytes: 4n,
        position: 5,
      },
      select: { id: true },
    });
    expect(reihenfolge(h.prepare)).toBeLessThan(reihenfolge(h.store));
    expect(reihenfolge(h.store)).toBeLessThan(reihenfolge(h.attachmentCreate));
    expect(h.kick).toHaveBeenCalledExactlyOnceWith('uploadAbschluss');
    expect(reihenfolge(h.attachmentCreate)).toBeLessThan(reihenfolge(h.kick));
  });

  it('trägt nichts ein, wenn der Speicher ausfällt', async () => {
    h.store.mockRejectedValue(new Error('Speicher nicht erreichbar'));
    await expect(lege()).rejects.toMatchObject({ phase: 'store' });
    expect(h.attachmentCreate).not.toHaveBeenCalled();
    expect(h.kick).not.toHaveBeenCalled();
  });

  it('trägt nichts ein, wenn der Entwurf inzwischen geschlossen ist', async () => {
    h.batchFindFirst
      .mockResolvedValueOnce({ id: 'batch-1', attachments: [] })
      .mockResolvedValueOnce(null);
    await expect(lege()).rejects.toMatchObject({
      phase: 'commit',
      cause: expect.objectContaining({ code: 'BATCH_UNAVAILABLE' }),
    });
    expect(h.attachmentCreate).not.toHaveBeenCalled();
    expect(h.kick).not.toHaveBeenCalled();
  });

  it('lehnt verschlüsselte PDFs und nicht erlaubte Typen vor dem Ablegen ab', async () => {
    await expect(lege('%PDF-1.7\n1 0 obj << /Encrypt 2 0 R >>')).rejects.toMatchObject({
      name: 'JournaledUploadError',
      phase: 'prepare',
      cause: expect.objectContaining({ code: 'ENCRYPTED_PDF' }),
    } satisfies Partial<JournaledUploadError>);

    h.prepare.mockResolvedValueOnce({ ...prepared, detectedMime: 'application/zip' });
    await expect(lege('PK\u0003\u0004', 'archive.pdf')).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof JournaledUploadError &&
        error.cause instanceof InboxUploadPolicyError &&
        error.cause.code === 'TYPE_BLOCKED',
    );
    expect(h.store).not.toHaveBeenCalled();
    expect(h.attachmentCreate).not.toHaveBeenCalled();
  });
});
