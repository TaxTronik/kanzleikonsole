import { randomUUID } from 'node:crypto';

import { Prisma, type ClientKind } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';

import { ActionError } from '@/server/actions/action-error';
import { evidenceService } from '@/server/container';
import { withSavepointTx } from '@/server/db/savepoint';
import type { IdentityPdfPageCounts } from '@/server/gwg/identity-source';
import { isSamePersonName, personIdentityChanged } from '@/server/gwg/identity-subject';
import { invalidateClientIdentityDocumentsTx } from '@/server/gwg/invalidated-identity-sets';
import { gwgRepresentativeNames } from '@/server/gwg/representatives';
import { startFreshGwgReviewTx } from '@/server/gwg/reverification';
import { log } from '@/server/logger';
import {
  BETREUENDE_ROLLEN,
  resolveClientEventRecipientsTx,
} from '@/server/notifications/client-recipients';
import { notifyMany } from '@/server/notifications/service';
import { lockConsentCatalogTx } from '@/server/privacy/catalog-lock';
import { lockClientConsentTx } from '@/server/privacy/consent-lock';
import { countGranted, type ConsentSelections } from '@/server/privacy/consent';
import { resolveConsentSelectionsTx } from '@/server/privacy/consent-catalog';
import { renderNoticeForTenantTx } from '@/server/privacy/service';

import { canStartUnboundGwgInviteTx, resolveBoundGwgInviteDraftTx } from './bound-review';
import { onboardingDraftRevisionTx } from './draft';
import {
  OnboardingIdentitySetConflictError,
  persistOnboardingIdentitySetTx,
  type ExistingOnboardingDocument,
  type OnboardingIdentitySetInput,
} from './identity-persistence';
import { naturalClientPerson } from './invite-identity';
import {
  claimCurrentGwgInviteSubmitTx,
  type ClaimCurrentGwgInviteResult,
} from './invite-lifecycle';
import type { GwgOnboardingLegalEntityDeclaration } from './legal-entity-submission';
import { toBeneficialOwnerSnapshot } from './owner-submission';
import { withOwnershipShareNote } from './ownership-share';
import {
  keepPreviousIdentityTx,
  previousIdentityDocuments,
  type CurrentPersonIds,
  type PreviousIdentityDocument,
} from './previous-identity';
import { type GwgOnboardingRepresentativeInput } from './representative-submission';
import {
  buildOnboardingClientMasterChange,
  type CurrentOnboardingClientMasterData,
  type OnboardingClientMasterChange,
  type OnboardingMasterDataInput,
} from './submission-master-data';
import type { OnboardingExtraDocument, OnboardingSubmissionOwner } from './submission-validation';
import { ensureGwgPersonFolderTx, ensureGwgRootFolderTx } from './document-folders';

export class BoundInviteDraftChangedError extends Error {}

/** Ein anderes Gerät hat den Zwischenstand nach dem Laden dieses Fensters geändert. */
export class OnboardingDraftConflictError extends Error {}

/** Datenschutzhinweise der Kanzlei unvollständig — UI-taugliche Meldung (F-03). */
export class PrivacyConfigIncompleteError extends ActionError {
  constructor() {
    super(
      'Die Datenschutzhinweise sind noch unvollständig. Bitte wenden Sie sich an die einladende Stelle.',
    );
    this.name = 'PrivacyConfigIncompleteError';
  }
}

export interface OnboardingSubmissionInviteContext {
  id: string;
  tenantId: string;
  clientId: string;
  gwgCheckId: string | null;
  clientKind: ClientKind;
  createdByStaff: string;
}

export interface OnboardingSubmissionConsentInput {
  signedByName: string;
  selections: ConsentSelections;
  displayRevision: string;
}

export interface OnboardingSubmissionTransactionInput {
  invite: OnboardingSubmissionInviteContext;
  tokenHash: string;
  submittedIp: string | null;
  submittedUserAgent: string | null;
  linkedOwnerLocalIds: readonly string[];
  /** Zwischenstand, auf dem die Angaben aufbauen (0 = keiner). */
  draftRevision: number;
  master: OnboardingMasterDataInput;
  legalEntity: GwgOnboardingLegalEntityDeclaration;
  owners: OnboardingSubmissionOwner[];
  representatives: GwgOnboardingRepresentativeInput[];
  extraDocuments: OnboardingExtraDocument[];
  consent: OnboardingSubmissionConsentInput;
  /** P-13: vor der Transaktion ermittelte PDF-Seitenzahlen der Ausweisquellen. */
  identityPdfPageCounts?: IdentityPdfPageCounts;
}

export type OnboardingSubmissionTransactionResult =
  | { ok: true }
  | { ok: false; reason: Extract<ClaimCurrentGwgInviteResult, { ok: false }>['reason'] };

interface SubmissionReviewPhase {
  checkId: string;
  invalidatedChecks: number;
  clientDeactivated: boolean;
}

interface CurrentSubmissionClient extends CurrentOnboardingClientMasterData {
  kind: ClientKind;
}

interface SubmittedPeoplePhase {
  ownerDbIds: Map<string, string>;
  representativeDbIds: Map<string, string>;
  representativeByOwnerLocalId: Map<string, string>;
  /** Aktuelle Nachweise der Prüfung vor der Einreichung. */
  existingDocuments: PreviousIdentityDocument[];
  /** Bisherige Ausweise je eingereichter Person, auch abgelöste. */
  previousIdentities: Map<string, PreviousIdentityDocument[]>;
  /** IDs, unter denen dieselbe Person mit denselben Angaben weiter erfasst ist. */
  unchangedPersonIds: Set<string>;
  replacedOwnerCount: number;
  replacedRepresentativeCount: number;
}

/**
 * Resolves the immutable review target after the invite has been claimed.
 * No client or GwG mutation may be placed before this phase in the script below.
 */
async function resolveSubmissionReviewTx(
  tx: TxClient,
  invite: OnboardingSubmissionInviteContext,
): Promise<SubmissionReviewPhase> {
  if (invite.gwgCheckId) {
    const boundDraft = await resolveBoundGwgInviteDraftTx(tx, {
      tenantId: invite.tenantId,
      clientId: invite.clientId,
      inviteId: invite.id,
      expectedCheckId: invite.gwgCheckId,
    });
    if (!boundDraft) throw new BoundInviteDraftChangedError();
    return {
      checkId: boundDraft.id,
      invalidatedChecks: 0,
      clientDeactivated: false,
    };
  }

  if (
    !(await canStartUnboundGwgInviteTx(tx, {
      tenantId: invite.tenantId,
      clientId: invite.clientId,
      inviteId: invite.id,
    }))
  ) {
    throw new BoundInviteDraftChangedError();
  }
  const review = await startFreshGwgReviewTx(tx, {
    tenantId: invite.tenantId,
    clientId: invite.clientId,
  });
  return {
    checkId: review.reviewCheckId,
    invalidatedChecks: review.invalidatedChecks,
    clientDeactivated: review.clientDeactivated,
  };
}

async function loadSubmissionClientTx(
  tx: TxClient,
  invite: OnboardingSubmissionInviteContext,
): Promise<CurrentSubmissionClient> {
  const client = await tx.client.findFirst({
    where: { id: invite.clientId, tenantId: invite.tenantId },
    select: {
      kind: true,
      name: true,
      street: true,
      postalCode: true,
      city: true,
      countryIso: true,
    },
  });
  if (!client || client.kind !== invite.clientKind) {
    throw new BoundInviteDraftChangedError();
  }
  return client;
}

async function resetSubmissionReviewRiskTx(tx: TxClient, checkId: string): Promise<void> {
  await tx.gwgCheck.update({
    where: { id: checkId },
    data: {
      riskLevel: null,
      riskScore: null,
      riskAnswers: Prisma.DbNull,
      riskBreakdown: Prisma.DbNull,
    },
  });
}

async function persistClientMasterPhaseTx(
  tx: TxClient,
  input: {
    invite: OnboardingSubmissionInviteContext;
    checkId: string;
    currentClient: CurrentSubmissionClient;
    master: OnboardingMasterDataInput;
    legalEntity: GwgOnboardingLegalEntityDeclaration;
  },
): Promise<OnboardingClientMasterChange> {
  const change = buildOnboardingClientMasterChange(input.currentClient, input.master);
  if (change.changedFields.length > 0) {
    await tx.client.update({ where: { id: input.invite.clientId }, data: change.after });
  }
  if (
    input.legalEntity &&
    (input.currentClient.kind === 'JURPERS' || input.currentClient.kind === 'PERSGES')
  ) {
    await tx.gwgCheck.update({
      where: { id: input.checkId },
      data: { noRegisterEntry: input.legalEntity.noRegisterEntry },
    });
  }
  return change;
}

async function replaceSubmittedPeopleTx(
  tx: TxClient,
  input: {
    checkId: string;
    reuseBoundDraft: boolean;
    client: { kind: ClientKind; name: string; previousName: string };
    owners: OnboardingSubmissionOwner[];
    representatives: GwgOnboardingRepresentativeInput[];
  },
): Promise<SubmittedPeoplePhase> {
  const existingOwners = input.reuseBoundDraft
    ? await tx.gwgBeneficialOwner.findMany({
        where: { gwgCheckId: input.checkId },
        select: {
          id: true,
          fullName: true,
          birthDate: true,
          birthPlace: true,
          residence: true,
          nationality: true,
          notes: true,
          personAnchorId: true,
        },
      })
    : [];
  const existingOwnerIds = new Set(existingOwners.map((entry) => entry.id));
  const existingOwnerNotes = new Map(existingOwners.map((entry) => [entry.id, entry.notes]));
  const existingOwnerAnchors = new Map(
    existingOwners.map((entry) => [entry.id, entry.personAnchorId]),
  );
  const existingRepresentatives = input.reuseBoundDraft
    ? await tx.gwgRepresentative.findMany({
        where: { gwgCheckId: input.checkId },
        select: {
          id: true,
          personAnchorId: true,
          linkedBeneficialOwnerId: true,
          fullName: true,
          birthDate: true,
          birthPlace: true,
          residence: true,
          nationality: true,
          isPep: true,
        },
      })
    : [];
  const existingRepresentativeById = new Map(
    existingRepresentatives.map((entry) => [entry.id, entry]),
  );
  const documents = input.reuseBoundDraft
    ? await tx.gwgIdDocument.findMany({
        where: { gwgCheckId: input.checkId },
        select: {
          id: true,
          documentId: true,
          documentSetId: true,
          type: true,
          notes: true,
          viewports: true,
          naturalClientSubjectId: true,
          beneficialOwnerSubjectId: true,
          representativeSubjectId: true,
          identityAssignmentConfirmedAt: true,
          identityAssignmentConfirmedBy: true,
          verifiedAt: true,
          supersededAt: true,
        },
      })
    : [];

  const replacedRepresentativeCount = await tx.gwgRepresentative.deleteMany({
    where: { gwgCheckId: input.checkId },
  });
  const replacedOwnerCount = await tx.gwgBeneficialOwner.deleteMany({
    where: { gwgCheckId: input.checkId },
  });

  const ownerDbIds = new Map(
    input.owners.map((owner) => [
      owner.localId,
      existingOwnerIds.has(owner.localId) ? owner.localId : randomUUID(),
    ]),
  );
  const submittedOwners = new Map(
    input.owners.map((owner) => [owner.localId, toBeneficialOwnerSnapshot(owner)]),
  );
  const ownerRows = input.owners.map((owner) => {
    const snapshot = submittedOwners.get(owner.localId)!;
    return {
      id: ownerDbIds.get(owner.localId)!,
      gwgCheckId: input.checkId,
      ...snapshot,
      notes: withOwnershipShareNote(existingOwnerNotes.get(owner.localId) ?? null, snapshot.notes),
      personAnchorId:
        existingOwnerAnchors.get(owner.localId) ??
        existingRepresentativeById.get(
          input.representatives.find((person) => person.linkedOwnerLocalId === owner.localId)
            ?.localId ?? '',
        )?.personAnchorId ??
        null,
    };
  });
  await tx.gwgBeneficialOwner.createMany({ data: ownerRows });

  const representativeDbIds = new Map(
    input.representatives.map((representative) => [
      representative.localId,
      existingRepresentativeById.has(representative.localId)
        ? representative.localId
        : randomUUID(),
    ]),
  );
  const representativeRows = input.representatives.map((representative, position) => {
    const existing = existingRepresentativeById.get(representative.localId);
    const linkedOwnerLocalId = representative.linkedOwnerLocalId;
    // GWG-REPRESENTATIVE-AUTHORITY-001: Bei der Doppelrolle stammen alle Angaben
    // vom verknüpften Berechtigten. Sonst bleibt, was die Kanzlei zu dieser
    // Person bereits erfasst hat; das Formular fragt diese Felder nicht ab.
    const general = linkedOwnerLocalId
      ? submittedOwners.get(linkedOwnerLocalId)!
      : existing && isSamePersonName(existing.fullName, representative.fullName)
        ? existing
        : null;
    return {
      id: representativeDbIds.get(representative.localId)!,
      personAnchorId: existing?.personAnchorId ?? null,
      gwgCheckId: input.checkId,
      fullName: linkedOwnerLocalId
        ? submittedOwners.get(linkedOwnerLocalId)!.fullName
        : representative.fullName.trim(),
      birthDate: general?.birthDate ?? null,
      birthPlace: general?.birthPlace ?? null,
      residence: general?.residence ?? null,
      nationality: general?.nationality ?? null,
      isPep: general?.isPep ?? null,
      position,
      linkedBeneficialOwnerId: linkedOwnerLocalId ? ownerDbIds.get(linkedOwnerLocalId)! : null,
      identityAssistedFields: linkedOwnerLocalId ? [] : representative.identityAssistedFields,
    };
  });
  if (representativeRows.length > 0) {
    await tx.gwgRepresentative.createMany({ data: representativeRows });
  }
  await tx.gwgCheck.update({
    where: { id: input.checkId },
    data: { representativeNames: gwgRepresentativeNames(representativeRows) },
  });

  const representativeByOwnerLocalId = new Map(
    input.representatives.flatMap((representative) =>
      representative.linkedOwnerLocalId
        ? [
            [
              representative.linkedOwnerLocalId,
              representativeDbIds.get(representative.localId)!,
            ] as const,
          ]
        : [],
    ),
  );
  const { client } = input;
  const existingPeople = [...existingOwners, ...existingRepresentatives];
  const naturalClient =
    naturalClientPerson(client, input.owners) ??
    naturalClientPerson({ kind: client.kind, name: client.previousName }, input.owners);
  return {
    ownerDbIds,
    representativeDbIds,
    representativeByOwnerLocalId,
    existingDocuments: documents.filter((entry) => !entry.supersededAt),
    previousIdentities: previousIdentityDocuments(
      documents,
      { owners: existingOwners, representatives: existingRepresentatives },
      { ...input, naturalClientLocalId: naturalClient?.localId ?? null },
    ),
    unchangedPersonIds: new Set(
      [...ownerRows, ...representativeRows].flatMap((person) => {
        const before = existingPeople.find((entry) => entry.id === person.id);
        return before && !personIdentityChanged(before, person) ? [person.id] : [];
      }),
    ),
    replacedOwnerCount: replacedOwnerCount.count,
    replacedRepresentativeCount: replacedRepresentativeCount.count,
  };
}

async function persistSubmittedIdentitySetsTx(
  tx: TxClient,
  input: {
    checkId: string;
    clientName: string;
    sourceScope: { tenantId: string; clientId: string };
    owners: OnboardingSubmissionOwner[];
    representatives: GwgOnboardingRepresentativeInput[];
    people: SubmittedPeoplePhase;
    pdfPageCounts?: IdentityPdfPageCounts;
  },
): Promise<{ supersededIdentityCount: number }> {
  const { existingDocuments, previousIdentities } = input.people;
  const submittedDocumentIds = new Set(
    [
      ...input.owners,
      ...input.representatives.filter((person) => !person.linkedOwnerLocalId),
    ].flatMap((person) => [person.idFrontDocumentId, person.idBackDocumentId]),
  );
  let supersededIdentityCount = 0;
  const isSubmitted = (entry: PreviousIdentityDocument) =>
    entry.documentId !== null && submittedDocumentIds.has(entry.documentId);
  const saveIdentitySet = async (
    localId: string,
    person: CurrentPersonIds,
    identity: OnboardingIdentitySetInput,
  ) => {
    const previous = previousIdentities.get(localId) ?? [];
    const documentSetId = await persistOnboardingIdentitySetTx(
      tx,
      input.checkId,
      existingDocuments,
      {
        ...identity,
        naturalClientSubjectId: previous.find(isSubmitted)?.naturalClientSubjectId ?? null,
      },
    );
    supersededIdentityCount += await keepPreviousIdentityTx(tx, {
      tenantId: input.sourceScope.tenantId,
      checkId: input.checkId,
      documents: previous.filter(
        (entry) =>
          entry.supersededAt || (!isSubmitted(entry) && entry.documentSetId !== documentSetId),
      ),
      documentSetId,
      person,
      unchangedPersonIds: input.people.unchangedPersonIds,
    });
  };

  for (const owner of input.owners) {
    const ownerId = input.people.ownerDbIds.get(owner.localId)!;
    const representativeId = input.people.representativeByOwnerLocalId.get(owner.localId) ?? null;
    const person = { ownerId, representativeId };
    await saveIdentitySet(owner.localId, person, {
      documentIds: [owner.idFrontDocumentId, owner.idBackDocumentId],
      viewports: [owner.idFrontViewport, owner.idBackViewport],
      sourceScope: input.sourceScope,
      type: owner.idType,
      ownerName: owner.fullName.trim(),
      number: owner.idNumber?.trim() || null,
      issuedBy: owner.idIssuedBy?.trim() || null,
      issueDate: owner.idIssueDate ? new Date(`${owner.idIssueDate}T00:00:00.000Z`) : null,
      expiryDate: owner.idExpiryDate ? new Date(`${owner.idExpiryDate}T00:00:00.000Z`) : null,
      beneficialOwnerSubjectId: representativeId ? null : ownerId,
      representativeSubjectId: representativeId,
      pdfPageCounts: input.pdfPageCounts,
    });
  }

  for (const representative of input.representatives) {
    if (representative.linkedOwnerLocalId) continue;
    const representativeId = input.people.representativeDbIds.get(representative.localId)!;
    const person = { ownerId: null, representativeId };
    await saveIdentitySet(representative.localId, person, {
      documentIds: [representative.idFrontDocumentId!, representative.idBackDocumentId!],
      viewports: [representative.idFrontViewport, representative.idBackViewport],
      sourceScope: input.sourceScope,
      type: representative.idType,
      ownerName: representative.fullName.trim(),
      number: representative.idNumber?.trim() || null,
      issuedBy: representative.idIssuedBy?.trim() || null,
      issueDate: representative.idIssueDate
        ? new Date(`${representative.idIssueDate}T00:00:00.000Z`)
        : null,
      expiryDate: representative.idExpiryDate
        ? new Date(`${representative.idExpiryDate}T00:00:00.000Z`)
        : null,
      representativeSubjectId: representativeId,
      notePrefix: 'Vertretung',
      pdfPageCounts: input.pdfPageCounts,
    });
  }

  // Ausweise neu angelegter Personen verlieren ihre Bestätigung mit der gelöschten Zeile, der
  // des natürlichen Mandanten nicht.
  await invalidateClientIdentityDocumentsTx(tx, input.checkId, input.clientName);
  return { supersededIdentityCount };
}

async function organizeSubmittedDocumentsTx(
  tx: TxClient,
  input: {
    invite: OnboardingSubmissionInviteContext;
    owners: OnboardingSubmissionOwner[];
    representatives: GwgOnboardingRepresentativeInput[];
    extraDocuments: OnboardingExtraDocument[];
  },
): Promise<void> {
  const rootFolderId = await ensureGwgRootFolderTx(tx, {
    tenantId: input.invite.tenantId,
    clientId: input.invite.clientId,
    createdByStaff: input.invite.createdByStaff,
  });
  const folderByDocumentId = new Map<string, string>();
  const assignFolder = (documentId: string, folderId: string) => {
    const existing = folderByDocumentId.get(documentId);
    if (existing && existing !== folderId) {
      throw new OnboardingIdentitySetConflictError();
    }
    folderByDocumentId.set(documentId, folderId);
  };

  for (const owner of input.owners) {
    const folderId = await ensureGwgPersonFolderTx(tx, {
      tenantId: input.invite.tenantId,
      clientId: input.invite.clientId,
      rootFolderId,
      personName: owner.fullName,
      createdByStaff: input.invite.createdByStaff,
    });
    assignFolder(owner.idFrontDocumentId, folderId);
    assignFolder(owner.idBackDocumentId, folderId);
  }

  for (const representative of input.representatives) {
    if (representative.linkedOwnerLocalId) continue;
    const folderId = await ensureGwgPersonFolderTx(tx, {
      tenantId: input.invite.tenantId,
      clientId: input.invite.clientId,
      rootFolderId,
      personName: representative.fullName,
      createdByStaff: input.invite.createdByStaff,
    });
    assignFolder(representative.idFrontDocumentId!, folderId);
    assignFolder(representative.idBackDocumentId!, folderId);
  }

  for (const evidence of input.extraDocuments) {
    assignFolder(evidence.documentId, rootFolderId);
  }

  for (const [documentId, folderId] of folderByDocumentId) {
    const updated = await tx.document.updateMany({
      where: {
        id: documentId,
        tenantId: input.invite.tenantId,
        clientId: input.invite.clientId,
        classification: 'GWG_EVIDENCE',
        deletedAt: null,
      },
      data: { folderId },
    });
    if (updated.count !== 1) throw new OnboardingIdentitySetConflictError();
  }
}

async function persistSubmittedEntityEvidenceTx(
  tx: TxClient,
  input: {
    checkId: string;
    clientName: string;
    documents: OnboardingExtraDocument[];
    existingDocuments: readonly ExistingOnboardingDocument[];
  },
): Promise<void> {
  for (const evidence of input.documents) {
    const existingEvidence = input.existingDocuments.find(
      (entry) => entry.documentId === evidence.documentId,
    );
    const data = {
      gwgCheckId: input.checkId,
      type: evidence.type,
      ownerName: input.clientName,
      documentId: evidence.documentId,
    };
    if (existingEvidence) {
      await tx.gwgIdDocument.updateMany({
        where: {
          id: existingEvidence.id,
          gwgCheckId: input.checkId,
          documentId: evidence.documentId,
        },
        data,
      });
    } else {
      await tx.gwgIdDocument.create({
        data: {
          ...data,
          notes: 'Rechtsträger-/Zusatznachweis (durch Mandant hochgeladen)',
        },
      });
    }
  }
}

async function linkClaimedInviteToReviewTx(
  tx: TxClient,
  input: { inviteId: string; checkId: string },
): Promise<void> {
  await tx.gwgOnboardingInvite.update({
    where: { id: input.inviteId },
    data: { gwgCheckId: input.checkId },
  });
  // Der Zwischenstand ist mit der Einreichung in die Prüfung übergegangen.
  await tx.gwgOnboardingDraft.deleteMany({ where: { inviteId: input.inviteId } });
}

async function recordSubmissionAuditTx(
  tx: TxClient,
  input: {
    submission: OnboardingSubmissionTransactionInput;
    claim: Extract<ClaimCurrentGwgInviteResult, { ok: true }>;
    review: SubmissionReviewPhase;
    clientChange: OnboardingClientMasterChange;
    people: SubmittedPeoplePhase;
    /** Durch andere Dateien abgelöste Ausweiszeilen. */
    supersededIdentityCount: number;
  },
): Promise<void> {
  const { submission, claim, review, clientChange, people } = input;
  const { invite, owners, representatives, legalEntity } = submission;
  await evidenceService.record(tx, {
    tenantId: invite.tenantId,
    actorType: 'CLIENT_CONTACT',
    actorId: null,
    action: 'gwg.onboarding.submit',
    resourceType: 'gwg_onboarding_invite',
    resourceId: invite.id,
    before: clientChange.before,
    after: {
      ...clientChange.after,
      changedFields: clientChange.changedFields,
      ownerCount: owners.length,
      representativeCount: representatives.length,
      linkedRoleCount: submission.linkedOwnerLocalIds.length,
      reusedBoundDraft: Boolean(invite.gwgCheckId),
      replacedOwnerCount: people.replacedOwnerCount,
      replacedRepresentativeCount: people.replacedRepresentativeCount,
      supersededIdentityCount: input.supersededIdentityCount,
      pepCount: owners.filter((owner) => owner.isPep).length,
      noRegisterEntry: legalEntity?.noRegisterEntry ?? null,
      gwgCheckId: review.checkId,
      supersededInviteCount: claim.supersededInviteCount,
      invalidatedChecks: review.invalidatedChecks,
      clientDeactivated: review.clientDeactivated,
    },
    ip: submission.submittedIp,
    userAgent: submission.submittedUserAgent,
  });
  if (clientChange.changedFields.length > 0) {
    await evidenceService.record(tx, {
      tenantId: invite.tenantId,
      actorType: 'CLIENT_CONTACT',
      actorId: null,
      action: 'client.update.gwg_relevant',
      resourceType: 'client',
      resourceId: invite.clientId,
      before: clientChange.before,
      after: {
        ...clientChange.after,
        _changedFields: clientChange.changedFields,
        _via: 'gwg_onboarding',
      },
      ip: submission.submittedIp,
      userAgent: submission.submittedUserAgent,
    });
  }
}

async function notifySubmissionTx(
  tx: TxClient,
  input: {
    invite: OnboardingSubmissionInviteContext;
    clientName: string;
  },
): Promise<void> {
  try {
    await withSavepointTx(tx, async () => {
      const recipients = await resolveClientEventRecipientsTx(tx, {
        tenantId: input.invite.tenantId,
        clientId: input.invite.clientId,
        roles: BETREUENDE_ROLLEN,
      });
      await notifyMany(tx, recipients, {
        tenantId: input.invite.tenantId,
        kind: 'GWG_ONBOARDING_SUBMITTED',
        title: 'GwG-Onboarding eingereicht',
        body: `${input.clientName} hat GwG-Angaben und Unterlagen übermittelt.`,
        href: `/staff/clients/${input.invite.clientId}/gwg`,
        resourceType: 'gwg_onboarding_invite',
        resourceId: input.invite.id,
      });
    });
  } catch (error) {
    log.error(
      {
        component: 'gwg-onboarding-submit',
        inviteId: input.invite.id,
        tenantId: input.invite.tenantId,
        clientId: input.invite.clientId,
        name: (error as Error)?.name,
        err: (error as Error)?.message,
      },
      'GwG onboarding submit notification failed',
    );
  }
}

/** This final phase deliberately owns the last tenant-wide lock in the transaction. */
async function persistSubmissionConsentFinalizationTx(
  tx: TxClient,
  input: {
    invite: OnboardingSubmissionInviteContext;
    consent: OnboardingSubmissionConsentInput;
  },
): Promise<void> {
  await lockConsentCatalogTx(tx, input.invite.tenantId);
  const notice = await renderNoticeForTenantTx(tx, input.invite.tenantId);
  if (!notice.complete) throw new PrivacyConfigIncompleteError();

  const selections = await resolveConsentSelectionsTx(
    tx,
    input.invite.tenantId,
    input.consent.selections,
    {
      enforceRequired: true,
      expectedDisplay: {
        revision: input.consent.displayRevision,
        notice,
      },
    },
  );
  await lockClientConsentTx(tx, input.invite.clientId);
  const consentRow = await tx.clientConsent.create({
    data: {
      tenantId: input.invite.tenantId,
      clientId: input.invite.clientId,
      noticeVersion: notice.version,
      noticeSnapshot: notice.body,
      consents: selections as object,
      source: 'PORTAL',
      signedByName: input.consent.signedByName.trim(),
      isRevocation: false,
      note: 'Über GwG-Onboarding-Portal erteilt',
      createdBy: null,
    },
  });
  await evidenceService.record(tx, {
    tenantId: input.invite.tenantId,
    actorType: 'CLIENT_CONTACT',
    actorId: null,
    action: 'privacy.consent.grant',
    resourceType: 'client_consent',
    resourceId: consentRow.id,
    after: {
      clientId: input.invite.clientId,
      noticeVersion: notice.version,
      grantedCount: countGranted(selections),
      signedByName: input.consent.signedByName.trim(),
      source: 'PORTAL',
      displayRevision: input.consent.displayRevision,
    },
  });
}

/**
 * The transaction body stays as a readable phase script. Every helper receives
 * the same TxClient, so the original all-or-nothing boundary remains intact.
 */
export async function runOnboardingSubmissionTransactionTx(
  tx: TxClient,
  submission: OnboardingSubmissionTransactionInput,
): Promise<OnboardingSubmissionTransactionResult> {
  // Phase 1: one-time claim and supersession. Must precede every mutation.
  const claim = await claimCurrentGwgInviteSubmitTx(tx, {
    tenantId: submission.invite.tenantId,
    clientId: submission.invite.clientId,
    inviteId: submission.invite.id,
    tokenHash: submission.tokenHash,
    submittedIp: submission.submittedIp,
    submittedUa: submission.submittedUserAgent,
  });
  if (!claim.ok) return claim;
  // Unter der Sperre des Claims; der Fehler rollt ihn zurück. Einladung und
  // Zwischenstand bleiben damit erhalten.
  if ((await onboardingDraftRevisionTx(tx, submission.invite.id)) !== submission.draftRevision) {
    throw new OnboardingDraftConflictError();
  }

  // Phase 2: bind or create the review and revalidate the client snapshot.
  const review = await resolveSubmissionReviewTx(tx, submission.invite);
  const currentClient = await loadSubmissionClientTx(tx, submission.invite);
  await resetSubmissionReviewRiskTx(tx, review.checkId);

  // Phase 3: persist normalized client and legal-entity master data.
  const clientChange = await persistClientMasterPhaseTx(tx, {
    invite: submission.invite,
    checkId: review.checkId,
    currentClient,
    master: submission.master,
    legalEntity: submission.legalEntity,
  });

  // Phase 4: replace submitted people, then bind identity and entity evidence.
  const people = await replaceSubmittedPeopleTx(tx, {
    checkId: review.checkId,
    reuseBoundDraft: Boolean(submission.invite.gwgCheckId),
    client: {
      kind: currentClient.kind,
      name: clientChange.after.name,
      previousName: currentClient.name,
    },
    owners: submission.owners,
    representatives: submission.representatives,
  });
  await organizeSubmittedDocumentsTx(tx, {
    invite: submission.invite,
    owners: submission.owners,
    representatives: submission.representatives,
    extraDocuments: submission.extraDocuments,
  });
  const { supersededIdentityCount } = await persistSubmittedIdentitySetsTx(tx, {
    sourceScope: { tenantId: submission.invite.tenantId, clientId: submission.invite.clientId },
    checkId: review.checkId,
    clientName: clientChange.after.name,
    owners: submission.owners,
    representatives: submission.representatives,
    people,
    pdfPageCounts: submission.identityPdfPageCounts,
  });
  await persistSubmittedEntityEvidenceTx(tx, {
    checkId: review.checkId,
    clientName: clientChange.after.name,
    documents: submission.extraDocuments,
    existingDocuments: people.existingDocuments,
  });

  // Phase 5: finalize the invite relation and append immutable audit records.
  await linkClaimedInviteToReviewTx(tx, {
    inviteId: submission.invite.id,
    checkId: review.checkId,
  });
  await recordSubmissionAuditTx(tx, {
    submission,
    claim,
    review,
    clientChange,
    people,
    supersededIdentityCount,
  });

  // Phase 6: best-effort staff notification behind a savepoint, so that its
  // failure cannot abort the submission.
  await notifySubmissionTx(tx, {
    invite: submission.invite,
    clientName: clientChange.after.name,
  });

  // Phase 7: final display-CAS and immutable consent snapshot. Keep this last.
  await persistSubmissionConsentFinalizationTx(tx, {
    invite: submission.invite,
    consent: submission.consent,
  });
  return { ok: true };
}
