import type { EditableRepresentative } from './identity-subjects-context';
import {
  adoptPage,
  applySave,
  discardInput,
  dismissConflict,
  hasOpenInput,
  latestVersion,
  openDraft,
  shownRecord,
  type PageVersion,
  type RecordDraft,
  type RecordRules,
} from './record-draft';

/** Rollen einer Person; die Kennungen unterscheiden eine entfernte und neu vergebene Rolle. */
export interface PersonRoles {
  representativeId: string | null;
  ownerId: string | null;
  isRepresentative: boolean;
  isOwner: boolean;
  /** Vertretungen des Rechtsträgers; der Bereich sendet sie mit und ändert nur diese Person. */
  representatives: EditableRepresentative[];
}

export interface OwnerValue {
  id: string;
  fullName: string;
  birthDate: string;
  birthPlace: string;
  residence: string;
  nationality: string;
  ownershipPct: string;
  /** Anteil im Wortlaut der Selbstauskunft, wenn er keine Prozentangabe ist. */
  shareNote?: string | null;
  isPep: boolean;
  revision: string;
}

/** Angaben einer wirtschaftlich berechtigten Person; hier änderbar ist nur der Anteil. */
export interface OwnerShare extends Omit<OwnerValue, 'id' | 'shareNote' | 'revision'> {
  /** Rolle, zu der der Anteil gehört: die Berechtigung oder die Vertretung, die sie erhält. */
  roleId: string | null;
}

export interface PersonRolesPage {
  roles: PageVersion<PersonRoles>;
  share: PageVersion<OwnerShare>;
}

export interface PersonRolesState {
  editing: boolean;
  roles: RecordDraft<PersonRoles>;
  share: RecordDraft<OwnerShare>;
  /** Eingegebener Anteil, dessen Rolle ein fremder Stand ersetzt hat, bis der Hinweis endet. */
  lostShare: { ownershipPct: string } | null;
  /** Kennung einer neu vergebenen Vertreterrolle; sie bleibt beim Wiederholen dieselbe. */
  newRepresentativeId: string;
}

/** Hat die Person inzwischen andere Rollen, ist die Wahl überholt. */
export const ROLE_RULES: RecordRules<PersonRoles> = {
  onForeignChange: 'replace',
  fields: ['representativeId', 'ownerId'],
};

/** Gleicher Anteil unabhängig von der Schreibweise (`50` und `50.00`). */
export function sameShare(left: unknown, right: unknown): boolean {
  return left === right || (left !== '' && right !== '' && Number(left) === Number(right));
}

export const SHARE_RULES: RecordRules<OwnerShare> = {
  onForeignChange: 'hold',
  fields: ['ownershipPct'],
  same: sameShare,
};

/** Mit einer anderen Rolle gehört die Eingabe zu einem Formular, das es nicht mehr gibt. */
const SHARE_OF_OTHER_ROLE: RecordRules<OwnerShare> = {
  ...SHARE_RULES,
  onForeignChange: 'replace',
  fields: ['roleId'],
};

const NO_OWNER: Omit<OwnerShare, 'roleId'> = {
  fullName: '',
  birthDate: '',
  birthPlace: '',
  residence: '',
  nationality: '',
  ownershipPct: '',
  isPep: false,
};

export function personRolesPage(
  page: { revision: string; loadedAt: number; representatives: EditableRepresentative[] },
  representativeId: string | null,
  owner: OwnerValue | null,
): PersonRolesPage {
  const { revision, loadedAt, representatives } = page;
  const ownerId = owner?.id ?? null;
  const isRepresentative = representativeId !== null;
  const isOwner = ownerId !== null;
  return {
    roles: {
      value: { representativeId, ownerId, isRepresentative, isOwner, representatives },
      revision,
      loadedAt,
    },
    share: {
      value: { ...NO_OWNER, ...owner, roleId: ownerId ?? representativeId },
      revision: owner?.revision ?? '',
      loadedAt,
    },
  };
}

export function openPersonRoles({ roles, share }: PersonRolesPage): PersonRolesState {
  return {
    editing: false,
    roles: openDraft(roles),
    share: openDraft(share),
    lostShare: null,
    newRepresentativeId: crypto.randomUUID(),
  };
}

export function hasOpenShare({ share }: PersonRolesState): boolean {
  return hasOpenInput(share, SHARE_RULES);
}

/**
 * Neuer Stand der Seite. Hat die Person andere Rollen, schließt sich der Bereich. Er bleibt
 * offen, solange darin ein eingegebener Anteil derselben Berechtigung nicht gespeichert ist.
 */
export function adoptPersonRoles(state: PersonRolesState, page: PersonRolesPage): PersonRolesState {
  const roles = adoptPage(state.roles, page.roles, ROLE_RULES);
  const sameRole = latestVersion(state.share).value.roleId === page.share.value.roleId;
  const share = adoptPage(state.share, page.share, sameRole ? SHARE_RULES : SHARE_OF_OTHER_ROLE);
  const lost = share.conflict?.kind === 'replaced' ? share.conflict.lost.ownershipPct : undefined;
  const next = {
    ...state,
    roles,
    share: sameRole ? share : dismissConflict(share),
    // Eigenes Feld: Die nächste Fassung derselben Rolle nimmt den Hinweis nicht zurück.
    lostShare: lost ? { ownershipPct: lost } : state.lostShare,
  };
  // `replace` nennt jeden Wechsel der Rollen mit einem neuen Konflikt.
  if (roles.conflict === state.roles.conflict) return next;
  return {
    ...next,
    editing: state.editing && sameRole && hasOpenShare(next),
    newRepresentativeId: crypto.randomUUID(),
  };
}

interface SaveResult {
  revision?: string;
  savedAt?: number;
}

/** Die Rollen sind gespeichert; ein zweites Speichern baut schon auf ihnen auf. */
export function saveRoles(
  state: PersonRolesState,
  representatives: EditableRepresentative[],
  { revision, savedAt }: SaveResult,
): PersonRolesState {
  const { stored } = state.roles;
  const own = representatives.find((entry) => entry.linkedBeneficialOwnerId === stored.ownerId);
  const value = {
    ...stored,
    representativeId: own?.id ?? null,
    isRepresentative: own !== undefined,
    representatives,
  };
  return {
    ...state,
    editing: hasOpenShare(state),
    roles: applySave(state.roles, { value, revision, savedAt }),
    newRepresentativeId: crypto.randomUUID(),
  };
}

/** Die Doppelrolle ist gespeichert. Ihre Kennung und Revision bringt der nächste Seitenstand. */
export function saveOwnerRole(
  state: PersonRolesState,
  savedAt: number | undefined,
): PersonRolesState {
  const { roles, share } = state;
  return {
    ...state,
    editing: false,
    roles: applySave(roles, { value: { ...roles.stored, isOwner: true }, savedAt }),
    share: applySave(share, { value: shownRecord(share), savedAt }),
  };
}

export function closePersonRoles(state: PersonRolesState): PersonRolesState {
  const { roles, share } = state;
  return { ...state, editing: false, roles: discardInput(roles), share: discardInput(share) };
}

/** Vertretungen des Rechtsträgers mit der gewählten Rolle dieser Person. */
export function submittedRepresentatives(
  { roles: { stored, input }, newRepresentativeId }: PersonRolesState,
  owner: OwnerValue | null,
) {
  const { representativeId } = stored;
  const isRepresentative = input.isRepresentative ?? stored.isRepresentative;
  const kept = stored.representatives.map((entry) => ({ ...entry, isNew: false }));
  if (representativeId) {
    return kept
      .filter((entry) => isRepresentative || entry.id !== representativeId)
      .map((entry, position) => ({ ...entry, position }));
  }
  if (!isRepresentative || !owner) return kept;
  return [
    ...kept,
    {
      id: newRepresentativeId,
      fullName: owner.fullName,
      position: kept.length,
      linkedBeneficialOwnerId: owner.id,
      isNew: true,
    },
  ];
}
