// =============================================================================
// Wirtschaftlich Berechtigte einer GwG-Prüfung: Doppelrolle ergänzen,
// korrigieren und aus dem aktuellen Snapshot entfernen (Review-Befund K-03,
// vormals Callbacks in app/staff/(protected)/clients/[id]/gwg/owner-actions.ts).
//
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001,
// GWG-IDENTIFICATION-EVIDENCE-001. Reihenfolge der Prüfungen, Schreibzugriffe
// und Audit-Ereignisse entspricht unverändert der früheren Action.
// =============================================================================

import type { GwgBeneficialOwner } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { ActionError } from '@/server/actions/action-error';
import { evidenceService } from '@/server/container';
import { withEditableGwgCheckTx, type GwgStaffActor } from './editable-check';
import { cleanName, personIdentityChanged } from './identity-subject';
import { storedSpelling } from './person-name';
import {
  activeIdentitySetRevisionsTx,
  detachPersonIdentityDocumentsTx,
  invalidatedIdentitySetsTx,
  invalidatePersonIdentityDocumentsTx,
  type InvalidatedIdentitySet,
} from './invalidated-identity-sets';
import { assertLegalEntityClientKind, personRolesChanged } from './persons';
import { syncGwgRepresentativeNamesTx } from './representatives';
import { gwgBeneficialOwnerRevision } from './revisions';
import type { ShownClientKind } from './shown-client-kind';

export interface SavedBeneficialOwner {
  id: string;
  fullName: string;
  birthDate: string;
  birthPlace: string;
  residence: string;
  nationality: string;
  ownershipPct: string;
  isPep: boolean;
}

const OWNER_SNAPSHOT_SELECT = {
  id: true,
  fullName: true,
  birthDate: true,
  birthPlace: true,
  residence: true,
  nationality: true,
  ownershipPct: true,
  isPep: true,
} as const;

type StoredOwnerSnapshot = Pick<
  GwgBeneficialOwner,
  | 'id'
  | 'fullName'
  | 'birthDate'
  | 'birthPlace'
  | 'residence'
  | 'nationality'
  | 'ownershipPct'
  | 'isPep'
>;

function requireBeneficialOwner<T>(owners: T[]): T {
  const owner = owners[0];
  if (!owner) throw personRolesChanged();
  return owner;
}

// --- Doppelrolle ergänzen ---------------------------------------------------

export interface BeneficialOwnerRoleInput extends ShownClientKind {
  representativeId: string;
  checkId: string;
  clientId: string;
  ownershipPct?: number;
}

interface RepresentativeGeneralData {
  birthDate: Date | null;
  birthPlace: string | null;
  residence: string | null;
  nationality: string | null;
  isPep: boolean | null;
}

function assertRepresentativeGeneralDataComplete<T extends RepresentativeGeneralData>(
  representative: T,
): asserts representative is T & { isPep: boolean } {
  if (
    !representative.birthDate ||
    !representative.birthPlace?.trim() ||
    !representative.residence?.trim() ||
    !representative.nationality?.trim() ||
    representative.isPep === null
  ) {
    throw new ActionError('Bitte zuerst die allgemeinen Angaben der Person vollständig erfassen.');
  }
}

/**
 * Ergänzt eine bereits erfasste gesetzliche Vertretung um die Rolle als
 * wirtschaftlich Berechtigter. Owner-Datensatz und explizite Rollenverknüpfung
 * entstehen in derselben Transaktion; der Vertreter bleibt dabei erhalten.
 */
export async function addBeneficialOwnerRoleTx(
  tx: TxClient,
  input: BeneficialOwnerRoleInput,
  actor: GwgStaffActor,
): Promise<{
  createdOwnerId: string;
  reviewReset: boolean;
  invalidatedIdentitySets?: InvalidatedIdentitySet[];
}> {
  return withEditableGwgCheckTx(
    tx,
    actor,
    {
      clientId: input.clientId,
      checkId: input.checkId,
      shownClientKind: input.shownClientKind,
      select: {
        status: true,
        client: { select: { kind: true } },
        representatives: {
          where: { id: input.representativeId },
          select: {
            id: true,
            personAnchorId: true,
            fullName: true,
            birthDate: true,
            birthPlace: true,
            residence: true,
            nationality: true,
            isPep: true,
            linkedBeneficialOwnerId: true,
          },
        },
      },
      beforeEditable: (check) => assertLegalEntityClientKind(check.client.kind),
    },
    async (check, mutation) => {
      const representative = check.representatives[0];
      if (!representative) throw personRolesChanged();
      if (representative.linkedBeneficialOwnerId) {
        throw new ActionError(
          'Diese Person ist inzwischen bereits als wirtschaftlich berechtigt erfasst. Es wurde nichts gespeichert; der aktuelle Stand wird nachgeladen.',
          'CONFLICT',
        );
      }
      assertRepresentativeGeneralDataComplete(representative);

      await mutation.claim({ invalidateRisk: true });
      const setsBefore = await activeIdentitySetRevisionsTx(tx, input.checkId);
      const invalidatedIdentityDocuments = await invalidatePersonIdentityDocumentsTx(
        tx,
        input.checkId,
        { representativeIds: [representative.id] },
      );
      const owner = await tx.gwgBeneficialOwner.create({
        data: {
          gwgCheckId: input.checkId,
          fullName: representative.fullName,
          personAnchorId: representative.personAnchorId,
          birthDate: representative.birthDate,
          birthPlace: representative.birthPlace,
          residence: representative.residence,
          nationality: representative.nationality,
          ownershipPct: input.ownershipPct ?? null,
          isPep: representative.isPep,
        },
        select: { id: true },
      });
      const linked = await tx.gwgRepresentative.updateMany({
        where: {
          id: input.representativeId,
          gwgCheckId: input.checkId,
          linkedBeneficialOwnerId: null,
        },
        data: { linkedBeneficialOwnerId: owner.id },
      });
      if (linked.count !== 1) throw personRolesChanged();
      const invalidatedIdentitySets = await invalidatedIdentitySetsTx(
        tx,
        input.checkId,
        setsBefore,
      );

      await evidenceService.record(tx, {
        tenantId: actor.tenantId,
        actorType: 'STAFF',
        actorId: actor.staffId,
        action: 'gwg.person.roles.update',
        resourceType: 'gwg_person',
        resourceId: input.representativeId,
        before: { roles: ['VERTRETUNGSBERECHTIGT'] },
        after: {
          beneficialOwnerId: owner.id,
          roles: ['VERTRETUNGSBERECHTIGT', 'WIRTSCHAFTLICH_BERECHTIGT'],
          ownershipPct: input.ownershipPct ?? null,
          isPep: representative.isPep,
          invalidatedIdentityDocuments,
        },
      });
      return {
        createdOwnerId: owner.id,
        reviewReset: check.status === 'IN_REVIEW',
        ...(invalidatedIdentitySets.length > 0 ? { invalidatedIdentitySets } : {}),
      };
    },
  );
}

// --- Korrektur --------------------------------------------------------------

export interface BeneficialOwnerUpdateInput extends ShownClientKind {
  ownerId: string;
  checkId: string;
  clientId: string;
  fullName: string;
  birthDate: string;
  birthPlace: string;
  residence: string;
  nationality: string;
  ownershipPct?: number;
  isPep: boolean;
  expectedRevision: string;
}

function savedBeneficialOwner(data: BeneficialOwnerUpdateInput): SavedBeneficialOwner {
  return {
    id: data.ownerId,
    fullName: data.fullName,
    birthDate: data.birthDate,
    birthPlace: data.birthPlace,
    residence: data.residence,
    nationality: data.nationality,
    ownershipPct: data.ownershipPct === undefined ? '' : String(data.ownershipPct),
    isPep: data.isPep,
  };
}

function updatedOwnerColumns(data: BeneficialOwnerUpdateInput) {
  return {
    fullName: data.fullName,
    birthDate: data.birthDate ? new Date(data.birthDate) : null,
    birthPlace: data.birthPlace || null,
    residence: data.residence || null,
    nationality: data.nationality || null,
    ownershipPct: data.ownershipPct ?? null,
    isPep: data.isPep,
  };
}

function ownerAuditBefore(owner: StoredOwnerSnapshot) {
  return {
    fullName: owner.fullName,
    birthDate: owner.birthDate?.toISOString().slice(0, 10) ?? null,
    birthPlace: owner.birthPlace,
    residence: owner.residence,
    nationality: owner.nationality,
    ownershipPct: owner.ownershipPct?.toString() ?? null,
    isPep: owner.isPep,
  };
}

function ownerAuditAfter(data: BeneficialOwnerUpdateInput, invalidatedIdentityDocuments: number) {
  return {
    fullName: data.fullName,
    birthDate: data.birthDate || null,
    birthPlace: data.birthPlace || null,
    residence: data.residence || null,
    nationality: data.nationality || null,
    ownershipPct: data.ownershipPct ?? null,
    isPep: data.isPep,
    invalidatedIdentityDocuments,
  };
}

function updatedOwnerRevision(data: BeneficialOwnerUpdateInput): string {
  return gwgBeneficialOwnerRevision({
    id: data.ownerId,
    fullName: data.fullName,
    birthDate: data.birthDate,
    birthPlace: data.birthPlace || null,
    residence: data.residence || null,
    nationality: data.nationality || null,
    ownershipPct: data.ownershipPct ?? null,
    isPep: data.isPep,
  });
}

interface CheckRepresentativeRow {
  id: string;
  fullName: string;
  birthDate: Date | null;
  birthPlace: string | null;
  residence: string | null;
  nationality: string | null;
}

/** Hält die verknüpfte Vertreterrolle (Doppelrolle) und die Namensliste synchron. */
async function synchronizeLinkedRepresentativesTx(
  tx: TxClient,
  data: BeneficialOwnerUpdateInput,
  linkedRepresentatives: CheckRepresentativeRow[],
): Promise<void> {
  for (const representative of linkedRepresentatives) {
    const fullName = storedSpelling(representative.fullName, cleanName(data.fullName));
    const synchronized = await tx.gwgRepresentative.updateMany({
      where: {
        id: representative.id,
        gwgCheckId: data.checkId,
        linkedBeneficialOwnerId: data.ownerId,
      },
      data: {
        fullName,
        birthDate: new Date(data.birthDate),
        birthPlace: data.birthPlace,
        residence: data.residence,
        nationality: data.nationality,
        isPep: data.isPep,
      },
    });
    if (synchronized.count !== 1) {
      throw new ActionError(
        'Die Doppelrolle konnte nicht vollständig synchronisiert werden. Bitte erneut versuchen.',
      );
    }
    if (representative.fullName !== fullName) await syncGwgRepresentativeNamesTx(tx, data.checkId);
  }
}

/**
 * Korrigiert die Angaben eines vorhandenen wirtschaftlich Berechtigten. Die
 * Check-Zeile wird zuerst per Status-CAS beansprucht; eine zeitgleiche Freigabe
 * gewinnt damit entweder vollstaendig oder wird sauber mit einem Konflikt
 * abgewiesen. Jede inhaltliche Korrektur nimmt eine laufende Freigabe zurueck.
 */
export async function updateBeneficialOwnerTx(
  tx: TxClient,
  input: BeneficialOwnerUpdateInput,
  actor: GwgStaffActor,
): Promise<{
  reviewReset: boolean;
  /** Die gespeicherte Risikobewertung wurde zurückgenommen. */
  riskInvalidated: boolean;
  revision: string;
  saved: SavedBeneficialOwner;
  invalidatedIdentitySets?: InvalidatedIdentitySet[];
}> {
  return withEditableGwgCheckTx(
    tx,
    actor,
    {
      clientId: input.clientId,
      checkId: input.checkId,
      shownClientKind: input.shownClientKind,
      select: {
        status: true,
        client: { select: { kind: true } },
        beneficialOwners: { where: { id: input.ownerId }, select: OWNER_SNAPSHOT_SELECT },
        representatives: {
          where: { linkedBeneficialOwnerId: input.ownerId },
          select: {
            id: true,
            fullName: true,
            birthDate: true,
            birthPlace: true,
            residence: true,
            nationality: true,
          },
        },
      },
      beforeEditable: (check) => {
        assertLegalEntityClientKind(check.client.kind);
        requireBeneficialOwner(check.beneficialOwners);
      },
    },
    async (check, mutation) => {
      const owner = requireBeneficialOwner(check.beneficialOwners);
      const data = { ...input, fullName: storedSpelling(owner.fullName, input.fullName) };
      if (gwgBeneficialOwnerRevision(owner) !== data.expectedRevision) {
        throw new ActionError(
          'Die Personendaten wurden zwischenzeitlich geändert. Es wurde nichts gespeichert; der aktuelle Stand wird nachgeladen.',
          'CONFLICT',
        );
      }
      const generalDataChanged = personIdentityChanged(owner, data) || owner.isPep !== data.isPep;
      const ownershipBefore = owner.ownershipPct === null ? null : Number(owner.ownershipPct);
      const contentChanged = generalDataChanged || ownershipBefore !== (data.ownershipPct ?? null);

      if (!contentChanged) {
        await mutation.confirmUnchanged();
        return {
          reviewReset: false,
          riskInvalidated: false,
          revision: gwgBeneficialOwnerRevision(owner),
          saved: savedBeneficialOwner(data),
        };
      }

      await mutation.claim({ invalidateRisk: true });
      const setsBefore = await activeIdentitySetRevisionsTx(tx, data.checkId);
      // Allgemeine Angaben gelten in jeder Rolle, auch wenn die Rollen vorher abwichen.
      const linkedRepresentatives = generalDataChanged ? check.representatives : [];
      const identityChanged = [owner, ...linkedRepresentatives].some((role) =>
        personIdentityChanged(role, data),
      );
      // Vor dem Schreiben: Danach hätte die Datenbank die Bestätigungen schon zurückgenommen.
      const invalidated = identityChanged
        ? await invalidatePersonIdentityDocumentsTx(tx, data.checkId, {
            ownerIds: [data.ownerId],
            representativeIds: linkedRepresentatives.map((representative) => representative.id),
          })
        : 0;
      await synchronizeLinkedRepresentativesTx(tx, data, linkedRepresentatives);
      await tx.gwgBeneficialOwner.update({
        where: { id: data.ownerId },
        data: updatedOwnerColumns(data),
      });
      const invalidatedIdentitySets = await invalidatedIdentitySetsTx(tx, data.checkId, setsBefore);
      await evidenceService.record(tx, {
        tenantId: actor.tenantId,
        actorType: 'STAFF',
        actorId: actor.staffId,
        action: 'gwg.owner.update',
        resourceType: 'gwg_beneficial_owner',
        resourceId: data.ownerId,
        before: ownerAuditBefore(owner),
        after: ownerAuditAfter(data, invalidated),
      });
      return {
        reviewReset: check.status === 'IN_REVIEW',
        riskInvalidated: true,
        ...(invalidatedIdentitySets.length > 0 ? { invalidatedIdentitySets } : {}),
        revision: updatedOwnerRevision(data),
        saved: savedBeneficialOwner(data),
      };
    },
  );
}

// --- Entfernen --------------------------------------------------------------

export interface BeneficialOwnerRemovalInput extends ShownClientKind {
  ownerId: string;
  checkId: string;
  clientId: string;
  expectedRevision: string;
}

/** Löst die Doppelrolle; die Vertretung übernimmt die Angaben der entfernten Rolle. */
async function releaseRepresentativeRoleTx(
  tx: TxClient,
  checkId: string,
  owner: StoredOwnerSnapshot,
): Promise<number> {
  const released = await tx.gwgRepresentative.updateMany({
    where: { gwgCheckId: checkId, linkedBeneficialOwnerId: owner.id },
    data: {
      linkedBeneficialOwnerId: null,
      fullName: owner.fullName,
      birthDate: owner.birthDate,
      birthPlace: owner.birthPlace,
      residence: owner.residence,
      nationality: owner.nationality,
      isPep: owner.isPep,
    },
  });
  if (released.count > 0) await syncGwgRepresentativeNamesTx(tx, checkId);
  return released.count;
}

/**
 * Entfernt eine nicht mehr wirtschaftlich berechtigte Person nur aus dem
 * aktuellen, bearbeitbaren Snapshot. Ihre Ausweise bleiben in der Akte und
 * werden bewusst entbestätigt. Ein Ausweis auf der Owner-ID verliert dabei seine
 * Zuordnung; einer auf der Vertreter-ID behält sie und ist neu zu bestätigen
 * (GWG-REPRESENTATIVE-AUTHORITY-001). Der alte VERIFIED-Snapshot bleibt unverändert.
 *
 * Bei einer natürlichen Person als Mandant ist die Person nur eine erfasste Angabe, nach einem
 * Wechsel der Mandantenart auch die eines Dritten (GWG-IDENTIFICATION-EVIDENCE-001). Eine
 * Vertretung aus der Zeit als Rechtsträger bleibt dort unverändert stehen; die Datenbank löst
 * nur ihren Verweis.
 */
export async function removeBeneficialOwnerTx(
  tx: TxClient,
  data: BeneficialOwnerRemovalInput,
  actor: GwgStaffActor,
): Promise<{
  removedOwnerId: string;
  reviewReset: boolean;
  invalidatedIdentitySets?: InvalidatedIdentitySet[];
}> {
  return withEditableGwgCheckTx(
    tx,
    actor,
    {
      clientId: data.clientId,
      checkId: data.checkId,
      shownClientKind: data.shownClientKind,
      select: {
        status: true,
        client: { select: { kind: true } },
        beneficialOwners: { where: { id: data.ownerId }, select: OWNER_SNAPSHOT_SELECT },
        representatives: {
          where: { linkedBeneficialOwnerId: data.ownerId },
          select: { id: true },
        },
      },
    },
    async (check, mutation) => {
      const owner = requireBeneficialOwner(check.beneficialOwners);
      if (gwgBeneficialOwnerRevision(owner) !== data.expectedRevision) {
        throw new ActionError(
          'Die Personendaten wurden zwischenzeitlich geändert. Die Rolle wurde nicht entfernt; der aktuelle Stand wird nachgeladen.',
          'CONFLICT',
        );
      }

      await mutation.claim({ invalidateRisk: true });
      const setsBefore = await activeIdentitySetRevisionsTx(tx, data.checkId);
      const invalidatedIdentityDocuments =
        (await detachPersonIdentityDocumentsTx(tx, data.checkId, { ownerIds: [data.ownerId] })) +
        (await invalidatePersonIdentityDocumentsTx(tx, data.checkId, {
          representativeIds: check.representatives.map((representative) => representative.id),
        }));
      const unlinkedRepresentativeRoles =
        check.client.kind === 'NATPERS'
          ? check.representatives.length
          : await releaseRepresentativeRoleTx(tx, data.checkId, owner);
      const removed = await tx.gwgBeneficialOwner.deleteMany({
        where: { id: data.ownerId, gwgCheckId: data.checkId },
      });
      if (removed.count !== 1) throw personRolesChanged();
      const invalidatedIdentitySets = await invalidatedIdentitySetsTx(tx, data.checkId, setsBefore);
      await evidenceService.record(tx, {
        tenantId: actor.tenantId,
        actorType: 'STAFF',
        actorId: actor.staffId,
        action: 'gwg.owner.remove',
        resourceType: 'gwg_beneficial_owner',
        resourceId: data.ownerId,
        before: ownerAuditBefore(owner),
        after: {
          removedFromCurrentSnapshot: true,
          invalidatedIdentityDocuments,
          unlinkedRepresentativeRoles,
        },
      });
      return {
        removedOwnerId: data.ownerId,
        reviewReset: check.status === 'IN_REVIEW',
        ...(invalidatedIdentitySets.length > 0 ? { invalidatedIdentitySets } : {}),
      };
    },
  );
}
