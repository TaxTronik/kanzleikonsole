import type { TxClient } from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { isSamePersonName } from '@/server/gwg/identity-subject';
import type { ExistingOnboardingDocument } from './identity-persistence';
import { isPersonalIdentityType } from './invite-identity';

export interface PreviousIdentityDocument extends ExistingOnboardingDocument {
  naturalClientSubjectId: string | null;
  beneficialOwnerSubjectId: string | null;
  representativeSubjectId: string | null;
  identityAssignmentConfirmedAt: Date | null;
  identityAssignmentConfirmedBy: string | null;
  verifiedAt: Date | null;
  supersededAt: Date | null;
}

interface PreviousPeople {
  owners: ReadonlyArray<{ id: string; fullName: string }>;
  representatives: ReadonlyArray<{
    id: string;
    fullName: string;
    linkedBeneficialOwnerId: string | null;
  }>;
}

interface SubmittedPeople {
  owners: ReadonlyArray<{ localId: string; fullName: string }>;
  representatives: ReadonlyArray<{
    localId: string;
    fullName: string;
    linkedOwnerLocalId: string | null;
  }>;
  /** Die Person, die der natürliche Mandant selbst ist (`naturalClientPerson`). */
  naturalClientLocalId: string | null;
}

/**
 * Bisherige Ausweise je eingereichter Person, auch abgelöste, vor dem Neuanlegen der Personen
 * gelesen. Eine verknüpfte Doppelrolle ist eine Person; bestehen ihre Einträge danach getrennt
 * weiter, behält jeder den unter seiner ID gespeicherten Ausweis. Nennt das Formular unter
 * derselben ID jemand anderen, gehört der alte Ausweis nicht zu dieser Person.
 */
export function previousIdentityDocuments(
  documents: readonly PreviousIdentityDocument[],
  previous: PreviousPeople,
  submitted: SubmittedPeople,
): Map<string, PreviousIdentityDocument[]> {
  const names = new Map([
    ...previous.owners.map((owner) => [owner.id, owner.fullName] as const),
    ...previous.representatives.map((entry) => [entry.id, entry.fullName] as const),
  ]);
  const samePerson = (ids: readonly string[]) =>
    new Set([
      ...ids,
      ...previous.representatives.flatMap((entry) =>
        entry.linkedBeneficialOwnerId &&
        (ids.includes(entry.id) || ids.includes(entry.linkedBeneficialOwnerId))
          ? [entry.id, entry.linkedBeneficialOwnerId]
          : [],
      ),
    ]);
  const people = [
    ...submitted.owners.map((owner) => ({
      localId: owner.localId,
      fullName: owner.fullName,
      ids: [
        owner.localId,
        ...submitted.representatives
          .filter((entry) => entry.linkedOwnerLocalId === owner.localId)
          .map((entry) => entry.localId),
      ],
    })),
    ...submitted.representatives
      .filter((entry) => !entry.linkedOwnerLocalId)
      .map((entry) => ({ localId: entry.localId, fullName: entry.fullName, ids: [entry.localId] })),
  ];

  const open = new Set(documents.filter((entry) => isPersonalIdentityType(entry.type)));
  const found = new Map(
    people.map((person) => [person.localId, [] as (typeof documents)[number][]]),
  );
  for (const idsOf of [(ids: readonly string[]) => new Set(ids), samePerson]) {
    for (const person of people) {
      const ids = idsOf(person.ids);
      for (const entry of open) {
        const subjectId = entry.representativeSubjectId ?? entry.beneficialOwnerSubjectId;
        const name = subjectId && ids.has(subjectId) ? names.get(subjectId) : undefined;
        const own = entry.naturalClientSubjectId
          ? person.localId === submitted.naturalClientLocalId
          : name !== undefined && isSamePersonName(name, person.fullName);
        if (!own) continue;
        found.get(person.localId)!.push(entry);
        open.delete(entry);
      }
    }
  }
  return found;
}

/** Alle IDs, unter denen die Person jetzt erfasst ist; bei einer Doppelrolle beide. */
export interface CurrentPersonIds {
  ownerId: string | null;
  representativeId: string | null;
}

/**
 * Die Datenbank nimmt den Ausweisen einer gelöschten Person Zuordnung und Bestätigung. Die
 * Zuordnung gilt für die neu angelegte Person weiter, und zwar unter der bisherigen ID, solange
 * es sie gibt. Die Bestätigung gilt nur dort und nur bei unveränderten Angaben weiter: So hält
 * es auch die Datenbank, wenn die Kanzlei eine Person ändert.
 * Der natürliche Mandant wird nicht neu angelegt; ihm bleibt sein Ausweis zugeordnet. Über
 * dessen Bestätigung entscheidet `invalidateClientIdentityDocumentsTx`.
 */
function restoredAssignment(
  entry: PreviousIdentityDocument,
  { ownerId, representativeId }: CurrentPersonIds,
  unchangedPersonIds: ReadonlySet<string>,
) {
  if (entry.naturalClientSubjectId) return {};
  const previousId = entry.representativeSubjectId ?? entry.beneficialOwnerSubjectId;
  const kept = previousId !== null && [ownerId, representativeId].includes(previousId);
  const subjectId = kept ? previousId : (representativeId ?? ownerId);
  const confirmed = kept && unchangedPersonIds.has(previousId);
  return {
    beneficialOwnerSubjectId: subjectId === ownerId ? ownerId : null,
    representativeSubjectId: subjectId === representativeId ? representativeId : null,
    identityAssignmentConfirmedAt: confirmed ? entry.identityAssignmentConfirmedAt : null,
    identityAssignmentConfirmedBy: confirmed ? entry.identityAssignmentConfirmedBy : null,
    verifiedAt: confirmed ? entry.verifiedAt : null,
  };
}

/**
 * GWG-IDENTIFICATION-EVIDENCE-001: Reicht der Mandant für eine Person andere Ausweisdateien ein,
 * lösen sie die bisherigen ab; deren Hinweise sind erledigt. Alle früheren Ausweise bleiben
 * dieser Person als alte Ausweise zugeordnet, auch die schon vorher abgelösten.
 * Liefert die Zahl der jetzt abgelösten Zeilen.
 */
export async function keepPreviousIdentityTx(
  tx: TxClient,
  input: {
    tenantId: string;
    checkId: string;
    /** Frühere Zeilen dieser Person, die nicht zum eingereichten Ausweis gehören. */
    documents: readonly PreviousIdentityDocument[];
    documentSetId: string;
    person: CurrentPersonIds;
    /** IDs, unter denen dieselbe Person mit denselben Angaben weiter erfasst ist. */
    unchangedPersonIds: ReadonlySet<string>;
  },
): Promise<number> {
  const supersededAt = new Date();
  for (const entry of input.documents) {
    if (entry.supersededAt && entry.naturalClientSubjectId) continue;
    await tx.gwgIdDocument.updateMany({
      where: { id: entry.id, gwgCheckId: input.checkId },
      data: {
        ...restoredAssignment(entry, input.person, input.unchangedPersonIds),
        ...(!entry.supersededAt && {
          supersededAt,
          supersededByDocumentSetId: input.documentSetId,
        }),
      },
    });
  }
  const superseded = input.documents.filter((entry) => !entry.supersededAt);
  if (superseded.length > 0) {
    await resolveNotificationsTx(tx, {
      tenantId: input.tenantId,
      resources: superseded.map((entry) => ({
        resourceType: 'gwg_id_document',
        resourceId: entry.id,
      })),
    });
  }
  return superseded.length;
}
