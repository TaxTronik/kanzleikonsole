import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import {
  snapshotBytes,
  snapshotDate,
  snapshotInstant,
  snapshotJson,
} from '@/server/gwg/snapshot-normalize';

export const GWG_INVITE_CLIENT_SELECT = {
  id: true,
  tenantId: true,
  kind: true,
  name: true,
  street: true,
  postalCode: true,
  city: true,
  countryIso: true,
} as const satisfies Prisma.ClientSelect;

/**
 * GWG-SELF-ONBOARDING-001, CLIENT-MANDATE-LIFECYCLE-001: Einladungen setzen ein
 * laufendes Mandat voraus. Gilt beim Ausstellen, Laden, Hochladen und Absenden.
 */
export async function hasRunningMandateTx(
  tx: TxClient,
  input: { tenantId: string; clientId: string },
): Promise<boolean> {
  const running = await tx.client.findFirst({
    where: {
      id: input.clientId,
      tenantId: input.tenantId,
      mandateEndedAt: null,
      anonymizedAt: null,
    },
    select: { id: true },
  });
  return running !== null;
}

export const GWG_INVITE_DRAFT_INCLUDE = {
  client: { select: GWG_INVITE_CLIENT_SELECT },
  beneficialOwners: true,
  representatives: { orderBy: [{ position: 'asc' }, { id: 'asc' }] },
  idDocuments: {
    include: {
      document: {
        select: {
          id: true,
          title: true,
          clientId: true,
          classification: true,
          deletedAt: true,
          gwgDestructionRequestedAt: true,
          gwgDestroyedAt: true,
          versions: {
            orderBy: { versionNo: 'desc' },
            take: 1,
            select: {
              id: true,
              versionNo: true,
              sha256: true,
              sizeBytes: true,
              scanStatus: true,
              scanCompletedAt: true,
              storageVersionId: true,
            },
          },
        },
      },
    },
  },
} as const satisfies Prisma.GwgCheckInclude;

export type GwgInviteDraftRevisionSource = Prisma.GwgCheckGetPayload<{
  include: typeof GWG_INVITE_DRAFT_INCLUDE;
}>;

export type GwgInviteClientRevisionSource = Prisma.ClientGetPayload<{
  select: typeof GWG_INVITE_CLIENT_SELECT;
}>;

function digest(kind: 'check:v2' | 'check:v3' | 'client:v2', snapshot: unknown): string {
  return createHash('sha256')
    .update(`${kind}:${snapshotJson(snapshot)}`, 'utf8')
    .digest('hex');
}

function clientSnapshot(source: GwgInviteClientRevisionSource) {
  return {
    id: source.id,
    tenantId: source.tenantId,
    kind: source.kind,
    name: source.name,
    street: source.street,
    postalCode: source.postalCode,
    city: source.city,
    countryIso: source.countryIso,
  };
}

/**
 * Bindet eine echte Ersteinladung ohne Check an die Mandanten-Baseline, damit
 * zwischen Anzeige und Submit keine Kanzleiänderung überschrieben werden kann.
 */
export function gwgInviteClientBaselineHash(source: GwgInviteClientRevisionSource): string {
  return digest('client:v2', clientSnapshot(source));
}

/**
 * Revisionshash für einen gebundenen DRAFT. Erwartbare Scanner-Übergänge
 * (PENDING → CLEAN und scanCompletedAt) sind bewusst ausgeschlossen. Eine neue
 * Dateiversion ändert dagegen ID/Nummer/Hash und invalidiert den Link.
 * Seit v3 gehören die allgemeinen Angaben der Vertretungen dazu und, welche
 * Nachweise abgelöst sind.
 */
export function gwgInviteDraftRevisionHash(source: GwgInviteDraftRevisionSource): string {
  return digest('check:v3', {
    ...draftSnapshot(source, representativeSnapshot),
    supersededIdDocuments: source.idDocuments
      .filter((document) => document.supersededAt)
      .map((document) => document.id)
      .sort(),
  });
}

/**
 * Entspricht der DRAFT dem Stand, an den eine offene Einladung gebunden ist?
 * Vor v3 ausgestellte Links bleiben bis zu ihrem Ablauf mit ihrer damaligen
 * Bindung gültig, statt durch die geänderte Berechnung zu verfallen.
 */
export function isBoundGwgInviteDraftRevision(
  source: GwgInviteDraftRevisionSource,
  boundCheckRevision: string,
): boolean {
  return (
    boundCheckRevision === gwgInviteDraftRevisionHash(source) ||
    boundCheckRevision === digest('check:v2', draftSnapshot(source, representativeRoleSnapshot))
  );
}

type RevisionRepresentative = GwgInviteDraftRevisionSource['representatives'][number];

function representativeRoleSnapshot(representative: RevisionRepresentative) {
  return {
    id: representative.id,
    fullName: representative.fullName,
    position: representative.position,
    linkedBeneficialOwnerId: representative.linkedBeneficialOwnerId,
  };
}

function representativeSnapshot(representative: RevisionRepresentative) {
  return {
    ...representativeRoleSnapshot(representative),
    birthDate: snapshotDate(representative.birthDate),
    birthPlace: representative.birthPlace,
    residence: representative.residence,
    nationality: representative.nationality,
    isPep: representative.isPep,
  };
}

function draftSnapshot(
  source: GwgInviteDraftRevisionSource,
  representative: (entry: RevisionRepresentative) => unknown,
) {
  return {
    id: source.id,
    tenantId: source.tenantId,
    clientId: source.clientId,
    client: clientSnapshot(source.client),
    status: source.status,
    changeScope: source.changeScope,
    predecessorCheckId: source.predecessorCheckId,
    riskLevel: source.riskLevel,
    riskScore: source.riskScore,
    riskAnswers: source.riskAnswers,
    riskBreakdown: source.riskBreakdown,
    notes: source.notes,
    legalForm: source.legalForm,
    registerNumber: source.registerNumber,
    registerAuthority: source.registerAuthority,
    noRegisterEntry: source.noRegisterEntry,
    representativeNames: source.representativeNames,
    ownershipStructureNotes: source.ownershipStructureNotes,
    reviewSubmittedAt: snapshotInstant(source.reviewSubmittedAt),
    reviewSubmittedBy: source.reviewSubmittedBy,
    representatives: source.representatives.map(representative),
    beneficialOwners: [...source.beneficialOwners]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((owner) => ({
        id: owner.id,
        fullName: owner.fullName,
        birthDate: snapshotDate(owner.birthDate),
        birthPlace: owner.birthPlace,
        residence: owner.residence,
        nationality: owner.nationality,
        ownershipPct: owner.ownershipPct === null ? null : String(owner.ownershipPct),
        isPep: owner.isPep,
        notes: owner.notes,
      })),
    idDocuments: [...source.idDocuments]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((document) => ({
        id: document.id,
        documentSetId: document.documentSetId,
        documentId: document.documentId,
        type: document.type,
        ownerName: document.ownerName,
        number: document.number,
        issuedBy: document.issuedBy,
        issueDate: snapshotDate(document.issueDate),
        expiryDate: snapshotDate(document.expiryDate),
        verifiedAt: snapshotInstant(document.verifiedAt),
        naturalClientSubjectId: document.naturalClientSubjectId,
        beneficialOwnerSubjectId: document.beneficialOwnerSubjectId,
        representativeSubjectId: document.representativeSubjectId,
        identityAssignmentConfirmedAt: snapshotInstant(document.identityAssignmentConfirmedAt),
        identityAssignmentConfirmedBy: document.identityAssignmentConfirmedBy,
        notes: document.notes,
        viewports: document.viewports ?? null,
        evidence: document.document
          ? {
              id: document.document.id,
              clientId: document.document.clientId,
              classification: document.document.classification,
              deletedAt: snapshotInstant(document.document.deletedAt),
              gwgDestructionRequestedAt: snapshotInstant(
                document.document.gwgDestructionRequestedAt,
              ),
              gwgDestroyedAt: snapshotInstant(document.document.gwgDestroyedAt),
              versions: document.document.versions.map((version) => ({
                id: version.id,
                versionNo: version.versionNo,
                sha256: snapshotBytes(version.sha256),
                sizeBytes: version.sizeBytes.toString(),
              })),
            }
          : null,
      })),
  };
}

export function loadLatestGwgInviteDraftTx(
  tx: TxClient,
  input: { tenantId: string; clientId: string },
) {
  return tx.gwgCheck.findFirst({
    where: { tenantId: input.tenantId, clientId: input.clientId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: GWG_INVITE_DRAFT_INCLUDE,
  });
}

export function loadGwgInviteClientBaselineTx(
  tx: TxClient,
  input: { tenantId: string; clientId: string },
) {
  return tx.client.findFirst({
    where: { id: input.clientId, tenantId: input.tenantId },
    select: GWG_INVITE_CLIENT_SELECT,
  });
}
