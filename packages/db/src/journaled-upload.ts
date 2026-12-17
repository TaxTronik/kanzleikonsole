// =============================================================================
// Journal-first-Ablauf für direkte Uploads (Review-Finding K-06) – gemeinsame
// Quelle für die Web-App (apps/web/src/server/documents/journaled-upload.ts,
// upload-helpers.ts) und den Worker-Job fibu-abholung
// (apps/worker/src/fibu/ablage.ts).
//
// Fachkatalog: DOC-UPLOAD-JOURNAL-001, DOC-OBJECT-LOCK-001, FIBU-NACHWEIS-001
//
// Ablauf je Upload:
//   1. check('pre')   fachliche Vorprüfung in eigener Transaktion: vorhersehbare
//                     Ablehnungen erzeugen weder Scan noch Journal noch Objekt
//                     (optional; der Worker prüft vor dem Download)
//   2. prepare        Bytes lesen, Größe, Virenscan, SHA-256, fester Schlüssel,
//                     Retention (noch kein Object-Write)
//   3. journal        Speicherabsicht vor dem PUT dauerhaft journalisieren
//   4. store          exakt diese Absicht schreiben (bedingter PUT)
//   5. check('post')  dieselbe Prüfung erneut in der Commit-Transaktion, danach
//      + commitTx     Dokument/Version/Audit und der atomare Abschluss der Absicht
//
// Bricht der Prozess zwischen 4 und 5 ab, bleibt die Absicht offen und der
// Cleanup-Worker räumt das Objekt nach der Sicherheitsfrist versionsgenau auf
// (Object Lock: nach dem Retention-Ende). Scheitert 5, bindet `release` die
// Objektversion an die offene Absicht; die Kompensation ist nur noch
// Rückfallebene, wenn die Absicht nicht mehr offen ist.
//
// Transaktion, Vorbereitung (prepareBytesCommitWithTier) und Journal werden
// übergeben: Web nutzt withTenantContext, der Worker seine Owner-Transaktion
// im SYSTEM-Kontext; @taxtronik/db hängt nicht von @taxtronik/storage ab.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type {
  CommittedStorageWrite,
  PreparedStorageWrite,
  StorageIntent,
  StorageIntentJournal,
} from './storage-intent';
import type { TxClient } from './tenant-context';

export type JournaledUploadPhase = 'check' | 'prepare' | 'journal' | 'store' | 'commit';

/**
 * Phase, in der der Upload angehalten wurde, mit dem ursprünglichen Fehler.
 * `check`/`prepare`/`journal`: nichts im Object Store. `store`/`commit`: die
 * Speicherabsicht bleibt offen und wird vom Cleanup-Worker abgeschlossen.
 */
export class JournaledUploadError extends Error {
  override readonly cause: unknown;

  constructor(
    readonly phase: JournaledUploadPhase,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : `UPLOAD_${phase.toUpperCase()}_FAILED`);
    this.name = 'JournaledUploadError';
    this.cause = cause;
  }
}

/** Ursprünglicher Fehler eines Uploads (für die fachliche Fehlerabbildung). */
export function uploadFailureCause(error: unknown): unknown {
  return error instanceof JournaledUploadError ? error.cause : error;
}

export interface JournaledUploadOptions<
  TChecked,
  TResult,
  P extends PreparedStorageWrite,
  C extends CommittedStorageWrite,
> {
  tenantId: string;
  /** Herkunft im Journal, z. B. `staff.document.commit`. */
  source: string;
  journal: StorageIntentJournal<P, C>;
  /** Transaktion im Mandantenkontext (Vorprüfung und Commit). */
  runTx: <T>(fn: (tx: TxClient) => Promise<T>) => Promise<T>;
  /**
   * Gemeinsame Vor- und Nachprüfung des Upload-Typs. `pre` läuft vor Scan,
   * Journal und Object-Write in einer eigenen Transaktion; `post` erneut in der
   * Commit-Transaktion und erhält das Ergebnis der Vorprüfung, um zwischen-
   * zeitliche Änderungen zu erkennen. Ohne `check` entfällt beides (TChecked
   * ist dann `undefined`); die Prüfung liegt dann beim Aufrufer bzw. in
   * `commitTx`.
   */
  check?: (tx: TxClient, phase: 'pre' | 'post', pre?: TChecked) => Promise<TChecked>;
  /** Wird erst nach der Vorprüfung gelesen (z. B. Multipart-Datei). */
  readBytes: (checked: TChecked) => Promise<Buffer>;
  /** Größe, Scan, Hash, fester Schlüssel und Frist (prepareBytesCommitWithTier). */
  prepare: (input: { bytes: Buffer; checked: TChecked }) => Promise<P>;
  /** Nach Scan und Hash, vor Journal und Write (z. B. PDF-Seitenzahl). */
  afterPrepare?: (input: { prepared: P; bytes: Buffer; checked: TChecked }) => void | Promise<void>;
  /** Fachlicher Commit in derselben Transaktion wie Nachprüfung und Abschluss. */
  commitTx: (tx: TxClient, input: { commit: C; checked: TChecked }) => Promise<TResult>;
  /**
   * false: Der Commit hat das Objekt bewusst nicht übernommen (z. B. ein
   * paralleler Lauf hat gewonnen). Die Absicht bleibt dann für den Worker offen.
   */
  referenced?: (result: TResult) => boolean;
}

export interface JournaledUpload<TResult, C extends CommittedStorageWrite> {
  result: TResult;
  commit: C;
  /** false: Objekt wurde nicht übernommen, die Absicht bleibt für den Worker offen. */
  referenced: boolean;
}

/** Führt `fn` aus und hüllt jeden Fehler in die Phase. */
async function inPhase<T>(phase: JournaledUploadPhase, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (cause) {
    throw new JournaledUploadError(phase, cause);
  }
}

async function prepareUpload<TChecked, P extends PreparedStorageWrite>(
  options: Pick<
    JournaledUploadOptions<TChecked, unknown, P, CommittedStorageWrite>,
    'readBytes' | 'prepare' | 'afterPrepare'
  >,
  checked: TChecked,
): Promise<{ bytes: Buffer; prepared: P }> {
  const bytes = await options.readBytes(checked);
  const prepared = await options.prepare({ bytes, checked });
  await options.afterPrepare?.({ prepared, bytes, checked });
  return { bytes, prepared };
}

async function commitUpload<
  TChecked,
  TResult,
  P extends PreparedStorageWrite,
  C extends CommittedStorageWrite,
>(
  options: JournaledUploadOptions<TChecked, TResult, P, C>,
  input: { intent: StorageIntent<P>; commit: C; checked: TChecked },
): Promise<{ result: TResult; referenced: boolean }> {
  const { intent, commit, checked } = input;
  try {
    return await options.runTx(async (tx) => {
      const current = options.check ? await options.check(tx, 'post', checked) : checked;
      const result = await options.commitTx(tx, { commit, checked: current });
      const referenced = options.referenced?.(result) ?? true;
      if (referenced) await options.journal.settleTx(tx, intent, commit);
      return { result, referenced };
    });
  } catch (cause) {
    await options.journal.release({ intent, commit, cause });
    throw new JournaledUploadError('commit', cause);
  }
}

export async function runJournaledUpload<
  TChecked,
  TResult,
  P extends PreparedStorageWrite,
  C extends CommittedStorageWrite,
>(options: JournaledUploadOptions<TChecked, TResult, P, C>): Promise<JournaledUpload<TResult, C>> {
  const check = options.check;
  const checked = await inPhase('check', async () =>
    // Ohne Vorprüfung trägt TChecked nur `undefined` (siehe `check`).
    check ? options.runTx((tx) => check(tx, 'pre')) : (undefined as TChecked),
  );
  const { bytes, prepared } = await inPhase('prepare', () => prepareUpload(options, checked));
  const intent = await inPhase('journal', async () => {
    const [journaled] = await options.journal.journal({
      tenantId: options.tenantId,
      intents: [{ source: options.source, prepared }],
    });
    return journaled!;
  });
  const commit = await inPhase('store', () => options.journal.store(intent, bytes));
  const outcome = await commitUpload(options, { intent, commit, checked });
  if (!outcome.referenced) {
    await options.journal.release({
      intent,
      commit,
      cause: new Error(`${options.source}: Objekt wurde vom fachlichen Commit nicht übernommen.`),
    });
  }
  return { result: outcome.result, commit, referenced: outcome.referenced };
}

/** Gemeinsame Angaben einer Version aus einem Storage-Commit. */
interface VersionAusCommit {
  commit: CommittedStorageWrite;
  /** Staff-ID, Contact-ID bzw. Systemakteur, die die Version erfasst haben. */
  createdById: string;
  /** P-13: beim Upload ermittelte Seitenzahl einer PDF-Ausweisquelle. */
  pdfPageCount?: number | null;
  /**
   * Vorgegebene ID der Version (Übernahme aus fibu: die ID, unter der fibu
   * die Version führt). Ohne Angabe vergibt die Datenbank sie.
   */
  versionId?: string;
}

/**
 * Felder einer DocumentVersion (CLEAN) aus einem Storage-Commit: die eine
 * Stelle für erste und Folgeversionen.
 */
function versionsDaten(
  documentId: string,
  versionNo: number,
  opts: VersionAusCommit,
): Prisma.DocumentVersionUncheckedCreateInput {
  return {
    ...(opts.versionId === undefined ? {} : { id: opts.versionId }),
    documentId,
    versionNo,
    storageBucket: opts.commit.targetBucket,
    storageKey: opts.commit.targetKey,
    storageVersionId: opts.commit.storageVersionId,
    sha256: new Uint8Array(opts.commit.sha256),
    sizeBytes: opts.commit.sizeBytes,
    immutable: opts.commit.immutable,
    scanStatus: 'CLEAN',
    scanCompletedAt: new Date(),
    pdfPageCount: opts.pdfPageCount ?? null,
    createdById: opts.createdById,
  };
}

/**
 * Document + erste DocumentVersion (versionNo 1, CLEAN) aus einem
 * Storage-Commit anlegen. `documentData` trägt die aufruferspezifischen
 * Felder (clientId, classification, sharedWithClientAt, …), auf Wunsch auch
 * eine vorgegebene `id`; `versionId` gibt die ID der Version vor.
 */
export async function createDocumentWithVersion(
  tx: Pick<TxClient, 'document' | 'documentVersion'>,
  opts: VersionAusCommit & { documentData: Prisma.DocumentUncheckedCreateInput },
) {
  const document = await tx.document.create({
    data: {
      ...opts.documentData,
      // Die Storage-Schicht ist die einzige Quelle für die tatsächlich am
      // Objekt gesetzte Frist. Jeder Uploadpfad muss exakt diesen Wert in den
      // Dokumentmetadaten verankern; Aufrufer dürfen ihn nicht vergessen oder
      // abweichend neu berechnen.
      retentionUntil: opts.commit.retentionUntil,
    },
  });
  const version = await tx.documentVersion.create({ data: versionsDaten(document.id, 1, opts) });
  return { document, version };
}

/**
 * Folgeversion eines bestehenden Dokuments aus einem Storage-Commit (gleiche
 * Felder wie `createDocumentWithVersion`). Die Frist des Dokuments bleibt;
 * Sperren an Dokument und Bindung prüft die Datenbank.
 */
export async function createDocumentVersion(
  tx: Pick<TxClient, 'documentVersion'>,
  opts: VersionAusCommit & { documentId: string; versionNo: number },
) {
  return tx.documentVersion.create({
    data: versionsDaten(opts.documentId, opts.versionNo, opts),
  });
}
