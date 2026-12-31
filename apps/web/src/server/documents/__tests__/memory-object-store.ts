// Object Store im Speicher für DB-Suiten der Dokumentwege. Typerkennung,
// Zielbucket und Frist rechnet das echte Speicherpaket (ohne ClamAV); ersetzt sind
// nur Schreiben, Lesen und Löschen der Objekte. Uploads aus dem Portal landen im
// Eingang; den Abschluss durch den Worker stellt upload-abschluss.ts nach.
//
//   vi.mock('@taxtronik/storage', async (importOriginal) =>
//     (await import('…/memory-object-store')).memoryStorageModule(await importOriginal()),
//   );
import { createHash, randomUUID } from 'node:crypto';
import type * as Storage from '@taxtronik/storage';

type StorageModule = typeof Storage;

interface StoredObject {
  bytes: Buffer;
  versionId: string | null;
  retentionUntil: Date | null;
}

export const memoryObjects = {
  objects: new Map<string, StoredObject>(),
  deleted: [] as string[],
  prepared: [] as Array<Parameters<StorageModule['prepareBytesCommitWithTier']>[0]>,
  /** Läuft im bedingten PUT, also nach dem Journal und vor dem fachlichen Commit. */
  duringPut: null as null | ((key: string) => Promise<void>),
  reset(): void {
    this.deleted = [];
    this.prepared = [];
    this.duringPut = null;
  },
};

const locationOf = (bucket: string, key: string) => `${bucket}/${key}`;

/** Legt ein Objekt ohne Upload ab (Bestand). */
export function putMemoryObject(
  ref: { bucket: string; key: string; versionId?: string | null },
  bytes: Buffer,
): void {
  memoryObjects.objects.set(locationOf(ref.bucket, ref.key), {
    bytes,
    versionId: ref.versionId ?? null,
    retentionUntil: null,
  });
}

function read(
  ref: { bucket: string; key: string; versionId?: string | null },
  integrity: { sizeBytes?: bigint | number | null; sha256?: string | Uint8Array | null } = {},
): Buffer {
  const stored = memoryObjects.objects.get(locationOf(ref.bucket, ref.key));
  if (!stored) throw new Error('MEMORY_OBJECT_NOT_FOUND');
  if ((ref.versionId ?? null) !== stored.versionId) throw new Error('MEMORY_OBJECT_VERSION');
  const digest = createHash('sha256').update(stored.bytes).digest('hex');
  const expected =
    integrity.sha256 instanceof Uint8Array
      ? Buffer.from(integrity.sha256).toString('hex')
      : integrity.sha256;
  if (expected && expected !== digest) throw new Error('MEMORY_OBJECT_HASH');
  if (integrity.sizeBytes != null && Number(integrity.sizeBytes) !== stored.bytes.length) {
    throw new Error('MEMORY_OBJECT_SIZE');
  }
  return stored.bytes;
}

export function memoryStorageModule(actual: StorageModule): StorageModule {
  return {
    ...actual,
    prepareBytesCommitWithTier: async (input) => {
      memoryObjects.prepared.push(input);
      return actual.prepareBytesCommitWithTier({ ...input, skipScan: true });
    },
    commitPreparedBytes: async ({ fileData, prepared }) => {
      await memoryObjects.duringPut?.(prepared.targetKey);
      const storageVersionId = `object-${randomUUID()}`;
      memoryObjects.objects.set(locationOf(prepared.targetBucket, prepared.targetKey), {
        bytes: fileData,
        versionId: storageVersionId,
        retentionUntil: prepared.retentionUntil,
      });
      const { tier: _tier, tenantId: _tenantId, ...commit } = prepared;
      return { ...commit, storageVersionId };
    },
    legeInEingang: async ({ fileData, prepared }) => {
      await memoryObjects.duringPut?.(prepared.targetKey);
      memoryObjects.objects.set(locationOf('eingang', prepared.targetKey), {
        bytes: fileData,
        versionId: `object-${randomUUID()}`,
        retentionUntil: null,
      });
    },
    fetchVerifiedObjectBytes: async (ref, integrity) => Buffer.from(read(ref, integrity)),
    streamVerifiedObject: async (ref, integrity) => {
      const bytes = read(ref, integrity);
      return {
        body: new Response(new Uint8Array(bytes)).body!,
        contentLength: bytes.length,
        // Der Speicher legt jedes Objekt ohne eigenen Typ ab (service.ts).
        contentType: 'application/octet-stream',
      };
    },
    fetchObjectHead: async (ref) => read(ref).subarray(0, 4096),
    deleteObject: async (bucket, key) => {
      memoryObjects.deleted.push(locationOf(bucket, key));
      memoryObjects.objects.delete(locationOf(bucket, key));
    },
    deleteObjectVersion: async (bucket, key) => {
      memoryObjects.deleted.push(locationOf(bucket, key));
      memoryObjects.objects.delete(locationOf(bucket, key));
    },
  };
}
