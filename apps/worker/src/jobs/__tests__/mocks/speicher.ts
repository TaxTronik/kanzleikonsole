// Objektspeicher und Virenscanner im Arbeitsspeicher für Suiten mit Datenbank. Schutzstufe, Frist
// und Schlüssel rechnet das echte Speicherpaket; dessen Zugriffe auf S3 prüfen seine eigenen Tests.
import { createHash, randomUUID } from 'node:crypto';
import type * as Speicherpaket from '@taxtronik/storage';
import type { StoredObjectIntegrity } from '@taxtronik/storage';
import { StoredObjectError, UploadRejectedError } from '@taxtronik/storage/errors';

interface Objekt {
  bytes: Buffer;
  versionId: string;
  retentionUntil: Date | null;
  geaendertAm: Date;
}

export const speicher = {
  /** `<bucket>/<schlüssel>` */
  objekte: new Map<string, Objekt>(),
  /** Inhalte mit diesem Text meldet der Scanner als befallen. */
  befallen: 'BEFALLEN',
  /** Der Speicher antwortet auf nichts. */
  gestoert: false,
  /** Läuft bei jedem Scan. */
  beimScan: undefined as ((inhalt: string) => Promise<void>) | undefined,
  /** Läuft nach jedem Ablegen am Ziel. */
  nachAblage: undefined as (() => Promise<void>) | undefined,
  lege(bucket: string, key: string, inhalt: string, geaendertAm = new Date()): Buffer {
    const bytes = Buffer.from(inhalt);
    this.objekte.set(`${bucket}/${key}`, {
      bytes,
      versionId: randomUUID(),
      retentionUntil: null,
      geaendertAm,
    });
    return createHash('sha256').update(bytes).digest();
  },
  leere() {
    this.objekte.clear();
    this.gestoert = false;
    this.beimScan = undefined;
    this.nachAblage = undefined;
  },
};

const passt = (bytes: Buffer, { sizeBytes, sha256 }: StoredObjectIntegrity = {}) => {
  const ist = createHash('sha256').update(bytes).digest('hex');
  const soll = typeof sha256 === 'string' ? sha256 : Buffer.from(sha256 ?? []).toString('hex');
  return bytes.length === Number(sizeBytes) && ist === soll;
};

export async function mitSpeicher(
  laden: () => Promise<typeof Speicherpaket>,
): Promise<typeof Speicherpaket> {
  const echt = await laden();
  const hole = ({ bucket, key }: { bucket: string; key: string }) => {
    if (speicher.gestoert) throw new Error('connect ECONNREFUSED');
    return speicher.objekte.get(`${bucket}/${key}`);
  };
  const holeSicher = (ref: { bucket: string; key: string }) => {
    const objekt = hole(ref);
    if (!objekt) throw Object.assign(new Error('Probe'), { name: 'NoSuchKey' });
    return objekt;
  };
  return {
    ...echt,
    assertBucketReachable: async (bucket) => void hole({ bucket, key: '' }),
    prepareBytesCommitWithTier: async (input) => {
      await speicher.beimScan?.(input.fileData.toString());
      if (input.fileData.includes(speicher.befallen)) {
        throw new UploadRejectedError('INFECTED', 'Probe');
      }
      return echt.prepareBytesCommitWithTier({ ...input, skipScan: true });
    },
    commitPreparedBytes: async ({ fileData, prepared }) => {
      const ort = `${prepared.targetBucket}/${prepared.targetKey}`;
      const vorhanden = speicher.objekte.get(ort);
      if (vorhanden && !passt(vorhanden.bytes, prepared)) throw new Error('fremder Inhalt');
      const objekt = vorhanden ?? {
        bytes: fileData,
        versionId: randomUUID(),
        retentionUntil: prepared.retentionUntil,
        geaendertAm: new Date(),
      };
      if (objekt.retentionUntil?.getTime() !== prepared.retentionUntil?.getTime()) {
        throw new Error('abweichende Frist');
      }
      speicher.objekte.set(ort, objekt);
      await speicher.nachAblage?.();
      const { tier: _tier, tenantId: _tenantId, ...commit } = prepared;
      return { ...commit, storageVersionId: objekt.versionId };
    },
    recoverPreparedBytesCommit: async (prepared) => {
      const objekt = hole({ bucket: prepared.targetBucket, key: prepared.targetKey });
      if (!objekt) return null;
      if (!passt(objekt.bytes, prepared)) throw new Error('fremder Inhalt');
      const { tier: _tier, tenantId: _tenantId, ...commit } = prepared;
      return { ...commit, storageVersionId: objekt.versionId };
    },
    fetchObjectHead: async (ref) => holeSicher(ref).bytes,
    fetchVerifiedObjectBytes: async (ref, soll) => {
      const objekt = holeSicher(ref);
      if (!passt(objekt.bytes, soll)) throw new StoredObjectError('HASH_MISMATCH', 'Probe');
      return Buffer.from(objekt.bytes);
    },
    liesAusEingang: async ({ key, ...soll }) => {
      const objekt = speicher.objekte.get(`eingang/${key}`);
      if (!objekt) return 'fehlt';
      return passt(objekt.bytes, soll) ? objekt.bytes : 'abweichend';
    },
    loescheAusEingang: async (key) => void speicher.objekte.delete(`eingang/${key}`),
    eingangSchluessel: async function* () {
      yield [...speicher.objekte]
        .filter(([ort]) => ort.startsWith('eingang/'))
        .map(([ort, { geaendertAm }]) => ({ key: ort.slice('eingang/'.length), geaendertAm }));
    },
  };
}
