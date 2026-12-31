import { randomUUID } from 'node:crypto';
import type { TxClient } from '@taxtronik/db';
import { LesedienstFehler } from '@taxtronik/lesedienst/fehler';
import type { IdentityViewport } from '@/lib/gwg/identity-viewport';
import { distinctIdentityViews } from '@/lib/gwg/identity-viewport';
import { Prisma } from '@taxtronik/db/prisma-client';
import {
  IdentitySourceStorageError,
  NO_IDENTITY_PDF_PAGE_COUNTS,
  validateIdentityViewportsTx,
  type IdentityPdfPageCounts,
  type IdentityViewSelection,
} from '@/server/gwg/identity-source';
import { lockCleanGwgEvidenceDocumentsTx } from '@/server/gwg/evidence-documents';
import { inviteIdentitySides, isPersonalIdentityType } from './invite-identity';

export class OnboardingIdentitySetConflictError extends Error {}

function isInfrastructureError(error: unknown): boolean {
  return (
    error instanceof IdentitySourceStorageError ||
    error instanceof LesedienstFehler ||
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientUnknownRequestError ||
    error instanceof Prisma.PrismaClientInitializationError
  );
}

export interface ExistingOnboardingDocument {
  id: string;
  documentId: string | null;
  documentSetId: string;
  type: string;
  notes: string | null;
  viewports: unknown;
}

export interface OnboardingIdentitySetInput {
  documentIds: readonly [string, string];
  viewports?: readonly [IdentityViewport | undefined, IdentityViewport | undefined];
  sourceScope?: { tenantId: string; clientId: string };
  type: 'PERSONALAUSWEIS' | 'REISEPASS';
  ownerName: string;
  number: string | null;
  issuedBy: string | null;
  issueDate: Date | null;
  expiryDate: Date | null;
  beneficialOwnerSubjectId?: string | null;
  representativeSubjectId?: string | null;
  /** Der Mandant selbst, wenn die Kanzlei ihm den bisherigen Ausweis zugeordnet hat. */
  naturalClientSubjectId?: string | null;
  notePrefix?: string;
  /** P-13: vor der Einreichungstransaktion ermittelte PDF-Seitenzahlen (Altbestand). */
  pdfPageCounts?: IdentityPdfPageCounts;
}

function onboardingDocumentViews(
  input: Pick<OnboardingIdentitySetInput, 'documentIds' | 'viewports'>,
  documentId: string,
): IdentityViewport[] {
  return (input.viewports ?? []).flatMap((view, index) =>
    view && input.documentIds[index] === documentId ? [view] : [],
  );
}

/**
 * P-13: Dateien und Ansichten genau so, wie persistOnboardingIdentitySetTx sie
 * später prüft, für die Vorabzählung von PDF-Seiten vor der Transaktion.
 */
export function onboardingIdentityViewSelections(
  sets: ReadonlyArray<Pick<OnboardingIdentitySetInput, 'documentIds' | 'viewports'>>,
): IdentityViewSelection[] {
  return sets.flatMap((input) =>
    [...new Set(input.documentIds)].map((documentId) => ({
      documentId,
      views: onboardingDocumentViews(input, documentId),
    })),
  );
}

async function validateOnboardingDocumentViews(
  tx: TxClient,
  input: OnboardingIdentitySetInput,
  documentId: string,
) {
  const views = onboardingDocumentViews(input, documentId);
  if (!views.length) return views;
  if (!input.sourceScope) throw new OnboardingIdentitySetConflictError();
  if (
    !(await lockCleanGwgEvidenceDocumentsTx(tx, {
      ...input.sourceScope,
      documentIds: [documentId],
    }))
  ) {
    throw new OnboardingIdentitySetConflictError();
  }
  try {
    await validateIdentityViewportsTx(
      tx,
      { ...input.sourceScope, documentId, views },
      input.pdfPageCounts ?? NO_IDENTITY_PDF_PAGE_COUNTS,
    );
  } catch (error) {
    // F-05: Speicher-, Lesedienst- und Datenbankfehler sind kein geänderter Datenstand; sie
    // laufen unverändert zum Fehler-Mapping der Action (Log + eigene Meldung).
    if (isInfrastructureError(error)) throw error;
    throw new OnboardingIdentitySetConflictError(
      'Die Ausweisansicht passt nicht zur gebundenen Quelle.',
      { cause: error },
    );
  }
  return views;
}

function assertOnboardingSourceBindings(input: OnboardingIdentitySetInput): void {
  if (
    !input.sourceScope ||
    !input.viewports?.[0] ||
    !input.viewports[1] ||
    input.viewports[0].side !== 'front' ||
    input.viewports[1].side !== 'back'
  ) {
    throw new OnboardingIdentitySetConflictError();
  }
  if (
    input.documentIds[0] === input.documentIds[1] &&
    !distinctIdentityViews(input.viewports?.[0], input.viewports?.[1])
  ) {
    throw new OnboardingIdentitySetConflictError();
  }
}

/** Hat der Mandant genau die Dateien eingereicht, die ihm das Formular gezeigt hat? */
function isShownSelection(
  input: OnboardingIdentitySetInput,
  rows: readonly ExistingOnboardingDocument[],
): boolean {
  const { front, back } = inviteIdentitySides(rows);
  const submitted = [...input.documentIds].sort().join();
  return submitted === [front?.documentId, back?.documentId].sort().join();
}

/**
 * GWG-IDENTIFICATION-EVIDENCE-001: Der bisherige Satz gilt weiter, wenn alle seine Dateien
 * wieder eingereicht werden oder der Mandant an der gezeigten Auswahl nichts geändert hat: Eine
 * von der Kanzlei neben einem beidseitigen PDF ergänzte Datei zeigt ihm das Formular nicht.
 * Sonst ist es ein neuer Ausweis: Die behaltene Datei wechselt in dessen Satz, die ersetzte
 * bleibt im alten zurück.
 */
function continuedIdentitySet(
  input: OnboardingIdentitySetInput,
  existingDocuments: readonly ExistingOnboardingDocument[],
  existingRows: readonly ExistingOnboardingDocument[],
): ExistingOnboardingDocument[] | null {
  const [first] = existingRows;
  if (!first) return null;
  const rows = existingDocuments.filter((entry) => entry.documentSetId === first.documentSetId);
  const complete = rows.every(
    (entry) => entry.documentId !== null && input.documentIds.includes(entry.documentId),
  );
  return complete || isShownSelection(input, rows) ? rows : null;
}

/** Speichert den eingereichten Ausweis einer Person und liefert dessen Satz-ID. */
export async function persistOnboardingIdentitySetTx(
  tx: TxClient,
  checkId: string,
  /** Aktuelle Nachweise der Prüfung, wie sie vor der Einreichung bestanden. */
  existingDocuments: readonly ExistingOnboardingDocument[],
  input: OnboardingIdentitySetInput,
): Promise<string> {
  assertOnboardingSourceBindings(input);
  const existingRows = existingDocuments.filter(
    (entry) =>
      isPersonalIdentityType(entry.type) &&
      entry.documentId !== null &&
      input.documentIds.includes(entry.documentId),
  );
  if (new Set(existingRows.map((entry) => entry.documentSetId)).size > 1) {
    throw new OnboardingIdentitySetConflictError();
  }
  if (existingRows.some((entry) => entry.type !== input.type)) {
    throw new OnboardingIdentitySetConflictError();
  }

  const continued = continuedIdentitySet(input, existingDocuments, existingRows);
  const documentSetId = continued?.[0]!.documentSetId ?? randomUUID();
  // Einen neuen Ausweis ordnet die Kanzlei dem natürlichen Mandanten selbst zu.
  const naturalClientSubjectId = (continued && input.naturalClientSubjectId) || null;
  // Alle Zeilen eines Satzes tragen dieselben Angaben.
  const shared = {
    gwgCheckId: checkId,
    documentSetId,
    type: input.type,
    ownerName: input.ownerName,
    number: input.number,
    issuedBy: input.issuedBy,
    issueDate: input.issueDate,
    expiryDate: input.expiryDate,
    naturalClientSubjectId,
    beneficialOwnerSubjectId: naturalClientSubjectId
      ? null
      : (input.beneficialOwnerSubjectId ?? null),
    representativeSubjectId: naturalClientSubjectId
      ? null
      : (input.representativeSubjectId ?? null),
    identityAssignmentConfirmedAt: null,
    identityAssignmentConfirmedBy: null,
    verifiedAt: null,
  };
  const unshown = (continued ?? []).filter((entry) => !existingRows.includes(entry));
  if (unshown.length > 0) {
    await tx.gwgIdDocument.updateMany({
      where: { gwgCheckId: checkId, id: { in: unshown.map((entry) => entry.id) } },
      data: shared,
    });
  }
  const missingRows = [];
  for (const [side, documentId] of [...new Set(input.documentIds)].entries()) {
    const views = await validateOnboardingDocumentViews(tx, input, documentId);
    const data = { ...shared, documentId, viewports: views };
    const notes = input.notePrefix
      ? `${input.notePrefix} – ${side === 0 ? 'Vorderseite' : 'Rückseite'} (durch Mandant hochgeladen)`
      : side === 0
        ? 'Vorderseite (durch Mandant hochgeladen)'
        : 'Rückseite (durch Mandant hochgeladen)';
    const existing = existingRows.find((entry) => entry.documentId === documentId);
    if (existing) {
      const updated = await tx.gwgIdDocument.updateMany({
        where: { id: existing.id, gwgCheckId: checkId, documentId },
        data,
      });
      if (updated.count !== 1) throw new OnboardingIdentitySetConflictError();
    } else {
      missingRows.push({ ...data, notes });
    }
  }
  if (missingRows.length > 0) await tx.gwgIdDocument.createMany({ data: missingRows });
  return documentSetId;
}
