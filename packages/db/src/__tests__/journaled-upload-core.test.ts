// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Fachkatalog: DOC-OBJECT-LOCK-001
// Fachkatalog: FIBU-NACHWEIS-001
// =============================================================================
// Gemeinsamer Journal-first-Ablauf (src/journaled-upload.ts) für Web und
// Worker, ohne Datenbank: Reihenfolge Vorprüfung, Vorbereitung, Journal, PUT,
// Nachprüfung, Commit und Abschluss; Ablauf ohne Vorprüfung (Worker); jede
// Phase hüllt ihren Fehler ein; nach gescheitertem Commit bleibt die Absicht
// mit gebundener Version offen; ein nicht übernommenes Objekt bleibt für den
// Cleanup-Worker offen. Dazu Dokument und erste Version mit der Frist des
// Storage-Commits.
// =============================================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  JournaledUploadError,
  createDocumentVersion,
  createDocumentWithVersion,
  runJournaledUpload,
  runJournaledUploads,
  uploadFailureCause,
  type JournaledUploadOptions,
  type JournaledUploadsOptions,
} from '../journaled-upload';
import {
  createStorageIntentJournal,
  type CommittedStorageWrite,
  type PreparedStorageWrite,
} from '../storage-intent';
import type { TxClient } from '../tenant-context';
import { anwendungAbgewiesen } from '../testing/db-fehler';
import { FRIST, SpeicherAttrappe } from './storage-intent-fake';

type Geprueft = { stand: string } | undefined;
type Optionen = JournaledUploadOptions<
  Geprueft,
  { dokumentId: string },
  PreparedStorageWrite,
  CommittedStorageWrite
>;

let speicher: SpeicherAttrappe;
let runTx: ReturnType<typeof vi.fn>;

function optionen(ueber: Partial<Optionen> = {}): Optionen {
  return {
    tenantId: 'tenant-1',
    source: 'test.upload',
    journal: createStorageIntentJournal({
      transaction: speicher.transaction,
      log: speicher.log,
      put: speicher.put,
    }),
    runTx: runTx as unknown as Optionen['runTx'],
    check: vi.fn(async (_tx: TxClient, phase: 'pre' | 'post') => {
      speicher.schritte.push(`check:${phase}`);
      return { stand: phase };
    }),
    readBytes: vi.fn(async () => {
      speicher.schritte.push('read');
      return Buffer.from('%PDF-1.7 beleg');
    }),
    prepare: vi.fn(async ({ bytes }: { bytes: Buffer }) => {
      speicher.schritte.push('prepare');
      return speicher.vorbereitet(bytes);
    }),
    commitTx: vi.fn(async () => {
      speicher.schritte.push('commit');
      return { dokumentId: 'doc-1' };
    }),
    ...ueber,
  };
}

beforeEach(() => {
  speicher = new SpeicherAttrappe();
  runTx = vi.fn(async (fn: (tx: TxClient) => Promise<unknown>) => fn(speicher.tx));
});

describe('runJournaledUpload', () => {
  it('journalisiert vor dem PUT und schließt die Absicht in der Commit-Transaktion ab', async () => {
    const o = optionen();
    const ergebnis = await runJournaledUpload(o);

    expect(ergebnis).toMatchObject({ result: { dokumentId: 'doc-1' }, referenced: true });
    expect(ergebnis.commit.storageVersionId).toBe(speicher.objekte[0]!.versionId);
    expect(speicher.schritte).toEqual([
      'check:pre',
      'read',
      'prepare',
      'journal',
      'put',
      'check:post',
      'commit',
      'settle',
    ]);
    expect(o.check).toHaveBeenLastCalledWith(speicher.tx, 'post', { stand: 'pre' });
    expect(o.commitTx).toHaveBeenCalledWith(speicher.tx, {
      commit: ergebnis.commit,
      checked: { stand: 'post' },
    });
    expect(speicher.zeilen).toEqual([
      expect.objectContaining({
        source: 'test.upload',
        intent: true,
        resolution: 'REFERENCED',
        storageVersionId: speicher.objekte[0]!.versionId,
      }),
    ]);
    expect(runTx).toHaveBeenCalledTimes(2);
  });

  it('läuft ohne Vorprüfung mit nur einer Transaktion (Worker: Vorprüfung vor dem Download)', async () => {
    const o = optionen({ check: undefined });
    await runJournaledUpload(o);

    expect(runTx).toHaveBeenCalledTimes(1);
    expect(o.readBytes).toHaveBeenCalledWith(undefined);
    expect(o.commitTx).toHaveBeenCalledWith(speicher.tx, {
      commit: expect.any(Object),
      checked: undefined,
    });
    expect(speicher.schritte).toEqual(['read', 'prepare', 'journal', 'put', 'commit', 'settle']);
  });

  it('bricht vor Scan, Journal und Object-Write ab, wenn die Vorprüfung scheitert', async () => {
    const ursache = new Error('CLIENT_NOT_FOUND');
    const fehler = await anwendungAbgewiesen(
      runJournaledUpload(optionen({ check: vi.fn().mockRejectedValue(ursache) })),
      { klasse: JournaledUploadError, meldung: /^CLIENT_NOT_FOUND$/ },
    );

    expect((fehler as JournaledUploadError).phase).toBe('check');
    expect(uploadFailureCause(fehler)).toBe(ursache);
    expect(speicher.schritte).toEqual([]);
  });

  it('schreibt weder Journal noch Objekt, wenn die Vorbereitung scheitert', async () => {
    const ursache = new Error('INFECTED: Datei wurde von ClamAV als infiziert markiert.');
    const fehler = await anwendungAbgewiesen(
      runJournaledUpload(optionen({ prepare: vi.fn().mockRejectedValue(ursache) })),
      { klasse: JournaledUploadError, meldung: /^INFECTED/ },
    );

    expect((fehler as JournaledUploadError).phase).toBe('prepare');
    expect(uploadFailureCause(fehler)).toBe(ursache);
    expect(speicher.zeilen).toEqual([]);
    expect(speicher.objekte).toEqual([]);
  });

  it('ruft afterPrepare nach Scan und Hash, vor dem Journal', async () => {
    const afterPrepare = vi.fn(() => {
      speicher.schritte.push('afterPrepare');
    });
    await runJournaledUpload(optionen({ afterPrepare }));

    expect(speicher.schritte.slice(0, 5)).toEqual([
      'check:pre',
      'read',
      'prepare',
      'afterPrepare',
      'journal',
    ]);
  });

  it('schreibt kein Objekt, wenn das Journal scheitert', async () => {
    speicher.journalFehler = new Error('owner down');
    const fehler = await anwendungAbgewiesen(runJournaledUpload(optionen()), {
      klasse: JournaledUploadError,
      meldung: /^owner down$/,
    });

    expect((fehler as JournaledUploadError).phase).toBe('journal');
    expect(speicher.objekte).toEqual([]);
  });

  it('lehnt eine Absicht mit fremdem Tenant-Präfix vor dem Journal ab', async () => {
    const fehler = await anwendungAbgewiesen(
      runJournaledUpload(
        optionen({ prepare: vi.fn(async () => speicher.vorbereitet('x', 'tenant-2')) }),
      ),
      { klasse: JournaledUploadError, meldung: /STORAGE_INTENT_TENANT_MISMATCH/ },
    );

    expect((fehler as JournaledUploadError).phase).toBe('journal');
    expect(speicher.schritte).not.toContain('put');
  });

  it('lässt die Absicht nach gescheitertem PUT offen und vermerkt den Fehler', async () => {
    speicher.putFehler = new Error('S3 timeout');
    const fehler = await anwendungAbgewiesen(runJournaledUpload(optionen()), {
      klasse: JournaledUploadError,
      meldung: /^S3 timeout$/,
    });

    expect((fehler as JournaledUploadError).phase).toBe('store');
    expect(speicher.offeneAbsichten()).toEqual([
      expect.objectContaining({ failure: 'S3 timeout', storageVersionId: '' }),
    ]);
    expect(speicher.schritte).not.toContain('check:post');
  });

  it('bindet nach gescheitertem Commit die Objektversion an die offene Absicht', async () => {
    const ursache = new Error('REFERENCE_CHANGED');
    const fehler = await anwendungAbgewiesen(
      runJournaledUpload(optionen({ commitTx: vi.fn().mockRejectedValue(ursache) })),
      { klasse: JournaledUploadError, meldung: /^REFERENCE_CHANGED$/ },
    );

    expect((fehler as JournaledUploadError).phase).toBe('commit');
    expect(uploadFailureCause(fehler)).toBe(ursache);
    expect(speicher.offeneAbsichten()).toEqual([
      expect.objectContaining({
        storageVersionId: speicher.objekte[0]!.versionId,
        failure: 'REFERENCE_CHANGED',
      }),
    ]);
    expect(speicher.schritte).not.toContain('settle');
    expect(speicher.schritte).not.toContain('kompensation');
  });

  it('kompensiert nur als Rückfallebene, wenn die Absicht nicht mehr offen ist', async () => {
    const fehler = await anwendungAbgewiesen(
      runJournaledUpload(
        optionen({
          commitTx: vi.fn(async () => {
            // Der Cleanup-Worker hat die (extrem verspätete) Absicht beansprucht.
            Object.assign(speicher.zeilen[0]!, {
              cleanupClaimedAt: new Date(),
              cleanedAt: new Date(),
            });
            return { dokumentId: 'doc-1' };
          }),
        }),
      ),
      { klasse: JournaledUploadError, meldung: /STORAGE_INTENT_NOT_OPEN/ },
    );

    expect((fehler as JournaledUploadError).phase).toBe('commit');
    expect(speicher.schritte).toContain('kompensation');
    expect(speicher.zeilen).toContainEqual(
      expect.objectContaining({
        intent: false,
        storageVersionId: speicher.objekte[0]!.versionId,
        cleanedAt: null,
      }),
    );
  });

  it('lässt ein nicht übernommenes Objekt für den Cleanup-Worker offen', async () => {
    const ergebnis = await runJournaledUpload(optionen({ referenced: () => false }));

    expect(ergebnis.referenced).toBe(false);
    expect(speicher.schritte).not.toContain('settle');
    expect(speicher.offeneAbsichten()).toEqual([
      expect.objectContaining({
        storageVersionId: speicher.objekte[0]!.versionId,
        failure: 'test.upload: Objekt wurde vom fachlichen Commit nicht übernommen.',
      }),
    ]);
  });

  it('hüllt Nicht-Error-Ursachen mit festem Code ein', async () => {
    const fehler = await anwendungAbgewiesen(
      runJournaledUpload(optionen({ readBytes: vi.fn().mockRejectedValue('kaputt') })),
      { klasse: JournaledUploadError, meldung: /^UPLOAD_PREPARE_FAILED$/ },
    );

    expect(uploadFailureCause(fehler)).toBe('kaputt');
    expect(uploadFailureCause('anders')).toBe('anders');
  });
});

/** Storage-Commit für die Tests der Dokumentanlage. */
const COMMIT: CommittedStorageWrite = {
  targetBucket: 'gobd',
  targetKey: 'tenants/tenant-1/gobd/2026/12/objekt.bin',
  storageVersionId: 's3-version-1',
  sha256: Buffer.alloc(32, 7),
  sizeBytes: 123n,
  immutable: true,
  retentionUntil: FRIST,
};

describe('createDocumentWithVersion', () => {
  it('übernimmt Frist und Objektidentität ausschließlich aus dem Storage-Commit', async () => {
    const documentCreate = vi.fn().mockResolvedValue({ id: 'document-1' });
    const versionCreate = vi.fn().mockResolvedValue({ id: 'version-1' });
    const tx = { document: { create: documentCreate }, documentVersion: { create: versionCreate } };
    const commit: CommittedStorageWrite = {
      targetBucket: 'gobd',
      targetKey: 'tenants/tenant-1/gobd/2026/12/objekt.bin',
      storageVersionId: 's3-version-1',
      sha256: Buffer.alloc(32, 7),
      sizeBytes: 123n,
      immutable: true,
      retentionUntil: FRIST,
    };

    const ergebnis = await createDocumentWithVersion(tx as never, {
      documentData: {
        tenantId: '11111111-1111-4111-8111-111111111111',
        title: 'Rechnung Beispiel GmbH',
        classification: 'GOBD_INVOICE',
        mimeType: 'application/pdf',
        // Eine abweichende Frist des Aufrufers gilt nicht.
        retentionUntil: new Date(Date.UTC(2030, 0, 1)),
      },
      commit,
      createdById: '22222222-2222-4222-8222-222222222222',
    });

    expect(ergebnis).toEqual({ document: { id: 'document-1' }, version: { id: 'version-1' } });
    expect(documentCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ retentionUntil: FRIST, title: 'Rechnung Beispiel GmbH' }),
      select: { id: true },
    });
    expect(versionCreate).toHaveBeenCalledWith({
      data: {
        documentId: 'document-1',
        versionNo: 1,
        storageBucket: 'gobd',
        storageKey: 'tenants/tenant-1/gobd/2026/12/objekt.bin',
        storageVersionId: 's3-version-1',
        sha256: new Uint8Array(Buffer.alloc(32, 7)),
        sizeBytes: 123n,
        immutable: true,
        scanStatus: 'CLEAN',
        scanCompletedAt: expect.any(Date),
        pdfPageCount: null,
        mimeType: 'application/pdf',
        createdById: '22222222-2222-4222-8222-222222222222',
      },
      select: { id: true },
    });
  });

  it('übernimmt vorgegebene IDs von Dokument und Version', async () => {
    const documentCreate = vi
      .fn()
      .mockResolvedValue({ id: '33333333-3333-4333-8333-333333333333' });
    const versionCreate = vi.fn().mockResolvedValue({ id: '44444444-4444-4444-8444-444444444444' });
    const tx = { document: { create: documentCreate }, documentVersion: { create: versionCreate } };
    await createDocumentWithVersion(tx as never, {
      documentData: {
        id: '33333333-3333-4333-8333-333333333333',
        tenantId: '11111111-1111-4111-8111-111111111111',
        title: 'Beleg Beispiel GmbH',
        classification: 'GOBD_INVOICE',
        mimeType: 'application/pdf',
      },
      commit: COMMIT,
      createdById: '22222222-2222-4222-8222-222222222222',
      versionId: '44444444-4444-4444-8444-444444444444',
    });
    expect(documentCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ id: '33333333-3333-4333-8333-333333333333' }),
      select: { id: true },
    });
    expect(versionCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: '44444444-4444-4444-8444-444444444444',
        documentId: '33333333-3333-4333-8333-333333333333',
        versionNo: 1,
      }),
      select: { id: true },
    });
  });

  it('legt Folgeversionen mit denselben Feldern an (createDocumentVersion)', async () => {
    const versionCreate = vi.fn().mockResolvedValue({ id: 'version-2' });
    const ergebnis = await createDocumentVersion(
      { documentVersion: { create: versionCreate } } as never,
      {
        documentId: 'document-1',
        versionNo: 2,
        // DOC-VERSION-IMMUTABILITY-001: Der Typ gehört zu genau dieser Fassung.
        commit: { ...COMMIT, detectedMime: 'image/png' },
        createdById: '22222222-2222-4222-8222-222222222222',
        versionId: '55555555-5555-4555-8555-555555555555',
      },
    );
    expect(ergebnis).toEqual({ id: 'version-2' });
    expect(versionCreate).toHaveBeenCalledWith({
      data: {
        id: '55555555-5555-4555-8555-555555555555',
        documentId: 'document-1',
        versionNo: 2,
        storageBucket: 'gobd',
        storageKey: 'tenants/tenant-1/gobd/2026/12/objekt.bin',
        storageVersionId: 's3-version-1',
        sha256: new Uint8Array(Buffer.alloc(32, 7)),
        sizeBytes: 123n,
        immutable: true,
        scanStatus: 'CLEAN',
        scanCompletedAt: expect.any(Date),
        pdfPageCount: null,
        mimeType: 'image/png',
        createdById: '22222222-2222-4222-8222-222222222222',
      },
      select: { id: true },
    });
  });
});

describe('runJournaledUploads', () => {
  type Mehrere = JournaledUploadsOptions<
    Geprueft,
    string,
    string,
    PreparedStorageWrite,
    CommittedStorageWrite
  >;

  function mehrere(ueber: Partial<Mehrere> = {}): Mehrere {
    return {
      tenantId: 'tenant-1',
      source: 'test.uploads',
      journal: createStorageIntentJournal({
        transaction: speicher.transaction,
        log: speicher.log,
        put: speicher.put,
      }),
      runTx: runTx as unknown as Mehrere['runTx'],
      check: vi.fn(async (_tx: TxClient, phase: 'pre' | 'post') => {
        speicher.schritte.push(`check:${phase}`);
        return { stand: phase };
      }),
      items: () => ['v1', 'v2'],
      readBytes: vi.fn(async (item: string) => {
        speicher.schritte.push(`read:${item}`);
        return Buffer.from(item);
      }),
      prepare: vi.fn(async ({ bytes, item }: { bytes: Buffer; item: string }) => {
        speicher.schritte.push(`prepare:${item}`);
        return speicher.vorbereitet(bytes);
      }),
      beforeCommit: vi.fn(async () => {
        speicher.schritte.push('beforeCommit');
      }),
      commitTx: vi.fn(async () => {
        speicher.schritte.push('commit');
        return 'fertig';
      }),
      ...ueber,
    };
  }

  it('prüft und journalisiert jede Datei vor dem ersten PUT und schließt alle gemeinsam ab', async () => {
    const o = mehrere();
    await expect(runJournaledUploads(o)).resolves.toBe('fertig');

    expect(speicher.schritte).toEqual([
      'check:pre',
      'read:v1',
      'prepare:v1',
      'read:v2',
      'prepare:v2',
      'journal',
      'journal',
      // Nur die zuletzt gelesene Datei bleibt im Speicher.
      'read:v1',
      'put',
      'put',
      'beforeCommit',
      'check:post',
      'commit',
      'settle',
      'settle',
    ]);
    expect(speicher.put.mock.calls.map(([input]) => input.fileData.toString())).toEqual([
      'v1',
      'v2',
    ]);
    expect(speicher.zeilen.map((zeile) => zeile.resolution)).toEqual(['REFERENCED', 'REFERENCED']);
    expect(runTx).toHaveBeenCalledTimes(2);
  });

  it('hinterlässt nichts, wenn sich eine spätere Datei nicht lesen lässt', async () => {
    const fehler = await anwendungAbgewiesen(
      runJournaledUploads(
        mehrere({
          readBytes: vi.fn(async (item: string) => {
            if (item === 'v2') throw new Error('HASH_MISMATCH');
            return Buffer.from(item);
          }),
        }),
      ),
      { klasse: JournaledUploadError, meldung: /^HASH_MISMATCH$/ },
    );

    expect((fehler as JournaledUploadError).phase).toBe('prepare');
    expect(speicher.zeilen).toEqual([]);
    expect(speicher.objekte).toEqual([]);
  });

  it('lässt nach gescheitertem zweitem PUT beide Absichten offen', async () => {
    speicher.put.mockImplementationOnce(speicher.put.getMockImplementation()!);
    speicher.put.mockImplementationOnce(async () => {
      throw new Error('S3 timeout');
    });
    const fehler = await anwendungAbgewiesen(runJournaledUploads(mehrere()), {
      klasse: JournaledUploadError,
      meldung: /^S3 timeout$/,
    });

    expect((fehler as JournaledUploadError).phase).toBe('store');
    expect(speicher.offeneAbsichten()).toEqual([
      expect.objectContaining({
        storageVersionId: speicher.objekte[0]!.versionId,
        failure: 'S3 timeout',
      }),
      expect.objectContaining({ storageVersionId: '', failure: 'S3 timeout' }),
    ]);
    expect(speicher.schritte).not.toContain('commit');
  });

  it.each(['beforeCommit', 'commitTx'] as const)(
    'bindet nach einem Fehler in %s jede Objektversion an ihre offene Absicht',
    async (schritt) => {
      const ursache = new Error('REFERENCE_CHANGED');
      const fehler = await anwendungAbgewiesen(
        runJournaledUploads(mehrere({ [schritt]: vi.fn().mockRejectedValue(ursache) })),
        { klasse: JournaledUploadError, meldung: /^REFERENCE_CHANGED$/ },
      );

      expect(uploadFailureCause(fehler)).toBe(ursache);
      expect(speicher.offeneAbsichten().map((zeile) => zeile.storageVersionId)).toEqual(
        speicher.objekte.map((objekt) => objekt.versionId),
      );
      expect(speicher.offeneAbsichten()).toHaveLength(2);
      expect(speicher.schritte).not.toContain('settle');
    },
  );
});
