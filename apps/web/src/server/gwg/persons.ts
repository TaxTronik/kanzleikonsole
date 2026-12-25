// =============================================================================
// GwG-Personen eines Rechtsträgers: Erfassung mit Rollen und allgemeine
// Angaben auf Personenebene (Review-Befund K-03, vormals Callbacks in
// app/staff/(protected)/clients/[id]/gwg/owner-actions.ts).
//
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001,
// GWG-IDENTIFICATION-EVIDENCE-001. Reihenfolge der Prüfungen, Schreibzugriffe
// und Audit-Ereignisse entspricht unverändert der früheren Action.
// =============================================================================

import { randomUUID } from 'node:crypto';
import type { TxClient } from '@taxtronik/db';
import { ActionError } from '@/server/actions/action-error';
import { evidenceService } from '@/server/container';
import { withEditableGwgCheckTx, type GwgStaffActor } from './editable-check';
import { personIdentityChanged } from './identity-subject';
import { storedSpelling } from './person-name';
import {
  activeIdentitySetRevisionsTx,
  invalidatedIdentitySetsTx,
  invalidatePersonIdentityDocumentsTx,
  type InvalidatedIdentitySet,
} from './invalidated-identity-sets';
import { syncGwgRepresentativeNamesTx } from './representatives';
import { gwgPersonGeneralRevision } from './revisions';
import { clientKindChanged, type ShownClientKind } from './shown-client-kind';

/**
 * Rollen, Vertretungen und Rechtsträger-Angaben gibt es nur bei juristischen Personen und
 * Personengesellschaften, unabhängig davon, was die Seite zeigt (`assertShownClientKind`).
 */
export function assertLegalEntityClientKind(kind: string): void {
  if (kind !== 'JURPERS' && kind !== 'PERSGES') throw clientKindChanged();
}

export interface NewGwgPersonInput extends ShownClientKind {
  checkId: string;
  clientId: string;
  fullName: string;
  isBeneficialOwner: boolean;
  isRepresentative: boolean;
  birthDate: string;
  birthPlace: string;
  residence: string;
  nationality: string;
  ownershipPct?: number;
  isPep: boolean;
}

/**
 * Erfasst eine relevante natürliche Person und ordnet ihr die ausgewählten
 * Rollen zu (wirtschaftlich berechtigt und/oder vertretungsberechtigt).
 */
export async function addGwgPersonTx(
  tx: TxClient,
  input: NewGwgPersonInput,
  actor: GwgStaffActor,
): Promise<void> {
  await withEditableGwgCheckTx(
    tx,
    actor,
    {
      clientId: input.clientId,
      checkId: input.checkId,
      shownClientKind: input.shownClientKind,
      select: {
        status: true,
        client: { select: { kind: true } },
        representatives: { select: { position: true }, orderBy: { position: 'asc' } },
      },
      beforeEditable: (check) => assertLegalEntityClientKind(check.client.kind),
    },
    async (check, mutation) => {
      await mutation.claim({ invalidateRisk: true });

      const owner = input.isBeneficialOwner
        ? await tx.gwgBeneficialOwner.create({
            data: {
              gwgCheckId: input.checkId,
              fullName: input.fullName,
              birthDate: new Date(input.birthDate),
              birthPlace: input.birthPlace,
              residence: input.residence,
              nationality: input.nationality,
              ownershipPct: input.ownershipPct ?? null,
              isPep: input.isPep,
            },
            select: { id: true },
          })
        : null;
      const representativeId = input.isRepresentative ? randomUUID() : null;
      if (representativeId) {
        const position = Math.max(-1, ...check.representatives.map((entry) => entry.position)) + 1;
        await tx.gwgRepresentative.create({
          data: {
            id: representativeId,
            gwgCheckId: input.checkId,
            fullName: input.fullName,
            birthDate: new Date(input.birthDate),
            birthPlace: input.birthPlace,
            residence: input.residence,
            nationality: input.nationality,
            isPep: input.isPep,
            position,
            linkedBeneficialOwnerId: owner?.id ?? null,
          },
        });
        await syncGwgRepresentativeNamesTx(tx, input.checkId);
      }

      await evidenceService.record(tx, {
        tenantId: actor.tenantId,
        actorType: 'STAFF',
        actorId: actor.staffId,
        action: 'gwg.person.add',
        resourceType: 'gwg_person',
        resourceId: owner?.id ?? representativeId!,
        after: {
          fullName: input.fullName,
          birthDate: input.birthDate,
          birthPlace: input.birthPlace,
          residence: input.residence,
          nationality: input.nationality,
          isPep: input.isPep,
          beneficialOwnerId: owner?.id ?? null,
          representativeId,
          roles: [
            ...(input.isBeneficialOwner ? ['WIRTSCHAFTLICH_BERECHTIGT'] : []),
            ...(input.isRepresentative ? ['VERTRETUNGSBERECHTIGT'] : []),
          ],
        },
      });
    },
  );
}

export interface SavedGwgPersonGeneral {
  fullName: string;
  birthDate: string;
  birthPlace: string;
  residence: string;
  nationality: string;
  isPep: boolean | null;
}

export type GwgPersonGeneralMutationPayload = {
  saved?: SavedGwgPersonGeneral;
  latest?: SavedGwgPersonGeneral;
  revision?: string;
  conflict?: boolean;
  reviewReset?: boolean;
  /** Die gespeicherte Risikobewertung wurde zurückgenommen. */
  riskInvalidated?: boolean;
  invalidatedIdentitySets?: InvalidatedIdentitySet[];
};

export interface GwgPersonGeneralInput extends ShownClientKind {
  ownerId?: string;
  representativeId?: string;
  checkId: string;
  clientId: string;
  fullName: string;
  birthDate: string;
  birthPlace: string;
  residence: string;
  nationality: string;
  isPep: boolean;
  expectedRevision: string;
}

interface StoredPersonGeneral {
  id: string;
  fullName: string;
  birthDate: Date | null;
  birthPlace: string | null;
  residence: string | null;
  nationality: string | null;
  isPep: boolean | null;
}

interface StoredRepresentativeGeneral extends StoredPersonGeneral {
  position: number;
  linkedBeneficialOwnerId: string | null;
}

const PERSON_GENERAL_SELECT = {
  id: true,
  fullName: true,
  birthDate: true,
  birthPlace: true,
  residence: true,
  nationality: true,
  isPep: true,
} as const;

/** Rolle oder Person fehlt, weil jemand anderes sie seit dem Laden der Seite geändert hat. */
export function personRolesChanged(): ActionError {
  return new ActionError(
    'Die Person oder ihre Rollen wurden zwischenzeitlich geändert. Es wurde nichts gespeichert; der aktuelle Stand wird nachgeladen.',
    'CONFLICT',
  );
}

interface PersonRoles {
  owner: StoredPersonGeneral | null;
  representative: StoredRepresentativeGeneral | null;
  /** Maßgebliche Angaben: bei einer Doppelrolle die der wirtschaftlich berechtigten Person. */
  source: StoredPersonGeneral;
}

/**
 * Eine Person kann Owner-, Vertreter- oder Doppelrolle haben. Gespeichert wird nur, wenn sie
 * genau die übermittelten Rollen hat: Eine fremd ergänzte bliebe sonst auf altem Stand.
 */
function resolvePersonRoles(
  input: GwgPersonGeneralInput,
  owners: StoredPersonGeneral[],
  representatives: StoredRepresentativeGeneral[],
): PersonRoles {
  const owner = owners.find((entry) => entry.id === input.ownerId) ?? null;
  const representative =
    representatives.find((entry) => entry.id === input.representativeId) ?? null;
  const source = owner ?? representative;
  const complete =
    Boolean(owner) === Boolean(input.ownerId) &&
    Boolean(representative) === Boolean(input.representativeId) &&
    (!representative || (representative.linkedBeneficialOwnerId ?? null) === (owner?.id ?? null)) &&
    representatives.every((entry) => entry === representative);
  if (!source || !complete) throw personRolesChanged();
  return { owner, representative, source };
}

function storedPersonGeneral(source: StoredPersonGeneral) {
  return {
    fullName: source.fullName,
    birthDate: source.birthDate,
    birthPlace: source.birthPlace,
    residence: source.residence,
    nationality: source.nationality,
    isPep: source.isPep,
  };
}

function latestPersonGeneral(source: StoredPersonGeneral): SavedGwgPersonGeneral {
  return {
    fullName: source.fullName,
    birthDate: source.birthDate?.toISOString().slice(0, 10) ?? '',
    birthPlace: source.birthPlace ?? '',
    residence: source.residence ?? '',
    nationality: source.nationality ?? '',
    isPep: source.isPep,
  };
}

/** Schreibt die allgemeinen Angaben in beide Rollensnapshots der Person. */
async function writePersonGeneralTx(
  tx: TxClient,
  input: GwgPersonGeneralInput,
  owner: StoredPersonGeneral | null,
  representative: StoredRepresentativeGeneral | null,
): Promise<void> {
  const commonData = {
    birthDate: new Date(input.birthDate),
    birthPlace: input.birthPlace,
    residence: input.residence,
    nationality: input.nationality,
    isPep: input.isPep,
  };
  if (owner) {
    await tx.gwgBeneficialOwner.update({
      where: { id: owner.id },
      data: { ...commonData, fullName: storedSpelling(owner.fullName, input.fullName) },
    });
  }
  if (!representative) return;
  const fullName = storedSpelling(representative.fullName, input.fullName);
  await tx.gwgRepresentative.update({
    where: { id: representative.id },
    data: { ...commonData, fullName },
  });
  if (representative.fullName !== fullName) {
    await syncGwgRepresentativeNamesTx(tx, input.checkId);
  }
}

/**
 * Speichert allgemeine Angaben einmal auf Personenebene. Bei einer Doppelrolle
 * werden die beiden bestehenden Rollensnapshots atomar synchronisiert, auch wenn
 * sie voneinander abwichen. Eine veraltete Revision liefert den aktuellen Stand
 * (`conflict`) statt zu werfen.
 */
export async function updateGwgPersonGeneralTx(
  tx: TxClient,
  input: GwgPersonGeneralInput,
  actor: GwgStaffActor,
): Promise<GwgPersonGeneralMutationPayload> {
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
        beneficialOwners: {
          where: input.ownerId ? { id: input.ownerId } : { id: { in: [] } },
          select: PERSON_GENERAL_SELECT,
        },
        representatives: {
          where: {
            OR: [
              ...(input.representativeId ? [{ id: input.representativeId }] : []),
              ...(input.ownerId ? [{ linkedBeneficialOwnerId: input.ownerId }] : []),
            ],
          },
          select: {
            ...PERSON_GENERAL_SELECT,
            position: true,
            linkedBeneficialOwnerId: true,
            personAnchorId: true,
          },
        },
      },
      beforeEditable: (check) => assertLegalEntityClientKind(check.client.kind),
    },
    async (check, mutation): Promise<GwgPersonGeneralMutationPayload> => {
      const { owner, representative, source } = resolvePersonRoles(
        input,
        check.beneficialOwners,
        check.representatives,
      );
      const stored = [owner, representative].filter((role) => role !== null);
      const currentGeneral = storedPersonGeneral(source);
      const currentRevision = gwgPersonGeneralRevision(currentGeneral);
      if (currentRevision !== input.expectedRevision) {
        return { conflict: true, latest: latestPersonGeneral(source), revision: currentRevision };
      }
      const saved: SavedGwgPersonGeneral = {
        fullName: storedSpelling(source.fullName, input.fullName),
        birthDate: input.birthDate,
        birthPlace: input.birthPlace,
        residence: input.residence,
        nationality: input.nationality,
        isPep: input.isPep,
      };
      const identityChanged = stored.some((role) => personIdentityChanged(role, input));
      if (!identityChanged && stored.every((role) => role.isPep === input.isPep)) {
        await mutation.confirmUnchanged();
        return {
          saved,
          revision: input.expectedRevision,
          reviewReset: false,
          riskInvalidated: false,
        };
      }

      await mutation.claim({ invalidateRisk: true });
      const setsBefore = await activeIdentitySetRevisionsTx(tx, input.checkId);
      const invalidatedIdentityDocuments = identityChanged
        ? await invalidatePersonIdentityDocumentsTx(tx, input.checkId, {
            ownerIds: owner ? [owner.id] : [],
            representativeIds: representative ? [representative.id] : [],
          })
        : 0;
      await writePersonGeneralTx(tx, input, owner, representative);
      const invalidatedIdentitySets = await invalidatedIdentitySetsTx(
        tx,
        input.checkId,
        setsBefore,
      );
      await evidenceService.record(tx, {
        tenantId: actor.tenantId,
        actorType: 'STAFF',
        actorId: actor.staffId,
        action: 'gwg.person.general.update',
        resourceType: 'gwg_person',
        resourceId: owner?.id ?? representative!.id,
        before: {
          ...currentGeneral,
          birthDate: currentGeneral.birthDate?.toISOString().slice(0, 10) ?? null,
        },
        after: { ...saved, invalidatedIdentityDocuments },
      });
      return {
        saved,
        revision: gwgPersonGeneralRevision({
          ...saved,
          birthDate: input.birthDate,
        }),
        reviewReset: check.status === 'IN_REVIEW',
        riskInvalidated: true,
        invalidatedIdentitySets,
      };
    },
  );
}
