// Fachkatalog: CLIENT-ASSISTANCE-001
// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Fachkatalog: DOC-PORTAL-SHARING-001
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { beforeEach, describe, it, expect, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  tx: {} as Record<string, unknown>,
  persist: vi.fn(),
  guard: vi.fn(),
}));
// R-05: S3 am Storage-Client mocken — der gemeinsame, prüfende Leseweg läuft echt mit.
vi.mock('@taxtronik/storage/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage/client')>()),
  s3: { send: mocks.send },
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, fn: (tx: unknown) => unknown) => fn(mocks.tx),
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({
  checkStaffExportLimit: vi.fn().mockResolvedValue({ ok: true }),
  checkPortalWriteLimit: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock('@/server/documents/resumable-upload', () => ({
  persistResumableDocumentUpload: mocks.persist,
  ResumableDocumentUploadError: class extends Error {
    constructor(
      readonly phase: string,
      override readonly cause: unknown,
    ) {
      super(phase);
    }
  },
}));
vi.mock('../service', () => ({
  assistanceAccess: async () => ({
    ctx: { tenantId: 'tenant', actorId: 'actor', actorType: 'STAFF' },
    guardMutationTx: mocks.guard,
  }),
  assistanceDocumentWhere: (_surface: string, tenantId: string, clientId: string) => ({
    tenantId,
    clientId,
    deletedAt: null,
  }),
}));
import {
  archiveAssistance,
  readAssistanceBytes,
  assistanceRevisionTx,
  assistanceVersionTx,
} from '../outputs';
import { buildAssistanceSnapshot, assistanceSnapshotHash } from '../snapshot';
import { mitLesedienst } from '@taxtronik/lesedienst/testing';
import { PDFDocument } from 'pdf-lib';
import { ResumableDocumentUploadError } from '@/server/documents/resumable-upload';
import type { TxClient } from '@taxtronik/db';
import type { SurfaceAccess } from '@/server/actions/surface-access';
/** Den Zugriff entscheidet hier die Attrappe von `assistanceAccess`. */
const KANZLEI: SurfaceAccess = { surface: 'staff', guard: vi.fn() };
const id = '11111111-1111-4111-8111-111111111111';
const snapshot = buildAssistanceSnapshot(
  {
    id,
    title: 'Case',
    kind: 'PROCEDURE',
    revision: 1,
    status: 'SUBMITTED',
    answers: {},
    schemaSnapshot: { title: 'Original', version: 1, fields: [] },
    sourceDocumentVersionId: null,
    sourceHash: null,
    externalDocumentVersionId: null,
    externalDocumentHash: null,
    confirmedAt: null,
    reviewNote: null,
    reviewedByStaff: null,
  },
  new Date('2026-01-01Z'),
);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.guard.mockResolvedValue(undefined);
});
describe('CLIENT-ASSISTANCE-001 / DOC-UPLOAD-JOURNAL-001 exact stored output', () => {
  it('resumes the existing pending document instead of reserving another artifact', async () => {
    const create = vi.fn();
    mocks.tx = {
      clientAssistanceRevision: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'revision',
          snapshot,
          snapshotHash: assistanceSnapshotHash(snapshot),
        }),
      },
      clientAssistanceOutput: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'output',
          status: 'PENDING',
          snapshotHash: assistanceSnapshotHash(snapshot),
          documentVersionId: 'version',
          documentVersion: {
            documentId: 'stable-document',
            document: { sharedWithClientAt: null },
          },
        }),
        create,
      },
    };
    await archiveAssistance(KANZLEI, {
      id,
      clientId: id,
      kind: 'PROCEDURE',
      revision: 1,
      format: 'pdf',
    });
    expect(create).not.toHaveBeenCalled();
    expect(mocks.persist).toHaveBeenCalledWith(
      expect.objectContaining({
        resumeDocumentId: 'stable-document',
        storage: expect.objectContaining({
          tier: 'GOBD',
          retentionAnchor: new Date(snapshot.occurredAt),
        }),
      }),
    );
  });
  it('fails closed when stored revision content no longer matches its recorded hash', async () => {
    const tx = {
      clientAssistanceRevision: {
        findFirst: vi.fn().mockResolvedValue({
          snapshot: { ...snapshot, reviewNote: 'forged' },
          snapshotHash: assistanceSnapshotHash(snapshot),
        }),
      },
    } as unknown as TxClient;
    await expect(assistanceRevisionTx(tx, id, id, 'PROCEDURE', 1)).rejects.toThrow(
      'nicht konsistent',
    );
  });
  it('rejects another source hash even when a UUID resolved to a document', async () => {
    const tx = {
      documentVersion: { findFirst: vi.fn().mockResolvedValue({ sha256: Buffer.alloc(32, 1) }) },
    } as unknown as TxClient;
    await expect(
      assistanceVersionTx(tx, 'staff', 'tenant', id, id, '0'.repeat(64)),
    ).rejects.toThrow('nicht verfügbar');
  });
  it('loads the exact object-store version and verifies its bytes', async () => {
    const bytes = Buffer.from('fixed bytes');
    mocks.send.mockResolvedValue({ ContentLength: bytes.length, Body: Readable.from([bytes]) });
    await expect(
      readAssistanceBytes({
        storageBucket: 'bucket',
        storageKey: 'key',
        storageVersionId: 'exact-version',
        sizeBytes: BigInt(bytes.length),
        sha256: createHash('sha256').update(bytes).digest(),
      }),
    ).resolves.toEqual(bytes);
    expect(mocks.send.mock.calls[0]![0].input.VersionId).toBe('exact-version');
  });
  it('rejects truncated or tampered bytes and never returns a partial artifact', async () => {
    mocks.send.mockResolvedValue({ ContentLength: 3, Body: Readable.from([Buffer.from('bad')]) });
    await expect(
      readAssistanceBytes({
        storageBucket: 'bucket',
        storageKey: 'key',
        storageVersionId: null,
        sizeBytes: 3n,
        sha256: createHash('sha256').update('yes').digest(),
      }),
    ).rejects.toThrow('Integritätsprüfung');
  });
});

describe('CLIENT-ASSISTANCE-001 combined view of an uploaded receipt', () => {
  mitLesedienst();

  /** Ruft die kombinierte Ansicht ab und liefert die Bytes, die abgelegt würden. */
  async function kombiniert(original: Buffer, mimeType: string): Promise<Buffer> {
    const sha256 = createHash('sha256').update(original).digest();
    const bewirtung = {
      ...snapshot,
      kind: 'BEWIRTUNG',
      sourceVersionId: id,
      sourceHash: sha256.toString('hex'),
    };
    const snapshotHash = assistanceSnapshotHash(bewirtung);
    mocks.tx = {
      clientAssistanceRevision: {
        findFirst: async () => ({ id: 'revision', snapshot: bewirtung, snapshotHash }),
      },
      clientAssistanceOutput: { findFirst: async () => ({ id: 'output', snapshotHash }) },
      documentVersion: {
        findFirst: async () => ({
          storageBucket: 'bucket',
          storageKey: 'key',
          storageVersionId: 'version',
          sizeBytes: BigInt(original.length),
          sha256,
          mimeType,
          document: { mimeType },
        }),
      },
    };
    mocks.send.mockResolvedValue({
      ContentLength: original.length,
      Body: Readable.from([original]),
    });
    let abgelegt: Buffer | undefined;
    mocks.persist.mockImplementation(async (options: { readBytes(): Promise<Buffer> }) => {
      abgelegt = await options.readBytes().catch((cause: unknown) => {
        throw new ResumableDocumentUploadError('prepare', cause);
      });
    });
    await archiveAssistance(KANZLEI, {
      id,
      clientId: id,
      kind: 'BEWIRTUNG',
      revision: 1,
      format: 'merged',
    });
    return abgelegt!;
  }

  async function beleg(): Promise<Buffer> {
    const pdf = await PDFDocument.create();
    pdf.addPage([200, 300]);
    return Buffer.from(await pdf.save());
  }

  it('puts the original pages first and appends the supplement', async () => {
    const pdf = await PDFDocument.load(await kombiniert(await beleg(), 'application/pdf'));
    expect(pdf.getPageCount()).toBeGreaterThan(1);
    expect(pdf.getPage(0).getSize()).toEqual({ width: 200, height: 300 });
  });

  it('names the reason and stores nothing when the receipt was not read', async () => {
    await expect(kombiniert(Buffer.from('%PDF kaputt'), 'application/pdf')).rejects.toThrow(
      'Die Datei ist nicht lesbar',
    );
    await expect(kombiniert(Buffer.from('<svg/>'), 'image/svg+xml')).rejects.toThrow(
      'unterstützt PDF, JPEG und PNG',
    );
    const dienst = process.env.LESEDIENST_URL;
    process.env.LESEDIENST_URL = 'http://127.0.0.1:1';
    await expect(kombiniert(await beleg(), 'application/pdf'))
      .rejects.toThrow('Der Lesedienst ist gestört oder nicht erreichbar')
      .finally(() => (process.env.LESEDIENST_URL = dienst));
  });
});
