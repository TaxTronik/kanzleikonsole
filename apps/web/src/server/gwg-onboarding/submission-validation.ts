import type { ClientKind } from '@prisma/client';
import { distinctIdentityViews } from '@/lib/gwg/identity-viewport';

import {
  legalEntityEvidenceError,
  type GwgOnboardingLegalEntityDeclaration,
} from './legal-entity-submission';
import type { GwgOnboardingOwnerInput } from './owner-submission';
import {
  onboardingRepresentativeRoleError,
  type GwgOnboardingRepresentativeInput,
} from './representative-submission';

export interface OnboardingSubmissionOwner extends GwgOnboardingOwnerInput {
  localId: string;
}

export interface OnboardingExtraDocument {
  documentId: string;
  type:
    | 'HANDELSREGISTERAUSZUG'
    | 'GESELLSCHAFTSVERTRAG'
    | 'TRANSPARENZREGISTER_AUSZUG'
    | 'VOLLMACHT'
    | 'SONSTIGES';
}

export type OnboardingSubmissionValidation = { ok: false; error: string } | { ok: true };

/**
 * Pure preflight for every cross-reference submitted by the public wizard.
 * Verbindlich prüft `app.gwg_guest_check_references` dieselben Bezüge beim Einreichen.
 */
export function validateOnboardingSubmission(input: {
  clientKind: ClientKind;
  /** Geprüfte Uploads dieser Einladung und Nachweise ihres gebundenen Entwurfs. */
  allowedDocumentIds: readonly string[];
  /** Uploads, deren Virenprüfung noch läuft. */
  pendingDocumentIds: readonly string[];
  owners: OnboardingSubmissionOwner[];
  representatives: GwgOnboardingRepresentativeInput[];
  extraDocuments: OnboardingExtraDocument[];
  legalEntity: GwgOnboardingLegalEntityDeclaration;
}): OnboardingSubmissionValidation {
  const ownerLocalIds = new Set(input.owners.map((owner) => owner.localId));
  if (ownerLocalIds.size !== input.owners.length) {
    return { ok: false, error: 'Wirtschaftlich Berechtigte enthalten doppelte Personen-IDs.' };
  }

  const representativeError = onboardingRepresentativeRoleError(
    input.clientKind,
    ownerLocalIds,
    input.representatives,
  );
  if (representativeError) return { ok: false, error: representativeError };

  const allowedDocumentIds = new Set(input.allowedDocumentIds);
  const people = [
    ...input.owners,
    ...input.representatives.filter((person) => !person.linkedOwnerLocalId),
  ];
  if (people.some((person) => !person.idFrontViewport || !person.idBackViewport)) {
    return {
      ok: false,
      error:
        'Jede Ausweisseite benötigt eine gebundene Quellversion. Bitte die Datei neu auswählen.',
    };
  }
  if (
    people.some(
      (person) =>
        person.idFrontDocumentId === person.idBackDocumentId &&
        !distinctIdentityViews(person.idFrontViewport, person.idBackViewport),
    )
  ) {
    return {
      ok: false,
      error: 'Vorder- und Rückseite benötigen unterschiedliche Seiten oder Ausschnitte.',
    };
  }
  const referencedDocumentIds = [
    ...input.owners.flatMap((owner) => [
      ...new Set([owner.idFrontDocumentId, owner.idBackDocumentId]),
    ]),
    ...input.representatives.flatMap((representative) =>
      representative.linkedOwnerLocalId
        ? []
        : [...new Set([representative.idFrontDocumentId, representative.idBackDocumentId])].filter(
            (id): id is string => id !== null,
          ),
    ),
    ...input.extraDocuments.map((document) => document.documentId),
  ];
  if (referencedDocumentIds.some((id) => input.pendingDocumentIds.includes(id))) {
    return {
      ok: false,
      error:
        'Die Virenprüfung Ihrer Dateien läuft noch. Bitte senden Sie die Angaben in einer Minute erneut ab.',
    };
  }
  if (referencedDocumentIds.some((id) => !allowedDocumentIds.has(id))) {
    return {
      ok: false,
      error:
        'Eine Datei steht nicht zur Verfügung: Sie gehört nicht zu diesem Onboarding-Link oder hat die Virenprüfung nicht bestanden. Bitte laden Sie sie neu hoch.',
    };
  }
  if (new Set(referencedDocumentIds).size !== referencedDocumentIds.length) {
    return { ok: false, error: 'Ein Dokument darf nur einmal zugeordnet werden.' };
  }

  const entityEvidenceError = legalEntityEvidenceError(
    input.clientKind,
    input.legalEntity,
    new Set(input.extraDocuments.map((document) => document.type)),
  );
  if (entityEvidenceError) return { ok: false, error: entityEvidenceError };

  return { ok: true };
}
