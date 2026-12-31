import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  fetchVerifiedObjectBytes,
  StoredObjectError,
  type StoredObjectErrorReason,
} from '@taxtronik/storage';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import { documentVersionReadiness } from '@taxtronik/db/document-version-ready';
import { fuegeBelegZusammen, istBelegtyp, LesedienstFehler } from '@taxtronik/lesedienst';
import { ActionError } from '@/server/actions/action-error';
import type { SurfaceAccess } from '@/server/actions/surface-access';
import { evidenceService } from '@/server/container';
import { checkStaffExportLimit, checkPortalWriteLimit } from '@/server/rate-limit';
import { uploadFailureCause } from '@/server/documents/journaled-upload';
import { createUncheckedDocumentTx, runPortalUpload } from '@/server/documents/portal-upload';
import {
  persistResumableDocumentUpload,
  ResumableDocumentUploadError,
} from '@/server/documents/resumable-upload';
import { StorageUnavailableError } from '@/server/storage/storage-failure';
import { assistanceAccess, assistanceDocumentWhere, type Surface } from './service';
import { assistancePdf, assistanceDocx, type AssistanceReport } from './report';
import { CASE_KINDS, type CaseKind } from './definitions';
import {
  ASSISTANCE_GENERATOR,
  DOCX_MIME,
  checkedAssistanceSnapshot,
  type AssistanceSnapshot,
} from './snapshot';

export const ArchiveInput = z.object({
  id: z.uuid(),
  clientId: z.uuid(),
  kind: z.enum(CASE_KINDS),
  revision: z.number().int().positive(),
  format: z.enum(['pdf', 'docx', 'merged']),
  shareWithClient: z.boolean().default(false),
});
const MAX_SOURCE_BYTES = 25n * 1024n * 1024n;
const NOT_PREPARED =
  'Die Ausgabe konnte nicht vorbereitet werden. Bitte Dokumentzugriff und Scan-/Speicherdienst prüfen.';
export async function assistanceVersionTx(
  tx: TxClient,
  surface: Surface,
  tenantId: string,
  clientId: string,
  id: string,
  expectedHash: string | null,
) {
  const version = await tx.documentVersion.findFirst({
    where: {
      id,
      scanStatus: 'CLEAN',
      scanCompletedAt: { not: null },
      document: assistanceDocumentWhere(surface, tenantId, clientId),
    },
    include: {
      document: { select: { id: true, title: true, mimeType: true, sharedWithClientAt: true } },
    },
  });
  if (!version || (expectedHash && Buffer.from(version.sha256).toString('hex') !== expectedHash))
    throw new ActionError(
      'Die gebundene Dokumentfassung ist nicht verfügbar oder nicht mehr freigegeben.',
    );
  return version;
}
/** Meldungen je Lesefehler — unverändert gegenüber der früheren eigenen Leseschleife. */
function assistanceReadError(reason: StoredObjectErrorReason): ActionError {
  switch (reason) {
    case 'OVERFLOW':
      return new ActionError('Dateigröße überschritten.');
    case 'SIZE_MISMATCH':
    case 'HASH_MISMATCH':
      return new ActionError('Integritätsprüfung der Dokumentfassung fehlgeschlagen.');
    default:
      return new ActionError('Dateigröße stimmt nicht mit der gespeicherten Fassung überein.');
  }
}

/** R-05: gebundene Fassung über den gemeinsamen, immer prüfenden Leseweg. */
export async function readAssistanceBytes(version: {
  storageBucket: string;
  storageKey: string;
  storageVersionId: string | null;
  sizeBytes: bigint;
  sha256: Uint8Array;
}): Promise<Buffer<ArrayBuffer>> {
  if (version.sizeBytes > MAX_SOURCE_BYTES)
    throw new ActionError('Die ausgewählte Datei überschreitet 25 MiB.');
  try {
    return await fetchVerifiedObjectBytes(
      {
        bucket: version.storageBucket,
        key: version.storageKey,
        versionId: version.storageVersionId,
      },
      { sizeBytes: version.sizeBytes, sha256: version.sha256 },
      { maxBytes: Number(MAX_SOURCE_BYTES) },
    );
  } catch (error) {
    if (error instanceof StoredObjectError) throw assistanceReadError(error.reason);
    throw new StorageUnavailableError(error, {
      component: 'client-assistance',
      storageKey: version.storageKey,
    });
  }
}
export async function assistanceRevisionTx(
  tx: TxClient,
  id: string,
  clientId: string,
  kind: CaseKind,
  revision: number,
) {
  const row = await tx.clientAssistanceRevision.findFirst({
    where: { revision, case: { id, clientId, kind } },
    include: { case: { select: { tenantId: true } } },
  });
  if (!row || !row.snapshotHash)
    throw new ActionError('Für diese Fassung liegt kein vollständiger Ausgabesnapshot vor.');
  let snapshot: AssistanceSnapshot;
  try {
    snapshot = checkedAssistanceSnapshot(row.snapshot, row.snapshotHash);
  } catch {
    throw new ActionError('Der gespeicherte Fassungsnachweis ist nicht konsistent.');
  }
  if (snapshot.caseId !== id || snapshot.revision !== revision || snapshot.kind !== kind)
    throw new ActionError('Fassung nicht verfügbar.');
  return { row, snapshot };
}
export async function checkAssistanceSourcesTx(
  tx: TxClient,
  surface: Surface,
  tenantId: string,
  clientId: string,
  snapshot: AssistanceSnapshot,
) {
  if (snapshot.sourceVersionId)
    await assistanceVersionTx(
      tx,
      surface,
      tenantId,
      clientId,
      snapshot.sourceVersionId,
      snapshot.sourceHash,
    );
  if (snapshot.externalVersionId)
    await assistanceVersionTx(
      tx,
      surface,
      tenantId,
      clientId,
      snapshot.externalVersionId,
      snapshot.externalHash,
    );
}
export function reportForSnapshot(snapshot: AssistanceSnapshot, hash: string): AssistanceReport {
  return {
    title: snapshot.externalVersionId
      ? snapshot.title + ' – Prüfprotokoll externe Word-Fassung'
      : snapshot.title,
    kind: snapshot.kind,
    revision: snapshot.revision,
    status: snapshot.status,
    createdAt: snapshot.occurredAt,
    answers: snapshot.answers,
    sourceHash: snapshot.sourceHash,
    fields: snapshot.schema.fields,
    snapshotHash: hash,
    externalHash: snapshot.externalHash,
    reviewNote: snapshot.reviewNote,
  };
}
async function mergedReceipt(
  original: Buffer,
  mime: string,
  ergaenzung: Buffer,
  zeitpunkt: string,
) {
  if (!istBelegtyp(mime))
    throw new ActionError(
      'Die kombinierte Ansicht unterstützt PDF, JPEG und PNG. Original und Ergänzung bleiben getrennt abrufbar.',
    );
  return fuegeBelegZusammen({ original, mime, ergaenzung, zeitpunkt });
}
const OUTPUT_INCLUDE = {
  documentVersion: {
    include: { document: { select: { sharedWithClientAt: true } } },
  },
} as const satisfies Prisma.ClientAssistanceOutputInclude;

type Output = Prisma.ClientAssistanceOutputGetPayload<{ include: typeof OUTPUT_INCLUDE }>;

/**
 * Hat ein Kontakt die Ausgabe hochgeladen, schließt sie der Worker nach seiner Prüfung ab;
 * hier gibt es nichts fortzusetzen. Was vorher begonnen wurde, setzt die Kanzlei fort.
 */
function isWithWorker(surface: Surface, output: Output): boolean {
  const version = output.documentVersion;
  if (!version) return false;
  if (output.actorType !== 'CLIENT_CONTACT' || version.immutable) {
    if (surface === 'portal')
      throw new ActionError('Diese begonnene Ausgabe kann nur die Kanzlei abschließen.');
    return false;
  }
  if (documentVersionReadiness(version) === 'scan_rejected')
    throw new ActionError(
      'Die Virenprüfung hat diese Ausgabe nicht freigegeben. Bitte eine neue Fassung anlegen.',
    );
  return true;
}

/**
 * Ist nichts mehr zu erzeugen? Eine fertige Ausgabe prüft es erneut und gibt sie auf Wunsch der
 * Kanzlei im Portal frei; an einer hochgeladenen arbeitet der Worker.
 */
async function isOutputSettled(
  surface: Surface,
  access: Awaited<ReturnType<typeof assistanceAccess>>,
  input: z.infer<typeof ArchiveInput>,
  snapshot: AssistanceSnapshot,
  output: Output,
): Promise<boolean> {
  if (output.status !== 'READY') return isWithWorker(surface, output);
  const { ctx } = access;
  await withTenantContext(ctx, async (tx) => {
    await access.guardMutationTx(tx);
    await checkAssistanceSourcesTx(tx, surface, ctx.tenantId, input.clientId, snapshot);
    const version = await assistanceVersionTx(
      tx,
      surface,
      ctx.tenantId,
      input.clientId,
      output.documentVersionId!,
      output.outputHash,
    );
    if (surface === 'staff' && input.shareWithClient && !version.document.sharedWithClientAt) {
      await tx.document.update({
        where: { id: version.documentId },
        data: { sharedWithClientAt: new Date() },
        select: { id: true },
      });
      await evidenceService.record(tx, {
        tenantId: ctx.tenantId,
        actorType: ctx.actorType,
        actorId: ctx.actorId,
        action: 'client_assistance.output_shared',
        resourceType: 'document',
        resourceId: version.documentId,
        after: { outputId: output.id },
      });
    }
  });
  return true;
}

export async function archiveAssistance(surfaceAccess: SurfaceAccess, raw: unknown) {
  const { surface } = surfaceAccess;
  const input = ArchiveInput.parse(raw);
  const access = await assistanceAccess(surfaceAccess, input.kind, input.clientId);
  const { ctx } = access;
  const rate =
    surface === 'staff'
      ? await checkStaffExportLimit('client-assistance-archive', ctx.actorId!)
      : await checkPortalWriteLimit(ctx.actorId!);
  if (!rate.ok) throw new ActionError('Zu viele Ausgaben. Bitte später erneut versuchen.');
  const prepared = await withTenantContext(ctx, async (tx) => {
    await access.guardMutationTx(tx);
    const { row, snapshot } = await assistanceRevisionTx(
      tx,
      input.id,
      input.clientId,
      input.kind,
      input.revision,
    );
    if (input.format === 'docx' && input.kind !== 'PROCEDURE')
      throw new ActionError('Word-Ausgaben sind für Verfahrensdokumentationen vorgesehen.');
    if (input.format === 'merged' && (input.kind !== 'BEWIRTUNG' || !snapshot.sourceVersionId))
      throw new ActionError(
        'Die kombinierte Ansicht benötigt eine Bewirtungsergänzung mit Originalbeleg.',
      );
    await checkAssistanceSourcesTx(tx, surface, ctx.tenantId, input.clientId, snapshot);
    const existing = await tx.clientAssistanceOutput.findFirst({
      where: { revisionId: row.id, format: input.format, generatorVersion: ASSISTANCE_GENERATOR },
      include: OUTPUT_INCLUDE,
    });
    if (existing) {
      if (
        surface === 'portal' &&
        existing.createdBy !== ctx.actorId &&
        !existing.documentVersion?.document.sharedWithClientAt
      )
        throw new ActionError('Die Kanzleiausgabe ist noch nicht für das Portal freigegeben.');
      return { snapshot, hash: row.snapshotHash, output: existing };
    }
    const manifest = {
      version: 1,
      caseId: input.id,
      revision: input.revision,
      revisionId: row.id,
      snapshotHash: row.snapshotHash,
      sourceVersionId: snapshot.sourceVersionId,
      sourceHash: snapshot.sourceHash,
      externalVersionId: snapshot.externalVersionId,
      externalHash: snapshot.externalHash,
      generator: ASSISTANCE_GENERATOR,
      format: input.format,
    };
    const { id } = await tx.clientAssistanceOutput.create({
      data: {
        revisionId: row.id,
        format: input.format,
        generatorVersion: ASSISTANCE_GENERATOR,
        snapshotHash: row.snapshotHash,
        manifest,
        createdBy: ctx.actorId!,
        actorType: ctx.actorType,
      },
      select: { id: true },
    });
    const output = await tx.clientAssistanceOutput.findUniqueOrThrow({
      where: { id },
      include: OUTPUT_INCLUDE,
    });
    return { snapshot, hash: row.snapshotHash, output };
  });
  const { snapshot, output } = prepared;
  if (await isOutputSettled(surface, access, input, snapshot, output)) return { id: input.id };
  const mime = input.format === 'docx' ? DOCX_MIME : 'application/pdf';
  const classification = input.kind === 'PROCEDURE' ? 'GOBD_TAX' : 'GOBD_INVOICE';
  const guardOutputTx = async (tx: TxClient) => {
    await access.guardMutationTx(tx);
    await checkAssistanceSourcesTx(tx, surface, ctx.tenantId, input.clientId, snapshot);
    await tx.$queryRaw`SELECT id FROM public.client_assistance_output WHERE id=${output.id}::uuid FOR UPDATE`;
    const fresh = await tx.clientAssistanceOutput.findUniqueOrThrow({ where: { id: output.id } });
    if (
      fresh.snapshotHash !== prepared.hash ||
      fresh.documentVersionId !== output.documentVersionId
    )
      throw new ActionError(
        'Diese Ausgabe wurde gleichzeitig vorbereitet. Bitte erneut aufrufen; die bestehende Speicherabsicht wird wiederverwendet.',
      );
  };
  const readBytes = async () => {
    const report = reportForSnapshot(snapshot, prepared.hash);
    if (input.format === 'docx' && snapshot.externalVersionId) {
      const version = await withTenantContext(ctx, async (tx) => {
        await access.guardMutationTx(tx);
        return assistanceVersionTx(
          tx,
          surface,
          ctx.tenantId,
          input.clientId,
          snapshot.externalVersionId!,
          snapshot.externalHash,
        );
      });
      return readAssistanceBytes(version);
    }
    if (input.format === 'docx') return assistanceDocx(report);
    const pdf = await assistancePdf(report);
    if (input.format === 'pdf') return pdf;
    const version = await withTenantContext(ctx, async (tx) => {
      await access.guardMutationTx(tx);
      return assistanceVersionTx(
        tx,
        surface,
        ctx.tenantId,
        input.clientId,
        snapshot.sourceVersionId!,
        snapshot.sourceHash,
      );
    });
    return mergedReceipt(
      await readAssistanceBytes(version),
      documentVersionMime(version.document, version),
      pdf,
      snapshot.occurredAt,
    );
  };
  const documentData = {
    tenantId: ctx.tenantId,
    clientId: input.clientId,
    title: `${snapshot.title} – Fassung ${snapshot.revision}${input.format === 'merged' ? ' – kombinierte Ansicht' : snapshot.externalVersionId && input.format === 'pdf' ? ' – Prüfprotokoll' : ''}`,
    classification,
  } as const;
  const storage = {
    tier: 'GOBD',
    classification,
    expectedMime: mime,
    retentionAnchor: new Date(snapshot.occurredAt),
  } as const;
  const validatePrepared = (file: { detectedMime?: string | null }) => {
    if (file.detectedMime !== mime)
      throw new ActionError('Die Ausgabe besitzt nicht den erwarteten Dateityp.');
  };
  const recordPendingTx = async (
    tx: TxClient,
    pending: { documentId: string; versionId: string; sha256: Uint8Array },
  ) => {
    await tx.clientAssistanceOutput.update({
      where: { id: output.id },
      data: {
        status: 'PENDING',
        documentVersionId: pending.versionId,
        outputHash: Buffer.from(pending.sha256).toString('hex'),
      },
      select: { id: true },
    });
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      action: 'document.upload.pending',
      resourceType: 'document',
      resourceId: pending.documentId,
      after: {
        source: 'client_assistance',
        outputId: output.id,
        snapshotHash: prepared.hash,
        generator: ASSISTANCE_GENERATOR,
      },
    });
  };
  if (surface === 'portal') {
    try {
      await runPortalUpload({
        tenantId: ctx.tenantId,
        runTx: (fn) => withTenantContext(ctx, fn),
        check: guardOutputTx,
        readBytes,
        storage,
        afterPrepare: ({ prepared: file }) => validatePrepared(file),
        async eintragen(tx, { prepared: file }) {
          const pending = await createUncheckedDocumentTx(tx, {
            // Eigene Ausgabe des Kontakts, deshalb für ihn freigegeben (DOC-PORTAL-SHARING-001).
            documentData: {
              ...documentData,
              origin: 'PORTAL_ASSISTANCE',
              sharedWithClientAt: new Date(),
            },
            prepared: file,
            mimeType: mime,
            createdById: ctx.actorId!,
          });
          await recordPendingTx(tx, { ...pending, sha256: file.sha256 });
        },
      });
    } catch (error) {
      const cause = uploadFailureCause(error);
      if (cause instanceof ActionError || cause instanceof LesedienstFehler) throw cause;
      throw new ActionError(NOT_PREPARED);
    }
    return { id: input.id };
  }
  try {
    await persistResumableDocumentUpload({
      context: ctx,
      resumeDocumentId: output.documentVersion?.documentId,
      createdById: ctx.actorId!,
      documentData: { ...documentData, mimeType: mime },
      resumeWhere: { clientId: input.clientId, classification, mimeType: mime, deletedAt: null },
      storage,
      readBytes,
      validatePrepared,
      guardMutationTx: guardOutputTx,
      async recordPendingTx(tx, pending) {
        const { sha256 } = await tx.documentVersion.findUniqueOrThrow({
          where: { id: pending.versionId },
          select: { sha256: true },
        });
        await recordPendingTx(tx, { ...pending, sha256 });
      },
      async recordCompleteTx(tx, complete) {
        await access.guardMutationTx(tx);
        await checkAssistanceSourcesTx(tx, surface, ctx.tenantId, input.clientId, snapshot);
        await tx.clientAssistanceOutput.update({
          where: { id: output.id },
          data: { status: 'READY', completedAt: new Date() },
          select: { id: true },
        });
        if (input.shareWithClient)
          await tx.document.update({
            where: { id: complete.documentId },
            data: { sharedWithClientAt: new Date() },
            select: { id: true },
          });
        await evidenceService.record(tx, {
          tenantId: ctx.tenantId,
          actorType: ctx.actorType,
          actorId: ctx.actorId,
          action: 'document.upload.complete',
          resourceType: 'document',
          resourceId: complete.documentId,
          after: {
            source: 'client_assistance',
            outputId: output.id,
            revision: snapshot.revision,
            sharedWithClient: input.shareWithClient,
          },
        });
      },
    });
  } catch (error) {
    if (error instanceof ResumableDocumentUploadError) {
      const { cause } = error;
      if (
        error.phase === 'prepare' &&
        (cause instanceof ActionError || cause instanceof LesedienstFehler)
      )
        throw cause;
      throw new ActionError(
        error.pendingDocumentId
          ? 'Ausgabe noch nicht vollständig abgelegt. Erneut aufrufen, um dieselbe Speicherabsicht fortzusetzen.'
          : NOT_PREPARED,
      );
    }
    throw error;
  }
  return { id: input.id };
}
