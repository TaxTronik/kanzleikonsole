'use server';

import { z } from 'zod';
import { headers } from 'next/headers';
import {
  commitPreparedBytes,
  deleteObjectVersion,
  MAX_UPLOAD_BYTES,
  prepareBytesCommitWithTier,
  type CommitDocumentResult,
  type PreparedBytesCommit,
} from '@taxtronik/storage';
import { readUploadFile } from '@/server/documents/upload-file';
import { parseActionInput, type ValidationFailure } from '@/server/actions/form-data';
import { evidenceService } from '@/server/container';
import { withSystemContext, type TxClient } from '@taxtronik/db';
import {
  createPendingDocumentWithVersion,
  finalizePendingDocumentVersion,
} from '@/server/documents/upload-helpers';
import { ActionError, toActionError } from '@/server/auth/rbac';
import {
  expireOpenInviteIfDue,
  GENERIC_TOKEN_ERROR,
  hashInviteToken,
  prismaOwner,
} from '@/server/gwg-onboarding/service';
import { checkRateLimit, checkIpOrGlobalLimit, getClientIp } from '@/server/rate-limit';
import {
  IdentitySourceStorageError,
  identityViewsNeedPageCheck,
  loadIdentitySourcesForPageCheckTx,
  loadIdentitySourceTx,
  NO_IDENTITY_PDF_PAGE_COUNTS,
  prepareIdentityPdfPageCounts,
  readIdentitySourceBytes,
  type IdentityPdfPageCounts,
} from '@/server/gwg/identity-source';
import { identityPdfPageCountForUpload } from '@/server/gwg/identity-pdf-pages';
import { log } from '@/server/logger';
import { PortalConsentSelectionsSchema } from '@/server/privacy/consent';
import { CONSENT_DISPLAY_CHANGED_MESSAGE } from '@/server/privacy/consent-display';
import { revalidateOpenGwgInviteRevisionTx } from '@/server/gwg-onboarding/invite-lifecycle';
import { GwgOnboardingOwnerSchema } from '@/server/gwg-onboarding/owner-submission';
import { GwgOnboardingLegalEntityDeclarationSchema } from '@/server/gwg-onboarding/legal-entity-submission';
import {
  GwgOnboardingLocalPersonIdSchema,
  GwgOnboardingRepresentativeSchema,
} from '@/server/gwg-onboarding/representative-submission';
import { validateOnboardingSubmission } from '@/server/gwg-onboarding/submission-validation';
import { OnboardingDraftPayloadSchema, saveOnboardingDraftTx } from '@/server/gwg-onboarding/draft';
import {
  FINALIZED_INVITE_UPLOAD,
  FINALIZED_INVITE_UPLOAD_IDS,
  inviteUploadIds,
} from '@/server/gwg-onboarding/invite-uploads';
import {
  OnboardingIdentitySetConflictError,
  onboardingIdentityViewSelections,
} from '@/server/gwg-onboarding/identity-persistence';
import {
  BoundInviteDraftChangedError,
  runOnboardingSubmissionTransactionTx,
} from '@/server/gwg-onboarding/submission-transaction';
import {
  ensureGwgPersonFolderTx,
  ensureGwgRootFolderTx,
} from '@/server/gwg-onboarding/document-folders';

// M4: GwG-Uploads sind enger gecappt als der globale MAX_UPLOAD_BYTES (25 MiB).
// Ausweis-Scans sind typischerweise ≤5 MB; 10 MB ist großzügig für hochauflösende
// PDFs. F-09: Die Datei kommt binär als File in FormData; die Grenze
// (gwgOnboardingFile) steht mit Anzeige und Server-Action-Body-Limit in
// src/lib/upload-limits.mjs.

export interface ActionResult {
  ok: boolean;
  error?: string;
  documentId?: string;
  versionId?: string;
}

// F-05: Ein S3-Lesefehler ist vorübergehend und kein geänderter Datenstand.
const IDENTITY_SOURCE_STORAGE_ERROR =
  'Die Ausweisdatei kann gerade nicht geladen werden. Bitte versuchen Sie es in einigen Minuten erneut.';

function logIdentitySourceStorageError(error: IdentitySourceStorageError, action: string): void {
  const cause = error.cause instanceof Error ? error.cause : null;
  log.error(
    {
      component: 'gwg-onboarding',
      action,
      err: error.message,
      causeName: cause?.name ?? null,
      cause: cause?.message ?? (error.cause === undefined ? null : String(error.cause)),
    },
    'gwg-onboarding: Ausweisdatei im Dokumentenspeicher nicht lesbar',
  );
}

class InviteUploadStateChangedError extends Error {}
class InviteSupersededError extends Error {}
class OnboardingDocumentDiscardError extends Error {}

/** S-5: ein Fehler für alle nicht nutzbaren Token-Zustände (kein Lifecycle-Orakel). */
class InviteUnavailableError extends ActionError {
  constructor() {
    super(GENERIC_TOKEN_ERROR);
    this.name = 'InviteUnavailableError';
  }
}

// ----------------------------------------------------------------------------
// Befund 6: Fehler-Mapping für diesen anonymen (Token-)Endpoint. Rohe Prisma-/
// Storage-Meldungen dürfen nicht an Unauthentifizierte durchgereicht werden.
// Bekannte fachliche Fehler → verständliche deutsche Meldung; alles andere
// läuft durch das zentrale toActionError, das Virenscan-, Größen-, Speicher- und
// Datenbankfehler über Fehlerklasse bzw. SQLSTATE einordnet (generische Meldung
// + strukturiertes Server-Log, F-03).
// ----------------------------------------------------------------------------
function toAnonymousActionError(e: unknown): ActionResult {
  // RequiredConsentOptionsError und ConsentDisplayChangedError sind ActionErrors:
  // ihre UI-Meldungen reicht toActionError unverändert durch.
  if (e instanceof InviteUploadStateChangedError) {
    return {
      ok: false,
      error:
        'Die Einladung wurde zwischenzeitlich abgeschlossen oder ist abgelaufen. Die Datei wurde nicht zugeordnet.',
    };
  }
  if (e instanceof OnboardingDocumentDiscardError) {
    return {
      ok: false,
      error: 'Die Datei konnte nicht entfernt werden. Bitte versuchen Sie es erneut.',
    };
  }
  if (e instanceof InviteSupersededError) {
    return {
      ok: false,
      error: 'Diese Einladung wurde durch einen neueren Link ersetzt und ist nicht mehr gültig.',
    };
  }
  if (e instanceof BoundInviteDraftChangedError) {
    return {
      ok: false,
      error:
        'Der GwG-Datenstand wurde zwischenzeitlich geändert. Bitte fordern Sie bei der einladenden Stelle eine neue Einladung an.',
    };
  }
  if (e instanceof OnboardingIdentitySetConflictError) {
    return {
      ok: false,
      error:
        'Der GwG-Datenstand wurde zwischenzeitlich geändert. Bitte fordern Sie bei der einladenden Stelle eine neue Einladung an.',
    };
  }
  if (e instanceof IdentitySourceStorageError) {
    logIdentitySourceStorageError(e, 'submit');
    return { ok: false, error: IDENTITY_SOURCE_STORAGE_ERROR };
  }
  return toActionError(e);
}

// ----------------------------------------------------------------------------
// Token-Lookup (gemeinsam für Upload + Submit)
// ----------------------------------------------------------------------------

/**
 * F-05: Ein nicht ladbarer Token-Lookup endet für den anonymen Aufrufer immer
 * mit derselben Meldung (kein Lifecycle-Orakel). Geschlossene oder abgelaufene
 * Einladungen sind erwartbar; jeder andere Fehler (Datenbank, Redis) gehört ins
 * Log — ohne Token, nur Fehlerklasse und -meldung.
 */
function logInviteLoadFailure(
  action: 'upload' | 'discard' | 'submit' | 'draft',
  error: unknown,
): void {
  if (error instanceof InviteUnavailableError) return;
  log.error(
    {
      component: 'gwg-onboarding',
      action,
      errName: error instanceof Error ? error.name : typeof error,
      err: error instanceof Error ? error.message : String(error),
    },
    'gwg-onboarding: Einladung nicht ladbar',
  );
}

async function loadInviteForWrite(rawToken: string) {
  const tokenHash = hashInviteToken(rawToken);
  const inv = await prismaOwner.gwgOnboardingInvite.findFirst({
    where: { tokenHash },
    include: {
      client: true,
      gwgCheck: {
        select: {
          idDocuments: { select: { documentId: true } },
        },
      },
      // D-08: Uploads der Einladung allein über document.gwg_onboarding_invite_id.
      uploadedDocuments: FINALIZED_INVITE_UPLOAD_IDS,
    },
  });
  if (!inv) throw new InviteUnavailableError();
  if (inv.status === 'CANCELLED' || inv.status === 'EXPIRED') {
    throw new InviteUnavailableError();
  }
  if (inv.status === 'SUBMITTED') {
    throw new InviteUnavailableError();
  }
  const now = new Date();
  if (inv.expiresAt.getTime() <= now.getTime()) {
    await expireOpenInviteIfDue(inv.id, now);
    throw new InviteUnavailableError();
  }
  return inv;
}

// ----------------------------------------------------------------------------
// Datei-Upload (Token-authentifiziert)
// ----------------------------------------------------------------------------

const UploadSchema = z.object({
  token: z.string().min(10),
  fileName: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(100),
  kind: z.enum(['ID_DOCUMENT', 'EXTRA']),
  personName: z.string().max(200).optional(),
});

interface PersistedUploadVersion {
  documentId: string;
  storageBucket: string;
  storageKey: string;
  storageVersionId: string | null;
  scanStatus: string;
}

type FailedUploadRecovery = 'COMMITTED' | 'DELETE_OBJECT' | 'RETAIN_AMBIGUOUS' | 'RETAIN';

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

/**
 * F-09: Die Datei kommt als `File` in `upload` (FormData-Feld `file`), nicht
 * mehr als base64-String im Action-Body.
 */
export async function uploadIdImageAction(
  input: {
    token: string;
    kind: 'ID_DOCUMENT' | 'EXTRA';
    personName?: string;
  },
  upload: FormData,
): Promise<ActionResult> {
  const entry = upload?.get('file');
  const parsed = UploadSchema.safeParse({
    ...input,
    fileName: entry instanceof File ? entry.name : undefined,
    mimeType: entry instanceof File ? entry.type || 'application/octet-stream' : undefined,
  });
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };
  const { token, fileName, mimeType, kind, personName } = parsed.data;

  // H2: Rate-Limit gegen Sättigung von Storage + ClamAV-Backend. Pro IP
  // und pro Token getrennt — ein böser Token-Inhaber soll andere Mandanten
  // nicht ausbremsen können, eine bösartige IP nicht mehrere Tokens parallel
  // missbrauchen. 20 Uploads pro 10 Min ist großzügig für ein Onboarding
  // (typisch 4-8 Dateien), aber bremst ein Skript hart.
  const ip = getClientIp(await headers());
  const ipRl = await checkIpOrGlobalLimit('gwg-upload-ip', ip, { max: 30, windowSec: 600 });
  if (!ipRl.ok) {
    return {
      ok: false,
      error: `Zu viele Uploads. Bitte ${Math.ceil(ipRl.retryAfter / 60)} Min. warten.`,
    };
  }
  const tokenRl = await checkRateLimit(`gwg-upload-token:${hashInviteToken(token).slice(0, 16)}`, {
    max: 20,
    windowSec: 600,
  });
  if (!tokenRl.ok) {
    return {
      ok: false,
      error: `Zu viele Uploads für diese Einladung. Bitte ${Math.ceil(tokenRl.retryAfter / 60)} Min. warten.`,
    };
  }

  let invite: Awaited<ReturnType<typeof loadInviteForWrite>>;
  try {
    invite = await loadInviteForWrite(token);
  } catch (e) {
    // Der anonyme Token-Pfad darf weder Lifecycle-Zustände noch rohe
    // Datenbankfehler unterscheiden lassen.
    logInviteLoadFailure('upload', e);
    return { ok: false, error: GENERIC_TOKEN_ERROR };
  }
  const tokenHash = hashInviteToken(token);
  const revisionCurrent = await withSystemContext(invite.tenantId, (tx) =>
    revalidateOpenGwgInviteRevisionTx(tx, {
      inviteId: invite.id,
      tenantId: invite.tenantId,
      clientId: invite.clientId,
      tokenHash,
      now: new Date(),
    }),
  );
  if (!revisionCurrent) return { ok: false, error: GENERIC_TOKEN_ERROR };

  const read = await readUploadFile(upload, 'file', 'gwgOnboardingFile');
  if (!read.ok) return { ok: false, error: read.error };
  const fileData = read.bytes;
  // Defense in Depth: globaler Cap aus dem Storage-Service spiegelt das
  // Limit von commitDocumentFromBytes. Sollte beim GwG-Pfad nie greifen
  // (GwG-Cap ist enger), aber falls jemand das GwG-Limit hochsetzt ohne
  // den globalen anzupassen, fängt der globale Cap es ab.
  if (fileData.length > MAX_UPLOAD_BYTES) {
    return { ok: false, error: 'Datei überschreitet das globale Upload-Limit.' };
  }

  // Eigene GwG-Klassifikation: reguläre Aufbewahrung fünf Jahre nach § 8 Abs. 4
  // GwG; ausdrücklich nicht pauschal als GoBD-Beleg/10-Jahres-Objekt behandeln.
  const classification = 'GWG_EVIDENCE';

  let documentId: string;
  let prepared: PreparedBytesCommit | null = null;
  let pendingDocumentId: string | null = null;
  let pendingVersionId: string | null = null;
  let stored: CommitDocumentResult | null = null;
  // Trennt einen sicher innerhalb des TX-Callbacks aufgetretenen Fehler von
  // einem verlorenen COMMIT-ACK. Im zweiten Fall darf ein nachfolgender
  // PENDING-Read niemals als Rollback-Beweis missverstanden werden.
  let finalizationCallbackCompleted = false;
  try {
    prepared = await prepareBytesCommitWithTier({
      fileData,
      tier: 'GWG',
      classification,
      tenantId: invite.tenantId,
    });
    // P-13: PDF-Seitenzahl einmalig nach dem Virenscan aus genau diesen Bytes
    // (begrenzter Worker-Thread); die spätere Ausschnittsprüfung liest sie nur.
    const pdfPageCount = await identityPdfPageCountForUpload({
      classification,
      mimeType,
      bytes: fileData,
    });

    // Der feste Bucket/Key und Hash werden vor dem ersten S3-PUT dauerhaft
    // journalisiert. Auch ein Prozessabbruch nach dem PUT hinterlässt damit
    // niemals unauffindbare geschützte GwG-Bytes im Object Store.
    const pending = await withSystemContext(invite.tenantId, async (tx) => {
      const inviteStillOpen = await revalidateOpenGwgInviteRevisionTx(tx, {
        inviteId: invite.id,
        tenantId: invite.tenantId,
        clientId: invite.clientId,
        tokenHash,
        now: new Date(),
      });
      if (!inviteStillOpen) throw new InviteUploadStateChangedError();
      const gwgFolderId = await ensureGwgRootFolderTx(tx, {
        tenantId: invite.tenantId,
        clientId: invite.clientId,
        createdByStaff: invite.createdByStaff,
      });
      const targetFolderId =
        kind === 'ID_DOCUMENT' && personName?.trim()
          ? await ensureGwgPersonFolderTx(tx, {
              tenantId: invite.tenantId,
              clientId: invite.clientId,
              rootFolderId: gwgFolderId,
              personName,
              createdByStaff: invite.createdByStaff,
            })
          : gwgFolderId;
      return createPendingDocumentWithVersion(tx, {
        documentData: {
          tenantId: invite.tenantId,
          clientId: invite.clientId,
          title: fileName,
          classification,
          gwgOnboardingInviteId: invite.id,
          folderId: targetFolderId,
          mimeType: prepared!.detectedMime ?? mimeType,
        },
        prepared: prepared!,
        createdById: invite.createdByStaff,
        pdfPageCount,
      });
    });
    pendingDocumentId = pending.document.id;
    pendingVersionId = pending.version.id;

    stored = await commitPreparedBytes({ fileData, prepared });

    // Finalisierung, Audit und Invite-Zuordnung werden gemeinsam committed.
    documentId = await withSystemContext(invite.tenantId, async (tx) => {
      const inviteStillOpen = await revalidateOpenGwgInviteRevisionTx(tx, {
        inviteId: invite.id,
        tenantId: invite.tenantId,
        clientId: invite.clientId,
        tokenHash,
        now: new Date(),
      });
      if (!inviteStillOpen) throw new InviteUploadStateChangedError();

      await finalizePendingDocumentVersion(tx, {
        documentId: pendingDocumentId!,
        versionId: pendingVersionId!,
        commit: stored!,
      });
      await evidenceService.record(tx, {
        tenantId: invite.tenantId,
        actorType: 'CLIENT_CONTACT',
        actorId: null,
        action: kind === 'ID_DOCUMENT' ? 'gwg.onboarding.upload.id' : 'gwg.onboarding.upload.extra',
        resourceType: 'document',
        resourceId: pendingDocumentId!,
        after: { fileName, mimeType, inviteId: invite.id, kind },
      });
      // Finalisierte Version und Einladungsstatus werden zusammen committed,
      // waehrend der Invite bis zum Transaktionsende FOR UPDATE gesperrt bleibt.
      // Ein Submit sieht damit entweder den kompletten Upload oder wartet und
      // laeuft danach. Die Zuordnung steht im Fremdschluessel des Dokuments
      // (D-08); uploaded_document_ids wird nicht mehr gelesen und nur fuer einen
      // App-Rollback auf das vorige Release weiter gepflegt.
      await tx.$executeRaw`
        UPDATE gwg_onboarding_invite
        SET uploaded_document_ids = uploaded_document_ids || ${JSON.stringify([pendingDocumentId])}::jsonb,
            status = CASE
              WHEN status = 'PENDING'::gwg_invite_status THEN 'STARTED'::gwg_invite_status
              ELSE status
            END
        WHERE id = ${invite.id}::uuid
      `;
      finalizationCallbackCompleted = true;
      return pendingDocumentId!;
    });
  } catch (e) {
    // Ein Fehler beim COMMIT-ACK der finalen DB-Transaktion ist mehrdeutig: Die
    // Version kann bereits mitsamt Audit und Invite-Zuordnung committed sein.
    // Deshalb darf das geschützte Objekt erst nach einem erneuten, eindeutigen
    // Lesen der dauerhaft journalisierten Version kompensierend gelöscht werden.
    let objectPhysicallyAbsent = false;
    if (stored?.storageVersionId && pendingDocumentId && pendingVersionId) {
      let storedObjectCanBeDeleted = false;
      try {
        const persistedVersion = await withSystemContext(invite.tenantId, (tx) =>
          tx.documentVersion.findUnique({
            where: { id: pendingVersionId! },
            select: {
              documentId: true,
              storageBucket: true,
              storageKey: true,
              storageVersionId: true,
              scanStatus: true,
            },
          }),
        );
        const recovery = classifyFailedUploadRecovery({
          persistedVersion,
          pendingDocumentId,
          stored,
          finalizationCallbackCompleted,
        });

        if (recovery === 'COMMITTED') {
          log.warn(
            {
              component: 'gwg-onboarding-upload',
              inviteId: invite.id,
              tenantId: invite.tenantId,
              documentId: pendingDocumentId,
            },
            'GwG onboarding upload recovered after ambiguous database commit response',
          );
          return { ok: true, documentId: pendingDocumentId, versionId: pendingVersionId! };
        }

        storedObjectCanBeDeleted = recovery === 'DELETE_OBJECT';

        if (recovery === 'RETAIN_AMBIGUOUS') {
          // Der Callback war vollständig erfolgreich; der Wrapper kann erst beim
          // COMMIT/ACK gescheitert sein. Eine Löschung wäre bei einem noch
          // laufenden oder tatsächlich committeden TX irreversibler Datenverlust.
          log.warn(
            {
              component: 'gwg-onboarding-upload',
              inviteId: invite.id,
              tenantId: invite.tenantId,
              documentId: pendingDocumentId,
            },
            'GwG onboarding upload retained after ambiguous database commit response',
          );
        }
      } catch (reconciliationError) {
        // Bei einem Read-Fehler bleibt die journalisierte Absicht samt Objekt
        // erhalten. Ohne belastbaren DB-Zustand ist eine Löschung nicht sicher.
        log.error(
          {
            component: 'gwg-onboarding-upload',
            inviteId: invite.id,
            tenantId: invite.tenantId,
            pendingDocumentId,
            reconciliationErr: (reconciliationError as Error).message,
          },
          'GwG onboarding upload reconciliation failed',
        );
      }

      if (storedObjectCanBeDeleted) {
        try {
          await deleteObjectVersion(
            stored.targetBucket,
            stored.targetKey,
            stored.storageVersionId,
            {
              bypassGovernanceRetention: true,
            },
          );
          objectPhysicallyAbsent = true;
        } catch (cleanupError) {
          log.error(
            {
              component: 'gwg-onboarding-upload',
              inviteId: invite.id,
              tenantId: invite.tenantId,
              orphanedBucket: stored.targetBucket,
              orphanedKey: stored.targetKey,
              cleanupErr: (cleanupError as Error).message,
            },
            'GwG onboarding upload compensation failed',
          );
        }
      }
    }
    // Das PENDING-Journal bleibt erhalten, wenn die physische Löschung nicht
    // nachgewiesen ist. So kann Ops die konkrete Bucket/Key/Hash-Absicht
    // wiederaufnehmen. Nur bei nachweislich fehlendem Objekt darf die leere
    // DB-Absicht kompensierend verschwinden.
    if (pendingDocumentId && objectPhysicallyAbsent) {
      try {
        await withSystemContext(invite.tenantId, (tx) =>
          tx.document.deleteMany({
            where: {
              id: pendingDocumentId!,
              tenantId: invite.tenantId,
              versions: {
                every: { scanStatus: 'PENDING', storageVersionId: null },
              },
            },
          }),
        );
      } catch (cleanupError) {
        log.error(
          {
            component: 'gwg-onboarding-upload',
            inviteId: invite.id,
            tenantId: invite.tenantId,
            pendingDocumentId,
            cleanupErr: (cleanupError as Error).message,
          },
          'GwG onboarding upload pending journal cleanup failed',
        );
      }
    }
    // Befund 6: kein Durchreichen roher Prisma-/Storage-Meldungen an Anonyme.
    const err = e as Error;
    log.error(
      {
        component: 'gwg-onboarding-upload',
        kind,
        inviteId: invite.id,
        tenantId: invite.tenantId,
        clientId: invite.clientId,
        mimeType,
        sizeBytes: fileData.length,
        name: err?.name,
        err: err?.message,
        stack: err?.stack,
      },
      'GwG onboarding upload failed',
    );
    return toAnonymousActionError(e);
  }

  return { ok: true, documentId, versionId: pendingVersionId! };
}

/** GWG-SELF-ONBOARDING-001: only sources bound to this still-current invite. */
export async function loadOnboardingIdentitySourceAction(input: {
  token: string;
  documentId: string;
}): Promise<
  { ok: true; base64: string; mimeType: string; versionId: string } | { ok: false; error: string }
> {
  const parsed = z
    .object({ token: z.string().min(10).max(500), documentId: z.string().uuid() })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: GENERIC_TOKEN_ERROR };
  const ipLimit = await checkIpOrGlobalLimit('gwg-source-ip', getClientIp(await headers()), {
    max: 60,
    windowSec: 600,
  });
  if (!ipLimit.ok) return { ok: false, error: 'Zu viele Abrufe. Bitte später erneut versuchen.' };
  const tokenHash = hashInviteToken(parsed.data.token);
  const limit = await checkRateLimit(`gwg-source-token:${tokenHash.slice(0, 16)}`, {
    max: 60,
    windowSec: 600,
  });
  if (!limit.ok) return { ok: false, error: 'Zu viele Abrufe. Bitte später erneut versuchen.' };
  try {
    const invite = await loadInviteForWrite(parsed.data.token);
    return await withSystemContext(invite.tenantId, async (tx) => {
      if (
        !(await revalidateOpenGwgInviteRevisionTx(tx, {
          tenantId: invite.tenantId,
          clientId: invite.clientId,
          inviteId: invite.id,
          tokenHash,
          now: new Date(),
        }))
      )
        return { ok: false as const, error: GENERIC_TOKEN_ERROR };
      const current = await tx.gwgOnboardingInvite.findFirst({
        where: { id: invite.id, tenantId: invite.tenantId, tokenHash },
        select: {
          uploadedDocuments: FINALIZED_INVITE_UPLOAD_IDS,
          gwgCheck: { select: { idDocuments: { select: { documentId: true } } } },
        },
      });
      const allowed = new Set([
        ...inviteUploadIds(current),
        ...(current?.gwgCheck?.idDocuments.flatMap((entry) =>
          entry.documentId ? [entry.documentId] : [],
        ) ?? []),
      ]);
      if (!allowed.has(parsed.data.documentId))
        return { ok: false as const, error: GENERIC_TOKEN_ERROR };
      const source = await loadIdentitySourceTx(tx, {
        tenantId: invite.tenantId,
        clientId: invite.clientId,
        documentId: parsed.data.documentId,
      });
      if (!source) return { ok: false as const, error: GENERIC_TOKEN_ERROR };
      const bytes = await readIdentitySourceBytes(source);
      await evidenceService.record(tx, {
        tenantId: invite.tenantId,
        actorType: 'CLIENT_CONTACT',
        actorId: null,
        action: 'gwg.identity.source.view',
        resourceType: 'document',
        resourceId: source.documentId,
        after: { clientId: invite.clientId, inviteId: invite.id, versionId: source.version.id },
      });
      return {
        ok: true as const,
        base64: bytes.toString('base64'),
        mimeType: source.mimeType,
        versionId: source.version.id,
      };
    });
  } catch (error) {
    if (error instanceof IdentitySourceStorageError) {
      logIdentitySourceStorageError(error, 'loadIdentitySource');
      return { ok: false, error: IDENTITY_SOURCE_STORAGE_ERROR };
    }
    // Geschlossene/abgelaufene Einladungen sind erwartbar; alles andere loggen.
    if (!(error instanceof InviteUnavailableError)) {
      log.error(
        {
          component: 'gwg-onboarding',
          action: 'loadIdentitySource',
          errName: error instanceof Error ? error.name : typeof error,
          err: error instanceof Error ? error.message : String(error),
        },
        'gwg-onboarding: Ausweisquelle nicht geladen',
      );
    }
    return {
      ok: false,
      error:
        'Die Datei ist nicht verfügbar. Bitte manuell weiterarbeiten oder die Einladung neu laden.',
    };
  }
}

// ----------------------------------------------------------------------------
// Verwerfen eines versehentlichen Uploads (nur offener Invite, noch ungebunden)
// ----------------------------------------------------------------------------

const DiscardUploadSchema = z.object({
  token: z.string().min(10),
  documentId: z.string().uuid(),
});

interface DiscardableDocumentVersion {
  title: string;
  storageBucket: string;
  storageKey: string;
  storageVersionId: string;
}

async function discardOpenInviteDocumentTx(
  tx: TxClient,
  input: {
    invite: Awaited<ReturnType<typeof loadInviteForWrite>>;
    tokenHash: string;
    documentId: string;
    deleteStoredObject: boolean;
    onStoredObjectDeleted?: () => void;
  },
): Promise<'DISCARDED' | 'ALREADY_DISCARDED'> {
  const { invite, tokenHash, documentId } = input;
  const inviteStillOpen = await revalidateOpenGwgInviteRevisionTx(tx, {
    inviteId: invite.id,
    tenantId: invite.tenantId,
    clientId: invite.clientId,
    tokenHash,
    now: new Date(),
  });
  if (!inviteStillOpen) throw new InviteUploadStateChangedError();

  const versions = await tx.$queryRaw<DiscardableDocumentVersion[]>`
    SELECT d.title,
           dv.storage_bucket AS "storageBucket",
           dv.storage_key AS "storageKey",
           dv.storage_version_id AS "storageVersionId"
      FROM document d
      JOIN document_version dv ON dv.document_id = d.id
     WHERE d.id = ${documentId}::uuid
       AND d.tenant_id = ${invite.tenantId}::uuid
       AND d.client_id = ${invite.clientId}::uuid
       AND d.gwg_onboarding_invite_id = ${invite.id}::uuid
       AND d.classification = 'GWG_EVIDENCE'
       AND d.deleted_at IS NULL
       AND d.gwg_destruction_requested_at IS NULL
       AND d.gwg_destroyed_at IS NULL
       AND dv.immutable = TRUE
       AND dv.scan_status = 'CLEAN'
       AND dv.storage_version_id IS NOT NULL
       AND btrim(dv.storage_version_id) <> ''
       AND NOT EXISTS (
         SELECT 1 FROM gwg_id_document gid WHERE gid.document_id = d.id
       )
     ORDER BY dv.version_no
     FOR UPDATE OF d, dv
  `;

  if (versions.length === 0) {
    // Ein verworfener Upload hat keine Dokumentzeile mehr. Besteht der
    // finalisierte Upload dieser Einladung noch, ist er nicht verwerfbar.
    const stillUploaded = await tx.document.count({
      where: {
        id: documentId,
        tenantId: invite.tenantId,
        clientId: invite.clientId,
        gwgOnboardingInviteId: invite.id,
        ...FINALIZED_INVITE_UPLOAD,
      },
    });
    if (stillUploaded === 0) return 'ALREADY_DISCARDED';
    throw new OnboardingDocumentDiscardError();
  }
  if (versions.length !== 1) throw new OnboardingDocumentDiscardError();

  const version = versions[0];
  if (!version) throw new OnboardingDocumentDiscardError();
  if (input.deleteStoredObject) {
    await deleteObjectVersion(version.storageBucket, version.storageKey, version.storageVersionId, {
      bypassGovernanceRetention: true,
    });
    input.onStoredObjectDeleted?.();
  }

  const discarded = await tx.$queryRaw<Array<{ discarded: number }>>`
    SELECT app.discard_open_gwg_onboarding_document(
      ${invite.id}::uuid,
      ${documentId}::uuid
    ) AS discarded
  `;
  if (discarded[0]?.discarded !== 1) throw new OnboardingDocumentDiscardError();

  await evidenceService.record(tx, {
    tenantId: invite.tenantId,
    actorType: 'CLIENT_CONTACT',
    actorId: null,
    action: 'gwg.onboarding.upload.discard',
    resourceType: 'document',
    resourceId: documentId,
    before: { title: version.title, inviteId: invite.id },
    after: { discarded: true },
  });
  return 'DISCARDED';
}

// ----------------------------------------------------------------------------
// Zwischenstand (GWG-SELF-ONBOARDING-001): laufendes Speichern des Wizards
// ----------------------------------------------------------------------------

const SaveDraftSchema = z.object({
  token: z.string().min(10),
  revision: z.number().int().min(0),
  payload: OnboardingDraftPayloadSchema,
});

export type SaveOnboardingDraftActionResult =
  | { ok: true; revision: number; updatedAt: string }
  | { ok: false; conflict?: true; revision?: number; error?: string }
  | ValidationFailure;

/**
 * Speichert den Formularstand einer offenen Einladung. Baut er nicht auf der
 * zuletzt gelesenen Revision auf, hat ein anderes Gerät gespeichert; dann wird
 * nichts überschrieben und der Wizard bietet das Neuladen an.
 */
export async function saveOnboardingDraftAction(
  input: z.input<typeof SaveDraftSchema>,
): Promise<SaveOnboardingDraftActionResult> {
  const parsed = parseActionInput(SaveDraftSchema, input);
  if (!parsed.ok) return parsed;
  const { token, revision, payload } = parsed.data;

  // Autosave speichert oft; großzügig, aber gegen Skripte gedeckelt.
  const ip = getClientIp(await headers());
  const ipRl = await checkIpOrGlobalLimit('gwg-draft-ip', ip, { max: 600, windowSec: 600 });
  const tokenRl = await checkRateLimit(`gwg-draft-token:${hashInviteToken(token).slice(0, 16)}`, {
    max: 300,
    windowSec: 600,
  });
  if (!ipRl.ok || !tokenRl.ok) {
    return { ok: false, error: 'Zu viele Speicherversuche. Bitte kurz warten.' };
  }

  let invite: Awaited<ReturnType<typeof loadInviteForWrite>>;
  try {
    invite = await loadInviteForWrite(token);
  } catch (e) {
    logInviteLoadFailure('draft', e);
    return { ok: false, error: GENERIC_TOKEN_ERROR };
  }
  try {
    // Dieselbe Sperre wie Upload und Einreichung: Ein Zwischenstand entsteht nie
    // neben oder nach einer Einreichung, die ihn gerade löscht.
    return await withSystemContext(invite.tenantId, async (tx) => {
      const inviteStillOpen = await revalidateOpenGwgInviteRevisionTx(tx, {
        inviteId: invite.id,
        tenantId: invite.tenantId,
        clientId: invite.clientId,
        tokenHash: hashInviteToken(token),
        now: new Date(),
      });
      if (!inviteStillOpen) return { ok: false, error: GENERIC_TOKEN_ERROR } as const;
      return saveOnboardingDraftTx(tx, {
        inviteId: invite.id,
        tenantId: invite.tenantId,
        expectedRevision: revision,
        payload,
      });
    });
  } catch (error) {
    log.error(
      {
        component: 'gwg-onboarding-draft',
        inviteId: invite.id,
        tenantId: invite.tenantId,
        err: (error as Error).message,
      },
      'GwG onboarding draft save failed',
    );
    return { ok: false, error: 'Zwischenstand konnte nicht gespeichert werden.' };
  }
}

export async function discardOnboardingUploadAction(input: {
  token: string;
  documentId: string;
}): Promise<ActionResult> {
  const parsed = DiscardUploadSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };
  const { token, documentId } = parsed.data;

  const tokenRl = await checkRateLimit(`gwg-discard-token:${hashInviteToken(token).slice(0, 16)}`, {
    max: 40,
    windowSec: 600,
  });
  if (!tokenRl.ok) {
    return { ok: false, error: 'Zu viele Löschversuche. Bitte kurz warten.' };
  }

  let invite: Awaited<ReturnType<typeof loadInviteForWrite>>;
  try {
    invite = await loadInviteForWrite(token);
  } catch (e) {
    logInviteLoadFailure('discard', e);
    return { ok: false, error: GENERIC_TOKEN_ERROR };
  }
  const tokenHash = hashInviteToken(token);
  let storedObjectDeleted = false;
  try {
    const result = await withSystemContext(invite.tenantId, async (tx) => {
      const outcome = await discardOpenInviteDocumentTx(tx, {
        invite,
        tokenHash,
        documentId,
        deleteStoredObject: true,
        onStoredObjectDeleted: () => {
          storedObjectDeleted = true;
        },
      });
      return outcome;
    });
    void result;
    return { ok: true };
  } catch (error) {
    // Nach einem erfolgreichen Object-Store-Delete kann die DB-Antwort
    // mehrdeutig sein. Ein zweiter, idempotenter Lauf ohne erneutes S3-Delete
    // bringt Invite-Liste, Audit und DB-Zeilen wieder in einen konsistenten
    // Zustand, oder erkennt einen bereits vollständig committeden Erstlauf.
    if (storedObjectDeleted) {
      try {
        await withSystemContext(invite.tenantId, (tx) =>
          discardOpenInviteDocumentTx(tx, {
            invite,
            tokenHash,
            documentId,
            deleteStoredObject: false,
          }),
        );
        return { ok: true };
      } catch (recoveryError) {
        log.error(
          {
            component: 'gwg-onboarding-discard',
            inviteId: invite.id,
            tenantId: invite.tenantId,
            documentId,
            recoveryErr: (recoveryError as Error).message,
          },
          'GwG onboarding discard reconciliation failed',
        );
      }
    }
    log.error(
      {
        component: 'gwg-onboarding-discard',
        inviteId: invite.id,
        tenantId: invite.tenantId,
        documentId,
        err: (error as Error).message,
      },
      'GwG onboarding discard failed',
    );
    return toAnonymousActionError(error);
  }
}

// ----------------------------------------------------------------------------
// Submit (alle Stammdaten + Owner + Dokumente in GwG-Tabellen schreiben)
// ----------------------------------------------------------------------------

const SubmitSchema = z.object({
  token: z.string().min(10),
  master: z.object({
    companyName: z.string().min(1).max(200),
    street: z.string().min(1).max(255),
    postalCode: z.string().min(1).max(20),
    city: z.string().min(1).max(100),
    countryIso: z.string().min(2).max(10),
  }),
  legalEntity: GwgOnboardingLegalEntityDeclarationSchema,
  owners: z
    .array(GwgOnboardingOwnerSchema.extend({ localId: GwgOnboardingLocalPersonIdSchema }))
    .min(1)
    .max(50),
  representatives: z.array(GwgOnboardingRepresentativeSchema).max(50).default([]),
  extraDocuments: z
    .array(
      z.object({
        documentId: z.string().uuid(),
        type: z.enum([
          'HANDELSREGISTERAUSZUG',
          'GESELLSCHAFTSVERTRAG',
          'TRANSPARENZREGISTER_AUSZUG',
          'VOLLMACHT',
          'SONSTIGES',
        ]),
      }),
    )
    .max(20),
  // Datenschutz-Einwilligungen (Teil B) + Bestätigung der Hinweise (Teil A).
  consent: z.object({
    noticeAcknowledged: z.literal(true),
    signedByName: z.string().min(1).max(300),
    selections: PortalConsentSelectionsSchema,
    displayRevision: z
      .string({ error: CONSENT_DISPLAY_CHANGED_MESSAGE })
      .regex(/^[a-f0-9]{64}$/, CONSENT_DISPLAY_CHANGED_MESSAGE),
  }),
});

type SubmittedInput = z.infer<typeof SubmitSchema>;

/**
 * P-13: PDF-Seitenzahlen von Ausweisquellen ohne gespeicherten Upload-Wert
 * (Altbestand) vor der Einreichungstransaktion ermitteln. Der Preflight hat
 * die Dateien bereits auf Uploads dieser Einladung und Belege des gebundenen
 * Checks beschränkt; gelesen wird nur im Mandantenscope der Einladung.
 */
async function prepareOnboardingIdentityPageCounts(
  invite: { tenantId: string; clientId: string },
  owners: SubmittedInput['owners'],
  representatives: SubmittedInput['representatives'],
): Promise<IdentityPdfPageCounts> {
  const selections = onboardingIdentityViewSelections([
    ...owners.map((owner) => ({
      documentIds: [owner.idFrontDocumentId, owner.idBackDocumentId] as const,
      viewports: [owner.idFrontViewport, owner.idBackViewport] as const,
    })),
    ...representatives.flatMap((representative) =>
      !representative.linkedOwnerLocalId &&
      representative.idFrontDocumentId &&
      representative.idBackDocumentId
        ? [
            {
              documentIds: [
                representative.idFrontDocumentId,
                representative.idBackDocumentId,
              ] as const,
              viewports: [representative.idFrontViewport, representative.idBackViewport] as const,
            },
          ]
        : [],
    ),
  ]);
  if (!selections.some((selection) => identityViewsNeedPageCheck(selection.views))) {
    return NO_IDENTITY_PDF_PAGE_COUNTS;
  }
  return prepareIdentityPdfPageCounts(() =>
    withSystemContext(invite.tenantId, (tx) =>
      loadIdentitySourcesForPageCheckTx(
        tx,
        { tenantId: invite.tenantId, clientId: invite.clientId },
        selections,
      ),
    ),
  );
}

export async function submitOnboardingAction(
  input: z.infer<typeof SubmitSchema>,
): Promise<ActionResult> {
  const parsed = SubmitSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join('; ') };
  }
  const { token, master, owners } = parsed.data;

  const h = await headers();
  const ip = getClientIp(h);
  const ua = h.get('user-agent') ?? null;

  // H2: Rate-Limit auf Submit (≤5/min pro Token) — Spam-Schutz gegen
  // automatisiertes Replay nach Token-Leak.
  const submitRl = await checkRateLimit(`gwg-submit-token:${hashInviteToken(token).slice(0, 16)}`, {
    max: 5,
    windowSec: 60,
  });
  if (!submitRl.ok) {
    return { ok: false, error: 'Zu viele Submit-Versuche. Bitte kurz warten.' };
  }

  let invite: Awaited<ReturnType<typeof loadInviteForWrite>>;
  try {
    invite = await loadInviteForWrite(token);
  } catch (e) {
    // Wie Upload und Verwerfen: weder Lifecycle-Zustände noch rohe
    // Datenbankfehler dürfen für den anonymen Token-Pfad unterscheidbar sein.
    logInviteLoadFailure('submit', e);
    return { ok: false, error: GENERIC_TOKEN_ERROR };
  }

  const preflight = validateOnboardingSubmission({
    clientKind: invite.client.kind,
    inviteDocumentIds: inviteUploadIds(invite),
    existingCheckDocumentIds: invite.gwgCheck?.idDocuments.map((entry) => entry.documentId) ?? [],
    owners,
    representatives: parsed.data.representatives,
    extraDocuments: parsed.data.extraDocuments,
    legalEntity: parsed.data.legalEntity,
  });
  if (!preflight.ok) return { ok: false, error: preflight.error };
  const { linkedOwnerLocalIds } = preflight;
  const identityPdfPageCounts = await prepareOnboardingIdentityPageCounts(
    invite,
    owners,
    parsed.data.representatives,
  );

  try {
    const submitResult = await withSystemContext(invite.tenantId, (tx) =>
      runOnboardingSubmissionTransactionTx(tx, {
        invite: {
          id: invite.id,
          tenantId: invite.tenantId,
          clientId: invite.clientId,
          gwgCheckId: invite.gwgCheckId,
          clientKind: invite.client.kind,
          createdByStaff: invite.createdByStaff,
        },
        tokenHash: hashInviteToken(token),
        submittedIp: ip,
        submittedUserAgent: ua,
        linkedOwnerLocalIds,
        master,
        legalEntity: parsed.data.legalEntity,
        owners,
        representatives: parsed.data.representatives,
        extraDocuments: parsed.data.extraDocuments,
        consent: parsed.data.consent,
        identityPdfPageCounts,
      }),
    );
    if (!submitResult.ok) {
      if (submitResult.reason === 'SUPERSEDED') throw new InviteSupersededError();
      if (submitResult.reason === 'STALE') throw new BoundInviteDraftChangedError();
      throw new ActionError(
        'Einladung wurde bereits abgeschickt, ist abgelaufen oder nicht mehr gültig.',
      );
    }
  } catch (e) {
    // Befund 6: kein Durchreichen roher Prisma-/DB-Meldungen an Anonyme.
    return toAnonymousActionError(e);
  }

  return { ok: true };
}
