'use server';

import { z } from 'zod';
import { headers } from 'next/headers';
import { MAX_UPLOAD_BYTES } from '@taxtronik/storage';
import { withGwgInviteContext } from '@taxtronik/db/tenant-context';
import { ANMELDEGRENZEN } from '@/lib/anfragegrenzen';
import { requireProzess } from '@/lib/prozess';
import { uploadFailureCause } from '@/server/documents/journaled-upload';
import { runPortalUpload } from '@/server/documents/portal-upload';
import { readUploadFile } from '@/server/documents/upload-file';
import { requiredCountryIso } from '@/server/actions/country-iso';
import {
  formularPasst,
  parseActionInput,
  type ValidationFailure,
} from '@/server/actions/form-data';
import { ActionError, toActionError } from '@/server/auth/rbac';
import {
  GENERIC_TOKEN_ERROR,
  hashInviteToken,
  loadGuestInviteTx,
  type GuestInvite,
} from '@/server/gwg-onboarding/service';
import { checkRateLimit, checkIpOrGlobalLimit, getClientIp } from '@/server/rate-limit';
import {
  IdentitySourceStorageError,
  identityViewsNeedPageCheck,
  NO_IDENTITY_PDF_PAGE_COUNTS,
  prepareIdentityPdfPageCounts,
  readIdentitySourceBytes,
  type IdentityPdfPageCounts,
} from '@/server/gwg/identity-source';
import { identityPdfPageCountForUpload } from '@/server/gwg/identity-pdf-pages';
import { log } from '@/server/logger';
import { errorWithFields } from '@/lib/field-error-text';
import {
  GWG_ONBOARDING_FILE_NAME_LIMIT,
  GWG_ONBOARDING_MASTER_LIMITS,
  GWG_ONBOARDING_PERSON_LIMITS,
  GWG_ONBOARDING_SIGNATURE_LIMIT,
} from '@/lib/text-limits';
import { postalCodeError } from '@/server/clients/master-data';
import { onboardingInputProblems } from '@/server/gwg-onboarding/wizard-validation';
import { PortalConsentSelectionsSchema } from '@/server/privacy/consent';
import { CONSENT_DISPLAY_CHANGED_MESSAGE } from '@/server/privacy/consent-display';
import { GwgOnboardingOwnerSchema } from '@/server/gwg-onboarding/owner-submission';
import { GwgOnboardingLegalEntityDeclarationSchema } from '@/server/gwg-onboarding/legal-entity-submission';
import {
  GwgOnboardingLocalPersonIdSchema,
  GwgOnboardingRepresentativeSchema,
} from '@/server/gwg-onboarding/representative-submission';
import { validateOnboardingSubmission } from '@/server/gwg-onboarding/submission-validation';
import {
  GwgOnboardingExtraDocumentTypeSchema,
  OnboardingDraftPayloadSchema,
  onboardingDraftRevisionTx,
  saveOnboardingDraftTx,
} from '@/server/gwg-onboarding/draft';
import {
  createGuestUploadTx,
  discardGuestUploadTx,
  loadGuestIdentitySourceTx,
  loadGuestSourcesForPageCheckTx,
} from '@/server/gwg-onboarding/guest-files';
import {
  assertSubmitted,
  BoundInviteDraftChangedError,
  InviteSupersededError,
  OnboardingDraftConflictError,
  OnboardingIdentitySetConflictError,
  onboardingIdentityViewSelections,
  submitOnboardingTx,
  type OnboardingSubmission,
} from '@/server/gwg-onboarding/submission-transaction';

// M4: GwG-Uploads sind enger gecappt als der globale MAX_UPLOAD_BYTES (25 MiB).
// Ausweis-Scans sind typischerweise ≤5 MB; 10 MB ist großzügig für hochauflösende
// PDFs. F-09: Die Datei kommt binär als File in FormData; die Grenze
// (gwgOnboardingFile) steht mit Anzeige und Server-Action-Body-Limit in
// src/lib/upload-limits.mjs.

export interface ActionResult {
  ok: boolean;
  error?: string;
  documentId?: string;
  versionId?: string;
  /** Submit: Ein anderes Gerät hat den Zwischenstand inzwischen geändert. */
  conflict?: true;
}

// F-05: Ein S3-Lesefehler ist vorübergehend und kein geänderter Datenstand.
const IDENTITY_SOURCE_STORAGE_ERROR =
  'Die Ausweisdatei kann gerade nicht geladen werden. Bitte versuchen Sie es in einigen Minuten erneut.';

function logIdentitySourceStorageError(error: IdentitySourceStorageError, action: string): void {
  const cause = error.cause instanceof Error ? error.cause : null;
  log.error(
    {
      component: 'gwg-onboarding',
      action,
      err: error.message,
      causeName: cause?.name ?? null,
      cause: cause?.message ?? (error.cause === undefined ? null : String(error.cause)),
    },
    'gwg-onboarding: Ausweisdatei im Dokumentenspeicher nicht lesbar',
  );
}

/** So lange wartet ein Upload auf die Prüfung des Workers; danach gilt er als angenommen. */
const SCAN_WAIT_MS = 8_000;
const SCAN_POLL_MS = 500;
const SCAN_RUNNING =
  'Die Virenprüfung einer Datei läuft noch. Bitte versuchen Sie es in einer Minute erneut.';

class InviteUploadStateChangedError extends Error {}
class OnboardingDocumentDiscardError extends Error {}

/** S-5: ein Fehler für alle nicht nutzbaren Token-Zustände (kein Lifecycle-Orakel). */
class InviteUnavailableError extends ActionError {
  constructor() {
    super(GENERIC_TOKEN_ERROR);
    this.name = 'InviteUnavailableError';
  }
}

// ----------------------------------------------------------------------------
// Befund 6: Fehler-Mapping für diesen anonymen (Token-)Endpoint. Rohe Prisma-/
// Storage-Meldungen dürfen nicht an Unauthentifizierte durchgereicht werden.
// Bekannte fachliche Fehler → verständliche deutsche Meldung; alles andere
// läuft durch das zentrale toActionError, das Größen-, Speicher- und
// Datenbankfehler über Fehlerklasse bzw. SQLSTATE einordnet (generische Meldung
// + strukturiertes Server-Log, F-03).
// ----------------------------------------------------------------------------
function toAnonymousActionError(e: unknown): ActionResult {
  // RequiredConsentOptionsError und ConsentDisplayChangedError sind ActionErrors:
  // ihre UI-Meldungen reicht toActionError unverändert durch.
  if (e instanceof InviteUploadStateChangedError) {
    return {
      ok: false,
      error:
        'Die Einladung wurde zwischenzeitlich abgeschlossen oder ist abgelaufen. Die Datei wurde nicht zugeordnet.',
    };
  }
  if (e instanceof OnboardingDocumentDiscardError) {
    return {
      ok: false,
      error: 'Die Datei konnte nicht entfernt werden. Bitte versuchen Sie es erneut.',
    };
  }
  if (e instanceof InviteSupersededError) {
    return {
      ok: false,
      error: 'Diese Einladung wurde durch einen neueren Link ersetzt und ist nicht mehr gültig.',
    };
  }
  if (e instanceof BoundInviteDraftChangedError) {
    return {
      ok: false,
      error:
        'Der GwG-Datenstand wurde zwischenzeitlich geändert. Bitte fordern Sie bei der einladenden Stelle eine neue Einladung an.',
    };
  }
  if (e instanceof OnboardingDraftConflictError) {
    return {
      ok: false,
      conflict: true,
      error:
        'Ihre Angaben wurden inzwischen auf einem anderen Gerät geändert. Es wurde nichts übermittelt. Bitte laden Sie die Seite neu.',
    };
  }
  if (e instanceof OnboardingIdentitySetConflictError) {
    return {
      ok: false,
      error:
        'Der GwG-Datenstand wurde zwischenzeitlich geändert. Bitte fordern Sie bei der einladenden Stelle eine neue Einladung an.',
    };
  }
  if (e instanceof IdentitySourceStorageError) {
    logIdentitySourceStorageError(e, 'submit');
    return { ok: false, error: IDENTITY_SOURCE_STORAGE_ERROR };
  }
  return toActionError(e);
}

// ----------------------------------------------------------------------------
// Token-Lookup (gemeinsam für Upload + Submit)
// ----------------------------------------------------------------------------

/**
 * F-05: Ein nicht ladbarer Token-Lookup endet für den anonymen Aufrufer immer
 * mit derselben Meldung (kein Lifecycle-Orakel). Geschlossene oder abgelaufene
 * Einladungen sind erwartbar; jeder andere Fehler (Datenbank, Redis) gehört ins
 * Log — ohne Token, nur Fehlerklasse und -meldung.
 */
function logInviteLoadFailure(
  action: 'upload' | 'discard' | 'submit' | 'draft',
  error: unknown,
): void {
  if (error instanceof InviteUnavailableError) return;
  log.error(
    {
      component: 'gwg-onboarding',
      action,
      errName: error instanceof Error ? error.name : typeof error,
      err: error instanceof Error ? error.message : String(error),
    },
    'gwg-onboarding: Einladung nicht ladbar',
  );
}

/**
 * Offene Einladung zum Token. Die Einreichung prüft den gebundenen Stand erst selbst, damit ein
 * veralteter Link dort seine eigene Meldung behält.
 */
async function loadInviteForWrite(
  tokenHash: string,
  { checkBinding = true } = {},
): Promise<GuestInvite> {
  const invite = await withGwgInviteContext(tokenHash, (tx) =>
    loadGuestInviteTx(tx, { checkBinding }),
  );
  if (!invite) throw new InviteUnavailableError();
  return invite;
}

// ----------------------------------------------------------------------------
// Datei-Upload (Token-authentifiziert)
// ----------------------------------------------------------------------------

const UploadSchema = z.object({
  token: z.string().min(10),
  fileName: z.string().min(1).max(GWG_ONBOARDING_FILE_NAME_LIMIT),
  mimeType: z.string().min(1).max(100),
  kind: z.enum(['ID_DOCUMENT', 'EXTRA']),
  personName: z.string().max(GWG_ONBOARDING_PERSON_LIMITS.fullName).optional(),
});

/**
 * F-09: Die Datei kommt als `File` in `upload` (FormData-Feld `file`), nicht
 * mehr als base64-String im Action-Body.
 */
export async function uploadIdImageAction(
  input: {
    token: string;
    kind: 'ID_DOCUMENT' | 'EXTRA';
    personName?: string;
  },
  upload: FormData,
): Promise<ActionResult> {
  requireProzess('portal');
  const entry =
    upload instanceof FormData && formularPasst(upload, ANMELDEGRENZEN) ? upload.get('file') : null;
  // Ohne Anmeldung aufrufbar, `input` ist ungeprüft: `...input` legte für jedes Zeichen eines
  // langen Texts eine Eigenschaft an und hielt den Prozess eine Sekunde an.
  const parsed = parseActionInput(UploadSchema, {
    token: input?.token,
    kind: input?.kind,
    personName: input?.personName,
    fileName: entry instanceof File ? entry.name : undefined,
    mimeType: entry instanceof File ? entry.type || 'application/octet-stream' : undefined,
  });
  if (!parsed.ok) {
    return {
      ok: false,
      error: errorWithFields(parsed, { fileName: 'Dateiname', personName: 'Name der Person' }),
    };
  }
  const { token, fileName, mimeType, kind, personName } = parsed.data;

  // H2: Rate-Limit gegen Sättigung von Storage + Virenprüfung. Pro IP
  // und pro Token getrennt — ein böser Token-Inhaber soll andere Mandanten
  // nicht ausbremsen können, eine bösartige IP nicht mehrere Tokens parallel
  // missbrauchen. 20 Uploads pro 10 Min ist großzügig für ein Onboarding
  // (typisch 4-8 Dateien), aber bremst ein Skript hart.
  const ip = getClientIp(await headers());
  const ipRl = await checkIpOrGlobalLimit('gwg-upload-ip', ip, { max: 30, windowSec: 600 });
  if (!ipRl.ok) {
    return {
      ok: false,
      error: `Zu viele Uploads. Bitte ${Math.ceil(ipRl.retryAfter / 60)} Min. warten.`,
    };
  }
  const tokenHash = hashInviteToken(token);
  const tokenRl = await checkRateLimit(`gwg-upload-token:${tokenHash.slice(0, 16)}`, {
    max: 20,
    windowSec: 600,
  });
  if (!tokenRl.ok) {
    return {
      ok: false,
      error: `Zu viele Uploads für diese Einladung. Bitte ${Math.ceil(tokenRl.retryAfter / 60)} Min. warten.`,
    };
  }

  let invite: GuestInvite;
  try {
    invite = await loadInviteForWrite(tokenHash);
  } catch (e) {
    // Der anonyme Token-Pfad darf weder Lifecycle-Zustände noch rohe
    // Datenbankfehler unterscheiden lassen.
    logInviteLoadFailure('upload', e);
    return { ok: false, error: GENERIC_TOKEN_ERROR };
  }

  const read = await readUploadFile(upload, 'file', 'gwgOnboardingFile');
  if (!read.ok) return { ok: false, error: read.error };
  const fileData = read.bytes;
  // Defense in Depth: globaler Cap aus dem Storage-Service spiegelt das
  // Limit von prepareBytesCommitWithTier. Sollte beim GwG-Pfad nie greifen
  // (GwG-Cap ist enger), aber falls jemand das GwG-Limit hochsetzt ohne
  // den globalen anzupassen, fängt der globale Cap es ab.
  if (fileData.length > MAX_UPLOAD_BYTES) {
    return { ok: false, error: 'Datei überschreitet das globale Upload-Limit.' };
  }

  // Eigene GwG-Klassifikation: reguläre Aufbewahrung fünf Jahre nach § 8 Abs. 4
  // GwG; ausdrücklich nicht pauschal als GoBD-Beleg/10-Jahres-Objekt behandeln.
  const classification = 'GWG_EVIDENCE';
  let pdfPageCount: number | null = null;
  try {
    const { documentId, versionId } = await runPortalUpload({
      tenantId: invite.tenantId,
      runTx: (fn) => withGwgInviteContext(tokenHash, fn),
      // Die offene Einladung ist oben geprüft; app.gwg_guest_upload prüft sie unter der Sperre.
      check: async () => undefined,
      readBytes: async () => fileData,
      storage: { tier: 'GWG', classification },
      // P-13: PDF-Seitenzahl einmalig beim Upload aus genau diesen Bytes
      // (Lesedienst); die spätere Ausschnittsprüfung liest sie nur.
      afterPrepare: async ({ bytes }) => {
        pdfPageCount = await identityPdfPageCountForUpload({ classification, mimeType, bytes });
      },
      eintragen: async (tx, { prepared }) => {
        const upload = await createGuestUploadTx(tx, {
          fileName,
          mimeType: prepared.detectedMime ?? mimeType,
          reportedMimeType: mimeType,
          kind,
          personName: (kind === 'ID_DOCUMENT' && personName?.trim()) || null,
          prepared,
          pdfPageCount,
        });
        if (!upload) throw new InviteUploadStateChangedError();
        return upload;
      },
    });
    if ((await waitForGuestScan(tokenHash, documentId)) === 'rejected') {
      await withGwgInviteContext(tokenHash, (tx) => discardGuestUploadTx(tx, documentId));
      return {
        ok: false,
        error:
          'Die Virenprüfung hat die Datei nicht freigegeben. Bitte laden Sie sie erneut hoch oder wählen Sie eine andere.',
      };
    }
    return { ok: true, documentId, versionId };
  } catch (e) {
    // Befund 6: kein Durchreichen roher Prisma-/Storage-Meldungen an Anonyme.
    const err = uploadFailureCause(e) as Error;
    log.error(
      {
        component: 'gwg-onboarding-upload',
        kind,
        inviteId: invite.inviteId,
        tenantId: invite.tenantId,
        clientId: invite.clientId,
        mimeType,
        sizeBytes: fileData.length,
        name: err?.name,
        err: err?.message,
        stack: err?.stack,
      },
      'GwG onboarding upload failed',
    );
    return toAnonymousActionError(err);
  }
}

/**
 * Die Vorschau des Ausweises braucht die geprüfte Datei; meist ist der Worker in ein, zwei
 * Sekunden fertig. Läuft die Prüfung länger, macht der Mandant weiter; die Einreichung verlangt
 * ihr Ergebnis.
 */
async function waitForGuestScan(
  tokenHash: string,
  documentId: string,
): Promise<'done' | 'running' | 'rejected'> {
  for (let waited = 0; waited < SCAN_WAIT_MS; waited += SCAN_POLL_MS) {
    await new Promise((resolve) => setTimeout(resolve, SCAN_POLL_MS));
    const invite = await withGwgInviteContext(tokenHash, (tx) =>
      loadGuestInviteTx(tx, { checkBinding: false }),
    );
    if (!invite || invite.documentIds.includes(documentId)) return 'done';
    if (!invite.pendingDocumentIds.includes(documentId)) return 'rejected';
  }
  return 'running';
}

/** GWG-SELF-ONBOARDING-001: only sources bound to this still-current invite. */
export async function loadOnboardingIdentitySourceAction(input: {
  token: string;
  documentId: string;
}): Promise<
  { ok: true; base64: string; mimeType: string; versionId: string } | { ok: false; error: string }
> {
  requireProzess('portal');
  const parsed = z
    .object({ token: z.string().min(10).max(500), documentId: z.string().uuid() })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: GENERIC_TOKEN_ERROR };
  const ipLimit = await checkIpOrGlobalLimit('gwg-source-ip', getClientIp(await headers()), {
    max: 60,
    windowSec: 600,
  });
  if (!ipLimit.ok) return { ok: false, error: 'Zu viele Abrufe. Bitte später erneut versuchen.' };
  const tokenHash = hashInviteToken(parsed.data.token);
  const limit = await checkRateLimit(`gwg-source-token:${tokenHash.slice(0, 16)}`, {
    max: 60,
    windowSec: 600,
  });
  if (!limit.ok) return { ok: false, error: 'Zu viele Abrufe. Bitte später erneut versuchen.' };
  try {
    // Berechtigung, Quelle und Protokoll in einer kurzen Transaktion; die Datei
    // wird erst danach gelesen, damit ein langsamer Speicher weder die
    // GwG-Sperre noch eine Datenbankverbindung hält.
    const { documentId } = parsed.data;
    const source = await withGwgInviteContext(tokenHash, async (tx) => {
      const invite = await loadGuestInviteTx(tx, { checkBinding: false });
      if (!invite) throw new InviteUnavailableError();
      if (invite.pendingDocumentIds.includes(documentId)) return 'running';
      return loadGuestIdentitySourceTx(tx, { documentId, view: true });
    });
    if (source === 'running') return { ok: false, error: SCAN_RUNNING };
    if (!source) return { ok: false, error: GENERIC_TOKEN_ERROR };
    const bytes = await readIdentitySourceBytes(source);
    return {
      ok: true,
      base64: bytes.toString('base64'),
      mimeType: source.mimeType,
      versionId: source.version.id,
    };
  } catch (error) {
    if (error instanceof IdentitySourceStorageError) {
      logIdentitySourceStorageError(error, 'loadIdentitySource');
      return { ok: false, error: IDENTITY_SOURCE_STORAGE_ERROR };
    }
    // Geschlossene/abgelaufene Einladungen sind erwartbar; alles andere loggen.
    if (!(error instanceof InviteUnavailableError)) {
      log.error(
        {
          component: 'gwg-onboarding',
          action: 'loadIdentitySource',
          errName: error instanceof Error ? error.name : typeof error,
          err: error instanceof Error ? error.message : String(error),
        },
        'gwg-onboarding: Ausweisquelle nicht geladen',
      );
    }
    return {
      ok: false,
      error:
        'Die Datei ist nicht verfügbar. Bitte manuell weiterarbeiten oder die Einladung neu laden.',
    };
  }
}

// ----------------------------------------------------------------------------
// Verwerfen eines versehentlichen Uploads (nur offener Invite, noch ungebunden)
// ----------------------------------------------------------------------------

const DiscardUploadSchema = z.object({
  token: z.string().min(10),
  documentId: z.string().uuid(),
});

// ----------------------------------------------------------------------------
// Zwischenstand (GWG-SELF-ONBOARDING-001): laufendes Speichern des Wizards
// ----------------------------------------------------------------------------

const SaveDraftSchema = z.object({
  token: z.string().min(10),
  revision: z.number().int().min(0),
  payload: OnboardingDraftPayloadSchema,
});

export type SaveOnboardingDraftActionResult =
  | { ok: true; revision: number; updatedAt: string }
  | { ok: false; conflict?: true; revision?: number; error?: string }
  /** Die Einladung ist abgelaufen, widerrufen oder schon eingereicht. */
  | { ok: false; unavailable: true; error: string }
  | ValidationFailure;

/**
 * Speichert den Formularstand einer offenen Einladung. Baut er nicht auf der
 * zuletzt gelesenen Revision auf, hat ein anderes Gerät gespeichert; dann wird
 * nichts überschrieben und der Wizard bietet das Neuladen an.
 */
export async function saveOnboardingDraftAction(
  input: z.input<typeof SaveDraftSchema>,
): Promise<SaveOnboardingDraftActionResult> {
  requireProzess('portal');
  const parsed = parseActionInput(SaveDraftSchema, input);
  if (!parsed.ok) return parsed;
  const { token, revision, payload } = parsed.data;

  // Autosave speichert oft; großzügig, aber gegen Skripte gedeckelt.
  const ip = getClientIp(await headers());
  const ipRl = await checkIpOrGlobalLimit('gwg-draft-ip', ip, { max: 600, windowSec: 600 });
  const tokenHash = hashInviteToken(token);
  const tokenRl = await checkRateLimit(`gwg-draft-token:${tokenHash.slice(0, 16)}`, {
    max: 300,
    windowSec: 600,
  });
  if (!ipRl.ok || !tokenRl.ok) {
    return { ok: false, error: 'Zu viele Speicherversuche. Bitte kurz warten.' };
  }

  let invite: GuestInvite;
  try {
    invite = await loadInviteForWrite(tokenHash);
  } catch (e) {
    logInviteLoadFailure('draft', e);
    return e instanceof InviteUnavailableError
      ? { ok: false, unavailable: true, error: GENERIC_TOKEN_ERROR }
      : { ok: false, error: GENERIC_TOKEN_ERROR };
  }
  try {
    // Dieselbe Sperre wie Upload und Einreichung: Ein Zwischenstand entsteht nie
    // neben oder nach einer Einreichung, die ihn gerade löscht.
    const saved = await withGwgInviteContext(tokenHash, (tx) =>
      saveOnboardingDraftTx(tx, { expectedRevision: revision, payload }),
    );
    return saved ?? { ok: false, unavailable: true, error: GENERIC_TOKEN_ERROR };
  } catch (error) {
    log.error(
      {
        component: 'gwg-onboarding-draft',
        inviteId: invite.inviteId,
        tenantId: invite.tenantId,
        err: (error as Error).message,
      },
      'GwG onboarding draft save failed',
    );
    return { ok: false, error: 'Zwischenstand konnte nicht gespeichert werden.' };
  }
}

export async function discardOnboardingUploadAction(input: {
  token: string;
  documentId: string;
}): Promise<ActionResult> {
  requireProzess('portal');
  const parsed = DiscardUploadSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };
  const { token, documentId } = parsed.data;

  const tokenHash = hashInviteToken(token);
  const tokenRl = await checkRateLimit(`gwg-discard-token:${tokenHash.slice(0, 16)}`, {
    max: 40,
    windowSec: 600,
  });
  if (!tokenRl.ok) {
    return { ok: false, error: 'Zu viele Löschversuche. Bitte kurz warten.' };
  }

  let invite: GuestInvite;
  try {
    invite = await loadInviteForWrite(tokenHash);
  } catch (e) {
    logInviteLoadFailure('discard', e);
    return { ok: false, error: GENERIC_TOKEN_ERROR };
  }
  try {
    const outcome = await withGwgInviteContext(tokenHash, (tx) =>
      discardGuestUploadTx(tx, documentId),
    );
    if (outcome === 'CLOSED') throw new InviteUploadStateChangedError();
    if (outcome === 'BLOCKED') throw new OnboardingDocumentDiscardError();
    return { ok: true };
  } catch (error) {
    log.error(
      {
        component: 'gwg-onboarding-discard',
        inviteId: invite.inviteId,
        tenantId: invite.tenantId,
        documentId,
        err: (error as Error).message,
      },
      'GwG onboarding discard failed',
    );
    return toAnonymousActionError(error);
  }
}

// ----------------------------------------------------------------------------
// Submit (alle Stammdaten + Owner + Dokumente in GwG-Tabellen schreiben)
// ----------------------------------------------------------------------------

const SubmitSchema = z.object({
  token: z.string().min(10),
  // Stand, den der Mandant vor sich hat; ein neuerer eines anderen Geräts geht vor.
  draftRevision: z
    .number({ error: 'Das Formular ist nicht mehr aktuell. Bitte laden Sie die Seite neu.' })
    .int()
    .min(0),
  master: z
    .object({
      companyName: z.string().trim().min(1).max(GWG_ONBOARDING_MASTER_LIMITS.companyName),
      street: z.string().trim().min(1).max(GWG_ONBOARDING_MASTER_LIMITS.street),
      postalCode: z.string().trim().min(1).max(GWG_ONBOARDING_MASTER_LIMITS.postalCode),
      city: z.string().trim().min(1).max(GWG_ONBOARDING_MASTER_LIMITS.city),
      countryIso: requiredCountryIso,
    })
    .superRefine((master, ctx) => {
      const message = postalCodeError(master.postalCode, master.countryIso);
      if (message) ctx.addIssue({ code: 'custom', path: ['postalCode'], message });
    }),
  legalEntity: GwgOnboardingLegalEntityDeclarationSchema,
  owners: z
    .array(GwgOnboardingOwnerSchema.extend({ localId: GwgOnboardingLocalPersonIdSchema }))
    .min(1)
    .max(50),
  representatives: z.array(GwgOnboardingRepresentativeSchema).max(50).default([]),
  extraDocuments: z
    .array(
      z.object({
        documentId: z.string().uuid(),
        type: GwgOnboardingExtraDocumentTypeSchema,
      }),
    )
    .max(20),
  // Datenschutz-Einwilligungen (Teil B) + Bestätigung der Hinweise (Teil A).
  consent: z.object({
    noticeAcknowledged: z.literal(true),
    signedByName: z.string().min(1).max(GWG_ONBOARDING_SIGNATURE_LIMIT),
    selections: PortalConsentSelectionsSchema,
    displayRevision: z
      .string({ error: CONSENT_DISPLAY_CHANGED_MESSAGE })
      .regex(/^[a-f0-9]{64}$/, CONSENT_DISPLAY_CHANGED_MESSAGE),
  }),
});

/**
 * P-13: PDF-Seitenzahlen von Ausweisquellen ohne gespeicherten Upload-Wert
 * (Altbestand) vor der Einreichungstransaktion ermitteln. Die Datenbank gibt
 * nur Uploads dieser Einladung und Belege des gebundenen Checks heraus.
 */
async function prepareOnboardingIdentityPageCounts(
  tokenHash: string,
  submission: Pick<OnboardingSubmission, 'owners' | 'representatives'>,
): Promise<IdentityPdfPageCounts> {
  const selections = onboardingIdentityViewSelections(submission);
  if (!selections.some((selection) => identityViewsNeedPageCheck(selection.views))) {
    return NO_IDENTITY_PDF_PAGE_COUNTS;
  }
  return prepareIdentityPdfPageCounts(() =>
    withGwgInviteContext(tokenHash, (tx) => loadGuestSourcesForPageCheckTx(tx, selections)),
  );
}

export async function submitOnboardingAction(
  input: z.infer<typeof SubmitSchema>,
): Promise<ActionResult> {
  requireProzess('portal');
  const parsed = parseActionInput(SubmitSchema, input);
  if (!parsed.ok) {
    return { ok: false, error: onboardingInputProblems(parsed.fieldErrors).join(' ') };
  }
  const { token, ...submission } = parsed.data;

  const h = await headers();
  const ip = getClientIp(h);
  const userAgent = h.get('user-agent') ?? null;

  // H2: Rate-Limit auf Submit (≤5/min pro Token) — Spam-Schutz gegen
  // automatisiertes Replay nach Token-Leak.
  const tokenHash = hashInviteToken(token);
  const submitRl = await checkRateLimit(`gwg-submit-token:${tokenHash.slice(0, 16)}`, {
    max: 5,
    windowSec: 60,
  });
  if (!submitRl.ok) {
    return { ok: false, error: 'Zu viele Submit-Versuche. Bitte kurz warten.' };
  }

  let invite: GuestInvite;
  try {
    invite = await loadInviteForWrite(tokenHash, { checkBinding: false });
  } catch (e) {
    // Wie Upload und Verwerfen: weder Lifecycle-Zustände noch rohe
    // Datenbankfehler dürfen für den anonymen Token-Pfad unterscheidbar sein.
    logInviteLoadFailure('submit', e);
    return { ok: false, error: GENERIC_TOKEN_ERROR };
  }

  const preflight = validateOnboardingSubmission({
    clientKind: invite.clientKind,
    allowedDocumentIds: invite.documentIds,
    pendingDocumentIds: invite.pendingDocumentIds,
    ...submission,
  });
  if (!preflight.ok) {
    // Hat ein anderes Gerät eine Datei ersetzt, verweist dieses Fenster auf die entfernte.
    // Verbindlich vergleicht erst die Einreichungstransaktion unter der Sperre.
    try {
      const revision = await withGwgInviteContext(tokenHash, onboardingDraftRevisionTx);
      if (revision !== submission.draftRevision) throw new OnboardingDraftConflictError();
    } catch (e) {
      return toAnonymousActionError(e);
    }
    return { ok: false, error: preflight.error };
  }
  const pageCounts = await prepareOnboardingIdentityPageCounts(tokenHash, submission);

  try {
    const outcome = await withGwgInviteContext(tokenHash, (tx) =>
      submitOnboardingTx(tx, submission, { ip, userAgent, pageCounts }),
    );
    assertSubmitted(outcome, pageCounts);
    if (outcome.notificationError) {
      const { inviteId, tenantId, clientId } = invite;
      log.error(
        {
          component: 'gwg-onboarding-submit',
          inviteId,
          tenantId,
          clientId,
          err: outcome.notificationError,
        },
        'GwG onboarding submit notification failed',
      );
    }
    return { ok: true };
  } catch (e) {
    // Befund 6: kein Durchreichen roher Prisma-/DB-Meldungen an Anonyme.
    return toAnonymousActionError(e);
  }
}
