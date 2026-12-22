import { withSystemContext } from '@taxtronik/db';
import {
  deleteObjectVersion,
  recoverPreparedBytesCommit,
  type CommitDocumentResult,
  type PreparedBytesCommit,
} from '@taxtronik/storage';
import { log } from '@/server/logger';

// =============================================================================
// Aufräumen nach einem gescheiterten Upload über eine GwG-Einladung
// (DOC-UPLOAD-JOURNAL-001)
//
// Der Upload legt vor dem PUT einen Dokumentsatz im Zustand PENDING an. Er
// verschwindet nur, wenn im Speicher nachweislich keine Datei liegt; sonst
// bleibt er als auffindbare Speicherabsicht stehen. Das Löschen läuft über
// app.discard_failed_gwg_onboarding_upload, weil auch eine leere GwG-Version
// unveränderlich ist.
// =============================================================================

const COMPONENT = 'gwg-onboarding-upload';

interface PersistedUploadVersion {
  documentId: string;
  storageBucket: string;
  storageKey: string;
  storageVersionId: string | null;
  scanStatus: string;
}

type FailedUploadRecovery = 'COMMITTED' | 'DELETE_OBJECT' | 'RETAIN_AMBIGUOUS' | 'RETAIN';

export interface FailedInviteUpload {
  invite: { id: string; tenantId: string };
  pendingDocumentId: string;
  pendingVersionId: string;
  prepared: PreparedBytesCommit;
  /** Ergebnis des PUT; `null`, wenn schon das Schreiben gescheitert ist. */
  stored: CommitDocumentResult | null;
  /**
   * Trennt einen sicher innerhalb des TX-Callbacks aufgetretenen Fehler von
   * einem verlorenen COMMIT-ACK. Im zweiten Fall darf ein nachfolgender
   * PENDING-Read niemals als Rollback-Beweis missverstanden werden.
   */
  finalizationCallbackCompleted: boolean;
  error: unknown;
}

function logFields(upload: FailedInviteUpload) {
  return {
    component: COMPONENT,
    inviteId: upload.invite.id,
    tenantId: upload.invite.tenantId,
    documentId: upload.pendingDocumentId,
  };
}

/**
 * Ordnet den belastbar nachgelesenen Journalzustand ein. Insbesondere ist ein
 * PENDING-Satz nach vollständig durchlaufenem Finalisierungs-Callback kein
 * Rollback-Beweis: Der COMMIT kann erfolgt und lediglich sein ACK verloren
 * gegangen sein.
 */
function classifyFailedUploadRecovery(input: {
  persistedVersion: PersistedUploadVersion | null;
  pendingDocumentId: string;
  stored: CommitDocumentResult;
  finalizationCallbackCompleted: boolean;
}): FailedUploadRecovery {
  const { persistedVersion, pendingDocumentId, stored, finalizationCallbackCompleted } = input;
  const sameJournalIntent =
    persistedVersion?.documentId === pendingDocumentId &&
    persistedVersion.storageBucket === stored.targetBucket &&
    persistedVersion.storageKey === stored.targetKey;
  if (!sameJournalIntent) return 'RETAIN';
  if (
    persistedVersion.scanStatus === 'CLEAN' &&
    persistedVersion.storageVersionId === stored.storageVersionId
  ) {
    return 'COMMITTED';
  }
  const remainsPending =
    persistedVersion.scanStatus === 'PENDING' && persistedVersion.storageVersionId === null;
  if (!remainsPending) return 'RETAIN';
  return finalizationCallbackCompleted ? 'RETAIN_AMBIGUOUS' : 'DELETE_OBJECT';
}

async function readRecovery(
  upload: FailedInviteUpload,
  stored: CommitDocumentResult,
): Promise<FailedUploadRecovery> {
  try {
    const persistedVersion = await withSystemContext(upload.invite.tenantId, (tx) =>
      tx.documentVersion.findUnique({
        where: { id: upload.pendingVersionId },
        select: {
          documentId: true,
          storageBucket: true,
          storageKey: true,
          storageVersionId: true,
          scanStatus: true,
        },
      }),
    );
    return classifyFailedUploadRecovery({
      persistedVersion,
      pendingDocumentId: upload.pendingDocumentId,
      stored,
      finalizationCallbackCompleted: upload.finalizationCallbackCompleted,
    });
  } catch (reconciliationError) {
    // Bei einem Read-Fehler bleibt die journalisierte Absicht samt Objekt
    // erhalten. Ohne belastbaren DB-Zustand ist eine Löschung nicht sicher.
    log.error(
      { ...logFields(upload), reconciliationErr: (reconciliationError as Error).message },
      'GwG onboarding upload reconciliation failed',
    );
    return 'RETAIN';
  }
}

async function deleteStoredUpload(
  upload: FailedInviteUpload,
  stored: CommitDocumentResult & { storageVersionId: string },
): Promise<boolean> {
  try {
    await deleteObjectVersion(stored.targetBucket, stored.targetKey, stored.storageVersionId, {
      bypassGovernanceRetention: true,
    });
    return true;
  } catch (cleanupError) {
    log.error(
      {
        ...logFields(upload),
        orphanedBucket: stored.targetBucket,
        orphanedKey: stored.targetKey,
        cleanupErr: (cleanupError as Error).message,
      },
      'GwG onboarding upload compensation failed',
    );
    return false;
  }
}

/** Der Speicher hat den PUT mit einem HTTP-Status beantwortet; er läuft also nicht mehr. */
function answeredByStorage(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('$metadata' in error)) return false;
  const metadata = (error as { $metadata?: { httpStatusCode?: unknown } }).$metadata;
  return typeof metadata?.httpStatusCode === 'number';
}

/**
 * Ein abgelehnter PUT hinterlässt nur dann sicher nichts, wenn der Speicher
 * geantwortet hat und unter dem festen Schlüssel keine Version führt. Nach
 * einem Zeitlimit oder Verbindungsabbruch kann der PUT noch ankommen; dann
 * bleibt die Speicherabsicht stehen.
 */
async function putLeftNothingBehind(upload: FailedInviteUpload): Promise<boolean> {
  if (!answeredByStorage(upload.error)) return false;
  try {
    return (await recoverPreparedBytesCommit(upload.prepared)) === null;
  } catch (inventoryError) {
    log.error(
      { ...logFields(upload), inventoryErr: (inventoryError as Error).message },
      'GwG onboarding upload inventory failed',
    );
    return false;
  }
}

async function discardPendingJournal(upload: FailedInviteUpload): Promise<boolean> {
  try {
    await withSystemContext(
      upload.invite.tenantId,
      (tx) => tx.$executeRaw`
        SELECT app.discard_failed_gwg_onboarding_upload(
          ${upload.invite.id}::uuid,
          ${upload.pendingDocumentId}::uuid
        )
      `,
    );
    return true;
  } catch (cleanupError) {
    log.error(
      { ...logFields(upload), cleanupErr: (cleanupError as Error).message },
      'GwG onboarding upload pending journal cleanup failed',
    );
    return false;
  }
}

/**
 * Räumt nach einem gescheiterten Upload auf.
 *
 * - `COMMITTED`: Der Upload ist vollständig, nur die Bestätigung ging verloren.
 * - `DISCARDED`: Datei und leerer Dokumentsatz sind entfernt.
 * - `RETAINED`: Die Speicherabsicht bleibt für eine manuelle Klärung stehen.
 */
export async function compensateFailedInviteUpload(
  upload: FailedInviteUpload,
): Promise<'COMMITTED' | 'DISCARDED' | 'RETAINED'> {
  const { stored } = upload;
  if (!stored) {
    if (!(await putLeftNothingBehind(upload))) return 'RETAINED';
    return (await discardPendingJournal(upload)) ? 'DISCARDED' : 'RETAINED';
  }
  if (!stored.storageVersionId) return 'RETAINED';

  const recovery = await readRecovery(upload, stored);
  if (recovery === 'COMMITTED') {
    log.warn(
      logFields(upload),
      'GwG onboarding upload recovered after ambiguous database commit response',
    );
    return 'COMMITTED';
  }
  if (recovery === 'RETAIN_AMBIGUOUS') {
    // Der Callback war vollständig erfolgreich; der Wrapper kann erst beim
    // COMMIT/ACK gescheitert sein. Eine Löschung wäre bei einem noch
    // laufenden oder tatsächlich committeden TX irreversibler Datenverlust.
    log.warn(
      logFields(upload),
      'GwG onboarding upload retained after ambiguous database commit response',
    );
  }
  if (recovery !== 'DELETE_OBJECT') return 'RETAINED';
  const objectDeleted = await deleteStoredUpload(upload, {
    ...stored,
    storageVersionId: stored.storageVersionId,
  });
  if (!objectDeleted) return 'RETAINED';
  return (await discardPendingJournal(upload)) ? 'DISCARDED' : 'RETAINED';
}
