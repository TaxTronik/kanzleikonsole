// Object Store im Speicher für die Mandantenpost-DB-Suiten: gleiche Signaturen
// wie @taxtronik/storage, ohne S3 und ClamAV. `failCommits` lässt die nächsten
// Schreibvorgänge scheitern (Abbruch nach dem Journaleintrag). Uploads aus dem Portal
// landen im Eingang; den Abschluss durch den Worker stellt `schliesseUploadsAb` nach
// (upload-abschluss.ts).
import { createHash, randomUUID } from 'node:crypto';
import type {
  CommitDocumentResult,
  ObjectLockExtension,
  PreparedBytesCommit,
  ProtectionTier,
} from '@taxtronik/storage';
import { UploadRejectedError } from '@taxtronik/storage/errors';
import {
  gobdRetentionUntilFor,
  retentionForTier,
  retentionUntilForYears,
} from '@taxtronik/storage/service';

const BUCKET: Record<ProtectionTier, string> = { NONE: 'general', GWG: 'gwg', GOBD: 'gobd' };

export const memoryStorage = {
  objects: new Map<string, { bytes: Buffer; versionId: string | null }>(),
  failCommits: 0,
};

const keyOf = (ref: { targetBucket: string; targetKey: string }) =>
  `${ref.targetBucket}/${ref.targetKey}`;

export async function prepareBytesCommitWithTier(input: {
  fileData: Buffer;
  tier: ProtectionTier;
  tenantId: string;
  classification?: string;
  retentionYears?: number;
  retentionAnchor?: Date;
}): Promise<PreparedBytesCommit> {
  // Wie im echten Speicherpaket: individuelle Jahre nur für GOBD.
  if (input.retentionYears !== undefined && input.tier !== 'GOBD') {
    throw new UploadRejectedError('INVALID_RETENTION_YEARS', 'Nur für GOBD zulässig.');
  }
  const immutable = input.tier !== 'NONE';
  // Die Datenbank prüft die Frist eines Kontakts; deshalb rechnet hier das echte Paket.
  const fristGobd = input.retentionYears
    ? retentionUntilForYears(input.retentionYears, input.retentionAnchor)
    : gobdRetentionUntilFor(input.classification, input.retentionAnchor);
  return {
    tier: input.tier,
    tenantId: input.tenantId,
    targetBucket: BUCKET[input.tier],
    // Dieselbe Form wie im echten Paket; die Datenbank prüft sie.
    targetKey: `tenants/${input.tenantId}/${input.tier.toLowerCase()}/2026/01/${randomUUID()}.bin`,
    sha256: createHash('sha256').update(input.fileData).digest(),
    sizeBytes: BigInt(input.fileData.length),
    immutable,
    retentionUntil: input.tier === 'GOBD' ? fristGobd : retentionForTier(input.tier),
    detectedMime: 'application/pdf',
  };
}

function resultOf(
  prepared: PreparedBytesCommit,
  storageVersionId: string | null,
): CommitDocumentResult {
  return {
    targetBucket: prepared.targetBucket,
    targetKey: prepared.targetKey,
    storageVersionId,
    sha256: prepared.sha256,
    sizeBytes: prepared.sizeBytes,
    immutable: prepared.immutable,
    retentionUntil: prepared.retentionUntil,
    detectedMime: prepared.detectedMime,
  };
}

export async function commitPreparedBytes(input: {
  fileData: Buffer;
  prepared: PreparedBytesCommit;
}): Promise<CommitDocumentResult> {
  if (memoryStorage.failCommits > 0) {
    memoryStorage.failCommits -= 1;
    throw new Error('MEMORY_STORAGE_UNAVAILABLE');
  }
  const versionId = randomUUID();
  memoryStorage.objects.set(keyOf(input.prepared), { bytes: input.fileData, versionId });
  return resultOf(input.prepared, versionId);
}

export async function legeInEingang(input: {
  fileData: Buffer;
  prepared: PreparedBytesCommit;
}): Promise<void> {
  if (memoryStorage.failCommits > 0) {
    memoryStorage.failCommits -= 1;
    throw new Error('MEMORY_STORAGE_UNAVAILABLE');
  }
  memoryStorage.objects.set(`eingang/${input.prepared.targetKey}`, {
    bytes: input.fileData,
    versionId: randomUUID(),
  });
}

export async function recoverPreparedBytesCommit(
  prepared: PreparedBytesCommit,
): Promise<CommitDocumentResult | null> {
  const stored = memoryStorage.objects.get(keyOf(prepared));
  return stored ? resultOf(prepared, stored.versionId) : null;
}

/** Lock einer geschützten Fassung verlängern; verlangt wie S3 die exakte Objektversion. */
export async function extendObjectLockRetention(
  ref: { bucket: string; key: string; versionId: string },
  retainUntil: Date,
): Promise<ObjectLockExtension> {
  if (memoryStorage.objects.get(`${ref.bucket}/${ref.key}`)?.versionId !== ref.versionId) {
    throw new Error('MEMORY_STORAGE_NOT_FOUND');
  }
  return { status: 'VERLAENGERT', mode: 'COMPLIANCE', retainUntil };
}

export async function fetchVerifiedObjectBytes(ref: {
  bucket: string;
  key: string;
}): Promise<Buffer> {
  const stored = memoryStorage.objects.get(`${ref.bucket}/${ref.key}`);
  if (!stored) throw new Error('MEMORY_STORAGE_NOT_FOUND');
  return stored.bytes;
}

/** Abruf wie im echten Speicherpaket: nur mit passender Größe und passendem SHA-256. */
export async function streamVerifiedObject(
  ref: { bucket: string; key: string },
  expected: { sizeBytes: bigint; sha256: Uint8Array },
): Promise<{ body: ReadableStream<Uint8Array>; contentLength: number }> {
  const bytes = await fetchVerifiedObjectBytes(ref);
  const sha256 = createHash('sha256').update(bytes).digest();
  if (BigInt(bytes.length) !== expected.sizeBytes || !sha256.equals(expected.sha256)) {
    throw new Error('MEMORY_STORAGE_MISMATCH');
  }
  return { body: new Blob([new Uint8Array(bytes)]).stream(), contentLength: bytes.length };
}
