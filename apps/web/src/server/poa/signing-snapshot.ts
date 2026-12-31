import { createHash } from 'node:crypto';
import { berlinTodayUtcMidnight } from '@taxtronik/tax';
import { z } from 'zod';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

const PoaSigningSnapshotSchema = z
  .object({
    schemaVersion: z.literal(1),
    subject: z.string().min(1).max(300),
    signerName: z.string().min(1).max(200),
    signerEmail: z.string().email().max(255),
    validFrom: z.string().regex(DATE_ONLY),
    validUntil: z.string().regex(DATE_ONLY).nullable(),
    scope: z.string().max(20_000).nullable(),
    document: z
      .object({
        documentId: z.string().uuid(),
        versionId: z.string().uuid(),
        sha256: z.string().regex(SHA256_HEX),
      })
      .nullable(),
  })
  .superRefine((value, ctx) => {
    if ((value.scope === null) === (value.document === null)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Der Snapshot muss genau einen Text- oder Dokumentinhalt enthalten.',
      });
    }
    if (value.validUntil && value.validUntil < value.validFrom) {
      ctx.addIssue({
        code: 'custom',
        path: ['validUntil'],
        message: 'Das Gültig-bis-Datum darf nicht vor dem Gültig-ab-Datum liegen.',
      });
    }
  });

export type PoaSigningSnapshot = z.infer<typeof PoaSigningSnapshotSchema>;

type SnapshotInput = {
  subject: string;
  signerName: string;
  signerEmail: string;
  validFrom: Date;
  validUntil: Date | null;
  scope: string;
  document: {
    documentId: string;
    versionId: string;
    sha256: Uint8Array;
  } | null;
};

function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Versendeter Inhalt samt SHA-256. Gelesen wird er in der Datenbank (app.poa_signing_current,
 * app.poa_signing_open, app.poa_signing_complete); die Feldnamen gehören zu deren Vertrag.
 */
export function buildPoaSigningSnapshot(input: SnapshotInput): {
  snapshot: PoaSigningSnapshot;
  serialized: string;
  sha256: Buffer;
} {
  const snapshot = PoaSigningSnapshotSchema.parse({
    schemaVersion: 1,
    subject: input.subject,
    signerName: input.signerName,
    signerEmail: input.signerEmail,
    validFrom: dateOnly(input.validFrom),
    validUntil: input.validUntil ? dateOnly(input.validUntil) : null,
    scope: input.document ? null : input.scope,
    document: input.document
      ? {
          documentId: input.document.documentId,
          versionId: input.document.versionId,
          sha256: Buffer.from(input.document.sha256).toString('hex'),
        }
      : null,
  });
  const serialized = JSON.stringify(snapshot);
  return {
    snapshot,
    serialized,
    sha256: createHash('sha256').update(serialized, 'utf8').digest(),
  };
}

export function isPoaExpired(validUntil: Date | string | null, now = new Date()): boolean {
  if (!validUntil) return false;
  const date =
    typeof validUntil === 'string' ? new Date(`${validUntil}T00:00:00.000Z`) : validUntil;
  return date.getTime() < berlinTodayUtcMidnight(now).getTime();
}
