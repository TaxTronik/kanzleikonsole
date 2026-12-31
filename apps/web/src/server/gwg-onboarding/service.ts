// =============================================================================
// GwG-Onboarding-Service
//
// Selbstauskunft ohne Portal-Account (GWG-SELF-ONBOARDING-001). Der Mandant hat zum
// Zeitpunkt der Einladung keinen Auth-Kontext; er weist sich mit dem Token aus.
//
// Sicherheits-Modell:
//   - Token (32 Byte random) wird in plain per Mail an den Mandanten verschickt
//   - Hash (SHA-256) wird in `gwg_onboarding_invite.token_hash` gespeichert
//   - Die Anwendung nennt der Datenbank nur den Hash (`withGwgInviteContext`). Einladung,
//     Kanzlei und Mandant bestimmen die Funktionen `app.gwg_guest_*` bei jedem Schritt
//     selbst; sie geben nur frei, was das Formular zeigt (ACCESS-TENANT-RLS-001).
//   - Ablauf: 14 Tage Default
//   - Submit setzt status='SUBMITTED' und schreibt IP+UserAgent als Audit-Trail
// =============================================================================

import { randomBytes } from 'node:crypto';
import type { Client, GwgIdDocumentType } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { BRANDING_SETTING_KEY, instanzNameAusQuellen } from '@taxtronik/db/instanz-name';
import { PRIVACY_NOTICE_SETTING_KEY, toPrivacyConfig } from '@taxtronik/db/privacy-notice';
import { withGwgInviteContext } from '@taxtronik/db/tenant-context';
import { hashToken } from '@/server/auth/token-hash';
import { fullIdentityViewport, identityViewports } from '@/lib/gwg/identity-viewport';
import { log } from '@/server/logger';
import type {
  ConsentServiceProviderSnapshot,
  ResolvedConsentOption,
} from '@/server/privacy/consent';
import {
  CONSENT_OPTIONS_SETTING_KEY,
  resolveConsentOptions,
} from '@/server/privacy/consent-catalog';
import { consentDisplayRevision, visibleConsentOptions } from '@/server/privacy/consent-display';
import { renderNotice, type RenderedNotice } from '@/server/privacy/service';
import { draftDocumentIds, loadOnboardingDraftTx, type LoadedOnboardingDraft } from './draft';
import type { InviteIdentityProblem } from './invite-identity';
import { ownershipShareText } from './ownership-share';
import { splitResidence } from './residence';

export const INVITE_TTL_DAYS = 14;

export function generateInviteToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString('base64url');
  return { raw, hash: hashToken(raw) };
}

export { hashToken as hashInviteToken };

/** Offene Einladung des Tokens: Kennungen für Vorprüfung, Ablagepfad und Serverlog. */
export interface GuestInvite {
  inviteId: string;
  tenantId: string;
  clientId: string;
  clientKind: Client['kind'];
  /** Geprüfte Uploads dieser Einladung und aktuelle Nachweise ihres Entwurfs. */
  documentIds: string[];
  /** Uploads, deren Virenprüfung noch läuft. */
  pendingDocumentIds: string[];
}

/**
 * `null`, wenn der Token keine offene Einladung (mehr) öffnet. Mit `checkBinding` zählt auch,
 * ob der gebundene Stand noch gilt; ein veralteter Link wird dabei entwertet.
 */
export async function loadGuestInviteTx(
  tx: TxClient,
  { checkBinding }: { checkBinding: boolean },
): Promise<GuestInvite | null> {
  const [row] = await tx.$queryRaw<Array<{ invite: GuestInvite | null }>>`
    SELECT app.gwg_guest_invite(${checkBinding}) AS invite`;
  return row?.invite ?? null;
}

export interface LoadedInvite {
  inviteId: string;
  inviteName: string;
  client: Pick<Client, 'id' | 'name' | 'kind' | 'street' | 'postalCode' | 'city' | 'countryIso'>;
  /** Uploads dieser Einladung ohne die, die die Virenprüfung abgewiesen hat. */
  uploadIds: string[];
  draft: LoadedInviteDraft | null;
}

interface LoadedInviteFile {
  documentId: string;
  fileName: string;
  versionId?: string;
  viewport?: import('@/lib/gwg/identity-viewport').IdentityViewport;
}

export interface LoadedInviteDraftOwner {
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
  isPep: boolean;
  idType: 'PERSONALAUSWEIS' | 'REISEPASS';
  idNumber: string;
  idIssuedBy: string;
  idIssueDate: string;
  idExpiryDate: string;
  idFront: LoadedInviteFile | null;
  idBack: LoadedInviteFile | null;
}

export interface LoadedInviteDraftRepresentative {
  id: string;
  fullName: string;
  linkedOwnerId: string | null;
  idType: 'PERSONALAUSWEIS' | 'REISEPASS';
  idNumber: string;
  idIssuedBy: string;
  idIssueDate: string;
  idExpiryDate: string;
  idFront: LoadedInviteFile | null;
  idBack: LoadedInviteFile | null;
}

export interface LoadedInviteDraft {
  checkId: string;
  noRegisterEntry: boolean | null;
  owners: LoadedInviteDraftOwner[];
  representatives: LoadedInviteDraftRepresentative[];
  extraDocuments: Array<
    LoadedInviteFile & {
      type:
        | 'HANDELSREGISTERAUSZUG'
        | 'GESELLSCHAFTSVERTRAG'
        | 'TRANSPARENZREGISTER_AUSZUG'
        | 'VOLLMACHT'
        | 'SONSTIGES';
    }
  >;
}

/** Datei einer Ausweisseite, wie `app.gwg_guest_identity` sie liefert. */
interface GuestIdentityFile {
  documentId: string;
  fileName: string;
  viewports: unknown;
  /** Neueste Fassung, wenn sie geprüft und gespeichert ist. */
  versionId: string | null;
}

interface GuestIdentity {
  type?: GwgIdDocumentType;
  number?: string | null;
  issuedBy?: string | null;
  issueDate?: string | null;
  expiryDate?: string | null;
  front?: GuestIdentityFile;
  back?: GuestIdentityFile;
}

/** Vorbelegung aus dem gebundenen Prüfentwurf (`app.gwg_guest_form`). */
interface GuestForm {
  checkId: string;
  noRegisterEntry: boolean | null;
  owners: Array<{
    id: string;
    fullName: string;
    birthDate: string | null;
    birthPlace: string | null;
    nationality: string | null;
    residence: string | null;
    ownershipPct: string | null;
    shareNote: string | null;
    isPep: boolean;
    identity: GuestIdentity;
  }>;
  representatives: Array<{
    id: string;
    fullName: string;
    linkedOwnerId: string | null;
    identity: GuestIdentity | null;
  }>;
  extraDocuments: LoadedInviteDraft['extraDocuments'];
}

function loadedIdentityFile(
  file: GuestIdentityFile | undefined,
  side: 'front' | 'back',
): LoadedInviteFile | null {
  if (!file?.versionId) return null;
  const stored = identityViewports(file.viewports);
  if (
    file.viewports != null &&
    (!Array.isArray(file.viewports) || file.viewports.length !== stored.length)
  )
    return null;
  const saved = stored.find((view) => view.side === side);
  if ((stored.length && !saved) || (saved && saved.versionId !== file.versionId)) return null;
  // Legacy distinct originals get a source binding without requiring OCR.
  const viewport = saved ?? fullIdentityViewport(file.versionId, side);
  return {
    documentId: file.documentId,
    fileName: file.fileName,
    versionId: file.versionId,
    viewport,
  };
}

/** Ohne Ausweis (`null` bei einer Doppelrolle) beginnen die Felder leer. */
function loadedIdentity(identity: GuestIdentity | null) {
  const idType: 'PERSONALAUSWEIS' | 'REISEPASS' =
    identity?.type === 'REISEPASS' ? 'REISEPASS' : 'PERSONALAUSWEIS';
  return {
    idType,
    idNumber: identity?.number ?? '',
    idIssuedBy: identity?.issuedBy ?? '',
    idIssueDate: identity?.issueDate ?? '',
    idExpiryDate: identity?.expiryDate ?? '',
    idFront: loadedIdentityFile(identity?.front, 'front'),
    idBack: loadedIdentityFile(identity?.back, 'back'),
  };
}

function loadedDraft(form: GuestForm): LoadedInviteDraft {
  return {
    checkId: form.checkId,
    noRegisterEntry: form.noRegisterEntry,
    owners: form.owners.map((owner) => ({
      id: owner.id,
      fullName: owner.fullName,
      birthDate: owner.birthDate ?? '',
      birthPlace: owner.birthPlace ?? '',
      nationality: owner.nationality ?? '',
      ...splitResidence(owner.residence),
      sharePercent: ownershipShareText(owner),
      isPep: owner.isPep,
      ...loadedIdentity(owner.identity),
    })),
    representatives: form.representatives.map((representative) => ({
      id: representative.id,
      fullName: representative.fullName,
      linkedOwnerId: representative.linkedOwnerId,
      ...loadedIdentity(representative.identity),
    })),
    extraDocuments: form.extraDocuments,
  };
}

// S-5: Einheitliche Fehlermeldung für alle „Token nicht nutzbar"-Zustände
// (nicht gefunden / cancelled / submitted / expired). Vorher konnten vier
// unterscheidbare Texte den Token-Lifecycle gegenüber einem Angreifer mit
// abgegriffenem Token (Mail-Log, Browser-History) leaken. Symmetrisch zum
// PoA-GENERIC_TOKEN_ERROR-Pattern. Exportiert, damit auch der Rate-Limit-
// Pfad der Page dieselbe Ansicht rendert (kein Token-Probing-Orakel).
export const GENERIC_TOKEN_ERROR = 'Einladung ungültig oder nicht mehr verfügbar.';

type OpenedInvite =
  | { inviteId: string; problem: InviteIdentityProblem }
  | (Omit<LoadedInvite, 'draft'> & { problem?: undefined; form: GuestForm | null });

export async function loadInviteByRawToken(
  rawToken: string,
): Promise<{ ok: true; invite: LoadedInvite } | { ok: false; error: string }> {
  if (!rawToken || rawToken.length < 10) {
    return { ok: false, error: GENERIC_TOKEN_ERROR };
  }
  const [row] = await withGwgInviteContext(
    hashToken(rawToken),
    (tx) => tx.$queryRaw<Array<{ opened: OpenedInvite | null }>>`
      SELECT app.gwg_guest_open() AS opened`,
  );
  const opened = row?.opened;
  if (!opened) return { ok: false, error: GENERIC_TOKEN_ERROR };
  if (opened.problem) {
    // Der Zwei-Seiten-Wizard darf mehrere getrennte Ausweissätze niemals
    // heuristisch mischen oder beim Submit implizit entfernen. F-05: Die
    // Kanzlei erfährt über das Log, warum die Einladung nicht öffnet
    // (Fehlercode, keine Personendaten).
    log.warn(
      {
        component: 'gwg-onboarding',
        inviteId: opened.inviteId,
        err: `GWG_BOUND_DRAFT_IDENTITY_${opened.problem}`,
      },
      'gwg-onboarding: Entwurf der Einladung nicht ladbar',
    );
    return { ok: false, error: GENERIC_TOKEN_ERROR };
  }
  const { inviteId, inviteName, client, uploadIds, form } = opened;
  return {
    ok: true,
    invite: {
      inviteId,
      inviteName,
      client,
      uploadIds,
      draft: form && loadedDraft(form),
    },
  };
}

/** Datenschutzhinweise und Einwilligungen der Kanzlei, wie der Mandant sie sieht. */
export interface GuestPrivacy {
  /** E21: Name der Instanz statt „Kanzlei“ (zentrale Quelle, auch für den Kopf). */
  instanzName: string;
  notice: RenderedNotice;
  /** Katalog der Kanzlei, auch nicht angebotene Einträge; leer bei unvollständigem Hinweis. */
  options: ResolvedConsentOption[];
  /**
   * Nur aktuell angebotene und vollständig auflösbare Optionen. Eine verwaiste
   * Dienstleister-Verknüpfung muss zuerst im ACP repariert werden und darf den Mandanten nicht
   * erst beim finalen Absenden scheitern lassen.
   */
  visibleOptions: ResolvedConsentOption[];
  displayRevision: string;
  /** Stand der Angaben, aus denen gerendert wurde; die Einreichung vergleicht ihn. */
  sourceRevision: string;
}

interface GuestPrivacySource {
  tenantName: string | null;
  settings: Record<string, unknown>;
  recipients: Array<{ name: string; category: string }>;
  optionProviders: ConsentServiceProviderSnapshot[];
  revision: string;
}

/** `null`, wenn die Einladung nicht mehr offen ist. */
export async function loadGuestPrivacyTx(tx: TxClient): Promise<GuestPrivacy | null> {
  const [row] = await tx.$queryRaw<Array<{ source: GuestPrivacySource | null }>>`
    SELECT app.gwg_guest_privacy() AS source`;
  const source = row?.source;
  if (!source) return null;
  const { tenantName, settings, recipients, optionProviders } = source;
  const notice = renderNotice({
    tenantName,
    config: toPrivacyConfig(settings[PRIVACY_NOTICE_SETTING_KEY]),
    providers: recipients,
  });
  const options = notice.complete
    ? resolveConsentOptions(settings[CONSENT_OPTIONS_SETTING_KEY], optionProviders)
    : [];
  const visibleOptions = visibleConsentOptions(options);
  return {
    instanzName: instanzNameAusQuellen({ tenantName, branding: settings[BRANDING_SETTING_KEY] }),
    notice,
    options,
    visibleOptions,
    displayRevision: consentDisplayRevision(notice, visibleOptions),
    sourceRevision: source.revision,
  };
}

/** Was die Seite neben der geöffneten Einladung zeigt; `null`, wenn sie nicht mehr offen ist. */
export async function loadOnboardingDisplay(
  rawToken: string,
  invite: Pick<LoadedInvite, 'uploadIds' | 'draft'>,
): Promise<{ privacy: GuestPrivacy; savedDraft: LoadedOnboardingDraft | null } | null> {
  return withGwgInviteContext(hashToken(rawToken), async (tx) => {
    const privacy = await loadGuestPrivacyTx(tx);
    if (!privacy) return null;
    // Zwischenstand (GWG-SELF-ONBOARDING-001): Verweise nur auf finalisierte
    // Uploads dieser Einladung oder Belege des gebundenen Prüfentwurfs.
    const savedDraft = await loadOnboardingDraftTx(
      tx,
      new Set([...invite.uploadIds, ...draftDocumentIds(invite.draft)]),
    );
    return { privacy, savedDraft };
  });
}
