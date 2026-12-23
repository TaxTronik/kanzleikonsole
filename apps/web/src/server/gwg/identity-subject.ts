export interface IdentitySubjectSource {
  clientId: string;
  clientName: string;
  clientKind: 'NATPERS' | 'JURPERS' | 'PERSGES';
  representatives: Array<
    {
      id: string;
      fullName: string;
      position: number;
      linkedBeneficialOwnerId?: string | null;
    } & Partial<IdentityPersonDetails>
  >;
  beneficialOwners: Array<
    { id: string; fullName: string; birthDate: Date | string | null } & Partial<
      Omit<IdentityPersonDetails, 'birthDate'>
    >
  >;
}

export interface IdentityPersonDetails {
  birthDate: Date | string | null;
  birthPlace: string | null;
  residence: string | null;
  nationality: string | null;
}

export type IdentitySubjectKind = 'NATURAL_CLIENT' | 'REPRESENTATIVE' | 'BENEFICIAL_OWNER';

export interface IdentitySubjectOption {
  key: string;
  id: string;
  kind: IdentitySubjectKind;
  name: string;
  roles: Array<'MANDANT' | 'VERTRETUNGSBERECHTIGT' | 'WIRTSCHAFTLICH_BERECHTIGT'>;
  position?: number;
  birthDateLabel?: string;
  linkedBeneficialOwnerId?: string;
  linkedRepresentativeId?: string;
  /** Personenangaben, mit denen der Ausweis verglichen wird (`identityPersonState`). */
  personState: string;
}

export interface PersistedIdentityAssignment {
  naturalClientSubjectId: string | null;
  beneficialOwnerSubjectId: string | null;
  representativeSubjectId: string | null;
}

export function identitySubjectRoleLabel(option: IdentitySubjectOption): string {
  return option.roles
    .map((role) => {
      if (role === 'MANDANT') return 'Mandant';
      if (role === 'WIRTSCHAFTLICH_BERECHTIGT') {
        return [
          'wirtschaftlich berechtigt',
          option.birthDateLabel ? `geb. ${option.birthDateLabel}` : null,
          option.position === undefined ? null : `Eintrag ${option.position + 1}`,
        ]
          .filter(Boolean)
          .join(' · ');
      }
      return option.position === undefined
        ? 'vertretungsberechtigt'
        : `vertretungsberechtigt · Eintrag ${option.position + 1}`;
    })
    .join(', ');
}

/** Leerzeichen am Rand und mehrfache im Namen unterscheiden keine Personen. */
export function cleanName(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

/**
 * GWG-REPRESENTATIVE-AUTHORITY-001: Die Selbstauskunft kann unter derselben ID eine
 * andere Person nennen. Was die Kanzlei zu ihr gespeichert hat (nicht abgefragte
 * Angaben, bisheriger Ausweis), gilt nur weiter, wenn der Name gleich bleibt;
 * Schreibweise und Leerraum zählen nicht.
 */
export function isSamePersonName(storedName: string, submittedName: string): boolean {
  const [stored, submitted] = [storedName, submittedName].map((name) =>
    cleanName(name).toLocaleLowerCase('de-DE'),
  );
  return stored === submitted;
}

/**
 * Stand der Personenangaben, gegen die ein Ausweis geprüft wird. Der Browser sendet den
 * angezeigten Stand mit; bestätigt wird nur, wenn der Server denselben kennt.
 */
export function identityPersonState(
  person: { fullName: string } & Partial<IdentityPersonDetails>,
): string {
  const { birthDate, birthPlace, residence, nationality } = person;
  return JSON.stringify([
    cleanName(person.fullName),
    birthDate instanceof Date ? birthDate.toISOString().slice(0, 10) : birthDate || null,
    birthPlace?.trim() || null,
    residence?.trim() || null,
    nationality?.trim() || null,
  ]);
}

/**
 * Ändern sich Angaben, gegen die der Ausweis geprüft wurde? Verglichen wird wie in den
 * Triggern der Datenbank; nur eine andere Schreibweise desselben Namens zählt nicht, weil
 * beim Speichern die vorhandene bleibt (`storedSpelling`).
 */
export function personIdentityChanged(
  before: { fullName: string } & IdentityPersonDetails,
  after: { fullName: string } & IdentityPersonDetails,
): boolean {
  return (
    cleanName(before.fullName) !== cleanName(after.fullName) ||
    dateOnly(before.birthDate) !== dateOnly(after.birthDate) ||
    (before.birthPlace ?? '') !== (after.birthPlace ?? '') ||
    (before.residence ?? '') !== (after.residence ?? '') ||
    (before.nationality ?? '') !== (after.nationality ?? '')
  );
}

function dateOnly(value: Date | string | null): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : (value ?? '');
}

/** Person in einer Auswahl: Name und erfasste Rollen. */
export function identitySubjectText(option: IdentitySubjectOption): string {
  return `${option.name} — ${identitySubjectRoleLabel(option)}`;
}

export function formatBirthDate(value: Date | string | null): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return undefined;
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * Bei einer natürlichen Person als Mandant stehen Geburtsdatum, Geburtsort, Wohnsitz und
 * Staatsangehörigkeit nur bei den zur Prüfung erfassten Personen. Die Seite zeigt sie alle
 * und verknüpft keine davon mit dem Mandanten; deshalb zählen auch hier alle.
 */
function naturalClientState(source: IdentitySubjectSource): string {
  const recorded = source.beneficialOwners.map(identityPersonState).sort();
  // Kein Zeilenumbruch als Trenner: Browser senden ihn als CRLF.
  return [identityPersonState({ fullName: source.clientName }), ...recorded].join(',');
}

/** Derselbe Stand, nachdem eine der erfassten Personen entfernt wurde. */
export function naturalClientStateWithout(
  state: string,
  person: { fullName: string } & IdentityPersonDetails,
): string {
  const [client, ...recorded] = (JSON.parse(`[${state}]`) as unknown[]).map((entry) =>
    JSON.stringify(entry),
  );
  const index = recorded.indexOf(identityPersonState(person));
  return [client, ...recorded.filter((_, position) => position !== index)].join(',');
}

/**
 * Liefert nur persistierte Personen-UUIDs aus dem aktuellen GwG-Snapshot.
 * Namen werden absichtlich weder als Schluessel verwendet noch dedupliziert:
 * zwei gleichnamige Vertreter bleiben zwei eindeutig auswaehlbare Personen.
 * Bei natuerlichen Mandanten ist ausschliesslich der Mandant selbst zulaessig.
 */
export function identitySubjectOptions(source: IdentitySubjectSource): IdentitySubjectOption[] {
  if (source.clientKind === 'NATPERS') {
    const name = cleanName(source.clientName);
    return name
      ? [
          {
            key: `client:${source.clientId}`,
            id: source.clientId,
            kind: 'NATURAL_CLIENT',
            name,
            roles: ['MANDANT'],
            personState: naturalClientState(source),
          },
        ]
      : [];
  }

  const representatives = [...source.representatives]
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .flatMap((representative): IdentitySubjectOption[] => {
      const name = cleanName(representative.fullName);
      const linkedOwner = representative.linkedBeneficialOwnerId
        ? source.beneficialOwners.find(
            (owner) => owner.id === representative.linkedBeneficialOwnerId,
          )
        : null;
      return name
        ? [
            {
              key: `representative:${representative.id}`,
              id: representative.id,
              kind: 'REPRESENTATIVE',
              name,
              roles: linkedOwner
                ? ['VERTRETUNGSBERECHTIGT', 'WIRTSCHAFTLICH_BERECHTIGT']
                : ['VERTRETUNGSBERECHTIGT'],
              position: representative.position,
              birthDateLabel: linkedOwner ? formatBirthDate(linkedOwner.birthDate) : undefined,
              linkedBeneficialOwnerId: linkedOwner?.id,
              personState: identityPersonState(linkedOwner ?? representative),
            },
          ]
        : [];
    });
  const owners = source.beneficialOwners.flatMap((owner, position): IdentitySubjectOption[] => {
    const name = cleanName(owner.fullName);
    const linkedRepresentative = source.representatives.find(
      (representative) => representative.linkedBeneficialOwnerId === owner.id,
    );
    return name
      ? [
          {
            key: `owner:${owner.id}`,
            id: owner.id,
            kind: 'BENEFICIAL_OWNER',
            name,
            roles: ['WIRTSCHAFTLICH_BERECHTIGT'],
            position,
            birthDateLabel: formatBirthDate(owner.birthDate),
            linkedRepresentativeId: linkedRepresentative?.id,
            personState: identityPersonState(owner),
          },
        ]
      : [];
  });
  return [...representatives, ...owners];
}

/**
 * Für eine ausdrücklich verknüpfte Doppelrolle erscheint genau eine Auswahl:
 * der Vertreter-Datensatz, weil das Verify-Gate diesen Rollenbezug benötigt.
 * Die Owner-Option bleibt intern verfügbar, damit lokale Rollenänderungen ohne
 * Seitenreload neu abgeleitet werden können.
 */
export function selectableIdentitySubjectOptions(
  options: IdentitySubjectOption[],
): IdentitySubjectOption[] {
  return options.filter(
    (option) => !(option.kind === 'BENEFICIAL_OWNER' && option.linkedRepresentativeId),
  );
}

/** Loest einen Browserwert ausschliesslich gegen den aktuellen DB-Snapshot auf. */
export function resolveIdentitySubject(
  source: IdentitySubjectSource,
  subjectKey: string,
): IdentitySubjectOption | null {
  return (
    selectableIdentitySubjectOptions(identitySubjectOptions(source)).find(
      (option) => option.key === subjectKey,
    ) ?? null
  );
}

export function identityAssignmentForSubject(
  subject: IdentitySubjectOption,
): PersistedIdentityAssignment {
  return {
    naturalClientSubjectId: subject.kind === 'NATURAL_CLIENT' ? subject.id : null,
    beneficialOwnerSubjectId: subject.kind === 'BENEFICIAL_OWNER' ? subject.id : null,
    representativeSubjectId: subject.kind === 'REPRESENTATIVE' ? subject.id : null,
  };
}

/**
 * Alle Zuordnungen, unter denen ein Ausweis derselben Person gespeichert sein kann: Bei
 * einer ausdrücklich verknüpften Doppelrolle sind das die Vertreter- und die Owner-ID.
 */
export function samePersonAssignments(
  assignment: PersistedIdentityAssignment,
  representatives: Array<{ id: string; linkedBeneficialOwnerId?: string | null }>,
): PersistedIdentityAssignment[] {
  const linked = representatives.find(
    (representative) =>
      representative.linkedBeneficialOwnerId &&
      (representative.id === assignment.representativeSubjectId ||
        representative.linkedBeneficialOwnerId === assignment.beneficialOwnerSubjectId),
  );
  if (!linked?.linkedBeneficialOwnerId) return [assignment];
  const none = { naturalClientSubjectId: null, beneficialOwnerSubjectId: null };
  return [
    { ...none, representativeSubjectId: linked.id },
    {
      ...none,
      beneficialOwnerSubjectId: linked.linkedBeneficialOwnerId,
      representativeSubjectId: null,
    },
  ];
}

export function subjectKeyForAssignment(assignment: PersistedIdentityAssignment): string | null {
  if (assignment.naturalClientSubjectId) return `client:${assignment.naturalClientSubjectId}`;
  if (assignment.representativeSubjectId) {
    return `representative:${assignment.representativeSubjectId}`;
  }
  if (assignment.beneficialOwnerSubjectId) return `owner:${assignment.beneficialOwnerSubjectId}`;
  return null;
}

/**
 * Ordnet eine persistierte Ausweiszuordnung der in der Personenansicht
 * sichtbaren Identität zu. Bei einer ausdrücklich verknüpften Doppelrolle
 * wird der ausgeblendete Owner-Eintrag ausschließlich über seine stabile
 * Fremdschlüsselbeziehung auf den Vertreter-Eintrag abgebildet.
 */
export function displaySubjectKeyForAssignment(
  assignment: PersistedIdentityAssignment,
  options: IdentitySubjectOption[],
): string | null {
  const persistedKey = subjectKeyForAssignment(assignment);
  return persistedKey ? selectableSubjectKey(persistedKey, options) : null;
}

/**
 * Auswählbare Kennung zu einer Zuordnung: Bei einer ausdrücklich verknüpften
 * Doppelrolle steht der Vertreter-Eintrag für den ausgeblendeten Owner-Eintrag.
 * `null`, wenn die Person nicht mehr erfasst ist.
 */
export function selectableSubjectKey(
  subjectKey: string,
  options: IdentitySubjectOption[],
): string | null {
  const subject = options.find((option) => option.key === subjectKey);
  if (!subject) return null;
  if (subject.kind !== 'BENEFICIAL_OWNER' || !subject.linkedRepresentativeId) return subjectKey;

  const representativeKey = `representative:${subject.linkedRepresentativeId}`;
  return options.some((option) => option.key === representativeKey) ? representativeKey : null;
}

/**
 * Kennung derselben Person nach einer Rollenänderung: Erhält sie die Vertreterrolle,
 * wechselt sie von `owner:` zu `representative:`, verliert sie die Rolle, wieder zurück.
 * Maßgeblich ist allein die gespeicherte Verknüpfung vor und nach der Änderung.
 */
export function followSubjectKey(
  subjectKey: string,
  previous: IdentitySubjectOption[],
  next: IdentitySubjectOption[],
): string | null {
  const current = selectableSubjectKey(subjectKey, next);
  if (current) return current;
  const linkedOwnerId = previous.find(
    (option) => option.key === subjectKey,
  )?.linkedBeneficialOwnerId;
  return linkedOwnerId ? selectableSubjectKey(`owner:${linkedOwnerId}`, next) : null;
}
