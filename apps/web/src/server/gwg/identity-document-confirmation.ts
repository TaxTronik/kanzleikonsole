// =============================================================================
// GwG-Ausweissatz korrigieren bzw. ausdrücklich bestätigen (Review-Befund
// K-03, vormals Callback von updateIdDocumentsAction in
// app/staff/(protected)/clients/[id]/gwg/id-document-actions.ts).
//
// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001. Die Person kommt niemals aus
// Freitext, sondern wird gegen den aktuellen GwG-Snapshot aufgelöst; bestätigt
// wird nur der exakt gespeicherte Satz. Reihenfolge der Prüfungen, Sperren,
// Schreibzugriffe und Audit-Ereignisse entspricht unverändert der früheren
// Action.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { berlinCalendarDate } from '@taxtronik/tax';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { identityViewports } from '@/lib/gwg/identity-viewport';
import { ActionError } from '@/server/actions/action-error';
import { evidenceService } from '@/server/container';
import { organizeGwgDocumentsTx } from '@/server/gwg-onboarding/document-folders';
import { withEditableGwgCheckTx, type GwgStaffActor } from './editable-check';
import { lockCleanGwgEvidenceDocumentsTx } from './evidence-documents';
import {
  assertIdentityDatesForSubject,
  identitySubjectSourceOf,
  identityValidationFailure,
  isPersonalIdType,
  subjectNoLongerPartOfCheck,
} from './identity-document-validation';
import { validateIdentityViewportsTx, type IdentityPdfPageCounts } from './identity-source';
import {
  cleanName,
  identityAssignmentForSubject,
  resolveIdentitySubject,
  subjectKeyForAssignment,
  type IdentitySubjectOption,
  type PersistedIdentityAssignment,
} from './identity-subject';
import { gwgIdentityDocumentSetRevision, type IdentityDocumentRevisionSource } from './revisions';
import type { ShownClientKind } from './shown-client-kind';

export interface IdentityDocumentSetUpdateInput extends ShownClientKind {
  intent: 'save' | 'confirm';
  checkId: string;
  clientId: string;
  documentSetId: string;
  type: 'PERSONALAUSWEIS' | 'REISEPASS';
  subjectKey: string;
  number: string;
  issuedBy: string;
  issueDate: string;
  expiryDate: string;
  expectedRevision: string;
  /** Beim Bestätigen: angezeigter Stand der Person (`identityPersonState`). */
  expectedPersonState?: string;
}

export interface SavedIdentityDocumentSet {
  type: 'PERSONALAUSWEIS' | 'REISEPASS';
  subjectKey: string;
  /** Gespeicherte Zuordnung; bei einer Doppelrolle kann sie die Owner-ID nennen. */
  assignedKey: string | null;
  ownerName: string;
  number: string;
  issuedBy: string;
  issueDate: string;
  expiryDate: string;
}

export type IdentityDocumentSetUpdateResult = {
  verified: boolean;
  /** Es gab nichts zu speichern; eine vorhandene Bestätigung gilt weiter. */
  unchanged?: boolean;
  reviewReset: boolean;
  saved: SavedIdentityDocumentSet;
  revision: string;
};

function isDateOnOrAfterToday(value: string, now: Date = new Date()): boolean {
  const date = new Date(`${value}T00:00:00.000Z`);
  return date.getTime() >= berlinCalendarDate(now).getTime();
}

const IDENTITY_PERSON_SELECT = {
  birthDate: true,
  birthPlace: true,
  residence: true,
  nationality: true,
} as const;

const IDENTITY_SET_SELECT = {
  id: true,
  gwgCheckId: true,
  documentId: true,
  type: true,
  ownerName: true,
  number: true,
  issuedBy: true,
  issueDate: true,
  expiryDate: true,
  verifiedAt: true,
  viewports: true,
  documentSetId: true,
  naturalClientSubjectId: true,
  beneficialOwnerSubjectId: true,
  representativeSubjectId: true,
  identityAssignmentConfirmedAt: true,
  identityAssignmentConfirmedBy: true,
  document: {
    select: {
      id: true,
      tenantId: true,
      clientId: true,
      classification: true,
      deletedAt: true,
      gwgDestructionRequestedAt: true,
      gwgDestroyedAt: true,
    },
  },
} as const;

interface StoredIdentitySetDocument {
  id: string;
  type: string;
  number: string | null;
  issuedBy: string | null;
  issueDate: Date | null;
  expiryDate: Date | null;
  viewports: unknown;
  document: {
    id: string;
    tenantId: string;
    clientId: string | null;
    classification: string;
    deletedAt: Date | null;
    gwgDestructionRequestedAt: Date | null;
    gwgDestroyedAt: Date | null;
  } | null;
}

type IdentitySetDocument = StoredIdentitySetDocument & IdentityDocumentRevisionSource;

function isUnavailableEvidence(
  entry: StoredIdentitySetDocument,
  scope: { tenantId: string; clientId: string },
): boolean {
  return (
    !entry.document ||
    entry.document.id === null ||
    entry.document.tenantId !== scope.tenantId ||
    entry.document.clientId !== scope.clientId ||
    entry.document.classification !== 'GWG_EVIDENCE' ||
    entry.document.deletedAt !== null ||
    entry.document.gwgDestructionRequestedAt !== null ||
    entry.document.gwgDestroyedAt !== null
  );
}

/** Satz vollständig, unverändert (CAS) und jede Datei noch als GwG-Nachweis verfügbar. */
function assertIdentitySetUpdatable(
  documents: IdentitySetDocument[],
  data: IdentityDocumentSetUpdateInput,
  tenantId: string,
): void {
  if (documents.length === 0) {
    throw new ActionError(
      'Der Ausweissatz ist in dieser GwG-Prüfung nicht mehr aktiv. Es wurde nichts gespeichert; der aktuelle Stand wird nachgeladen.',
      'CONFLICT',
    );
  }
  if (documents.some((document) => !isPersonalIdType(document.type))) {
    throw new ActionError('Der Nachweis ist kein Personalausweis oder Reisepass.');
  }
  if (gwgIdentityDocumentSetRevision(documents) !== data.expectedRevision) {
    throw new ActionError(
      'Der Ausweissatz wurde zwischenzeitlich geändert. Es wurde nichts gespeichert; der aktuelle Stand wird nachgeladen.',
      'CONFLICT',
    );
  }
  if (
    documents.some((entry) => isUnavailableEvidence(entry, { tenantId, clientId: data.clientId }))
  ) {
    throw new ActionError(
      'Mindestens eine Datei dieses Ausweissatzes ist nicht mehr als GwG-Nachweis verfügbar.',
    );
  }
  if (data.intent === 'confirm' && !isDateOnOrAfterToday(data.expiryDate)) {
    throw new ActionError(
      'Der Ausweis ist abgelaufen. Bitte ein gültiges Ablaufdatum oder einen neuen Ausweis erfassen.',
    );
  }
}

/**
 * GWG-REPRESENTATIVE-AUTHORITY-001: Wird eine wirtschaftlich berechtigte Person auch
 * Vertretung, bleibt ihr Ausweis auf der Owner-ID gespeichert. Über die ausdrückliche
 * Verknüpfung ist das dieselbe Person, wie im Freigabegate.
 */
function isAssignedTo(entry: IdentitySetDocument, subject: IdentitySubjectOption): boolean {
  const storedKey = subjectKeyForAssignment(entry);
  return (
    storedKey === subject.key ||
    (subject.linkedBeneficialOwnerId !== undefined &&
      storedKey === `owner:${subject.linkedBeneficialOwnerId}`)
  );
}

/** Ältere Neuerfassungen haben Leerzeichen am Rand mitgespeichert; sie sind keine Änderung. */
function sameText(stored: string | null, submitted: string): boolean {
  return stored !== null && stored.trim() === submitted;
}

/** Übermittelt ist genau der gespeicherte Satz, für dieselbe Person. */
function isSavedIdentitySet(
  documents: IdentitySetDocument[],
  data: IdentityDocumentSetUpdateInput,
  subject: IdentitySubjectOption,
): boolean {
  return documents.every(
    (entry) =>
      entry.type === data.type &&
      sameText(entry.number, data.number) &&
      sameText(entry.issuedBy, data.issuedBy) &&
      entry.issueDate?.toISOString().slice(0, 10) === data.issueDate &&
      entry.expiryDate?.toISOString().slice(0, 10) === data.expiryDate &&
      isAssignedTo(entry, subject),
  );
}

/**
 * Bestätigt wird nur der gespeicherte Stand: abweichende Eingaben erst speichern. Dazu
 * gehört die Person, mit der die Kanzlei den Ausweis verglichen hat. Eine fremde Änderung
 * ihrer Angaben steht nicht in der Revision eines noch unbestätigten Satzes.
 */
function assertConfirmingSavedValues(
  documents: IdentitySetDocument[],
  data: IdentityDocumentSetUpdateInput,
  subject: IdentitySubjectOption,
): void {
  if (data.expectedPersonState !== subject.personState) {
    throw new ActionError(
      'Die Angaben der zugeordneten Person wurden zwischenzeitlich geändert. Es wurde nichts bestätigt; der aktuelle Stand wird nachgeladen. Bitte den Ausweis mit den aktuellen Angaben vergleichen und erneut bestätigen.',
      'CONFLICT',
    );
  }
  if (!isSavedIdentitySet(documents, data, subject)) {
    throw new ActionError(
      'Bitte geänderte Angaben zuerst speichern und anschließend den gespeicherten Ausweis prüfen.',
    );
  }
}

/**
 * Bezeichnet die gespeicherte Zuordnung schon die gewählte Person, bleibt sie stehen: Der
 * Ausweis einer Doppelrolle auf der Owner-ID überdauert so das Ende der Vertretung.
 */
function identityAssignmentFor(
  documents: IdentitySetDocument[],
  subject: IdentitySubjectOption,
): PersistedIdentityAssignment {
  const stored = documents[0];
  const storedKey = stored ? subjectKeyForAssignment(stored) : null;
  if (
    !stored ||
    !isAssignedTo(stored, subject) ||
    documents.some((entry) => subjectKeyForAssignment(entry) !== storedKey)
  ) {
    return identityAssignmentForSubject(subject);
  }
  return {
    naturalClientSubjectId: stored.naturalClientSubjectId,
    beneficialOwnerSubjectId: stored.beneficialOwnerSubjectId,
    representativeSubjectId: stored.representativeSubjectId,
  };
}

/** Gespeicherte Ausschnitte müssen weiterhin exakt zur Quelle passen. */
async function revalidateSavedIdentityViewsTx(
  tx: TxClient,
  documents: StoredIdentitySetDocument[],
  scope: { tenantId: string; clientId: string },
  pageCounts: IdentityPdfPageCounts,
): Promise<void> {
  for (const entry of documents) {
    try {
      await validateIdentityViewportsTx(
        tx,
        {
          tenantId: scope.tenantId,
          clientId: scope.clientId,
          documentId: entry.document!.id,
          views: identityViewports(entry.viewports),
        },
        pageCounts,
      );
    } catch (error) {
      throw identityValidationFailure(
        error,
        { tenantId: scope.tenantId, clientId: scope.clientId, documentId: entry.document!.id },
        'Die gespeicherte Ausweisansicht passt nicht mehr zur Quelle. Bitte den Nachweis neu erfassen.',
      );
    }
  }
}

function savedIdentityDocumentSet(
  data: IdentityDocumentSetUpdateInput,
  ownerName: string,
  assignment: PersistedIdentityAssignment,
): SavedIdentityDocumentSet {
  return {
    type: data.type,
    subjectKey: data.subjectKey,
    assignedKey: subjectKeyForAssignment(assignment),
    ownerName,
    number: data.number,
    issuedBy: data.issuedBy,
    issueDate: data.issueDate,
    expiryDate: data.expiryDate,
  };
}

/**
 * Bestätigt oder korrigiert einen zusammengehörigen Ausweissatz (z. B.
 * Vorder- und Rückseite) in einem atomaren Schritt. Die Person kommt niemals
 * aus Freitext, sondern wird gegen den aktuellen GwG-Snapshot aufgelöst.
 */
export async function updateIdentityDocumentSetTx(
  tx: TxClient,
  data: IdentityDocumentSetUpdateInput,
  actor: GwgStaffActor,
  pageCounts: IdentityPdfPageCounts,
): Promise<IdentityDocumentSetUpdateResult> {
  const { tenantId, staffId } = actor;
  return withEditableGwgCheckTx(
    tx,
    actor,
    {
      clientId: data.clientId,
      checkId: data.checkId,
      shownClientKind: data.shownClientKind,
      select: {
        status: true,
        client: { select: { id: true, name: true, kind: true } },
        representatives: {
          select: {
            id: true,
            fullName: true,
            position: true,
            linkedBeneficialOwnerId: true,
            ...IDENTITY_PERSON_SELECT,
          },
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
        },
        beneficialOwners: {
          select: { id: true, fullName: true, ...IDENTITY_PERSON_SELECT },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
        idDocuments: {
          where: { documentSetId: data.documentSetId, supersededAt: null },
          select: IDENTITY_SET_SELECT,
        },
      },
    },
    async (check, mutation): Promise<IdentityDocumentSetUpdateResult> => {
      assertIdentitySetUpdatable(check.idDocuments, data, tenantId);

      const subjectSource = identitySubjectSourceOf(check);
      const subject = resolveIdentitySubject(subjectSource, data.subjectKey);
      if (!subject) throw subjectNoLongerPartOfCheck();
      assertIdentityDatesForSubject(subjectSource, subject, data.issueDate, data.expiryDate);

      const assignment = identityAssignmentFor(check.idDocuments, subject);

      // Speichern ohne Änderung entwertet weder Bestätigung noch Einreichung.
      if (
        data.intent === 'save' &&
        isSavedIdentitySet(check.idDocuments, data, subject) &&
        check.idDocuments.every((entry) => cleanName(entry.ownerName) === subject.name)
      ) {
        await mutation.confirmUnchanged();
        return {
          verified: false,
          unchanged: true,
          reviewReset: false,
          saved: savedIdentityDocumentSet(data, subject.name, assignment),
          revision: data.expectedRevision,
        };
      }

      await mutation.claim();
      if (
        !(await lockCleanGwgEvidenceDocumentsTx(tx, {
          tenantId,
          clientId: data.clientId,
          documentIds: check.idDocuments.map((entry) => entry.document!.id),
        }))
      ) {
        throw new ActionError(
          'Mindestens eine Datei dieses Ausweissatzes besitzt keine vollständig geprüfte, saubere neueste Dateiversion.',
        );
      }
      if (data.intent === 'confirm') {
        assertConfirmingSavedValues(check.idDocuments, data, subject);
        await revalidateSavedIdentityViewsTx(
          tx,
          check.idDocuments,
          { tenantId, clientId: data.clientId },
          pageCounts,
        );
      }
      const verifiedAt = data.intent === 'confirm' ? new Date() : null;
      const update = await tx.gwgIdDocument.updateMany({
        where: {
          documentSetId: data.documentSetId,
          gwgCheckId: data.checkId,
          supersededAt: null,
        },
        data: {
          type: data.type,
          ownerName: subject.name,
          number: data.number,
          issuedBy: data.issuedBy,
          issueDate: new Date(data.issueDate),
          expiryDate: new Date(data.expiryDate),
          ...assignment,
          identityAssignmentConfirmedAt: verifiedAt,
          identityAssignmentConfirmedBy: verifiedAt ? staffId : null,
          verifiedAt,
        },
      });
      if (update.count !== check.idDocuments.length) {
        throw new ActionError(
          'Der Ausweissatz wurde parallel geändert. Bitte Seite neu laden und erneut prüfen.',
          'CONFLICT',
        );
      }
      await organizeGwgDocumentsTx(tx, {
        tenantId,
        clientId: data.clientId,
        createdByStaff: staffId,
        documents: check.idDocuments.map((document) => ({
          documentId: document.document!.id,
          personName: subject.name,
        })),
      });
      if (verifiedAt)
        await resolveNotificationsTx(tx, {
          tenantId,
          resources: check.idDocuments.map((document) => ({
            resourceType: 'gwg_id_document',
            resourceId: document.id,
          })),
        });
      await evidenceService.record(tx, {
        tenantId,
        actorType: 'STAFF',
        actorId: staffId,
        action: 'gwg.id_document.update',
        resourceType: 'gwg_id_document_set',
        resourceId: data.documentSetId,
        before: { documents: check.idDocuments },
        after: {
          documentSetId: data.documentSetId,
          documentIds: check.idDocuments.map((document) => document.id),
          type: data.type,
          ownerName: subject.name,
          subjectKey: data.subjectKey,
          number: data.number,
          issuedBy: data.issuedBy,
          issueDate: data.issueDate,
          expiryDate: data.expiryDate,
          verifiedAt: verifiedAt?.toISOString() ?? null,
          intent: data.intent,
        },
      });
      return {
        verified: verifiedAt !== null,
        reviewReset: check.status === 'IN_REVIEW',
        saved: savedIdentityDocumentSet(data, subject.name, assignment),
        revision: gwgIdentityDocumentSetRevision(
          check.idDocuments.map((document) => ({
            ...document,
            type: data.type,
            ownerName: subject.name,
            number: data.number,
            issuedBy: data.issuedBy,
            issueDate: data.issueDate,
            expiryDate: data.expiryDate,
            ...assignment,
            identityAssignmentConfirmedAt: verifiedAt,
            identityAssignmentConfirmedBy: verifiedAt ? staffId : null,
            verifiedAt,
          })),
        ),
      };
    },
  );
}
