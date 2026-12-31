// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Fachkatalog: FIBU-NACHWEIS-001
// =============================================================================
// Gemeinsames Journal der Speicherabsichten (src/storage-intent.ts) für Web
// und Worker, ohne Datenbank: Tenant-Präfix, Journal vor dem PUT, Fehler-
// vermerk, Abschluss nur mit identischem Objekt, Freigabe mit gebundener
// Version, Kompensation als Rückfallebene, LOG_ONLY und die Log-Regel des
// Workers (Fehlerklasse statt Meldung). Die DB-Funktion selbst prüft
// storage-upload-intent.test.ts gegen PostgreSQL.
// =============================================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compensateStorageCommit,
  createStorageIntentJournal,
  settleStorageIntentTx,
  type PreparedStorageWrite,
  type CommittedStorageWrite,
} from '../storage-intent';
import { anwendungAbgewiesen } from '../testing/db-fehler';
import { FRIST, SpeicherAttrappe } from './storage-intent-fake';

let speicher: SpeicherAttrappe;

function journal(extra: { logText?: (fehler: unknown) => string } = {}) {
  return createStorageIntentJournal<PreparedStorageWrite, CommittedStorageWrite>({
    transaction: speicher.transaction,
    log: speicher.log,
    put: speicher.put,
    ...extra,
  });
}

/** Wie der Worker: Fehlerklasse statt Meldung in Logfeldern. */
const nurKlasse = (fehler: unknown) => (fehler instanceof Error ? fehler.name : 'unbekannt');

class GeheimerFehler extends Error {
  override name = 'GeheimerFehler';
}

beforeEach(() => {
  speicher = new SpeicherAttrappe();
});

describe('journal', () => {
  it('journalisiert mehrere Absichten in einer Transaktion ihrer Kanzlei mit eigener Herkunft', async () => {
    const absichten = await journal().journal({
      tenantId: 'tenant-1',
      intents: [
        { source: 'invoice.archive.zugferd_pdf', prepared: speicher.vorbereitet('pdf') },
        { source: 'worker.fibu.abholung', prepared: speicher.vorbereitet('xml') },
      ],
    });

    expect(speicher.transaction).toHaveBeenCalledExactlyOnceWith('tenant-1', expect.any(Function));
    expect(absichten.map((absicht) => absicht.source)).toEqual([
      'invoice.archive.zugferd_pdf',
      'worker.fibu.abholung',
    ]);
    expect(speicher.zeilen).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-1',
        intent: true,
        storageVersionId: '',
        immutable: true,
        retentionUntil: FRIST,
      }),
      expect.objectContaining({ intent: true, storageVersionId: '' }),
    ]);
    expect(Buffer.from(speicher.zeilen[0]!.sha256)).toEqual(absichten[0]!.prepared.sha256);
  });

  it('lehnt einen fremden Tenant-Präfix ab, bevor etwas journalisiert wird', async () => {
    const fremd = speicher.vorbereitet('fremd', 'tenant-1');

    await anwendungAbgewiesen(
      journal().journal({ tenantId: 'tenant-2', intents: [{ source: 'test', prepared: fremd }] }),
      /^STORAGE_INTENT_TENANT_MISMATCH: Speicherabsicht passt nicht zum Mandanten\.$/,
    );
    await anwendungAbgewiesen(
      journal().journal({
        tenantId: 'tenant-1',
        intents: [{ source: 'test', prepared: { ...fremd, targetKey: 'tenants/tenant-2/x.bin' } }],
      }),
      /STORAGE_INTENT_TENANT_MISMATCH/,
    );
    expect(speicher.schritte).toEqual([]);
  });
});

describe('store', () => {
  it('schreibt genau die journalisierte Absicht', async () => {
    const j = journal();
    const [absicht] = await j.journal({
      tenantId: 'tenant-1',
      intents: [{ source: 'test', prepared: speicher.vorbereitet('bytes') }],
    });

    const commit = await j.store(absicht!, Buffer.from('bytes'));

    expect(speicher.put).toHaveBeenCalledWith({
      fileData: Buffer.from('bytes'),
      prepared: absicht!.prepared,
    });
    expect(commit.storageVersionId).toBe(speicher.objekte[0]!.versionId);
    expect(speicher.schritte).toEqual(['journal', 'put']);
  });

  it('vermerkt einen gescheiterten PUT an der offenen Absicht und wirft den PUT-Fehler', async () => {
    const j = journal();
    const [absicht] = await j.journal({
      tenantId: 'tenant-1',
      intents: [{ source: 'test', prepared: speicher.vorbereitet('bytes') }],
    });
    speicher.putFehler = new Error('socket hang up');

    await anwendungAbgewiesen(j.store(absicht!, Buffer.from('bytes')), /^socket hang up$/);
    expect(speicher.offeneAbsichten()).toEqual([
      expect.objectContaining({ failure: 'socket hang up', storageVersionId: '' }),
    ]);
    expect(speicher.log.error).not.toHaveBeenCalled();
  });

  it('loggt einen gescheiterten Vermerk und wirft weiter den PUT-Fehler', async () => {
    const j = journal();
    const [absicht] = await j.journal({
      tenantId: 'tenant-1',
      intents: [{ source: 'worker.fibu.abholung', prepared: speicher.vorbereitet('bytes') }],
    });
    speicher.putFehler = new Error('S3 timeout');
    speicher.updateFehler = new Error('owner pool exhausted');

    await anwendungAbgewiesen(j.store(absicht!, Buffer.from('bytes')), /^S3 timeout$/);
    expect(speicher.log.error).toHaveBeenCalledWith(
      {
        component: 'storage-intent',
        intentId: absicht!.id,
        tenantId: 'tenant-1',
        source: 'worker.fibu.abholung',
        journalError: 'owner pool exhausted',
      },
      'storage intent failure could not be noted; intent stays open',
    );
  });

  it('loggt mit der Log-Regel des Workers nur die Fehlerklasse', async () => {
    const j = journal({ logText: nurKlasse });
    const [absicht] = await j.journal({
      tenantId: 'tenant-1',
      intents: [{ source: 'worker.fibu.abholung', prepared: speicher.vorbereitet('bytes') }],
    });
    speicher.putFehler = new Error('S3 timeout');
    speicher.updateFehler = new GeheimerFehler('Mandant 4711 ist nicht aktiv');

    await anwendungAbgewiesen(j.store(absicht!, Buffer.from('bytes')), /^S3 timeout$/);
    expect(speicher.log.error).toHaveBeenCalledWith(
      expect.objectContaining({ journalError: 'GeheimerFehler' }),
      expect.any(String),
    );
    expect(JSON.stringify(speicher.log.error.mock.calls)).not.toContain('4711');
  });
});

describe('settleTx', () => {
  it('schließt nur die Absicht mit identischem Objekt ab', async () => {
    const j = journal();
    const [absicht, andere] = await j.journal({
      tenantId: 'tenant-1',
      intents: [
        { source: 'test', prepared: speicher.vorbereitet('a') },
        { source: 'test', prepared: speicher.vorbereitet('b') },
      ],
    });
    const fremdesObjekt = await j.store(andere!, Buffer.from('b'));

    await anwendungAbgewiesen(
      j.settleTx(speicher.tx, absicht!, fremdesObjekt),
      /^STORAGE_INTENT_MISMATCH: Objekt gehoert nicht zur Speicherabsicht\.$/,
    );
    expect(speicher.executeRaw).not.toHaveBeenCalled();

    const commit = await j.store(absicht!, Buffer.from('a'));
    await settleStorageIntentTx(speicher.tx, absicht!, commit);
    expect(speicher.executeRaw).toHaveBeenCalledWith(
      expect.anything(),
      absicht!.id,
      commit.targetBucket,
      commit.targetKey,
      commit.storageVersionId,
    );
    expect(speicher.zeilen[0]).toMatchObject({
      resolution: 'REFERENCED',
      storageVersionId: commit.storageVersionId,
    });
  });

  it('übergibt ohne Objektversion eine leere Version', async () => {
    const j = journal();
    const [absicht] = await j.journal({
      tenantId: 'tenant-1',
      intents: [{ source: 'test', prepared: speicher.vorbereitet('a') }],
    });
    const commit = { ...(await j.store(absicht!, Buffer.from('a'))), storageVersionId: null };
    speicher.zeilen[0]!.storageVersionId = '';

    await j.settleTx(speicher.tx, absicht!, commit);
    expect(speicher.executeRaw.mock.calls[0]!.slice(1)).toEqual([
      absicht!.id,
      commit.targetBucket,
      commit.targetKey,
      '',
    ]);
  });
});

describe('release', () => {
  async function geschrieben(logText?: (fehler: unknown) => string) {
    const j = journal(logText ? { logText } : {});
    const [absicht] = await j.journal({
      tenantId: 'tenant-1',
      intents: [{ source: 'worker.fibu.abholung', prepared: speicher.vorbereitet('bytes') }],
    });
    const commit = await j.store(absicht!, Buffer.from('bytes'));
    return { j, absicht: absicht!, commit };
  }

  it('bindet die Version an die offene Absicht (JOURNALED) und vermerkt die Ursache', async () => {
    const { j, absicht, commit } = await geschrieben();

    await expect(j.release({ intent: absicht, commit, cause: new Error('db down') })).resolves.toBe(
      'JOURNALED',
    );
    expect(speicher.offeneAbsichten()).toEqual([
      expect.objectContaining({ storageVersionId: commit.storageVersionId, failure: 'db down' }),
    ]);
    expect(speicher.log.warn).toHaveBeenCalledWith(
      {
        component: 'storage-intent',
        intentId: absicht.id,
        tenantId: 'tenant-1',
        source: 'worker.fibu.abholung',
        storageBucket: commit.targetBucket,
        storageKey: commit.targetKey,
        storageVersionId: commit.storageVersionId,
        immutable: true,
        retentionUntil: FRIST.toISOString(),
        failure: 'db down',
      },
      'storage intent kept open for delayed reconciliation',
    );
    expect(speicher.schritte).not.toContain('kompensation');
  });

  it('vermerkt die Meldung im Journal, loggt mit der Log-Regel des Workers aber nur die Klasse', async () => {
    const { j, absicht, commit } = await geschrieben(nurKlasse);

    await j.release({
      intent: absicht,
      commit,
      cause: new GeheimerFehler('Mandant 4711 ist nicht aktiv'),
    });
    expect(speicher.zeilen[0]!.failure).toBe('Mandant 4711 ist nicht aktiv');
    expect(speicher.log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ failure: 'GeheimerFehler' }),
      expect.any(String),
    );
    expect(JSON.stringify(speicher.log.warn.mock.calls)).not.toContain('4711');
  });

  it('kompensiert als Rückfallebene, wenn die Absicht nicht mehr offen ist (COMPENSATED)', async () => {
    const { j, absicht, commit } = await geschrieben();
    Object.assign(speicher.zeilen[0]!, { cleanedAt: new Date(), resolution: 'ABSENT' });

    await expect(
      j.release({ intent: absicht, commit, cause: new Error('late put') }),
    ).resolves.toBe('COMPENSATED');
    expect(speicher.zeilen).toContainEqual(
      expect.objectContaining({
        intent: false,
        source: 'worker.fibu.abholung',
        storageVersionId: commit.storageVersionId,
        failure: 'late put',
        cleanedAt: null,
      }),
    );
  });

  it('nutzt eine übergebene Kompensation statt der eigenen', async () => {
    const compensate = vi.fn(async () => 'LOG_ONLY' as const);
    const j = createStorageIntentJournal<PreparedStorageWrite, CommittedStorageWrite>({
      transaction: speicher.transaction,
      log: speicher.log,
      put: speicher.put,
      compensate,
    });
    const [absicht] = await j.journal({
      tenantId: 'tenant-1',
      intents: [{ source: 'test', prepared: speicher.vorbereitet('bytes') }],
    });
    const commit = await j.store(absicht!, Buffer.from('bytes'));
    speicher.zeilen[0]!.cleanedAt = new Date();
    const cause = new Error('late put');

    await expect(j.release({ intent: absicht!, commit, cause })).resolves.toBe('LOG_ONLY');
    expect(compensate).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      source: 'test',
      commit,
      cause,
    });
    expect(speicher.schritte).not.toContain('kompensation');
  });

  it('liefert LOG_ONLY mit vollständigem Betriebslog, wenn auch die Freigabe scheitert', async () => {
    const { j, absicht, commit } = await geschrieben();
    speicher.updateFehler = new Error('owner pool exhausted');

    await expect(j.release({ intent: absicht, commit, cause: new Error('db down') })).resolves.toBe(
      'LOG_ONLY',
    );
    expect(speicher.log.error).toHaveBeenCalledWith(
      expect.objectContaining({
        component: 'storage-intent',
        intentId: absicht.id,
        storageKey: commit.targetKey,
        sha256: commit.sha256.toString('hex'),
        sizeBytes: commit.sizeBytes.toString(),
        dbFailure: 'db down',
        journalError: 'owner pool exhausted',
      }),
      'storage intent could not be updated; worker reconciles the open intent',
    );
  });
});

describe('compensateStorageCommit', () => {
  const commit = (overrides: Partial<CommittedStorageWrite> = {}): CommittedStorageWrite => ({
    targetBucket: 'general',
    targetKey: 'tenants/t-1/none/file.bin',
    storageVersionId: 'version-1',
    sha256: Buffer.alloc(32, 1),
    sizeBytes: 42n,
    immutable: false,
    retentionUntil: null,
    ...overrides,
  });

  it('journalisiert die volle Objektidentität und setzt einen alten Abschluss zurück', async () => {
    await expect(
      compensateStorageCommit(
        { transaction: speicher.transaction, log: speicher.log },
        {
          tenantId: 'tenant-1',
          source: 'test.upload',
          commit: commit(),
          cause: new Error('P2002'),
        },
      ),
    ).resolves.toBe('JOURNALED');
    expect(speicher.journalTx.storageOrphan.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          storageBucket_storageKey_storageVersionId: {
            storageBucket: 'general',
            storageKey: 'tenants/t-1/none/file.bin',
            storageVersionId: 'version-1',
          },
        },
        create: expect.objectContaining({ tenantId: 'tenant-1', failure: 'P2002' }),
        update: expect.objectContaining({
          cleanupClaimedAt: null,
          cleanedAt: null,
          resolution: null,
        }),
      }),
    );
    expect(speicher.log.error).toHaveBeenCalledWith(
      {
        component: 'storage-compensation',
        tenantId: 'tenant-1',
        source: 'test.upload',
        storageBucket: 'general',
        storageKey: 'tenants/t-1/none/file.bin',
        storageVersionId: 'version-1',
        immutable: false,
        retentionUntil: null,
      },
      'storage commit queued for delayed reference reconciliation',
    );
  });

  it('schreibt für eine planmäßig ersetzte Datei nur dann einen Fehler, wenn das Vormerken scheitert', async () => {
    const ersetzt = () =>
      compensateStorageCommit(
        { transaction: speicher.transaction, log: speicher.log },
        {
          tenantId: 'tenant-1',
          source: 'test.umzug',
          commit: commit(),
          cause: new Error('umgezogen'),
          geplant: true,
        },
      );
    expect(await ersetzt()).toBe('JOURNALED');
    expect(speicher.journalTx.storageOrphan.upsert).toHaveBeenCalledTimes(1);
    expect(speicher.log.error).not.toHaveBeenCalled();

    speicher.upsertFehler = new Error('database unavailable');
    expect(await ersetzt()).toBe('LOG_ONLY');
    expect(speicher.log.error).toHaveBeenCalledTimes(1);
  });

  it('liefert LOG_ONLY und loggt mit der übergebenen Log-Regel', async () => {
    speicher.upsertFehler = new GeheimerFehler('database still unavailable');

    await expect(
      compensateStorageCommit(
        { transaction: speicher.transaction, log: speicher.log, logText: nurKlasse },
        {
          tenantId: 'tenant-1',
          source: 'worker.fibu.abholung',
          commit: commit({ immutable: true, retentionUntil: FRIST }),
          cause: new Error('Mandant 4711'),
        },
      ),
    ).resolves.toBe('LOG_ONLY');
    expect(speicher.log.error).toHaveBeenCalledWith(
      expect.objectContaining({
        storageVersionId: 'version-1',
        dbFailure: 'Error',
        journalError: 'GeheimerFehler',
        retentionUntil: FRIST.toISOString(),
      }),
      'storage orphan could not be persisted; manual reconciliation required',
    );
    expect(JSON.stringify(speicher.log.error.mock.calls)).not.toContain('4711');
  });
});
