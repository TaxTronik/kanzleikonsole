import type { ClientKind, GwgIdDocumentType } from '@prisma/client';
import { identityViewports } from '@/lib/gwg/identity-viewport';
import { isSamePersonName } from '@/server/gwg/identity-subject';

export interface InviteIdentityRow {
  id: string;
  type: GwgIdDocumentType;
  documentId: string | null;
  documentSetId: string;
  notes: string | null;
  viewports?: unknown;
  naturalClientSubjectId: string | null;
  beneficialOwnerSubjectId: string | null;
  representativeSubjectId: string | null;
  supersededAt: Date | null;
}

export interface InviteIdentityClient {
  id: string;
  kind: ClientKind;
  name: string;
}

export interface InviteIdentitySource {
  beneficialOwners: ReadonlyArray<{ id: string; fullName: string }>;
  representatives: ReadonlyArray<{ id: string; linkedBeneficialOwnerId: string | null }>;
  idDocuments: readonly InviteIdentityRow[];
}

/** IDs, unter denen ein Ausweis dieser Person gespeichert sein kann. */
export interface InviteIdentitySubject {
  ownerId?: string;
  representativeId?: string;
  naturalClientId?: string;
}

/**
 * GWG-SELF-ONBOARDING-001: Bei einem natürlichen Mandanten ordnet die Kanzlei den Ausweis dem
 * Mandanten zu; die Selbstauskunft erfasst dieselbe Person als wirtschaftlich berechtigt.
 * Gemeint ist die eine Person, die wie der Mandant heißt; bei mehreren bleibt es offen.
 */
export function naturalClientPerson<T extends { fullName: string }>(
  client: Pick<InviteIdentityClient, 'kind' | 'name'>,
  people: readonly T[],
): T | null {
  if (client.kind !== 'NATPERS') return null;
  const namesakes = people.filter((person) => isSamePersonName(client.name, person.fullName));
  return namesakes.length === 1 ? namesakes[0]! : null;
}

export function isPersonalIdentityType(type: string): type is 'PERSONALAUSWEIS' | 'REISEPASS' {
  return type === 'PERSONALAUSWEIS' || type === 'REISEPASS';
}

/** Aktuelle Ausweisdateien einer Person; abgelöste gehören nicht mehr zur Prüfung. */
export function currentIdentityRows<T extends InviteIdentityRow>(
  documents: readonly T[],
  subject: InviteIdentitySubject,
): T[] {
  const { ownerId, representativeId, naturalClientId } = subject;
  return documents.filter(
    (entry) =>
      !entry.supersededAt &&
      isPersonalIdentityType(entry.type) &&
      ((ownerId !== undefined && entry.beneficialOwnerSubjectId === ownerId) ||
        (representativeId !== undefined && entry.representativeSubjectId === representativeId) ||
        (naturalClientId !== undefined && entry.naturalClientSubjectId === naturalClientId)),
  );
}

/** Vorder- und Rückseite, wie das Formular sie zeigt; ein PDF kann beide enthalten. */
export function inviteIdentitySides<
  T extends Pick<InviteIdentityRow, 'id' | 'notes' | 'viewports'>,
>(rows: readonly T[]): { front: T | undefined; back: T | undefined } {
  const sorted = [...rows].sort((left, right) => left.id.localeCompare(right.id));
  const explicit = (side: 'front' | 'back', note: string) =>
    sorted.find((entry) => identityViewports(entry.viewports).some((view) => view.side === side)) ??
    sorted.find((entry) => entry.notes?.toLowerCase().includes(note));
  const explicitFront = explicit('front', 'vorder');
  const explicitBack = explicit('back', 'rück');
  const front = explicitFront ?? sorted.find((entry) => entry.id !== explicitBack?.id);
  return { front, back: explicitBack ?? sorted.find((entry) => entry.id !== front?.id) };
}

export type InviteIdentityProblem = 'MULTIPLE_SETS' | 'TOO_MANY_FILES';

/** Das Formular zeigt je Person einen Ausweis mit höchstens zwei Dateien. */
export function inviteIdentityProblem(
  rows: ReadonlyArray<Pick<InviteIdentityRow, 'documentSetId'>>,
): InviteIdentityProblem | null {
  if (new Set(rows.map((entry) => entry.documentSetId)).size > 1) return 'MULTIPLE_SETS';
  return rows.length > 2 ? 'TOO_MANY_FILES' : null;
}

/** Eine verknüpfte Doppelrolle ist eine Person mit einem gemeinsamen Ausweis. */
export function inviteIdentitySubjects(
  client: InviteIdentityClient,
  source: Pick<InviteIdentitySource, 'beneficialOwners' | 'representatives'>,
): InviteIdentitySubject[] {
  const naturalClient = naturalClientPerson(client, source.beneficialOwners);
  return [
    ...source.beneficialOwners.map((owner) => ({
      ownerId: owner.id,
      representativeId: source.representatives.find(
        (representative) => representative.linkedBeneficialOwnerId === owner.id,
      )?.id,
      naturalClientId: owner === naturalClient ? client.id : undefined,
    })),
    ...source.representatives
      .filter((representative) => !representative.linkedBeneficialOwnerId)
      .map((representative) => ({ representativeId: representative.id })),
  ];
}

/**
 * GWG-SELF-ONBOARDING-001: Hat eine Person mehrere aktuelle Ausweise oder einer mehr als zwei
 * Dateien, kann der Mandant den Entwurf nicht öffnen. Was gilt, legt die Kanzlei fest, nicht
 * das Formular.
 */
export function inviteIdentityProblems(
  client: InviteIdentityClient,
  source: InviteIdentitySource,
): Set<InviteIdentityProblem> {
  return new Set(
    inviteIdentitySubjects(client, source).flatMap((subject) => {
      const problem = inviteIdentityProblem(currentIdentityRows(source.idDocuments, subject));
      return problem ? [problem] : [];
    }),
  );
}
