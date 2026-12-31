// =============================================================================
// Journal-first-Orchestrator fuer direkte Uploads (Review-Finding K-06).
//
// Fachkatalog: DOC-UPLOAD-JOURNAL-001, DOC-OBJECT-LOCK-001, DOC-RETENTION-CLASS-001
//
// Ablauf je Upload (gemeinsam fuer Web und Worker in
// @taxtronik/db/journaled-upload):
//   1. check('pre')   fachliche Vorpruefung in eigener Transaktion: vorhersehbare
//                     Ablehnungen erzeugen weder Scan noch Journal noch Objekt
//   2. prepare        Bytes lesen, Groesse, Virenscan, SHA-256, fester Schluessel,
//                     Retention (noch kein Object-Write)
//   3. journal        Speicherabsicht vor dem PUT dauerhaft journalisieren
//   4. store          exakt diese Absicht schreiben (bedingter PUT)
//   5. check('post')  dieselbe Pruefung erneut in der Commit-Transaktion, danach
//      + commitTx     Dokument/Version/Audit und der atomare Abschluss der Absicht
//
// Bricht der Prozess zwischen 4 und 5 ab, bleibt die Absicht offen und der
// Cleanup-Worker raeumt das Objekt nach der Sicherheitsfrist versionsgenau auf
// (Object Lock: nach dem Retention-Ende). Scheitert 5, bindet die Freigabe
// die Objektversion an die offene Absicht; `compensateStorageCommit` ist nur
// noch Rueckfallebene, wenn die Absicht nicht mehr offen ist.
//
// Hier gebunden: Tenant-Transaktion (withTenantContext), Vorbereitung mit
// Schutzstufe (prepareBytesCommitWithTier) und das Journal der Kanzlei. Uploads
// aus dem Portal: server/documents/portal-upload.ts.
// =============================================================================

import {
  prepareBytesCommitWithTier,
  type CommitDocumentResult,
  type PreparedBytesCommit,
  type ProtectionTier,
} from '@taxtronik/storage';
import { withTenantContext, type TenantContext, type TxClient } from '@taxtronik/db';
import {
  runJournaledUpload as runSharedJournaledUpload,
  runJournaledUploads as runSharedJournaledUploads,
  type JournaledFile as SharedJournaledFile,
  type JournaledUpload as SharedJournaledUpload,
} from '@taxtronik/db/journaled-upload';
import { storageIntentJournal } from '@/server/documents/storage-intent';

export {
  JournaledUploadError,
  uploadFailureCause,
  type JournaledUploadPhase,
} from '@taxtronik/db/journaled-upload';

export interface JournaledUploadStorage {
  tier: ProtectionTier;
  classification?: string;
  retentionYears?: number;
  retentionAnchor?: Date;
  /** Nur fuer von der App selbst erzeugte Bytes (kein Nutzer-Upload). */
  skipScan?: boolean;
}

export interface JournaledUploadOptions<TChecked, TResult> {
  context: TenantContext;
  /** Herkunft im Journal, z. B. `staff.document.commit`. */
  source: string;
  /**
   * Gemeinsame Vor- und Nachpruefung des Upload-Typs. `pre` laeuft vor Scan,
   * Journal und Object-Write in einer eigenen Transaktion; `post` erneut in der
   * Commit-Transaktion und erhaelt das Ergebnis der Vorpruefung, um zwischen-
   * zeitliche Aenderungen zu erkennen.
   */
  check: (tx: TxClient, phase: 'pre' | 'post', pre?: TChecked) => Promise<TChecked>;
  /** Wird erst nach der Vorpruefung gelesen (z. B. Multipart-Datei). */
  readBytes: (checked: TChecked) => Promise<Buffer>;
  /** Schutzstufe, Klassifikation und Frist aus dem geprueften Stand. */
  storage: (checked: TChecked) => JournaledUploadStorage;
  /** Nach Scan und Hash, vor Journal und Write (z. B. PDF-Seitenzahl). */
  afterPrepare?: (input: {
    prepared: PreparedBytesCommit;
    bytes: Buffer;
    checked: TChecked;
  }) => void | Promise<void>;
  /** Fachlicher Commit in derselben Transaktion wie Nachpruefung und Abschluss. */
  commitTx: (
    tx: TxClient,
    input: { commit: CommitDocumentResult; checked: TChecked },
  ) => Promise<TResult>;
  /**
   * false: Der Commit hat das Objekt bewusst nicht uebernommen (z. B. ein
   * paralleler Lauf hat gewonnen). Die Absicht bleibt dann fuer den Worker offen.
   */
  referenced?: (result: TResult) => boolean;
}

export type JournaledUpload<TResult> = SharedJournaledUpload<TResult, CommitDocumentResult>;

export async function runJournaledUpload<TChecked, TResult>(
  options: JournaledUploadOptions<TChecked, TResult>,
): Promise<JournaledUpload<TResult>> {
  const { context } = options;
  return runSharedJournaledUpload<TChecked, TResult, PreparedBytesCommit, CommitDocumentResult>({
    tenantId: context.tenantId,
    source: options.source,
    journal: storageIntentJournal,
    runTx: (fn) => withTenantContext(context, fn),
    check: options.check,
    readBytes: options.readBytes,
    prepare: ({ bytes, checked }) =>
      prepareBytesCommitWithTier({
        ...options.storage(checked),
        fileData: bytes,
        tenantId: context.tenantId,
      }),
    afterPrepare: options.afterPrepare,
    commitTx: options.commitTx,
    referenced: options.referenced,
  });
}

export type JournaledFile<TItem> = SharedJournaledFile<TItem, CommitDocumentResult>;

export interface JournaledUploadsOptions<TChecked, TItem, TResult> extends Pick<
  JournaledUploadOptions<TChecked, TResult>,
  'context' | 'source' | 'check'
> {
  /** Dateien in der Reihenfolge, in der sie geschrieben werden. */
  items: (checked: TChecked) => readonly TItem[];
  readBytes: (item: TItem) => Promise<Buffer>;
  storage: (item: TItem) => JournaledUploadStorage;
  /** Weitere Speicherzugriffe nach dem letzten PUT; ein Fehler verhindert den Commit. */
  beforeCommit?: (files: ReadonlyArray<JournaledFile<TItem>>) => Promise<void>;
  commitTx: (
    tx: TxClient,
    input: { files: ReadonlyArray<JournaledFile<TItem>>; checked: TChecked },
  ) => Promise<TResult>;
}

/** Mehrere Dateien mit einem gemeinsamen Commit: alle oder keine. */
export async function runJournaledUploads<TChecked, TItem, TResult>(
  options: JournaledUploadsOptions<TChecked, TItem, TResult>,
): Promise<TResult> {
  const { context, storage, ...shared } = options;
  return runSharedJournaledUploads<
    TChecked,
    TItem,
    TResult,
    PreparedBytesCommit,
    CommitDocumentResult
  >({
    ...shared,
    tenantId: context.tenantId,
    journal: storageIntentJournal,
    runTx: (fn) => withTenantContext(context, fn),
    prepare: ({ bytes, item }) =>
      prepareBytesCommitWithTier({
        ...storage(item),
        fileData: bytes,
        tenantId: context.tenantId,
      }),
  });
}
