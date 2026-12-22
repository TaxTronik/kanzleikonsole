import { normalizeCountryIso } from '@/lib/countries';
import { GWG_ONBOARDING_MASTER_LIMITS } from '@/lib/text-limits';
import { postalCodeError } from '@/server/clients/master-data';
import { GwgOnboardingOwnerSchema } from './owner-submission';
import type { IdentityViewport } from '@/lib/gwg/identity-viewport';
import {
  GwgOnboardingRepresentativeSchema,
  onboardingRepresentativeRoleError,
  type GwgOnboardingRepresentativeInput,
} from './representative-submission';
import { legalEntityEvidenceError } from './legal-entity-submission';

interface WizardDocumentRef {
  documentId: string;
  viewport?: IdentityViewport;
}

export interface WizardOwnerInput {
  id: string;
  fullName: string;
  birthDate: string;
  birthPlace: string;
  nationality: string;
  street: string;
  postalCode: string;
  city: string;
  countryIso: string;
  sharePercent: string;
  isPep: boolean | null;
  idType: 'PERSONALAUSWEIS' | 'REISEPASS';
  idNumber: string;
  idIssuedBy: string;
  idIssueDate: string;
  idExpiryDate: string;
  idFront: WizardDocumentRef | null;
  idBack: WizardDocumentRef | null;
}

export interface WizardRepresentativeInput {
  id: string;
  fullName: string;
  linkedOwnerId: string | null | undefined;
  idType: 'PERSONALAUSWEIS' | 'REISEPASS';
  idNumber: string;
  idIssuedBy: string;
  idIssueDate: string;
  idExpiryDate: string;
  idFront: WizardDocumentRef | null;
  idBack: WizardDocumentRef | null;
}

const REPRESENTATIVE_FIELD_LABELS: Readonly<Record<string, string>> = {
  fullName: 'Vollständiger Name',
  idNumber: 'Ausweisnummer',
  idIssuedBy: 'Ausstellende Behörde',
  idIssueDate: 'Ausstellungsdatum des Ausweises',
  idExpiryDate: 'Gültigkeitsdatum des Ausweises',
  idFrontDocumentId: 'Ausweis Vorderseite',
  idBackDocumentId: 'Ausweis Rückseite',
  idFrontViewport: 'Quellversion der Ausweis Vorderseite (bitte Datei neu auswählen)',
  idBackViewport: 'Quellversion der Ausweis Rückseite (bitte Datei neu auswählen)',
};

function fieldError(prefix: string, path: PropertyKey[], labels: Readonly<Record<string, string>>) {
  const field = String(path[0] ?? '');
  return `${prefix}: ${labels[field] ?? 'Angabe'} fehlt oder ist ungültig.`;
}

function ownerInput(owner: WizardOwnerInput) {
  return {
    ...owner,
    idFrontDocumentId: owner.idFront?.documentId,
    idBackDocumentId: owner.idBack?.documentId,
    idFrontViewport: owner.idFront?.viewport,
    idBackViewport: owner.idBack?.viewport,
  };
}

function representativeInput(
  representative: WizardRepresentativeInput,
  linkedOwner: WizardOwnerInput | null | undefined,
) {
  return {
    localId: representative.id,
    fullName: linkedOwner?.fullName ?? representative.fullName,
    linkedOwnerLocalId: representative.linkedOwnerId,
    idType: representative.idType,
    idNumber: representative.idNumber,
    idIssuedBy: representative.idIssuedBy,
    idIssueDate: representative.idIssueDate,
    idExpiryDate: representative.idExpiryDate,
    idFrontDocumentId: representative.idFront?.documentId ?? null,
    idBackDocumentId: representative.idBack?.documentId ?? null,
    idFrontViewport: representative.idFront?.viewport,
    idBackViewport: representative.idBack?.viewport,
  };
}

export function onboardingRepresentativesStepError(
  clientKind: 'NATPERS' | 'JURPERS' | 'PERSGES',
  owners: WizardOwnerInput[],
  representatives: WizardRepresentativeInput[],
): string | null {
  if (clientKind === 'NATPERS')
    return representatives.length === 0 ? null : 'Keine Vertretung erwartet.';
  if (representatives.length === 0) {
    return 'Mindestens eine vertretungsberechtigte Person ist erforderlich.';
  }

  const parsedRepresentatives: GwgOnboardingRepresentativeInput[] = [];
  for (const [index, representative] of representatives.entries()) {
    const prefix = `Vertretung ${index + 1}`;
    if (representative.linkedOwnerId === undefined) {
      return `${prefix}: Bitte entscheiden Sie ausdrücklich, ob dieselbe Person bereits wirtschaftlich berechtigt ist.`;
    }
    const linkedOwner = representative.linkedOwnerId
      ? owners.find((owner) => owner.id === representative.linkedOwnerId)
      : null;
    if (representative.linkedOwnerId && !linkedOwner) {
      return `${prefix}: Die verknüpfte Person ist nicht mehr vorhanden.`;
    }
    const parsed = GwgOnboardingRepresentativeSchema.safeParse(
      representativeInput(representative, linkedOwner),
    );
    if (!parsed.success) {
      return fieldError(prefix, parsed.error.issues[0]?.path ?? [], REPRESENTATIVE_FIELD_LABELS);
    }
    parsedRepresentatives.push(parsed.data);
  }

  return onboardingRepresentativeRoleError(
    clientKind,
    new Set(owners.map((owner) => owner.id)),
    parsedRepresentatives,
  );
}

export function onboardingLegalEntityStepError(input: {
  clientKind: 'NATPERS' | 'JURPERS' | 'PERSGES';
  noRegisterEntry: boolean | null;
  evidenceTypes: Iterable<string>;
}): string | null {
  return legalEntityEvidenceError(
    input.clientKind,
    input.clientKind === 'NATPERS' || input.noRegisterEntry === null
      ? null
      : { noRegisterEntry: input.noRegisterEntry },
    new Set(input.evidenceTypes),
  );
}

// ---------------------------------------------------------------------------
// Rückmeldung im Personenschritt des Mandanten-Wizards: alle offenen Angaben je
// Person in Alltagssprache, mit dem Abschnitt, in dem sie stehen. Grundlage ist
// derselbe Zod-Vertrag wie beim Submit; nur die Darstellung ist verständlicher.
// ---------------------------------------------------------------------------

export type OnboardingPersonSection = 'role' | 'id' | 'details' | 'share';

export interface OnboardingPersonIssue {
  role: 'owner' | 'representative';
  id: string;
  /** „Person 2“ bzw. „Vertretung 1“. */
  title: string;
  /** Erster Abschnitt mit offener Angabe, in Bearbeitungsreihenfolge. */
  section: OnboardingPersonSection;
  bySection: Partial<Record<OnboardingPersonSection, string[]>>;
  items: string[];
}

const SECTION_ORDER: readonly OnboardingPersonSection[] = ['role', 'id', 'details', 'share'];

const PERSON_FIELDS: Readonly<Record<string, readonly [string, OnboardingPersonSection]>> = {
  fullName: ['Name', 'details'],
  birthDate: ['Geburtsdatum', 'details'],
  birthPlace: ['Geburtsort', 'details'],
  nationality: ['Staatsangehörigkeit', 'details'],
  street: ['Wohnanschrift', 'details'],
  postalCode: ['Wohnanschrift', 'details'],
  city: ['Wohnanschrift', 'details'],
  countryIso: ['Land der Wohnanschrift', 'details'],
  idNumber: ['Ausweisnummer', 'details'],
  idIssuedBy: ['ausstellende Behörde', 'details'],
  idIssueDate: ['Ausstellungsdatum', 'details'],
  idExpiryDate: ['„Gültig bis“', 'details'],
  idFrontDocumentId: ['Foto der Vorderseite', 'id'],
  idBackDocumentId: ['Foto der Rückseite', 'id'],
  idFrontViewport: ['Foto der Vorderseite (bitte neu hochladen)', 'id'],
  idBackViewport: ['Foto der Rückseite (bitte neu hochladen)', 'id'],
  sharePercent: ['Anteil', 'share'],
  isPep: ['Antwort zur PEP-Frage', 'share'],
};

const VIEWPORT_DOCUMENT: Readonly<Record<string, string>> = {
  idFrontViewport: 'idFrontDocumentId',
  idBackViewport: 'idBackDocumentId',
};

interface ContractIssue {
  path: readonly PropertyKey[];
  code: string;
  message: string;
  /** Nur bei `too_big`: Höchstlänge des Textes. */
  maximum?: number | bigint;
}

function issueText(issue: ContractIssue, label: string): string {
  if (issue.code === 'custom') return issue.message;
  return issue.code === 'too_big'
    ? `${label}: höchstens ${issue.maximum} Zeichen`
    : `${label} prüfen`;
}

function personIssue(
  base: Pick<OnboardingPersonIssue, 'role' | 'id' | 'title'>,
  issues: readonly ContractIssue[],
  input: Readonly<Record<string, unknown>>,
): OnboardingPersonIssue | null {
  const bySection: Partial<Record<OnboardingPersonSection, string[]>> = {};
  const isEmpty = (value: unknown) =>
    value == null || (typeof value === 'string' && value.trim() === '');
  for (const issue of issues) {
    const field = String(issue.path[0] ?? '');
    // Ohne Datei ist der fehlende Seitenverweis keine eigene Angabe.
    const document = VIEWPORT_DOCUMENT[field];
    if (document && isEmpty(input[document])) continue;
    const [label, section] = PERSON_FIELDS[field] ?? ['Angabe', 'details'];
    // Fehlt etwas, genügt der Name des Feldes; sonst die konkrete Erklärung
    // (z. B. „Das Ausstellungsdatum darf nicht in der Zukunft liegen.“).
    const text = isEmpty(input[field]) ? label : issueText(issue, label);
    const list = (bySection[section] ??= []);
    if (!list.includes(text)) list.push(text);
  }
  const sections = SECTION_ORDER.filter((section) => bySection[section]?.length);
  if (!sections.length) return null;
  return {
    ...base,
    section: sections[0]!,
    bySection,
    items: sections.flatMap((section) => bySection[section]!),
  };
}

function representativeIssue(
  representative: WizardRepresentativeInput,
  title: string,
  owners: WizardOwnerInput[],
): OnboardingPersonIssue | null {
  const base = { role: 'representative' as const, id: representative.id, title };
  const roleOnly = (item: string): OnboardingPersonIssue => ({
    ...base,
    section: 'role',
    bySection: { role: [item] },
    items: [item],
  });
  if (representative.linkedOwnerId === undefined)
    return roleOnly('Entscheidung, ob die Person bereits wirtschaftlich berechtigt ist');
  const linkedOwner = representative.linkedOwnerId
    ? owners.find((owner) => owner.id === representative.linkedOwnerId)
    : null;
  if (representative.linkedOwnerId && !linkedOwner)
    return roleOnly('Die verknüpfte Person gibt es nicht mehr – bitte neu auswählen');
  const input = representativeInput(representative, linkedOwner);
  const parsed = GwgOnboardingRepresentativeSchema.safeParse(input);
  return parsed.success ? null : personIssue(base, parsed.error.issues, input);
}

/**
 * Alle offenen Angaben des Personenschritts. `general` meldet, was keiner
 * einzelnen Person zuzuordnen ist (keine Person, keine Vertretung, Rollenkonflikt).
 */
export function onboardingPersonIssues(
  clientKind: 'NATPERS' | 'JURPERS' | 'PERSGES',
  owners: WizardOwnerInput[],
  representatives: WizardRepresentativeInput[],
): { persons: OnboardingPersonIssue[]; general: string | null } {
  const persons: OnboardingPersonIssue[] = [];
  for (const [index, owner] of owners.entries()) {
    const input = ownerInput(owner);
    const parsed = GwgOnboardingOwnerSchema.safeParse(input);
    const issue = parsed.success
      ? null
      : personIssue(
          { role: 'owner', id: owner.id, title: `Person ${index + 1}` },
          parsed.error.issues,
          input,
        );
    if (issue) persons.push(issue);
  }
  if (clientKind !== 'NATPERS') {
    for (const [index, representative] of representatives.entries()) {
      const issue = representativeIssue(representative, `Vertretung ${index + 1}`, owners);
      if (issue) persons.push(issue);
    }
  }
  const general =
    owners.length === 0
      ? 'Bitte erfassen Sie mindestens eine wirtschaftlich berechtigte Person.'
      : clientKind !== 'NATPERS' && representatives.length === 0
        ? 'Bitte erfassen Sie mindestens eine vertretungsberechtigte Person.'
        : persons.length
          ? null
          : onboardingRepresentativesStepError(clientKind, owners, representatives);
  return { persons, general };
}

type OnboardingMaster = Record<keyof typeof GWG_ONBOARDING_MASTER_LIMITS, string>;

const MASTER_FIELDS: ReadonlyArray<readonly [keyof OnboardingMaster, string]> = [
  ['companyName', 'Firma / Name'],
  ['street', 'Straße'],
  ['postalCode', 'PLZ'],
  ['city', 'Ort'],
  ['countryIso', 'Land'],
];

/** Erste offene oder unzulässige Angabe der Stammdaten. */
export function onboardingMasterStepError(master: OnboardingMaster): string | null {
  for (const [field, label] of MASTER_FIELDS) {
    if (!master[field].trim()) return `${label} ist erforderlich.`;
    const limit = GWG_ONBOARDING_MASTER_LIMITS[field];
    if (master[field].length > limit) return `${label}: Höchstens ${limit} Zeichen.`;
  }
  return postalCodeError(master.postalCode.trim(), normalizeCountryIso(master.countryIso));
}

const OTHER_INPUT_LABELS: Readonly<Record<string, string>> = {
  owners: 'Personen',
  representatives: 'Gesetzliche Vertretung',
  extraDocuments: 'Weitere Nachweise',
  'consent.signedByName': 'Name der erklärenden Person',
  'consent.noticeAcknowledged': 'Datenschutzhinweise',
};

function inputLabel(path: string): string | null {
  const [group = '', key = '', field = ''] = path.split('.');
  if (group === 'master') {
    return MASTER_FIELDS.find(([name]) => name === key)?.[1] ?? 'Stammdaten';
  }
  if (key && (group === 'owners' || group === 'representatives')) {
    const title = `${group === 'owners' ? 'Person' : 'Vertretung'} ${Number(key) + 1}`;
    const label = PERSON_FIELDS[field]?.[0];
    return label ? `${title}, ${label}` : title;
  }
  return OTHER_INPUT_LABELS[path] ?? OTHER_INPUT_LABELS[group] ?? null;
}

/**
 * Vom Server abgelehnte Angaben mit Feld und Grund, z. B. „Person 1, Anteil:
 * Höchstens 50 Zeichen.“ Die Pfade stammen aus Zwischenstand (`payload.…`) oder
 * Einreichung.
 */
export function onboardingInputProblems(
  fieldErrors: Readonly<Record<string, readonly string[] | undefined>>,
): string[] {
  const problems = Object.entries(fieldErrors).map(([path, messages]) => {
    const reason = messages?.[0] ?? 'Bitte prüfen.';
    const label = inputLabel(path.replace(/^payload\./, ''));
    return label ? `${label}: ${reason}` : reason;
  });
  return [...new Set(problems)];
}

/** Kurzfassung für eine einzeilige Meldung (z. B. beim Übermitteln). */
export function onboardingPersonIssueText(issues: {
  persons: OnboardingPersonIssue[];
  general: string | null;
}): string | null {
  const first = issues.persons[0];
  if (first) return `${first.title}: Bitte noch ergänzen – ${first.items.join(', ')}.`;
  return issues.general;
}
