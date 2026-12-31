// =============================================================================
// Umklassifizierung (Retag) von Dokumenten (Review-Finding K-03).
//
// Fachkatalog: DOC-VERSION-IMMUTABILITY-001, DOC-RETENTION-CLASS-001,
// DOC-OBJECT-LOCK-001, DOC-UPLOAD-JOURNAL-001, TCMS-NACHWEIS-001,
// FIBU-NACHWEIS-001
//
// Einziger Einstieg ist retagDocuments: Die Bulk-Action (retagDocumentsAction)
// parst nur noch, ruft den Service und revalidiert. Auch ein einzelnes Dokument
// geht im Explorer als Auswahl über diesen Weg (P-18).
//
// Schutzstufen-Logik (iter55: Stufe statt roher Klassifikation). Die Stufe
// steuert Bucket + Object-Lock + Aufbewahrung:
//   Rang 0: NONE  → kein Lock; Unterlagen nur für die Kanzlei (STAFF_PRIVATE,
//                   PERSONNEL) im Bucket staff-private, alle anderen in general
//   Rang 1: GWG   → gwg-Bucket, GOVERNANCE; fachliche Löschung über Queue
//   Rang 2: GOBD  → gobd-Bucket, COMPLIANCE 6/8/10 J. je Datei-Typ
//
//  - neuer Rang  >  alter Rang → Re-Store ALLER Versionen (Bytes in den
//    korrekten Bucket umkopieren, Version-Pointer + Retention aktualisieren).
//  - gleicher GOBD-Rang, längere Frist → die neueste Version kommt mit
//    verlängertem Lock als weitere Version hinzu; der Lock der bestehenden
//    geschützten Versionen steigt auf dasselbe Ende.
//  - gleicher GOBD-Rang, kürzere Frist → blockiert (bestehender Lock bleibt).
//  - sonst gleicher Rang → reine Metadatenänderung. Liegt eine ungeschützte
//    Version nicht im Bucket des Ziels (Wechsel zwischen general und
//    staff-private; geschütztes Dokument, dessen Höherstufung früher nur die
//    neueste Version sicherte), zieht sie um, auch bei erneuter Wahl desselben
//    Typs.
//  - neuer Rang  <  alter Rang → BLOCKIERT (angewandte Aufbewahrung ist
//    nicht entfernbar; Bytes sind ohnehin Object-Lock-gehalten).
//
// Ablauf je Dokument:
//   1. Stand laden (Dokument, Typ, alle Versionen) und Ziel auflösen
//   2. retagStep entscheidet vor jedem Write: unverändert, Metadaten,
//      Re-Store oder Ablehnung
//   3a. Metadaten: eine Transaktion (Zeilensperre → Typ FOR SHARE → Audit)
//   3b. Re-Store: journal-first (K-06) zwischen Vor- und Nachprüfung, ein
//      Commit für alle Versionen, danach best-effort Entfernen der alten
//      ungeschützten Objekte
// =============================================================================

import type { DocumentVersion } from '@prisma/client';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import {
  fetchVerifiedObjectBytes,
  getBucketForTier,
  deleteObject,
  deleteObjectVersion,
  classificationToTier,
  extendObjectLockRetention,
  gobdRetentionYears,
  ObjectLockExtensionError,
  UploadRejectedError,
  type CommitDocumentResult,
  type ProtectionTier,
} from '@taxtronik/storage';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import { documentVersionReadiness } from '@taxtronik/db/document-version-ready';
import { evidenceService } from '@/server/container';
import { prismaBytes } from '@/server/db/prisma-bytes';
import { carrierClassification } from '@/server/storage/document-type';
import { documentRetagDecision } from '@/server/storage/retag-policy';
import { toActionError, type ActionErrorResult } from '@/server/auth/rbac';
import { ActionError, type StaffCtx } from '@/server/actions/staff-action';
import { log } from '@/server/logger';
import {
  runJournaledUploads,
  uploadFailureCause,
  type JournaledFile,
} from '@/server/documents/journaled-upload';
import {
  clientAccessCheck,
  lockDocumentRows,
  runDocumentBulk,
  type AssertClientAccess,
  type DocumentBulkRejection,
} from '@/server/documents/document-bulk';
import {
  istNachweisAusgeschlossen,
  istNachweisDokumentTx,
  TCMS_NACHWEIS_UMKLASSIFIZIERUNGSSPERRE,
} from '@/server/tcms/durchfuehrung/sperre';
import {
  FIBU_UMKLASSIFIZIERUNGSSPERRE,
  istFibuAusgeschlossen,
  istFibuGebundenTx,
} from '@/server/fibu/sperre';
import { compensateStorageCommit } from '@/server/documents/storage-compensation';
import { storageReadError } from '@/server/storage/storage-failure';

type StaffActor = Pick<StaffCtx, 'tenantId' | 'staffId'>;

/** Kern-Klassifikationen, die eine Umklassifizierung direkt annimmt. */
export const RETAG_CLASSIFICATIONS = [
  'GOBD_INVOICE',
  'GOBD_CONTRACT',
  'GOBD_TAX',
  'GWG_EVIDENCE',
  'PERSONNEL',
  'STAFF_PRIVATE',
  'GENERAL',
] as const;

export type RetagClassification = (typeof RETAG_CLASSIFICATIONS)[number];

/** Gewünschtes Ziel: Datei-Typ oder (Altbestand) Kern-Klassifikation. */
export type RetagInput = {
  documentTypeId?: string;
  classification?: RetagClassification;
};

/** Ziel der Umklassifizierung: Stufe, Carrier-Klassifikation, Typ-ID, Frist. */
export interface RetagTarget {
  newTier: ProtectionTier;
  newTypeId: string | null;
  newClassification: string;
  newRetentionYears: number | null;
}

const VERSION_SELECT = {
  id: true,
  versionNo: true,
  storageBucket: true,
  storageKey: true,
  storageVersionId: true,
  // R-05: Größe und SHA-256 der Quellfassung; ein Re-Store liest nur geprüfte Bytes.
  sha256: true,
  sizeBytes: true,
  immutable: true,
  scanStatus: true,
  scanCompletedAt: true,
  mimeType: true,
} as const;

type RetagVersion = Pick<DocumentVersion, keyof typeof VERSION_SELECT>;

/** Stand des Dokuments und seiner Versionen beim Laden. */
export interface RetagSnapshot {
  oldTier: ProtectionTier;
  oldTypeId: string | null;
  oldClassification: string;
  clientId: string | null;
  mimeType: string;
  /** Alle Versionen in aufsteigender Reihenfolge; `latest` ist die letzte davon. */
  versions: RetagVersion[];
  latest: RetagVersion;
  createdAt: Date;
  oldRetentionYears: number | null;
}

export type RetagPlan = RetagSnapshot & RetagTarget;

export async function resolveRetagTarget(
  tx: TxClient,
  tenantId: string,
  input: RetagInput,
): Promise<RetagTarget> {
  if (input.documentTypeId) {
    const t = await tx.documentType.findFirst({
      where: { id: input.documentTypeId, tenantId, active: true },
      select: { id: true, tier: true, classificationKey: true, retentionYears: true },
    });
    if (!t) throw new ActionError('Datei-Typ nicht gefunden.');
    return {
      newTier: t.tier as ProtectionTier,
      newTypeId: t.id,
      newClassification: carrierClassification(t.tier as ProtectionTier, t.classificationKey),
      newRetentionYears: t.retentionYears,
    };
  }
  const cls = input.classification!;
  const builtin = await tx.documentType.findFirst({
    where: { tenantId, classificationKey: cls, active: true },
    select: { id: true },
  });
  const newTier = classificationToTier(cls);
  return {
    newTier,
    newTypeId: builtin?.id ?? null,
    newClassification: cls,
    newRetentionYears: newTier === 'GOBD' ? gobdRetentionYears(cls) : newTier === 'GWG' ? 5 : null,
  };
}

/** Dokument + aktuellen Typ + alle Versionen laden; null, wenn nicht vorhanden. */
export async function loadRetagSnapshot(
  tx: TxClient,
  tenantId: string,
  documentId: string,
  assertAccess: AssertClientAccess,
): Promise<RetagSnapshot | null> {
  const d = await tx.document.findFirst({
    where: { id: documentId, tenantId, deletedAt: null },
    select: {
      classification: true,
      documentTypeId: true,
      clientId: true,
      createdAt: true,
      mimeType: true,
      documentType: { select: { tier: true, retentionYears: true } },
      versions: { orderBy: { versionNo: 'asc' }, select: VERSION_SELECT },
    },
  });
  const latest = d?.versions.at(-1);
  if (!d || !latest) return null;
  // Vertraulich-/RESTRICTED-Ventil (ForbiddenError wird via toActionError
  // gemappt).
  if (d.clientId) await assertAccess(d.clientId);
  const oldTier =
    (d.documentType?.tier as ProtectionTier | undefined) ?? classificationToTier(d.classification);
  return {
    oldTier,
    oldTypeId: d.documentTypeId,
    oldClassification: d.classification,
    clientId: d.clientId,
    mimeType: d.mimeType,
    versions: d.versions,
    latest,
    createdAt: d.createdAt,
    oldRetentionYears:
      d.documentType?.retentionYears ??
      (oldTier === 'GOBD' ? gobdRetentionYears(d.classification) : oldTier === 'GWG' ? 5 : null),
  };
}

/**
 * Kopie einer Version in die Zielstufe. REPLACE: Eine ungeschützte Version zeigt
 * danach auf ihre geschützte Kopie. APPEND: Geschützte Versionen sind in der
 * Datenbank unveränderbar; die neueste kommt deshalb mit der längeren Frist als
 * weitere Version hinzu, die geschützte Historie bleibt erhalten.
 */
interface RetagCopy {
  kind: 'REPLACE' | 'APPEND';
  source: RetagVersion;
}

export type RetagStep =
  | { kind: 'NOOP' }
  | { kind: 'METADATA_ONLY' }
  | { kind: 'RESTORE'; copies: RetagCopy[] }
  | { kind: 'REJECT'; error: string };

/** Entscheidung vor jedem Write: unverändert, Metadaten, Re-Store oder Ablehnung. */
export function retagStep(plan: RetagPlan): RetagStep {
  const readiness = plan.versions.map(documentVersionReadiness);
  if (readiness.includes('scan_rejected')) {
    return { kind: 'REJECT', error: 'Eine Version hat die Virenprüfung nicht bestanden.' };
  }
  if (readiness.includes('scan_pending')) {
    return {
      kind: 'REJECT',
      error: 'Upload oder Virenprüfung einer Version ist noch nicht abgeschlossen.',
    };
  }
  // DOC-VERSION-IMMUTABILITY-001: Die Höherstufung sichert jede Version. Ohne Schutzstufe zieht
  // um, was nicht im Bucket der neuen Klassifikation liegt (DOC-OBJECT-LOCK-001).
  const bucket = getBucketForTier(plan.newTier, plan.newClassification);
  const moves: RetagCopy[] = plan.versions
    .filter(
      (version) =>
        !version.immutable && (plan.newTier !== 'NONE' || version.storageBucket !== bucket),
    )
    .map((source) => ({ kind: 'REPLACE', source }));
  if (plan.newTypeId && plan.newTypeId === plan.oldTypeId) {
    return moves.length > 0 ? { kind: 'RESTORE', copies: moves } : { kind: 'NOOP' };
  }

  switch (
    documentRetagDecision({
      oldTier: plan.oldTier,
      newTier: plan.newTier,
      oldRetentionYears: plan.oldRetentionYears,
      newRetentionYears: plan.newRetentionYears,
    })
  ) {
    case 'BLOCK_TIER_DOWNGRADE':
      return {
        kind: 'REJECT',
        error:
          'Herabstufung nicht möglich: Die gesetzliche Aufbewahrung (Object-Lock) ' +
          'lässt sich nicht entfernen. GoBD/GwG kann nicht auf eine schwächere ' +
          'Stufe zurückgesetzt werden.',
      };
    case 'BLOCK_GWG_TIER_CHANGE':
      return {
        kind: 'REJECT',
        error:
          'GwG-Nachweise können nicht in eine andere Schutzstufe umklassifiziert werden: ' +
          'Ihre eigenständige gesetzliche Vernichtungsfrist muss erhalten bleiben. ' +
          'Legen Sie eine zusätzlich benötigte GoBD-Fassung als separates Dokument ab.',
      };
    case 'BLOCK_RETENTION_SHORTENING':
      return {
        kind: 'REJECT',
        error:
          'Kürzere Aufbewahrungsfrist nicht möglich: Der bestehende COMPLIANCE-Lock ' +
          `läuft bereits ${plan.oldRetentionYears} Jahre. Bitte Klassifikation beibehalten.`,
      };
    case 'METADATA_ONLY':
      return moves.length > 0 ? { kind: 'RESTORE', copies: moves } : { kind: 'METADATA_ONLY' };
    default:
      return {
        kind: 'RESTORE',
        copies: plan.latest.immutable ? [...moves, { kind: 'APPEND', source: plan.latest }] : moves,
      };
  }
}

/**
 * RT3B-K-01 (TCMS-NACHWEIS-001): Ein im Tax-CMS gebundenes Dokument wechselt
 * nie in einen Rahmen, in dem es kein Nachweis sein darf (GwG-, Personal-,
 * private Unterlage; als GwG-Beleg liefe es sonst in die
 * GwG-Pflichtvernichtung), und bekommt keine neue Version (der Re-Store einer
 * geschützten Fassung hängt eine an). Aufruf NACH der Zeilensperre (eigenes
 * Statement, sperre.ts). Beim Re-Store ist das die Vorprüfung vor dem Lesen
 * der Bytes: abgewiesen wird, bevor der Speicher berührt wird. Die Datenbank
 * weist den Wechsel zusätzlich ab (document_tcms_reference_scope_guard).
 */
async function assertRetagTcmsBindung(
  tx: TxClient,
  documentId: string,
  plan: RetagPlan,
  neueVersion: boolean,
): Promise<void> {
  if (!istNachweisAusgeschlossen(plan.newClassification) && !neueVersion) return;
  if (await istNachweisDokumentTx(tx, documentId)) {
    throw new ActionError(TCMS_NACHWEIS_UMKLASSIFIZIERUNGSSPERRE);
  }
}

/**
 * FIBU-NACHWEIS-001 (F6): Ein in fibu gebundenes Dokument (Beleg oder
 * abgelegte Datei) wechselt nie in einen ausgeschlossenen Rahmen und bekommt
 * keine neue Version (Re-Store einer geschützten Fassung); dieselbe Regel wie
 * beim Tax-CMS, damit der Verweis von fibu genau diese Fassung meint. Ein
 * Re-Store ohne neue Version (Kopie derselben Bytes in den geschützten
 * Bucket, SHA-256 unverändert) bleibt erlaubt, wie in der Datenbank. Aufruf
 * NACH der Zeilensperre; die Datenbank weist den Wechsel zusätzlich ab
 * (document_fibu_reference_scope_guard, document_version_fibu_reference_guard).
 */
async function assertRetagFibuBindung(
  tx: TxClient,
  documentId: string,
  plan: RetagPlan,
  neueVersion: boolean,
): Promise<void> {
  if (!istFibuAusgeschlossen(plan.newClassification) && !neueVersion) return;
  if (await istFibuGebundenTx(tx, documentId)) {
    throw new ActionError(FIBU_UMKLASSIFIZIERUNGSSPERRE);
  }
}

const versionIdentity = (version: Omit<RetagVersion, 'sha256' | 'sizeBytes' | 'mimeType'>) =>
  JSON.stringify([
    version.id,
    version.versionNo,
    version.storageBucket,
    version.storageKey,
    version.storageVersionId,
    version.immutable,
    version.scanStatus,
    version.scanCompletedAt,
  ]);

/**
 * Sperrt das Dokument und prüft, dass es seit dem Laden unverändert ist
 * (Mandant, Klassifikation, Typ; für den Re-Store auch jede Version).
 */
async function lockRetagDocument(
  tx: TxClient,
  tenantId: string,
  documentId: string,
  plan: RetagPlan,
  assertAccess: AssertClientAccess,
  copies: readonly RetagCopy[],
): Promise<void> {
  const lockedRows = await tx.$queryRaw<
    Array<{
      id: string;
      clientId: string | null;
      classification: string;
      documentTypeId: string | null;
    }>
  >`
    SELECT
      id,
      client_id AS "clientId",
      classification::text AS classification,
      document_type_id AS "documentTypeId"
    FROM document
    WHERE id = ${documentId}::uuid
      AND tenant_id = ${tenantId}::uuid
      AND deleted_at IS NULL
    FOR UPDATE
  `;
  const locked = lockedRows[0];
  if (
    !locked ||
    locked.clientId !== plan.clientId ||
    locked.classification !== plan.oldClassification ||
    locked.documentTypeId !== plan.oldTypeId
  ) {
    throw new ActionError(
      'Dokument wurde während der Umklassifizierung geändert. Bitte erneut versuchen.',
    );
  }
  if (locked.clientId) await assertAccess(locked.clientId);

  const neueVersion = copies.some((copy) => copy.kind === 'APPEND');
  await assertRetagTcmsBindung(tx, documentId, plan, neueVersion);
  await assertRetagFibuBindung(tx, documentId, plan, neueVersion);

  if (plan.newTypeId) {
    // Der Typ ist Teil der Storage-/Retention-Entscheidung. Ein bloßes
    // findFirst würde ihn nur lesen; ein paralleles Admin-Update könnte
    // danach Tier oder Frist ändern, bevor das Dokument committed wird.
    // FOR SHARE stabilisiert genau diesen geprüften Typ bis Tx-Ende.
    const targetTypes = await tx.$queryRaw<
      Array<{
        tier: string;
        classificationKey: string;
        retentionYears: number | null;
      }>
    >`
      SELECT
        tier::text AS tier,
        classification_key AS "classificationKey",
        retention_years AS "retentionYears"
      FROM document_type
      WHERE id = ${plan.newTypeId}::uuid
        AND tenant_id = ${tenantId}::uuid
        AND active = TRUE
      FOR SHARE
    `;
    const targetType = targetTypes[0];
    if (
      !targetType ||
      targetType.tier !== plan.newTier ||
      targetType.retentionYears !== plan.newRetentionYears ||
      carrierClassification(targetType.tier as ProtectionTier, targetType.classificationKey) !==
        plan.newClassification
    ) {
      throw new ActionError(
        'Datei-Typ wurde während der Umklassifizierung geändert. Bitte erneut versuchen.',
      );
    }
  }

  if (copies.length === 0) return;
  const current = await tx.documentVersion.findMany({
    where: { documentId },
    orderBy: { versionNo: 'asc' },
    select: VERSION_SELECT,
  });
  if (
    current.length !== plan.versions.length ||
    current.some((version, i) => versionIdentity(version) !== versionIdentity(plan.versions[i]!))
  ) {
    throw new ActionError(
      'Neue Dokumentversion während der Umklassifizierung erkannt. Bitte erneut versuchen.',
    );
  }
}

/** Gleiche Stufe und gleicher Bucket → reine Metadatenänderung. */
export async function applyMetadataRetagTx(
  tx: TxClient,
  { tenantId, staffId }: StaffActor,
  documentId: string,
  plan: RetagPlan,
  assertAccess: AssertClientAccess,
): Promise<{ clientId: string | null }> {
  await lockRetagDocument(tx, tenantId, documentId, plan, assertAccess, []);
  await tx.document.update({
    where: { id: documentId },
    data: {
      classification: plan.newClassification as never,
      documentTypeId: plan.newTypeId,
    },
  });
  await evidenceService.record(tx, {
    tenantId,
    actorType: 'STAFF',
    actorId: staffId,
    action: 'document.retag',
    resourceType: 'document',
    resourceId: documentId,
    before: { classification: plan.oldClassification, tier: plan.oldTier },
    after: { classification: plan.newClassification, tier: plan.newTier, reStored: false },
  });
  return { clientId: plan.clientId };
}

/** Übernimmt die geschriebenen Kopien: Versionen umhängen oder die neueste anhängen. */
async function applyCopiesTx(
  tx: TxClient,
  staffId: string,
  documentId: string,
  plan: RetagPlan,
  files: ReadonlyArray<JournaledFile<RetagCopy>>,
): Promise<void> {
  for (const { item, commit } of files) {
    const stored = {
      storageBucket: commit.targetBucket,
      storageKey: commit.targetKey,
      storageVersionId: commit.storageVersionId,
      immutable: commit.immutable,
      sha256: prismaBytes(commit.sha256),
      sizeBytes: commit.sizeBytes,
    };
    if (item.kind === 'REPLACE') {
      await tx.documentVersion.update({ where: { id: item.source.id }, data: stored });
    } else {
      await tx.documentVersion.create({
        data: {
          ...stored,
          documentId,
          versionNo: item.source.versionNo + 1,
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          mimeType: documentVersionMime(plan, item.source),
          createdById: staffId,
        },
      });
    }
  }
}

/**
 * Zieht den Object-Lock der bereits geschützten Versionen auf das neue Ende nach.
 * Sie liegen im selben Bucket und behalten Objekt und Modus. Vor dem Commit:
 * Ohne nachgewiesenen Lock trägt das Dokument die längere Frist nicht.
 */
async function extendProtectedVersions(
  plan: RetagPlan,
  files: ReadonlyArray<JournaledFile<RetagCopy>>,
): Promise<void> {
  const retainUntil = files.find(({ item }) => item.kind === 'APPEND')?.commit.retentionUntil;
  if (!retainUntil) return;
  for (const version of plan.versions) {
    if (!version.immutable) continue;
    await extendObjectLockRetention(
      {
        bucket: version.storageBucket,
        key: version.storageKey,
        versionId: version.storageVersionId ?? '',
      },
      retainUntil,
    );
  }
}

/** Was sich nicht sofort löschen lässt, holt storage-orphan-cleanup nach. */
async function removeReplacedObjects(
  tenantId: string,
  documentId: string,
  copies: readonly RetagCopy[],
): Promise<void> {
  for (const { kind, source } of copies) {
    if (kind !== 'REPLACE') continue;
    try {
      if (source.storageVersionId) {
        await deleteObjectVersion(source.storageBucket, source.storageKey, source.storageVersionId);
      } else {
        await deleteObject(source.storageBucket, source.storageKey);
      }
    } catch (cleanupError) {
      log.error(
        {
          component: 'document-retag',
          tenantId,
          documentId,
          orphanedBucket: source.storageBucket,
          orphanedKey: source.storageKey,
          cleanupErr: (cleanupError as Error).message,
        },
        'document-retag: altes ungeschütztes Objekt konnte nicht entfernt werden',
      );
      await compensateStorageCommit({
        tenantId,
        source: 'staff.document.retag',
        commit: {
          targetBucket: source.storageBucket,
          targetKey: source.storageKey,
          storageVersionId: source.storageVersionId,
          sha256: Buffer.from(source.sha256),
          sizeBytes: source.sizeBytes,
          immutable: false,
          retentionUntil: null,
        },
        cause: cleanupError,
      });
    }
  }
}

/**
 * Höherstufung oder Bucketwechsel → Re-Store: Bytes holen und tier-getrieben mit
 * Object-Lock + Retention neu schreiben. Storage AUSSERHALB der DB-Tx.
 * K-06 / DOC-UPLOAD-JOURNAL-001: dieselbe Dokumentprüfung vor und nach dem
 * Write; die Speicherabsichten stehen vor dem ersten PUT im Journal und werden
 * mit dem Versionsbezug atomar abgeschlossen. Alle Versionen oder keine.
 */
export async function restoreRetagDocument(
  g: StaffCtx,
  documentId: string,
  plan: RetagPlan,
  copies: readonly RetagCopy[],
): Promise<void> {
  const { tenantId, staffId } = g;
  await runJournaledUploads<void, RetagCopy, void>({
    context: g.ctx,
    source: 'staff.document.retag',
    check: (tx) =>
      lockRetagDocument(tx, tenantId, documentId, plan, clientAccessCheck(tx, g.session), copies),
    items: () => copies,
    // R-05: Quellbytes nur nach Größen- und SHA-256-Prüfung der gebundenen Fassung.
    readBytes: ({ source }) =>
      fetchVerifiedObjectBytes(
        {
          bucket: source.storageBucket,
          key: source.storageKey,
          versionId: source.storageVersionId,
        },
        { sizeBytes: source.sizeBytes, sha256: source.sha256 },
      ).catch((error: unknown) => {
        throw storageReadError(error, { component: 'document-retag', documentId });
      }),
    storage: () => ({
      tier: plan.newTier,
      classification: plan.newClassification,
      ...(plan.newTier === 'GOBD' && plan.newRetentionYears
        ? { retentionYears: plan.newRetentionYears }
        : {}),
      retentionAnchor: plan.createdAt,
    }),
    beforeCommit: (files) => extendProtectedVersions(plan, files),
    commitTx: async (tx, { files }) => {
      await applyCopiesTx(tx, staffId, documentId, plan, files);
      await tx.document.update({
        where: { id: documentId },
        data: {
          classification: plan.newClassification as never,
          documentTypeId: plan.newTypeId,
        },
      });
      await raiseRetentionTx(tx, documentId, files[0]!.commit);
      await evidenceService.record(tx, {
        tenantId,
        actorType: 'STAFF',
        actorId: staffId,
        action: 'document.retag',
        resourceType: 'document',
        resourceId: documentId,
        before: { classification: plan.oldClassification, tier: plan.oldTier },
        after: {
          classification: plan.newClassification,
          tier: plan.newTier,
          reStored: true,
          retentionYears: plan.newRetentionYears,
          storageBucket: files[0]!.commit.targetBucket,
          appendedVersion: copies.some((copy) => copy.kind === 'APPEND'),
          // Versionen, die ihren Löschschutz erhielten oder nur den Bucket wechselten.
          [plan.newTier === 'NONE' ? 'movedVersions' : 'securedVersions']: copies
            .filter((copy) => copy.kind === 'REPLACE')
            .map((copy) => copy.source.versionNo),
        },
      });
    },
  });

  // Die Versionszeilen zeigen nach dem Commit auf die neuen Kopien. Die alten
  // ungeschützten Objekte dürfen danach best-effort physisch entfernt werden.
  await removeReplacedObjects(tenantId, documentId, copies);
}

/**
 * DOC-RETENTION-CLASS-001: Der Retag ankert an der ursprünglichen Anlage. Eine
 * spätere Version kann das Aufbewahrungsende bereits weiter hinausgeschoben
 * haben; ihr Object-Lock bleibt bestehen. Wie die Route für neue Versionen
 * deshalb nur monoton verlängern. Alle Kopien tragen dasselbe Ende.
 */
async function raiseRetentionTx(
  tx: TxClient,
  documentId: string,
  { retentionUntil }: CommitDocumentResult,
): Promise<void> {
  if (!retentionUntil) return;
  await tx.document.updateMany({
    where: {
      id: documentId,
      OR: [{ retentionUntil: null }, { retentionUntil: { lt: retentionUntil } }],
    },
    data: { retentionUntil },
  });
}

/**
 * Fehlermeldung einer gescheiterten Umklassifizierung. Nach dem Object-Write
 * bleibt die Speicherabsicht offen; der Cleanup-Worker räumt das Objekt nach
 * der Sicherheitsfrist versionsgenau auf.
 */
export function retagFailureMessage(error: unknown): string {
  // Nach dem Object-Write bleibt die Speicherabsicht offen; der Cleanup-Worker
  // räumt das Objekt nach der Sicherheitsfrist versionsgenau auf. F-03:
  // Scan-Ergebnisse nach Fehlerklasse statt nach Meldungstext.
  const cause = uploadFailureCause(error);
  if (cause instanceof UploadRejectedError && cause.reason === 'INFECTED') {
    return 'Datei als infiziert markiert — Retag abgebrochen.';
  }
  if (cause instanceof UploadRejectedError && cause.reason === 'SCAN_ERROR') {
    return 'Virus-Scan fehlgeschlagen — Retag abgebrochen.';
  }
  if (cause instanceof ObjectLockExtensionError) {
    return 'Der Löschschutz älterer Versionen ließ sich nicht verlängern — Retag abgebrochen.';
  }
  return toActionError(cause).error;
}

/**
 * Re-Stores laufen je Dokument mit Objekt-Kopie und Virenscan. Nach diesem
 * Budget beginnt die Action keinen weiteren; die übrigen meldet sie als
 * `pending`, der Client reicht sie mit dem nächsten Aufruf nach. So bleibt
 * jede Anfrage deutlich unter dem Proxy-Timeout (nginx: 60 s).
 */
export const RETAG_RESTORE_BUDGET_MS = 20_000;

/**
 * Ergebnis der Bulk-Umklassifizierung. `ok: false`: Das Ziel war nicht
 * auflösbar, kein Dokument wurde verarbeitet. Sonst je Dokument erledigt,
 * abgelehnt oder (Zeitbudget) offen, dazu die Mandanten geänderter Dokumente.
 */
export type RetagDocumentsResult =
  | ActionErrorResult
  | {
      ok: true;
      done: number;
      rejected: DocumentBulkRejection[];
      pending: string[];
      changedClients: Array<string | null>;
    };

/**
 * P-18: Umklassifizierung einer Auswahl. Reine Metadatenänderungen laufen in
 * einer Transaktion; Höherstufungen und Bucketwechsel brauchen je Dokument den journal-first
 * Re-Store (K-06) zwischen Vor- und Nachprüfung und laufen nacheinander.
 * `startedAt` ist der Beginn der Action: das Re-Store-Budget gilt je Aufruf.
 */
export async function retagDocuments(
  g: StaffCtx,
  documentIds: readonly string[],
  input: RetagInput,
  { startedAt }: { startedAt: number },
): Promise<RetagDocumentsResult> {
  const { tenantId } = g;

  let target: RetagTarget;
  try {
    target = await withTenantContext(g.ctx, (tx) => resolveRetagTarget(tx, tenantId, input));
  } catch (e) {
    return { ok: false, error: toActionError(e).error };
  }

  // 1. Stand aller Dokumente laden (Zugriff je Dokument), dann entscheiden.
  const loaded = await runDocumentBulk(
    g,
    documentIds.map((id) => ({ id })),
    async (tx, { id }, assertAccess) => {
      const snapshot = await loadRetagSnapshot(tx, tenantId, id, assertAccess);
      if (!snapshot) throw new ActionError('Dokument oder Version nicht gefunden.');
      return snapshot;
    },
    { component: 'document-bulk-retag' },
  );
  const rejected = [...loaded.rejected];
  let done = 0;
  const metadata: Array<{ id: string; plan: RetagPlan }> = [];
  const restores: Array<{ id: string; plan: RetagPlan; copies: RetagCopy[] }> = [];
  for (const { id, value } of loaded.done) {
    const plan: RetagPlan = { ...value, ...target };
    const step = retagStep(plan);
    if (step.kind === 'REJECT') rejected.push({ id, error: step.error });
    else if (step.kind === 'NOOP') done += 1;
    else if (step.kind === 'METADATA_ONLY') metadata.push({ id, plan });
    else restores.push({ id, plan, copies: step.copies });
  }

  // 2. Gleiche Stufe: alle Metadatenänderungen in einer Transaktion.
  const changedClients: Array<string | null> = [];
  if (metadata.length > 0) {
    const applied = await runDocumentBulk(
      g,
      metadata,
      (tx, { id, plan }, assertAccess) => applyMetadataRetagTx(tx, g, id, plan, assertAccess),
      {
        component: 'document-bulk-retag',
        lockBlock: (tx, block) => lockDocumentRows(tx, g.tenantId, block),
      },
    );
    done += applied.done.length;
    rejected.push(...applied.rejected);
    changedClients.push(...applied.done.map(({ value }) => value.clientId));
  }

  // 3. Höherstufung: je Dokument journal-first, nacheinander, im Zeitbudget.
  const pending: string[] = [];
  let attempted = 0;
  for (const { id, plan, copies } of restores) {
    if (attempted > 0 && Date.now() - startedAt > RETAG_RESTORE_BUDGET_MS) {
      pending.push(id);
      continue;
    }
    attempted += 1;
    try {
      await restoreRetagDocument(g, id, plan, copies);
      done += 1;
      changedClients.push(plan.clientId);
    } catch (error) {
      rejected.push({ id, error: retagFailureMessage(error) });
    }
  }

  return { ok: true, done, rejected, pending, changedClients };
}
