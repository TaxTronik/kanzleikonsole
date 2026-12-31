// =============================================================================
// Vorab-Journal für Object-Store-Writes (Review-Finding K-06) – gemeinsame
// Quelle für die Web-App (apps/web/src/server/documents/storage-intent.ts,
// storage-compensation.ts) und den Worker (apps/worker/src/fibu/ablage.ts).
//
// Fachkatalog: DOC-UPLOAD-JOURNAL-001, DOC-OBJECT-LOCK-001, FIBU-NACHWEIS-001
//
// Jeder direkte Upload-Pfad journalisiert seine vorbereitete Speicherabsicht
// (fester Bucket/Key, SHA-256, Größe, Schutz, Retention) VOR dem PUT im
// Storage-Orphan-Journal (`intent = TRUE`). Die fachliche Commit-Transaktion
// schließt sie über `app.settle_storage_intent` atomar als REFERENCED ab.
// Bricht der Prozess zwischen PUT und DB-Commit ab oder scheitert der Commit,
// bleibt die Absicht offen; der Cleanup-Worker findet sie nach der
// Sicherheitsfrist und prüft Referenz, Objektversion und Retention, bevor er
// versionsgenau löscht oder sie als nie geschrieben (ABSENT) abschließt.
//
// Journal und Freigabe laufen in eigenen Transaktionen: Die Absicht muss einen
// Rollback der Fachtransaktion überleben. Innerhalb einer offenen Transaktion
// dürfen sie deshalb nicht laufen; sie warteten dort auf eine zweite Verbindung
// aus demselben Pool. Kanzlei und Worker schreiben die Tabelle im SYSTEM-Kontext
// der Kanzlei. Das Portal sieht sie nicht und braucht sie nicht: Es legt nur in den
// Eingang ab, die ungeprüfte Zeile ist seine Absicht (ACCESS-TENANT-RLS-001).
//
// Das Modul kennt den Object Store nicht: Der bedingte PUT (`put`, in Web und
// Worker `commitPreparedBytes` aus @taxtronik/storage) und der Logger werden
// übergeben. So hängt @taxtronik/db nicht von @taxtronik/storage ab (und
// umgekehrt); die Typen unten beschreiben genau die Spalten des Journals, die
// PreparedBytesCommit und CommitDocumentResult aus @taxtronik/storage füllen.
// =============================================================================

import type { TxClient } from './tenant-context';

/** Speicheridentität einer Absicht bzw. eines geschriebenen Objekts (Journalspalten). */
export interface StorageWriteIdentity {
  targetBucket: string;
  targetKey: string;
  sha256: Buffer;
  sizeBytes: bigint;
  immutable: boolean;
  retentionUntil: Date | null;
}

/** Vorbereitete, gescannte und gehashte Absicht (z. B. PreparedBytesCommit). */
export interface PreparedStorageWrite extends StorageWriteIdentity {
  tenantId: string;
}

/** Ergebnis des bedingten PUT (z. B. CommitDocumentResult). */
export interface CommittedStorageWrite extends StorageWriteIdentity {
  storageVersionId: string | null;
  /** Beim Vorbereiten am Inhalt erkannter Dateityp; `null`, wenn unbekannt. */
  detectedMime?: string | null;
}

/** Eine vor dem Object-Write dauerhaft journalisierte Speicherabsicht. */
export interface StorageIntent<P extends PreparedStorageWrite = PreparedStorageWrite> {
  id: string;
  tenantId: string;
  source: string;
  prepared: P;
}

/**
 * JOURNALED: Absicht bleibt offen (Version gebunden), der Worker räumt auf.
 * COMPENSATED: Absicht war nicht mehr offen; das Objekt wurde nachgelagert
 * journalisiert. LOG_ONLY: nur strukturiertes Betriebslog.
 */
export type StorageIntentRelease = 'JOURNALED' | 'COMPENSATED' | 'LOG_ONLY';

export type StorageCompensationDisposition = 'JOURNALED' | 'LOG_ONLY';

/** Strukturierter Logger (pino in Web und Worker). */
export interface StorageJournalLog {
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

/**
 * Eigene Transaktion im SYSTEM-Kontext der Kanzlei (`withSystemContext`) für
 * Journal, Fehlervermerk und Freigabe.
 */
export type StorageJournalTransaction = <T>(
  tenantId: string,
  fn: (tx: Pick<TxClient, 'storageOrphan'>) => Promise<T>,
) => Promise<T>;

/**
 * Text eines Fehlers in Logfeldern (`failure`, `dbFailure`, `journalError`).
 * Vorgabe: die Meldung (wie bisher in der Web-App). Der Worker loggt nach
 * seiner Regel nie Meldungstexte (sie können Mandanten-IDs aus Trigger-
 * meldungen tragen), sondern nur die Fehlerklasse. Die Spalte `failure` im
 * Journal erhält immer die Meldung.
 */
export type StorageJournalLogText = (error: unknown) => string;

export interface StorageCompensationInput<C extends CommittedStorageWrite = CommittedStorageWrite> {
  tenantId: string;
  source: string;
  commit: C;
  cause: unknown;
  /** Die Datei wurde planmäßig ersetzt: Das Vormerken ist kein Fehler und schreibt keinen ins Log. */
  geplant?: boolean;
}

export interface StorageCompensationDeps {
  transaction: StorageJournalTransaction;
  log: StorageJournalLog;
  logText?: StorageJournalLogText;
}

export interface StorageIntentJournalDeps<
  P extends PreparedStorageWrite,
  C extends CommittedStorageWrite,
> {
  transaction: StorageJournalTransaction;
  log: StorageJournalLog;
  /** Bedingter PUT genau dieser Absicht (commitPreparedBytes). */
  put: (input: { fileData: Buffer; prepared: P }) => Promise<C>;
  logText?: StorageJournalLogText;
  /**
   * Rückfallebene, wenn die Absicht beim Freigeben nicht mehr offen ist.
   * Vorgabe: `compensateStorageCommit` mit denselben Abhängigkeiten.
   */
  compensate?: (input: StorageCompensationInput<C>) => Promise<StorageCompensationDisposition>;
}

/** Journal der Speicherabsichten mit gebundenen Abhängigkeiten. */
export interface StorageIntentJournal<
  P extends PreparedStorageWrite,
  C extends CommittedStorageWrite,
> {
  /**
   * Journalisiert die vorbereiteten Absichten atomar (eine Transaktion),
   * z. B. PDF und XML eines Rechnungsarchivs gemeinsam. Scheitert das Journal,
   * darf der Aufrufer nichts in den Object Store schreiben.
   */
  journal(input: {
    tenantId: string;
    intents: ReadonlyArray<{ source: string; prepared: P }>;
  }): Promise<StorageIntent<P>[]>;
  /**
   * Schreibt exakt die journalisierte Absicht (bedingter PUT, Hash-/Größen-
   * prüfung in `put`). Ein Fehler lässt die Absicht offen und vermerkt ihn:
   * Ein verlorener PUT kann serverseitig gelandet sein; erst der Worker
   * entscheidet nach der Sicherheitsfrist.
   */
  store(intent: StorageIntent<P>, fileData: Buffer): Promise<C>;
  /** Abschluss in der fachlichen Commit-Transaktion (siehe settleStorageIntentTx). */
  settleTx(tx: Pick<TxClient, '$executeRaw'>, intent: StorageIntent<P>, commit: C): Promise<void>;
  /** Absicht nach gescheitertem oder verworfenem Commit offen lassen (siehe unten). */
  release(input: {
    intent: StorageIntent<P>;
    commit: C;
    cause: unknown;
  }): Promise<StorageIntentRelease>;
}

/** Meldung eines Fehlers, auf die Spaltenlänge des Journals begrenzt. */
export function storageErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 2000);
}

/**
 * Defense in Depth: Die Absicht darf nur den eigenen Tenant-Präfix belegen;
 * der Worker würde einen fremden Präfix ohnehin als Integritätsvorfall
 * behandeln, statt zu löschen.
 */
export function assertStorageIntentTenant(tenantId: string, prepared: PreparedStorageWrite): void {
  if (prepared.tenantId !== tenantId || !prepared.targetKey.startsWith(`tenants/${tenantId}/`)) {
    throw new Error('STORAGE_INTENT_TENANT_MISMATCH: Speicherabsicht passt nicht zum Mandanten.');
  }
}

/**
 * Schließt die Absicht in der fachlichen Commit-Transaktion ab. Die
 * DB-Funktion verlangt eine DocumentVersion desselben Tenants mit genau dieser
 * Speicheridentität und eine noch offene, unbeanspruchte Absicht; sonst wirft
 * sie und die Fachtransaktion rollt zurück. Ihre Zeilensperre hält einen
 * parallelen Worker-Claim bis zum Commit auf.
 */
export async function settleStorageIntentTx(
  tx: Pick<TxClient, '$executeRaw'>,
  intent: StorageIntent,
  commit: CommittedStorageWrite,
): Promise<void> {
  if (
    commit.targetBucket !== intent.prepared.targetBucket ||
    commit.targetKey !== intent.prepared.targetKey
  ) {
    throw new Error('STORAGE_INTENT_MISMATCH: Objekt gehoert nicht zur Speicherabsicht.');
  }
  await tx.$executeRaw`
    SELECT app.settle_storage_intent(
      ${intent.id}::uuid,
      ${commit.targetBucket},
      ${commit.targetKey},
      ${commit.storageVersionId ?? ''}
    )
  `;
}

/**
 * Journalisiert einen bereits erfolgreichen Storage-Commit, wenn der
 * nachgelagerte DB-Commit scheitert oder sein ACK mehrdeutig bleibt.
 *
 * K-06: Upload-Pfade journalisieren ihre Speicherabsicht inzwischen vor dem
 * Object-Write. Diese Funktion ist dort nur noch Rückfallebene, wenn die
 * Absicht nicht mehr offen ist; direkt nutzen sie die Inbox-Pfade der
 * Web-App, die bereits gespeicherte Staging-Objekte nach Annahme oder
 * Verwerfen zur verzögerten Löschung vormerken.
 *
 * Auch mutable Objekte werden hier bewusst NICHT sofort gelöscht: Ein
 * geworfener Commit kann serverseitig bereits erfolgreich gewesen sein. Erst
 * der verzögerte Cleanup-Worker prüft auf einer frischen Verbindung,
 * ob irgendeine DocumentVersion die Storage-Identität referenziert. Damit
 * wird aus einem unsicheren Sofort-Delete eine wiederholbare Reconciliation.
 * Fällt auch das Journal aus, bleibt ein vollständiger strukturierter,
 * secret-freier Betriebsnachweis für die manuelle Wiederaufnahme.
 */
export async function compensateStorageCommit(
  deps: StorageCompensationDeps,
  input: StorageCompensationInput,
): Promise<StorageCompensationDisposition> {
  const { transaction, log } = deps;
  const logText = deps.logText ?? storageErrorMessage;
  const { tenantId, source, commit, cause } = input;
  const failure = storageErrorMessage(cause);
  const storageVersionId = commit.storageVersionId ?? '';
  const identity = {
    component: 'storage-compensation',
    tenantId,
    source,
    storageBucket: commit.targetBucket,
    storageKey: commit.targetKey,
    storageVersionId: commit.storageVersionId,
  };
  try {
    await transaction(tenantId, (tx) =>
      tx.storageOrphan.upsert({
        where: {
          storageBucket_storageKey_storageVersionId: {
            storageBucket: commit.targetBucket,
            storageKey: commit.targetKey,
            storageVersionId,
          },
        },
        create: {
          tenantId,
          source,
          storageBucket: commit.targetBucket,
          storageKey: commit.targetKey,
          storageVersionId,
          sha256: new Uint8Array(commit.sha256),
          sizeBytes: commit.sizeBytes,
          immutable: commit.immutable,
          retentionUntil: commit.retentionUntil,
          failure,
          cleanupError: null,
        },
        update: {
          source,
          failure,
          cleanupClaimedAt: null,
          cleanupError: null,
          immutable: commit.immutable,
          retentionUntil: commit.retentionUntil,
          cleanedAt: null,
          resolution: null,
        },
      }),
    );
    if (!input.geplant) {
      log.error(
        {
          ...identity,
          immutable: commit.immutable,
          retentionUntil: commit.retentionUntil?.toISOString() ?? null,
        },
        'storage commit queued for delayed reference reconciliation',
      );
    }
    return 'JOURNALED';
  } catch (journalError) {
    log.error(
      {
        ...identity,
        sha256: commit.sha256.toString('hex'),
        sizeBytes: commit.sizeBytes.toString(),
        immutable: commit.immutable,
        retentionUntil: commit.retentionUntil?.toISOString() ?? null,
        dbFailure: logText(cause),
        journalError: logText(journalError),
      },
      'storage orphan could not be persisted; manual reconciliation required',
    );
    return 'LOG_ONLY';
  }
}

/** Journal der Speicherabsichten mit den übergebenen Abhängigkeiten. */
export function createStorageIntentJournal<
  P extends PreparedStorageWrite,
  C extends CommittedStorageWrite,
>(deps: StorageIntentJournalDeps<P, C>): StorageIntentJournal<P, C> {
  const logText = deps.logText ?? storageErrorMessage;
  const compensate =
    deps.compensate ??
    ((input: StorageCompensationInput<C>) => compensateStorageCommit(deps, input));
  return {
    journal: (input) => journalIntents(deps.transaction, input),
    store: (intent, fileData) => storeIntent(deps, logText, intent, fileData),
    settleTx: (tx, intent, commit) => settleStorageIntentTx(tx, intent, commit),
    release: (input) => releaseIntent(deps, logText, compensate, input),
  };
}

async function journalIntents<P extends PreparedStorageWrite>(
  transaction: StorageJournalTransaction,
  input: { tenantId: string; intents: ReadonlyArray<{ source: string; prepared: P }> },
): Promise<StorageIntent<P>[]> {
  const { tenantId, intents } = input;
  for (const { prepared } of intents) assertStorageIntentTenant(tenantId, prepared);
  return transaction(tenantId, async (tx) => {
    const journaled: StorageIntent<P>[] = [];
    for (const { source, prepared } of intents) {
      const { id } = await tx.storageOrphan.create({
        data: {
          tenantId,
          source,
          intent: true,
          storageBucket: prepared.targetBucket,
          storageKey: prepared.targetKey,
          storageVersionId: '',
          sha256: new Uint8Array(prepared.sha256),
          sizeBytes: prepared.sizeBytes,
          immutable: prepared.immutable,
          retentionUntil: prepared.retentionUntil,
        },
        select: { id: true },
      });
      journaled.push({ id, tenantId, source, prepared });
    }
    return journaled;
  });
}

async function storeIntent<P extends PreparedStorageWrite, C extends CommittedStorageWrite>(
  deps: StorageIntentJournalDeps<P, C>,
  logText: StorageJournalLogText,
  intent: StorageIntent<P>,
  fileData: Buffer,
): Promise<C> {
  try {
    return await deps.put({ fileData, prepared: intent.prepared });
  } catch (error) {
    try {
      await deps.transaction(intent.tenantId, (tx) =>
        tx.storageOrphan.updateMany({
          where: { id: intent.id, intent: true, cleanedAt: null, storageVersionId: '' },
          data: { failure: storageErrorMessage(error) },
        }),
      );
    } catch (journalError) {
      deps.log.error(
        {
          component: 'storage-intent',
          intentId: intent.id,
          tenantId: intent.tenantId,
          source: intent.source,
          journalError: logText(journalError),
        },
        'storage intent failure could not be noted; intent stays open',
      );
    }
    throw error;
  }
}

/**
 * Lässt eine Absicht nach gescheitertem oder verworfenem Commit offen und
 * bindet die bekannte Objektversion. Der Worker löscht nach der
 * Sicherheitsfrist versionsgenau (Object Lock: erst nach Retention-Ende).
 *
 * Rückfallebene: Ist die Absicht nicht mehr offen (etwa weil der Worker sie
 * nach einem extrem verzögerten Commit bereits abgeschlossen hat oder ein
 * Commit-ACK verloren ging), journalisiert `compensate` das Objekt
 * nachgelagert; der Worker prüft dort erneut auf Referenzen.
 */
async function releaseIntent<P extends PreparedStorageWrite, C extends CommittedStorageWrite>(
  deps: StorageIntentJournalDeps<P, C>,
  logText: StorageJournalLogText,
  compensate: (input: StorageCompensationInput<C>) => Promise<StorageCompensationDisposition>,
  input: { intent: StorageIntent<P>; commit: C; cause: unknown },
): Promise<StorageIntentRelease> {
  const { intent, commit, cause } = input;
  const { tenantId, source } = intent;
  const storageVersionId = commit.storageVersionId ?? '';
  const identity = {
    component: 'storage-intent',
    intentId: intent.id,
    tenantId: intent.tenantId,
    source: intent.source,
    storageBucket: intent.prepared.targetBucket,
    storageKey: intent.prepared.targetKey,
    storageVersionId: commit.storageVersionId,
    immutable: intent.prepared.immutable,
    retentionUntil: intent.prepared.retentionUntil?.toISOString() ?? null,
  };
  let updated: { count: number };
  try {
    updated = await deps.transaction(tenantId, (tx) =>
      tx.storageOrphan.updateMany({
        where: {
          id: intent.id,
          intent: true,
          cleanedAt: null,
          storageBucket: commit.targetBucket,
          storageKey: commit.targetKey,
          storageVersionId: { in: ['', storageVersionId] },
        },
        data: { storageVersionId, failure: storageErrorMessage(cause) },
      }),
    );
  } catch (journalError) {
    // Die Absicht steht bereits vor dem Write im Journal; der Worker findet
    // sie auch ohne gebundene Version (Recovery über Hash und Größe).
    deps.log.error(
      {
        ...identity,
        sha256: intent.prepared.sha256.toString('hex'),
        sizeBytes: intent.prepared.sizeBytes.toString(),
        dbFailure: logText(cause),
        journalError: logText(journalError),
      },
      'storage intent could not be updated; worker reconciles the open intent',
    );
    return 'LOG_ONLY';
  }
  if (updated.count === 1) {
    deps.log.warn(
      { ...identity, failure: logText(cause) },
      'storage intent kept open for delayed reconciliation',
    );
    return 'JOURNALED';
  }
  const disposition = await compensate({ tenantId, source, commit, cause });
  return disposition === 'JOURNALED' ? 'COMPENSATED' : 'LOG_ONLY';
}
