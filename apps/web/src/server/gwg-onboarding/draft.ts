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

/** Zwischenstand einer offenen Einladung; ungültige oder fremde Inhalte zählen nicht. */
export async function loadOnboardingDraftTx(
  tx: TxClient,
  input: { inviteId: string; allowedDocumentIds: ReadonlySet<string> },
): Promise<LoadedOnboardingDraft | null> {
  const row = await tx.gwgOnboardingDraft.findUnique({ where: { inviteId: input.inviteId } });
  if (!row) return null;
  const parsed = OnboardingDraftPayloadSchema.safeParse(row.payload);
  if (!parsed.success) return null;
  return {
    revision: row.revision,
    updatedAt: row.updatedAt.toISOString(),
    payload: sanitizeDraftDocuments(parsed.data, input.allowedDocumentIds),
  };
}

export type SaveOnboardingDraftResult =
  | { ok: true; revision: number; updatedAt: string }
  | { ok: false; conflict: true; revision: number };

/** Gespeicherter Stand; ein ungültiger zählt wie beim Laden als nicht vorhanden. */
async function readStoredDraftTx(tx: TxClient, inviteId: string) {
  const row = await tx.gwgOnboardingDraft.findUnique({ where: { inviteId } });
  const parsed = row && OnboardingDraftPayloadSchema.safeParse(row.payload);
  return { row, payload: parsed?.success ? parsed.data : null };
}

/** Revision, auf der ein Gerät nach dem Laden aufbaut (0 = kein gültiger Zwischenstand). */
export async function onboardingDraftRevisionTx(tx: TxClient, inviteId: string): Promise<number> {
  const { row, payload } = await readStoredDraftTx(tx, inviteId);
  return row && payload ? row.revision : 0;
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
 * Neuladen an. Der Aufrufer hält die Einladungssperre.
 */
export async function saveOnboardingDraftTx(
  tx: TxClient,
  input: {
    inviteId: string;
    tenantId: string;
    expectedRevision: number;
    payload: OnboardingDraftPayload;
  },
): Promise<SaveOnboardingDraftResult> {
  const now = new Date();
  if (input.expectedRevision === 0) {
    const created = await tx.gwgOnboardingDraft.createMany({
      data: [
        {
          inviteId: input.inviteId,
          tenantId: input.tenantId,
          payload: input.payload,
          revision: 1,
          updatedAt: now,
        },
      ],
      skipDuplicates: true,
    });
    if (created.count === 1) return { ok: true, revision: 1, updatedAt: now.toISOString() };
  } else {
    const updated = await tx.gwgOnboardingDraft.updateMany({
      where: { inviteId: input.inviteId, revision: input.expectedRevision },
      data: { payload: input.payload, revision: { increment: 1 }, updatedAt: now },
    });
    if (updated.count === 1)
      return { ok: true, revision: input.expectedRevision + 1, updatedAt: now.toISOString() };
  }
  const { row, payload } = await readStoredDraftTx(tx, input.inviteId);
  if (row && payload && isSameDraft(payload, input.payload)) {
    return { ok: true, revision: row.revision, updatedAt: row.updatedAt.toISOString() };
  }
  if (row && !payload && input.expectedRevision === 0) {
    // Den ungültigen Stand hat kein Gerät geladen; er darf das Speichern nicht sperren.
    return saveOnboardingDraftTx(tx, { ...input, expectedRevision: row.revision });
  }
  return { ok: false, conflict: true, revision: row?.revision ?? 0 };
}
