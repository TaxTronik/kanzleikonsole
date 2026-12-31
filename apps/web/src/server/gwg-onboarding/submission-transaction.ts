import type { TxClient } from '@taxtronik/db';
import { LesedienstFehler } from '@taxtronik/lesedienst/fehler';
import type { IdentityViewport } from '@/lib/gwg/identity-viewport';
import { ActionError } from '@/server/actions/action-error';
import {
  IdentitySourceStorageError,
  type IdentityPdfPageCounts,
  type IdentityViewSelection,
} from '@/server/gwg/identity-source';
import { countGranted, type ConsentSelections } from '@/server/privacy/consent';
import {
  ConsentDisplayChangedError,
  resolveConsentSelections,
} from '@/server/privacy/consent-catalog';
import { invalidOnboardingDraftRevisionTx } from './draft';
import type { GwgOnboardingLegalEntityDeclaration } from './legal-entity-submission';
import { toBeneficialOwnerSnapshot } from './owner-submission';
import type { GwgOnboardingRepresentativeInput } from './representative-submission';
import { loadGuestPrivacyTx } from './service';
import { toClientMasterSnapshot, type OnboardingMasterDataInput } from './submission-master-data';
import type { OnboardingExtraDocument, OnboardingSubmissionOwner } from './submission-validation';

// =============================================================================
// Einreichung der Selbstauskunft (GWG-SELF-ONBOARDING-001)
//
// Die Anwendung prüft das Format der Angaben, rendert den Datenschutzhinweis und löst die
// Einwilligungen auf. Alles andere geschieht in app.gwg_guest_submit in einem Schritt: Einmaligkeit
// der Einladung, Stammdaten, Personen, Ausweise, Protokoll, Hinweis an die Kanzlei und
// Einwilligung. Was die Kanzlei zum Mandanten gespeichert hat, liest dieser Prozess nicht.
// =============================================================================

export class BoundInviteDraftChangedError extends Error {}

export class InviteSupersededError extends Error {}

/** Ein anderes Gerät hat den Zwischenstand nach dem Laden dieses Fensters geändert. */
export class OnboardingDraftConflictError extends Error {}

export class OnboardingIdentitySetConflictError extends Error {}

/** Datenschutzhinweise der Kanzlei unvollständig — UI-taugliche Meldung (F-03). */
export class PrivacyConfigIncompleteError extends ActionError {
  constructor() {
    super(
      'Die Datenschutzhinweise sind noch unvollständig. Bitte wenden Sie sich an die einladende Stelle.',
    );
    this.name = 'PrivacyConfigIncompleteError';
  }
}

export interface OnboardingSubmission {
  /** Zwischenstand, auf dem die Angaben aufbauen (0 = keiner). */
  draftRevision: number;
  master: OnboardingMasterDataInput;
  legalEntity: GwgOnboardingLegalEntityDeclaration;
  owners: OnboardingSubmissionOwner[];
  representatives: GwgOnboardingRepresentativeInput[];
  extraDocuments: OnboardingExtraDocument[];
  consent: {
    signedByName: string;
    selections: ConsentSelections;
    displayRevision: string;
  };
}

/** Ausweisangaben; bei einer Vertretung sind sie im Typ optional, das Schema verlangt sie. */
type PersonIdentity = OnboardingSubmissionOwner | GwgOnboardingRepresentativeInput;

function peopleWithIdentity(
  submission: Pick<OnboardingSubmission, 'owners' | 'representatives'>,
): PersonIdentity[] {
  // Eine verknüpfte Doppelrolle ist eine Person mit einem gemeinsamen Ausweis.
  return [
    ...submission.owners,
    ...submission.representatives.filter((person) => !person.linkedOwnerLocalId),
  ];
}

/**
 * P-13: Dateien und Ansichten genau so, wie die Einreichung sie prüft, für die Vorabzählung von
 * PDF-Seiten.
 */
export function onboardingIdentityViewSelections(
  submission: Pick<OnboardingSubmission, 'owners' | 'representatives'>,
): IdentityViewSelection[] {
  return peopleWithIdentity(submission).flatMap((person) => {
    const sides = [
      { documentId: person.idFrontDocumentId, view: person.idFrontViewport },
      { documentId: person.idBackDocumentId, view: person.idBackViewport },
    ];
    const documentIds = new Set(
      sides.flatMap(({ documentId }) => (documentId ? [documentId] : [])),
    );
    return [...documentIds].map((documentId) => ({
      documentId,
      views: sides.flatMap((side): IdentityViewport[] =>
        side.view && side.documentId === documentId ? [side.view] : [],
      ),
    }));
  });
}

function submittedIdentity(person: PersonIdentity) {
  return {
    type: person.idType,
    number: person.idNumber?.trim() || null,
    issuedBy: person.idIssuedBy?.trim() || null,
    issueDate: person.idIssueDate || null,
    expiryDate: person.idExpiryDate || null,
    front: { documentId: person.idFrontDocumentId, view: person.idFrontViewport },
    back: { documentId: person.idBackDocumentId, view: person.idBackViewport },
  };
}

function countedPages(pageCounts: IdentityPdfPageCounts) {
  return Object.fromEntries(
    [...pageCounts.values()].flatMap(({ versionId, sha256, outcome }) =>
      outcome.ok ? [[versionId, { sha256: sha256.toString('hex'), pages: outcome.pages }]] : [],
    ),
  );
}

/** Bindet die Auswahl an exakt die gezeigte Fassung; `null`: Einladung nicht mehr offen. */
async function submittedConsentTx(tx: TxClient, consent: OnboardingSubmission['consent']) {
  const privacy = await loadGuestPrivacyTx(tx);
  if (!privacy) return null;
  const { notice, options, sourceRevision } = privacy;
  if (!notice.complete) throw new PrivacyConfigIncompleteError();
  const selections = resolveConsentSelections(options, consent.selections, {
    enforceRequired: true,
    expectedDisplay: { revision: consent.displayRevision, notice },
  });
  return {
    noticeVersion: notice.version,
    noticeSnapshot: notice.body,
    selections,
    grantedCount: countGranted(selections),
    signedByName: consent.signedByName.trim(),
    displayRevision: consent.displayRevision,
    sourceRevision,
  };
}

/** Kennwörter, mit denen die Datenbank eine Einreichung zurücknimmt. */
type SubmissionConflict = 'DRAFT' | 'REFERENCES' | 'IDENTITY' | 'PAGE_COUNT' | 'CONSENT_DISPLAY';

export type OnboardingSubmissionResult =
  /** `notificationError`: Eingereicht, nur der Hinweis an die Kanzlei ist gescheitert. */
  | { result: 'SUBMITTED'; notificationError: string | null }
  | { result: 'INVALID' | 'STALE' | 'SUPERSEDED' }
  | { result: 'CONFLICT'; code: SubmissionConflict };

/**
 * Reicht die Selbstauskunft im Einladungskontext ein. Der Aufrufer übersetzt das Ergebnis erst
 * nach dem Commit in eine Meldung (`assertSubmitted`): Ein fachlich veralteter Link wird dabei
 * dauerhaft entwertet.
 */
export async function submitOnboardingTx(
  tx: TxClient,
  submission: OnboardingSubmission,
  context: {
    ip: string | null;
    userAgent: string | null;
    /** P-13: vor der Transaktion ermittelte PDF-Seitenzahlen der Ausweisquellen. */
    pageCounts: IdentityPdfPageCounts;
  },
): Promise<OnboardingSubmissionResult> {
  const consent = await submittedConsentTx(tx, submission.consent);
  if (!consent) return { result: 'INVALID' };
  const payload = {
    draftRevision: submission.draftRevision,
    ignoredDraftRevision: await invalidOnboardingDraftRevisionTx(tx),
    master: toClientMasterSnapshot(submission.master),
    noRegisterEntry: submission.legalEntity?.noRegisterEntry ?? null,
    owners: submission.owners.map((owner) => ({
      localId: owner.localId,
      ...toBeneficialOwnerSnapshot(owner),
      identity: submittedIdentity(owner),
    })),
    representatives: submission.representatives.map((representative) => ({
      localId: representative.localId,
      fullName: representative.fullName.trim(),
      linkedOwnerLocalId: representative.linkedOwnerLocalId || null,
      identityAssistedFields: representative.identityAssistedFields,
      identity: representative.linkedOwnerLocalId ? null : submittedIdentity(representative),
    })),
    extraDocuments: submission.extraDocuments,
    pageCounts: countedPages(context.pageCounts),
    consent,
  };
  const [row] = await tx.$queryRaw<Array<{ outcome: OnboardingSubmissionResult }>>`
    SELECT app.gwg_guest_submit(
      ${JSON.stringify(payload)}::jsonb, ${context.ip}::inet, ${context.userAgent}::text
    ) AS outcome`;
  return row!.outcome;
}

/**
 * F-05: Speicher- und Lesedienstfehler sind kein geänderter Datenstand; sie laufen unverändert
 * zum Fehler-Mapping der Action (Log + eigene Meldung).
 */
function pageCountError(pageCounts: IdentityPdfPageCounts): Error {
  const failed = [...pageCounts.values()].flatMap(({ outcome }) =>
    outcome.ok ? [] : [outcome.error],
  )[0];
  return failed instanceof IdentitySourceStorageError || failed instanceof LesedienstFehler
    ? failed
    : new OnboardingIdentitySetConflictError(
        'Die Ausweisansicht passt nicht zur gebundenen Quelle.',
        { cause: failed },
      );
}

/** Wirft den Fehler, der dem Mandanten sagt, warum nichts übermittelt wurde. */
export function assertSubmitted(
  outcome: OnboardingSubmissionResult,
  pageCounts: IdentityPdfPageCounts,
): asserts outcome is Extract<OnboardingSubmissionResult, { result: 'SUBMITTED' }> {
  switch (outcome.result) {
    case 'SUBMITTED':
      return;
    case 'SUPERSEDED':
      throw new InviteSupersededError();
    case 'STALE':
      throw new BoundInviteDraftChangedError();
    case 'INVALID':
      throw new ActionError(
        'Einladung wurde bereits abgeschickt, ist abgelaufen oder nicht mehr gültig.',
      );
    case 'CONFLICT':
      if (outcome.code === 'DRAFT') throw new OnboardingDraftConflictError();
      if (outcome.code === 'CONSENT_DISPLAY') throw new ConsentDisplayChangedError();
      if (outcome.code === 'PAGE_COUNT') throw pageCountError(pageCounts);
      throw new OnboardingIdentitySetConflictError(outcome.code);
  }
}
