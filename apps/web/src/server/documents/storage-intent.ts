// =============================================================================
// Vorab-Journal fuer Object-Store-Writes (Review-Finding K-06).
//
// Fachkatalog: DOC-UPLOAD-JOURNAL-001, DOC-OBJECT-LOCK-001
//
// Die Logik (Tenant-Praefix, Journal vor dem PUT, Fehlervermerk, Abschluss,
// Freigabe mit gebundener Objektversion, Kompensation als Rueckfallebene)
// liegt gemeinsam fuer Web und Worker in @taxtronik/db/storage-intent. Hier
// wird sie an den Systemkontext der Kanzlei, den Web-Logger, den bedingten PUT
// aus @taxtronik/storage und die Web-Kompensation gebunden – erst beim Aufruf,
// damit Tests diese Module wie bisher einzeln ersetzen koennen. Uploads aus dem
// Portal gehen nicht ueber das Journal (server/documents/portal-upload.ts).
// =============================================================================

import {
  commitPreparedBytes,
  type CommitDocumentResult,
  type PreparedBytesCommit,
} from '@taxtronik/storage';
import type { TxClient } from '@taxtronik/db';
import {
  createStorageIntentJournal,
  type StorageIntent as SharedStorageIntent,
  type StorageIntentJournal,
  type StorageIntentRelease,
} from '@taxtronik/db/storage-intent';
import { withSystemContext } from '@taxtronik/db/tenant-context';
import { log } from '@/server/logger';
import { compensateStorageCommit } from '@/server/documents/storage-compensation';

/** Eine vor dem Object-Write dauerhaft journalisierte Speicherabsicht. */
export type StorageIntent = SharedStorageIntent<PreparedBytesCommit>;
export type { StorageIntentRelease };

function sharedJournal(): StorageIntentJournal<PreparedBytesCommit, CommitDocumentResult> {
  return createStorageIntentJournal<PreparedBytesCommit, CommitDocumentResult>({
    transaction: withSystemContext,
    log,
    put: (input) => commitPreparedBytes(input),
    compensate: (input) => compensateStorageCommit(input),
  });
}

/**
 * Journal der Web-App (Systemkontext der Kanzlei, Web-Logger, bedingter PUT,
 * Web-Kompensation); jede Methode bindet ihre Abhaengigkeiten beim Aufruf.
 */
export const storageIntentJournal: StorageIntentJournal<PreparedBytesCommit, CommitDocumentResult> =
  {
    journal: (input) => sharedJournal().journal(input),
    store: (intent, fileData) => sharedJournal().store(intent, fileData),
    settleTx: (tx, intent, commit) => sharedJournal().settleTx(tx, intent, commit),
    release: (input) => sharedJournal().release(input),
  };

/**
 * Journalisiert die vorbereiteten Absichten atomar (eine Transaktion),
 * z. B. PDF und XML eines Rechnungsarchivs gemeinsam. Scheitert das Journal,
 * darf der Aufrufer nichts in den Object Store schreiben.
 */
export async function journalStorageIntents(input: {
  tenantId: string;
  intents: ReadonlyArray<{ source: string; prepared: PreparedBytesCommit }>;
}): Promise<StorageIntent[]> {
  return storageIntentJournal.journal(input);
}

/**
 * Schreibt exakt die journalisierte Absicht (bedingter PUT). Ein Fehler laesst
 * die Absicht offen und vermerkt ihn; erst der Worker entscheidet nach der
 * Sicherheitsfrist.
 */
export async function storeStorageIntent(
  intent: StorageIntent,
  fileData: Buffer,
): Promise<CommitDocumentResult> {
  return storageIntentJournal.store(intent, fileData);
}

/** Schliesst die Absicht in der fachlichen Commit-Transaktion ab. */
export async function settleStorageIntentTx(
  tx: TxClient,
  intent: StorageIntent,
  commit: CommitDocumentResult,
): Promise<void> {
  return storageIntentJournal.settleTx(tx, intent, commit);
}

/**
 * Laesst eine Absicht nach gescheitertem oder verworfenem Commit offen und
 * bindet die bekannte Objektversion; ist sie nicht mehr offen, journalisiert
 * `compensateStorageCommit` das Objekt nachgelagert.
 */
export async function releaseStorageIntent(input: {
  intent: StorageIntent;
  commit: CommitDocumentResult;
  cause: unknown;
}): Promise<StorageIntentRelease> {
  return storageIntentJournal.release(input);
}
