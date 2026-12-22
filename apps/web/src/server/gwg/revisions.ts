import { snapshotDate, snapshotDecimal, snapshotInstant, snapshotJson } from './snapshot-normalize';

export function gwgRiskRevision(source: {
  riskAnswers: unknown;
  riskScore: number | null;
  riskLevel: string | null;
}): string {
  return snapshotJson({
    riskAnswers: source.riskAnswers ?? {},
    riskScore: source.riskScore,
    riskLevel: source.riskLevel,
  });
}

export function gwgLegalEntityRevision(source: {
  legalForm: string | null;
  registerNumber: string | null;
  registerAuthority: string | null;
  noRegisterEntry: boolean;
  representativeNames: string[];
  representatives?: Array<{
    id: string;
    fullName: string;
    position: number;
    linkedBeneficialOwnerId?: string | null;
  }>;
  ownershipStructureNotes: string | null;
}): string {
  return snapshotJson({
    legalForm: source.legalForm,
    registerNumber: source.registerNumber,
    registerAuthority: source.registerAuthority,
    noRegisterEntry: source.noRegisterEntry,
    representativeNames: source.representativeNames,
    representatives: source.representatives
      ? [...source.representatives]
          .sort((left, right) => left.position - right.position || left.id.localeCompare(right.id))
          .map((representative) => ({
            id: representative.id,
            fullName: representative.fullName,
            position: representative.position,
            linkedBeneficialOwnerId: representative.linkedBeneficialOwnerId ?? null,
          }))
      : null,
    ownershipStructureNotes: source.ownershipStructureNotes,
  });
}

export function gwgBeneficialOwnerRevision(source: {
  id: string;
  fullName: string;
  birthDate: Date | string | null;
  birthPlace: string | null;
  residence: string | null;
  nationality: string | null;
  ownershipPct: unknown;
  isPep: boolean;
}): string {
  return snapshotJson({
    id: source.id,
    fullName: source.fullName,
    birthDate: snapshotDate(source.birthDate),
    birthPlace: source.birthPlace,
    residence: source.residence,
    nationality: source.nationality,
    ownershipPct: snapshotDecimal(source.ownershipPct),
    isPep: source.isPep,
  });
}

export function gwgPersonGeneralRevision(source: {
  fullName: string;
  birthDate: Date | string | null;
  birthPlace: string | null;
  residence: string | null;
  nationality: string | null;
  isPep: boolean | null;
}): string {
  return snapshotJson({
    fullName: source.fullName,
    birthDate: snapshotDate(source.birthDate),
    birthPlace: source.birthPlace,
    residence: source.residence,
    nationality: source.nationality,
    isPep: source.isPep,
  });
}

export interface IdentityDocumentRevisionSource {
  viewports?: unknown;
  id: string;
  gwgCheckId?: string;
  documentSetId: string;
  documentId?: string | null;
  type: string;
  ownerName: string;
  number: string | null;
  issuedBy: string | null;
  issueDate: Date | string | null;
  expiryDate: Date | string | null;
  verifiedAt: Date | string | null;
  naturalClientSubjectId: string | null;
  beneficialOwnerSubjectId: string | null;
  representativeSubjectId: string | null;
  identityAssignmentConfirmedAt: Date | string | null;
  identityAssignmentConfirmedBy: string | null;
}

export function gwgIdentityDocumentSetRevision(
  documents: IdentityDocumentRevisionSource[],
): string {
  return snapshotJson(
    [...documents]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((document) => ({
        id: document.id,
        gwgCheckId: document.gwgCheckId ?? null,
        documentSetId: document.documentSetId,
        documentId: document.documentId ?? null,
        viewports: document.viewports ?? null,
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
      })),
  );
}
