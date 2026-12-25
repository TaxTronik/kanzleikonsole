// =============================================================================
// Rechtsträger-Angaben einer GwG-Prüfung: Rechtsform, Register, gesetzliche
// Vertretung und Eigentümerstruktur (Review-Befund K-03, vormals Callback in
// app/staff/(protected)/clients/[id]/gwg/actions.ts).
//
// Fachkatalog: GWG-REPRESENTATIVE-AUTHORITY-001, GWG-BENEFICIAL-OWNERS-001,
// GWG-IDENTIFICATION-EVIDENCE-001. Reihenfolge der Prüfungen, Schreibzugriffe
// und Audit-Ereignisse entspricht unverändert der früheren Action.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { normalizeNewlines } from '@/lib/newlines';
import { ActionError } from '@/server/actions/action-error';
import { evidenceService } from '@/server/container';
import type { EditableGwgStatus } from './check-mutation';
import { withEditableGwgCheckTx, type GwgStaffActor } from './editable-check';
import { cleanName, personIdentityChanged, type IdentityPersonDetails } from './identity-subject';
import { storedSpelling } from './person-name';
import {
  activeIdentitySetRevisionsTx,
  invalidatedIdentitySetsTx,
  invalidatePersonIdentityDocumentsTx,
  type InvalidatedIdentitySet,
} from './invalidated-identity-sets';
import { assertLegalEntityClientKind, personRolesChanged } from './persons';
import { gwgRepresentativeNames, syncGwgRepresentativesTx } from './representatives';
import { gwgLegalEntityRevision } from './revisions';
import type { ShownClientKind } from './shown-client-kind';

export interface LegalEntityDetailsInput extends ShownClientKind {
  checkId: string;
  clientId: string;
  legalForm: string;
  registerNumber?: string;
  registerAuthority?: string;
  noRegisterEntry: boolean;
  representatives: Array<{
    id?: string | null;
    fullName: string;
    isNew?: boolean;
    linkedBeneficialOwnerId?: string | null;
  }>;
  ownershipStructureNotes: string;
  expectedRevision: string;
}

export interface SavedLegalEntityRepresentative {
  id: string;
  fullName: string;
  position: number;
  linkedBeneficialOwnerId: string | null;
}

export interface LegalEntityDetails {
  legalForm: string;
  registerNumber: string | null;
  registerAuthority: string | null;
  noRegisterEntry: boolean;
  representativeNames: string[];
  ownershipStructureNotes: string;
}

export type LegalEntityDetailsResult = {
  reviewReset: boolean;
  /** Die gespeicherte Risikobewertung wurde zurückgenommen. */
  riskInvalidated: boolean;
  representativesChanged: boolean;
  representatives: SavedLegalEntityRepresentative[];
  details: LegalEntityDetails;
  invalidatedIdentitySets?: InvalidatedIdentitySet[];
  revision: string;
};

interface LinkedOwnerGeneralData {
  id: string;
  fullName: string;
  birthDate: Date | null;
  birthPlace: string | null;
  residence: string | null;
  nationality: string | null;
  isPep: boolean;
}

interface StoredRepresentative extends IdentityPersonDetails {
  id: string;
  fullName: string;
  position: number;
  linkedBeneficialOwnerId: string | null;
}

interface SubmittedRepresentative extends SavedLegalEntityRepresentative {
  isNew: boolean;
}

interface StoredLegalEntity {
  status: EditableGwgStatus;
  legalForm: string | null;
  registerNumber: string | null;
  registerAuthority: string | null;
  noRegisterEntry: boolean;
  representativeNames: string[];
  representatives: StoredRepresentative[];
  ownershipStructureNotes: string | null;
}

/**
 * Gleicht die Angaben jeder Doppelrolle an und liefert die Anzahl der bestätigten Ausweise,
 * die dadurch ihre Bestätigung verlieren: Auch eine unverändert mitgesendete Vertretung kann
 * ältere, abweichende Angaben tragen.
 */
async function synchronizeLinkedRepresentativeGeneralDataTx(
  tx: TxClient,
  input: {
    checkId: string;
    storedRepresentatives: StoredRepresentative[];
    representatives: Array<{
      id: string;
      fullName: string;
      linkedBeneficialOwnerId: string | null;
    }>;
    ownersById: Map<string, LinkedOwnerGeneralData>;
  },
): Promise<number> {
  const linked = input.representatives.flatMap((representative) => {
    if (!representative.linkedBeneficialOwnerId) return [];
    const linkedOwner = input.ownersById.get(representative.linkedBeneficialOwnerId);
    if (!linkedOwner) throw personRolesChanged();
    return [{ representative, linkedOwner }];
  });
  const storedById = new Map(input.storedRepresentatives.map((stored) => [stored.id, stored]));
  const invalidated = await invalidatePersonIdentityDocumentsTx(tx, input.checkId, {
    representativeIds: linked.flatMap(({ representative, linkedOwner }) => {
      const stored = storedById.get(representative.id);
      return stored && personIdentityChanged(stored, linkedOwner) ? [representative.id] : [];
    }),
  });
  for (const { representative, linkedOwner } of linked) {
    const synchronized = await tx.gwgRepresentative.updateMany({
      where: {
        id: representative.id,
        gwgCheckId: input.checkId,
        linkedBeneficialOwnerId: linkedOwner.id,
      },
      data: {
        fullName: representative.fullName,
        birthDate: linkedOwner.birthDate,
        birthPlace: linkedOwner.birthPlace,
        residence: linkedOwner.residence,
        nationality: linkedOwner.nationality,
        isPep: linkedOwner.isPep,
      },
    });
    if (synchronized.count !== 1) {
      throw new ActionError(
        'Die Doppelrolle konnte nicht vollständig synchronisiert werden. Bitte erneut versuchen.',
      );
    }
  }
  return invalidated;
}

/** Der Rollenbereich sendet gespeicherte Namen mit; ihre Schreibweise allein ist keine Änderung. */
function representativeName(submitted: string, existing: StoredRepresentative | undefined): string {
  const name = cleanName(submitted);
  return existing ? storedSpelling(existing.fullName, name) : name;
}

/**
 * Löst die übermittelte Vertreterliste gegen den gespeicherten Snapshot auf:
 * stabile IDs (auch für Alt-Einträge ohne ID per Position), neue Personen und
 * die Doppelrolle mit einer wirtschaftlich berechtigten Person.
 */
function submittedRepresentatives(
  data: LegalEntityDetailsInput,
  stored: StoredRepresentative[],
  ownersById: Map<string, LinkedOwnerGeneralData>,
): SubmittedRepresentative[] {
  const currentById = new Map(stored.map((representative) => [representative.id, representative]));
  return data.representatives.map((representative, position) => {
    const legacyMatch = representative.id ? null : (stored[position] ?? null);
    const id = representative.id ?? legacyMatch?.id ?? randomUUID();
    const existing = currentById.get(id);
    if (representative.isNew && existing) {
      throw personRolesChanged();
    }
    if (!representative.isNew && representative.id && !existing) throw personRolesChanged();
    const linkedBeneficialOwnerId = representative.linkedBeneficialOwnerId ?? null;
    const linkedOwner = linkedBeneficialOwnerId ? ownersById.get(linkedBeneficialOwnerId) : null;
    if (linkedBeneficialOwnerId && !linkedOwner) throw personRolesChanged();
    return {
      id,
      fullName: representativeName(linkedOwner?.fullName ?? representative.fullName, existing),
      position,
      isNew: !existing,
      linkedBeneficialOwnerId,
    };
  });
}

function legalEntityDetails(
  data: LegalEntityDetailsInput,
  submitted: SubmittedRepresentative[],
): LegalEntityDetails {
  return {
    legalForm: data.legalForm,
    registerNumber: data.noRegisterEntry ? null : data.registerNumber || null,
    registerAuthority: data.noRegisterEntry ? null : data.registerAuthority || null,
    noRegisterEntry: data.noRegisterEntry,
    representativeNames: gwgRepresentativeNames(submitted),
    ownershipStructureNotes: data.ownershipStructureNotes,
  };
}

function representativesChangedFrom(
  stored: StoredRepresentative[],
  submitted: SubmittedRepresentative[],
): boolean {
  return (
    stored.length !== submitted.length ||
    stored.some(
      (representative, index) =>
        representative.id !== submitted[index]?.id ||
        representative.position !== index ||
        representative.fullName !== submitted[index]?.fullName ||
        (representative.linkedBeneficialOwnerId ?? null) !==
          submitted[index]?.linkedBeneficialOwnerId,
    )
  );
}

function legalDetailsChangedFrom(check: StoredLegalEntity, after: LegalEntityDetails): boolean {
  return (
    check.legalForm !== after.legalForm ||
    check.registerNumber !== after.registerNumber ||
    check.registerAuthority !== after.registerAuthority ||
    check.noRegisterEntry !== after.noRegisterEntry ||
    // Ältere Texte sind mit CRLF gespeichert, Eingaben kommen mit LF an.
    normalizeNewlines(check.ownershipStructureNotes ?? '') !== after.ownershipStructureNotes ||
    // Eine abweichende Namensliste wird so beim nächsten Speichern abgeglichen.
    check.representativeNames.length !== after.representativeNames.length ||
    check.representativeNames.some((name, index) => name !== after.representativeNames[index])
  );
}

function savedRepresentativesOf(
  submitted: SubmittedRepresentative[],
): SavedLegalEntityRepresentative[] {
  return submitted.map(({ id, fullName, position, linkedBeneficialOwnerId }) => ({
    id,
    fullName,
    position,
    linkedBeneficialOwnerId,
  }));
}

/**
 * Speichert eine inhaltliche Änderung: Review-Reset, Risiko-Rücknahme und
 * Fachwerte atomar in einem CAS-Update, danach Vertretersynchronisation.
 */
async function writeLegalEntityChangesTx(
  tx: TxClient,
  data: LegalEntityDetailsInput,
  check: StoredLegalEntity,
  change: {
    after: LegalEntityDetails;
    submitted: SubmittedRepresentative[];
    representativesChanged: boolean;
    ownersById: Map<string, LinkedOwnerGeneralData>;
  },
): Promise<{
  invalidatedIdentityDocuments: number;
  invalidatedIdentitySets: InvalidatedIdentitySet[];
}> {
  // Wie bei der Risikobewertung: Review-Reset + Fachwerte atomar in einem
  // CAS-Update statt in zwei seriellen Statements speichern.
  const updated = await tx.gwgCheck.updateMany({
    where: { id: data.checkId, clientId: data.clientId, status: check.status },
    data: {
      status: 'DRAFT',
      reviewSubmittedAt: null,
      reviewSubmittedBy: null,
      riskLevel: null,
      riskScore: null,
      riskAnswers: Prisma.DbNull,
      riskBreakdown: Prisma.DbNull,
      ...change.after,
    },
  });
  if (updated.count === 0) {
    throw new ActionError(
      'Der Prüfstatus wurde parallel geändert. Ihre Eingabe wurde nicht gespeichert; bitte Seite neu laden.',
      'CONFLICT',
    );
  }
  if (!change.representativesChanged) {
    return { invalidatedIdentityDocuments: 0, invalidatedIdentitySets: [] };
  }
  const setsBefore = await activeIdentitySetRevisionsTx(tx, data.checkId);
  const detached = await syncGwgRepresentativesTx(tx, {
    checkId: data.checkId,
    currentRepresentatives: check.representatives.map((representative) => ({
      ...representative,
      linkedBeneficialOwnerId: representative.linkedBeneficialOwnerId ?? null,
    })),
    submittedRepresentatives: change.submitted,
  });
  const aligned = await synchronizeLinkedRepresentativeGeneralDataTx(tx, {
    checkId: data.checkId,
    storedRepresentatives: check.representatives,
    representatives: change.submitted,
    ownersById: change.ownersById,
  });
  return {
    invalidatedIdentityDocuments: detached + aligned,
    invalidatedIdentitySets: await invalidatedIdentitySetsTx(tx, data.checkId, setsBefore),
  };
}

/**
 * Speichert die Rechtsträger-Angaben einer bearbeitbaren Prüfung. Ein echter
 * No-op-Save prüft nur den Status (CAS), ohne eine laufende Freigabe
 * zurückzusetzen; jede inhaltliche Änderung nimmt Freigabe und Risiko zurück.
 */
export async function saveLegalEntityDetailsTx(
  tx: TxClient,
  data: LegalEntityDetailsInput,
  actor: GwgStaffActor,
): Promise<LegalEntityDetailsResult> {
  return withEditableGwgCheckTx(
    tx,
    actor,
    {
      clientId: data.clientId,
      checkId: data.checkId,
      shownClientKind: data.shownClientKind,
      select: {
        status: true,
        legalForm: true,
        registerNumber: true,
        registerAuthority: true,
        noRegisterEntry: true,
        representativeNames: true,
        representatives: {
          select: {
            id: true,
            fullName: true,
            position: true,
            linkedBeneficialOwnerId: true,
            birthDate: true,
            birthPlace: true,
            residence: true,
            nationality: true,
          },
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
        },
        beneficialOwners: {
          select: {
            id: true,
            fullName: true,
            birthDate: true,
            birthPlace: true,
            residence: true,
            nationality: true,
            isPep: true,
          },
        },
        ownershipStructureNotes: true,
        client: { select: { kind: true } },
      },
      beforeEditable: (check) => assertLegalEntityClientKind(check.client.kind),
    },
    async (check, mutation): Promise<LegalEntityDetailsResult> => {
      if (gwgLegalEntityRevision(check) !== data.expectedRevision) {
        throw new ActionError(
          'Die Rechtsträger-Angaben wurden zwischenzeitlich geändert. Es wurde nichts gespeichert; der aktuelle Stand wird nachgeladen.',
          'CONFLICT',
        );
      }
      const ownersById = new Map((check.beneficialOwners ?? []).map((owner) => [owner.id, owner]));
      const submitted = submittedRepresentatives(data, check.representatives, ownersById);
      const after = legalEntityDetails(data, submitted);
      const representativesChanged = representativesChangedFrom(check.representatives, submitted);
      const savedRepresentatives = savedRepresentativesOf(submitted);
      const revision = gwgLegalEntityRevision({ ...after, representatives: savedRepresentatives });
      if (!legalDetailsChangedFrom(check, after) && !representativesChanged) {
        await mutation.confirmUnchanged();
        return {
          reviewReset: false,
          riskInvalidated: false,
          representativesChanged: false,
          representatives: savedRepresentatives,
          details: after,
          revision: data.expectedRevision,
        };
      }
      const { invalidatedIdentityDocuments, invalidatedIdentitySets } =
        await writeLegalEntityChangesTx(tx, data, check, {
          after,
          submitted,
          representativesChanged,
          ownersById,
        });
      await evidenceService.record(tx, {
        tenantId: actor.tenantId,
        actorType: 'STAFF',
        actorId: actor.staffId,
        action: 'gwg.legal_entity_details.update',
        resourceType: 'gwg_check',
        resourceId: data.checkId,
        before: {
          legalForm: check.legalForm,
          registerNumber: check.registerNumber,
          registerAuthority: check.registerAuthority,
          noRegisterEntry: check.noRegisterEntry,
          representativeNames: check.representativeNames,
          ownershipStructureNotes: check.ownershipStructureNotes,
        },
        after: {
          ...after,
          representatives: savedRepresentativesOf(submitted),
          invalidatedIdentityDocuments,
        },
      });
      return {
        reviewReset: check.status === 'IN_REVIEW',
        riskInvalidated: true,
        representativesChanged,
        representatives: savedRepresentatives,
        details: after,
        ...(invalidatedIdentitySets.length > 0 ? { invalidatedIdentitySets } : {}),
        revision,
      };
    },
  );
}
