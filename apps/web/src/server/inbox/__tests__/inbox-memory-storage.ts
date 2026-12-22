// Object Store im Speicher für die Mandantenpost-DB-Suiten: gleiche Signaturen
// wie @taxtronik/storage, ohne S3 und ClamAV. `failCommits` lässt die nächsten
// Schreibvorgänge scheitern (Abbruch nach dem Journaleintrag). Wie im
// ausgelieferten Speicher (infra/scripts/init-storage.sh) vergibt nur der
// geschützte Bucket Versionen; `general` (Schutzstufe NONE) ist nicht versioniert.
import { createHash, randomUUID } from 'node:crypto';
import type {
  CommitDocumentResult,
  ObjectLockExtension,
  PreparedBytesCommit,
  ProtectionTier,
} from '@taxtronik/storage';
import { UploadRejectedError } from '@taxtronik/storage/errors';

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
  retentionYears?: number;
}): Promise<PreparedBytesCommit> {
  // Wie im echten Speicherpaket: individuelle Jahre nur für GOBD.
  if (input.retentionYears !== undefined && input.tier !== 'GOBD') {
    throw new UploadRejectedError('INVALID_RETENTION_YEARS', 'Nur für GOBD zulässig.');
  }
  const immutable = input.tier !== 'NONE';
  return {
    tier: input.tier,
    tenantId: input.tenantId,
    targetBucket: `memory-${input.tier.toLowerCase()}`,
    targetKey: `tenants/${input.tenantId}/${input.tier.toLowerCase()}/${randomUUID()}`,
    sha256: createHash('sha256').update(input.fileData).digest(),
    sizeBytes: BigInt(input.fileData.length),
    immutable,
    retentionUntil: immutable ? new Date(Date.now() + 11 * 366 * 86_400_000) : null,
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
  const versionId = input.prepared.immutable ? randomUUID() : null;
  memoryStorage.objects.set(keyOf(input.prepared), { bytes: input.fileData, versionId });
  return resultOf(input.prepared, versionId);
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
