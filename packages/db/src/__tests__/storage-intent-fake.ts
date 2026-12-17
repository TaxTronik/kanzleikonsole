// =============================================================================
// Testdouble für das gemeinsame Journal der Speicherabsichten
// (src/storage-intent.ts, src/journaled-upload.ts) ohne Datenbank.
//
// Bildet nach, was der Ablauf von Object Store und Storage-Orphan-Journal
// sieht: Vorbereiten (Hash, fester Schlüssel im Tenant-Präfix), bedingter PUT,
// Owner-Journal (`storage_orphan`) und den Abschluss über
// `app.settle_storage_intent` mit denselben Bedingungen wie die DB-Funktion
// (offen, unbeansprucht, gleiche Identität). Dass die echte Funktion so
// abschließt, belegt `storage-upload-intent.test.ts` gegen PostgreSQL.
// =============================================================================

import { createHash } from 'node:crypto';
import { vi } from 'vitest';
import type {
  CommittedStorageWrite,
  PreparedStorageWrite,
  StorageJournalOwner,
} from '../storage-intent';
import type { TxClient } from '../tenant-context';

export interface JournalZeile {
  id: string;
  tenantId: string;
  source: string;
  intent: boolean;
  storageBucket: string;
  storageKey: string;
  storageVersionId: string;
  sha256: Uint8Array;
  sizeBytes: bigint;
  immutable: boolean;
  retentionUntil: Date | null;
  failure: string | null;
  cleanupError: string | null;
  resolution: string | null;
  cleanedAt: Date | null;
  cleanupClaimedAt: Date | null;
}

type Bedingung = Record<string, unknown>;

function trifft(zeile: JournalZeile, bedingung: Bedingung): boolean {
  return Object.entries(bedingung).every(([feld, soll]) => {
    const ist = (zeile as unknown as Record<string, unknown>)[feld];
    if (soll && typeof soll === 'object' && 'in' in soll) {
      return (soll as { in: unknown[] }).in.includes(ist);
    }
    return ist === soll;
  });
}

const LEER: Omit<JournalZeile, 'id'> = {
  tenantId: '',
  source: '',
  intent: false,
  storageBucket: '',
  storageKey: '',
  storageVersionId: '',
  sha256: new Uint8Array(),
  sizeBytes: 0n,
  immutable: false,
  retentionUntil: null,
  failure: null,
  cleanupError: null,
  resolution: null,
  cleanedAt: null,
  cleanupClaimedAt: null,
};

export const FRIST = new Date(Date.UTC(2036, 0, 1));

export class SpeicherAttrappe {
  zeilen: JournalZeile[] = [];
  objekte: Array<{ bucket: string; key: string; versionId: string }> = [];
  /** Beobachtbare Schritte in Reihenfolge (journal, put, settle, …). */
  schritte: string[] = [];
  journalFehler: Error | null = null;
  putFehler: Error | null = null;
  updateFehler: Error | null = null;
  upsertFehler: Error | null = null;
  readonly log = { warn: vi.fn(), error: vi.fn() };
  private nr = 0;

  /** Vorbereitete Absicht mit festem Schlüssel im Tenant-Präfix (wie prepareBytesCommitWithTier). */
  vorbereitet(inhalt: Buffer | string, tenantId = 'tenant-1'): PreparedStorageWrite {
    const bytes = Buffer.from(inhalt);
    return {
      tenantId,
      targetBucket: 'gobd',
      targetKey: `tenants/${tenantId}/gobd/2026/12/objekt-${++this.nr}.bin`,
      sha256: createHash('sha256').update(bytes).digest(),
      sizeBytes: BigInt(bytes.length),
      immutable: true,
      retentionUntil: FRIST,
    };
  }

  /** Bedingter PUT (commitPreparedBytes): genau eine Version unter dem festen Schlüssel. */
  put = vi.fn(
    async (input: {
      fileData: Buffer;
      prepared: PreparedStorageWrite;
    }): Promise<CommittedStorageWrite> => {
      const { prepared } = input;
      this.schritte.push('put');
      if (this.putFehler) throw this.putFehler;
      const versionId = `version-${++this.nr}`;
      this.objekte.push({ bucket: prepared.targetBucket, key: prepared.targetKey, versionId });
      return {
        targetBucket: prepared.targetBucket,
        targetKey: prepared.targetKey,
        storageVersionId: versionId,
        sha256: prepared.sha256,
        sizeBytes: prepared.sizeBytes,
        immutable: prepared.immutable,
        retentionUntil: prepared.retentionUntil,
      };
    },
  );

  private readonly ownerFake = {
    $transaction: vi.fn(async (ops: Array<Promise<unknown>>) => Promise.all(ops)),
    storageOrphan: {
      create: vi.fn(async ({ data }: { data: Partial<JournalZeile> }) => {
        this.schritte.push('journal');
        if (this.journalFehler) throw this.journalFehler;
        const zeile: JournalZeile = { ...LEER, ...data, id: `absicht-${++this.nr}` };
        this.zeilen.push(zeile);
        return { id: zeile.id };
      }),
      updateMany: vi.fn(
        async ({ where, data }: { where: Bedingung; data: Partial<JournalZeile> }) => {
          if (this.updateFehler) throw this.updateFehler;
          const treffer = this.zeilen.filter((zeile) => trifft(zeile, where));
          for (const zeile of treffer) Object.assign(zeile, data);
          this.schritte.push(`update:${treffer.length}`);
          return { count: treffer.length };
        },
      ),
      upsert: vi.fn(
        async (input: {
          where: { storageBucket_storageKey_storageVersionId: Bedingung };
          create: Partial<JournalZeile>;
          update: Partial<JournalZeile>;
        }) => {
          this.schritte.push('kompensation');
          if (this.upsertFehler) throw this.upsertFehler;
          const schluessel = input.where.storageBucket_storageKey_storageVersionId;
          const vorhanden = this.zeilen.find((zeile) => trifft(zeile, schluessel));
          if (vorhanden) return Object.assign(vorhanden, input.update);
          const zeile: JournalZeile = { ...LEER, ...input.create, id: `orphan-${++this.nr}` };
          this.zeilen.push(zeile);
          return zeile;
        },
      ),
    },
  };

  /** Owner-Verbindung mit der Teilmenge von `storage_orphan`, die das Journal nutzt. */
  get owner(): StorageJournalOwner {
    return this.ownerFake as unknown as StorageJournalOwner;
  }

  get ownerMocks() {
    return this.ownerFake;
  }

  /** `tx.$executeRaw` für `app.settle_storage_intent` (Bedingungen der DB-Funktion). */
  readonly executeRaw = vi.fn(
    async (teile: TemplateStringsArray, ...werte: unknown[]): Promise<number> => {
      const sql = teile.join('?');
      if (!sql.includes('app.settle_storage_intent')) {
        throw new Error(`storage-intent-fake: unerwartetes SQL ${sql}`);
      }
      const [id, bucket, key, version] = werte as [string, string, string, string];
      this.schritte.push('settle');
      const zeile = this.zeilen.find(
        (z) =>
          z.id === id &&
          z.intent &&
          z.cleanedAt === null &&
          z.cleanupClaimedAt === null &&
          z.storageBucket === bucket &&
          z.storageKey === key &&
          (z.storageVersionId === '' || z.storageVersionId === version),
      );
      if (!zeile) throw new Error('STORAGE_INTENT_NOT_OPEN: Speicherabsicht ist nicht mehr offen.');
      Object.assign(zeile, {
        storageVersionId: version,
        resolution: 'REFERENCED',
        cleanedAt: new Date(),
      });
      return 1;
    },
  );

  /** Transaktionsclient für Abschluss und fachlichen Commit. */
  get tx(): TxClient {
    return { $executeRaw: this.executeRaw } as unknown as TxClient;
  }

  offeneAbsichten(): JournalZeile[] {
    return this.zeilen.filter((zeile) => zeile.intent && zeile.cleanedAt === null);
  }
}
