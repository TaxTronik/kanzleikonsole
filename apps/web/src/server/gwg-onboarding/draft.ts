// =============================================================================
// GWG-SELF-ONBOARDING-001: Zwischenstand der Online-Einreichung je Einladung.
//
// Der Wizard speichert seinen Formularstand laufend, damit der Mandant neu
// laden oder auf einem anderen Gerät weitermachen kann. Gespeichert werden nur
// Angaben und Verweise auf bereits hochgeladene Dateien dieser Einladung. Beim
// Laden zählen nur Verweise auf finalisierte Uploads der Einladung oder auf
// Belege der gebundenen Prüfung; alles andere wird verworfen. Die Revision
// verhindert, dass zwei Geräte sich still überschreiben.
// =============================================================================

import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { TxClient } from '@taxtronik/db';
import { IDENTITY_FIELD_LABELS, type IdentityField } from '@/lib/gwg/identity-ocr';
import { IdentityViewportSchema } from '@/lib/gwg/identity-viewport';
import {
  GWG_ONBOARDING_FILE_NAME_LIMIT,
  GWG_ONBOARDING_MASTER_LIMITS as MASTER,
  GWG_ONBOARDING_PERSON_LIMITS as PERSON,
} from '@/lib/text-limits';

const text = (max: number) => z.string().max(max);
const IDENTITY_FIELDS = Object.keys(IDENTITY_FIELD_LABELS) as [IdentityField, ...IdentityField[]];

const DraftFileSchema = z
  .object({
    documentId: z.string().uuid(),
    fileName: text(GWG_ONBOARDING_FILE_NAME_LIMIT),
    versionId: z.string().uuid().optional(),
    viewport: IdentityViewportSchema.optional(),
  })
  .nullable();

const DraftOwnerSchema = z.object({
  id: text(100),
  fullName: text(PERSON.fullName),
  birthDate: text(10),
  birthPlace: text(PERSON.birthPlace),
  nationality: text(PERSON.nationality),
  street: text(PERSON.street),
  postalCode: text(PERSON.postalCode),
  city: text(PERSON.city),
  countryIso: text(PERSON.countryIso),
  sharePercent: text(PERSON.sharePercent),
  isPep: z.boolean().nullable(),
  idType: z.enum(['PERSONALAUSWEIS', 'REISEPASS']),
  idNumber: text(PERSON.idNumber),
  idIssuedBy: text(PERSON.idIssuedBy),
  idIssueDate: text(10),
  idExpiryDate: text(10),
  idFront: DraftFileSchema,
  idBack: DraftFileSchema,
  identityApplied: z.array(z.enum(IDENTITY_FIELDS)).max(30).optional(),
});

const DraftRepresentativeSchema = z.object({
  id: text(100),
  fullName: text(PERSON.fullName),
  linkedOwnerId: text(100).nullable().optional(),
  idType: z.enum(['PERSONALAUSWEIS', 'REISEPASS']),
  idNumber: text(PERSON.idNumber),
  idIssuedBy: text(PERSON.idIssuedBy),
  idIssueDate: text(10),
  idExpiryDate: text(10),
  idFront: DraftFileSchema,
  idBack: DraftFileSchema,
  identityApplied: z.array(z.enum(IDENTITY_FIELDS)).max(30).optional(),
});

/** Weitere Unterlagen neben den Ausweisen; gilt für Entwurf und Einreichung. */
export const GwgOnboardingExtraDocumentTypeSchema = z.enum([
  'HANDELSREGISTERAUSZUG',
  'GESELLSCHAFTSVERTRAG',
  'TRANSPARENZREGISTER_AUSZUG',
  'VOLLMACHT',
  'SONSTIGES',
]);

export const OnboardingDraftPayloadSchema = z.object({
  version: z.literal(1),
  step: z.number().int().min(0).max(4),
  reached: z.number().int().min(0).max(4),
  master: z.object({
    companyName: text(MASTER.companyName),
    street: text(MASTER.street),
    postalCode: text(MASTER.postalCode),
    city: text(MASTER.city),
    countryIso: text(MASTER.countryIso),
  }),
  owners: z.array(DraftOwnerSchema).max(50),
  representatives: z.array(DraftRepresentativeSchema).max(50),
  extraDocuments: z
    .array(
      z.object({
        documentId: z.string().uuid(),
        fileName: text(GWG_ONBOARDING_FILE_NAME_LIMIT),
        type: GwgOnboardingExtraDocumentTypeSchema,
      }),
    )
    .max(20),
  noRegisterEntry: z.boolean().nullable(),
});

export type OnboardingDraftPayload = z.infer<typeof OnboardingDraftPayloadSchema>;

export interface LoadedOnboardingDraft {
  revision: number;
  updatedAt: string;
  payload: OnboardingDraftPayload;
}

/** Verweise nur auf Dateien behalten, die zu dieser Einladung bzw. Prüfung gehören. */
export function sanitizeDraftDocuments(
  payload: OnboardingDraftPayload,
  allowedDocumentIds: ReadonlySet<string>,
): OnboardingDraftPayload {
  const file = <T extends { documentId: string } | null>(entry: T): T | null =>
    entry && allowedDocumentIds.has(entry.documentId) ? entry : null;
  return {
    ...payload,
    owners: payload.owners.map((owner) => ({
      ...owner,
      idFront: file(owner.idFront),
      idBack: file(owner.idBack),
    })),
    representatives: payload.representatives.map((representative) => ({
      ...representative,
      idFront: file(representative.idFront),
      idBack: file(representative.idBack),
    })),
    extraDocuments: payload.extraDocuments.filter((document) =>
      allowedDocumentIds.has(document.documentId),
    ),
  };
}

/** Dokument-IDs, die der gebundene Prüfentwurf bereits enthält. */
export function draftDocumentIds(
  draft: {
    owners: ReadonlyArray<{
      idFront: { documentId: string } | null;
      idBack: { documentId: string } | null;
    }>;
    representatives: ReadonlyArray<{
      idFront: { documentId: string } | null;
      idBack: { documentId: string } | null;
    }>;
    extraDocuments: ReadonlyArray<{ documentId: string }>;
  } | null,
): string[] {
  if (!draft) return [];
  return [
    ...[...draft.owners, ...draft.representatives].flatMap((person) =>
      [person.idFront?.documentId, person.idBack?.documentId].filter((id): id is string =>
        Boolean(id),
      ),
    ),
    ...draft.extraDocuments.map((document) => document.documentId),
  ];
}

interface StoredDraft {
  revision: number;
  updatedAt: string;
  payload: unknown;
}

async function readStoredDraftTx(tx: TxClient): Promise<StoredDraft | null> {
  const [row] = await tx.$queryRaw<Array<{ draft: StoredDraft | null }>>`
    SELECT app.gwg_guest_draft() AS draft`;
  return row?.draft ?? null;
}

/** Ein ungültiger Stand zählt als nicht vorhanden. */
function validPayload(stored: Pick<StoredDraft, 'payload'>): OnboardingDraftPayload | null {
  const parsed = OnboardingDraftPayloadSchema.safeParse(stored.payload);
  return parsed.success ? parsed.data : null;
}

/** Zwischenstand der Einladung des Kontexts; ungültige oder fremde Inhalte zählen nicht. */
export async function loadOnboardingDraftTx(
  tx: TxClient,
  allowedDocumentIds: ReadonlySet<string>,
): Promise<LoadedOnboardingDraft | null> {
  const stored = await readStoredDraftTx(tx);
  const payload = stored && validPayload(stored);
  if (!payload) return null;
  return {
    revision: stored.revision,
    updatedAt: stored.updatedAt,
    payload: sanitizeDraftDocuments(payload, allowedDocumentIds),
  };
}

export type SaveOnboardingDraftResult =
  | { ok: true; revision: number; updatedAt: string }
  | { ok: false; conflict: true; revision: number };

/** Revision, auf der ein Gerät nach dem Laden aufbaut (0 = kein gültiger Zwischenstand). */
export async function onboardingDraftRevisionTx(tx: TxClient): Promise<number> {
  const stored = await readStoredDraftTx(tx);
  return stored && validPayload(stored) ? stored.revision : 0;
}

/** Revision eines ungültigen Zwischenstands: Ihn hat kein Gerät geladen, er zählt als keiner. */
export async function invalidOnboardingDraftRevisionTx(tx: TxClient): Promise<number | null> {
  const stored = await readStoredDraftTx(tx);
  return stored && !validPayload(stored) ? stored.revision : null;
}

/** Inhaltsgleich nach dem Weg durch JSONB (Schlüsselfolge und undefined zählen nicht). */
function isSameDraft(stored: OnboardingDraftPayload, sent: OnboardingDraftPayload): boolean {
  return isDeepStrictEqual(stored, JSON.parse(JSON.stringify(sent)));
}

/**
 * Speichert nur, wenn der Stand auf der zuletzt gelesenen Revision aufbaut
 * (0 = noch kein Zwischenstand). Ist genau dieser Inhalt schon gespeichert, ging
 * nur die Antwort des ersten Versuchs verloren: Erfolg mit der aktuellen Revision.
 * Sonst hat ein anderes Gerät inzwischen gespeichert; der Wizard bietet dann das
 * Neuladen an. Die Datenbank hält die Einladung bis zum Ende der Transaktion gesperrt.
 * `null`, wenn sie nicht mehr offen ist.
 */
export async function saveOnboardingDraftTx(
  tx: TxClient,
  input: { expectedRevision: number; payload: OnboardingDraftPayload },
): Promise<SaveOnboardingDraftResult | null> {
  const [row] = await tx.$queryRaw<
    Array<{ result: (StoredDraft & { saved: boolean }) | null }>
  >`SELECT app.gwg_guest_draft_save(
      ${input.expectedRevision}::integer, ${JSON.stringify(input.payload)}::jsonb) AS result`;
  const result = row?.result;
  if (!result) return null;
  const { revision, updatedAt } = result;
  if (result.saved) return { ok: true, revision, updatedAt };
  if (revision > 0) {
    const stored = validPayload(result);
    if (stored && isSameDraft(stored, input.payload)) return { ok: true, revision, updatedAt };
    // Den ungültigen Stand hat kein Gerät geladen; er darf das Speichern nicht sperren.
    if (!stored && input.expectedRevision === 0) {
      return saveOnboardingDraftTx(tx, { ...input, expectedRevision: revision });
    }
  }
  return { ok: false, conflict: true, revision };
}
