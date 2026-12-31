// Versendete Vollmachten und der Codeversand des Workers für Proben des Signaturwegs.
import { randomInt, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { hashToken } from '@/server/auth/token-hash';
import { buildPoaSigningSnapshot } from '../signing-snapshot';

export interface VersendeteVollmacht {
  id: string;
  rawToken: string;
  tokenHash: string;
}

const alsTag = (tag: string) => new Date(`${tag}T00:00:00.000Z`);

/** Vollmacht im Stand SENT mit gültigem Link, wie nach dem Versand durch die Kanzlei. */
export async function versendeteVollmacht(
  ziel: { tenantId: string; clientId: string; staffId: string; contactId?: string },
  inhalt: Partial<{
    subject: string;
    scope: string;
    signerName: string;
    signerEmail: string;
    validUntil: string | null;
    dokument: { id: string; versionId: string; sha256: Uint8Array };
  }> = {},
): Promise<VersendeteVollmacht> {
  const { dokument } = inhalt;
  const felder = {
    subject: inhalt.subject ?? `Vollmacht ${randomUUID().slice(0, 8)}`,
    scope: inhalt.scope ?? 'Vertretung gegenüber dem Finanzamt',
    signerName: inhalt.signerName ?? 'Max Beispiel',
    signerEmail: inhalt.signerEmail ?? 'max.beispiel@example.test',
    validFrom: alsTag('2026-01-01'),
    validUntil:
      inhalt.validUntil === undefined ? null : inhalt.validUntil && alsTag(inhalt.validUntil),
  } satisfies Partial<Prisma.PowerOfAttorneyUncheckedCreateInput>;
  const { id } = await owner.powerOfAttorney.create({
    data: {
      ...felder,
      validUntil: felder.validUntil || null,
      tenantId: ziel.tenantId,
      clientId: ziel.clientId,
      signerContactId: ziel.contactId ?? null,
      documentId: dokument?.id ?? null,
      createdByStaff: ziel.staffId,
    },
  });
  const stand = buildPoaSigningSnapshot({
    ...felder,
    validUntil: felder.validUntil || null,
    document: dokument
      ? { documentId: dokument.id, versionId: dokument.versionId, sha256: dokument.sha256 }
      : null,
  });
  const link = neuerLink();
  await owner.powerOfAttorney.update({
    where: { id },
    data: {
      status: 'SENT',
      signingTokenHash: link.tokenHash,
      signingTokenExpiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
      signingContentSnapshot: stand.serialized,
      signingContentSha256: Uint8Array.from(stand.sha256),
      signingDocumentVersionId: dokument?.versionId ?? null,
    },
  });
  return { id, ...link };
}

export function neuerLink(): { rawToken: string; tokenHash: string } {
  const rawToken = randomUUID();
  return { rawToken, tokenHash: hashToken(rawToken) };
}

export type Versandergebnis = 'SENT' | 'UNCERTAIN' | 'FAILED';

/**
 * Wie apps/worker/src/jobs/poa-signing-code.ts, ohne Mail: Den Code bekommt die Suite. `null`
 * heißt, dass die Anforderung nicht mehr gilt.
 */
export async function codeAusgeben(
  requestId: string,
  ergebnis: Versandergebnis = 'SENT',
): Promise<{ code: string; to: string } | null> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const [auftrag] = await owner.$queryRaw<Array<{ to: string }>>`
    SELECT signer_email AS "to"
      FROM app.poa_signing_issue_code(${requestId}::uuid, ${hashToken(code)})`;
  if (!auftrag) return null;
  await owner.$executeRaw`
    SELECT app.poa_signing_finish_code(
      ${requestId}::uuid, ${hashToken(code)}, ${ergebnis}::public.poa_signing_code_status)`;
  return { code, to: auftrag.to };
}

/** Codes aller wartenden Anforderungen einer Kanzlei, wie ein Lauf des Workers. */
export async function offeneCodesAusgeben(
  tenantId: string,
  ergebnis: Versandergebnis,
): Promise<string[]> {
  const offen = await owner.poaSigningCode.findMany({
    where: { tenantId, status: 'REQUESTED' },
    orderBy: { requestedAt: 'asc' },
    select: { id: true },
  });
  const codes: string[] = [];
  for (const { id } of offen) {
    const ausgegeben = await codeAusgeben(id, ergebnis);
    if (ausgegeben) codes.push(ausgegeben.code);
  }
  return codes;
}

/** Eine Eingabe, die sicher nicht der Code ist. */
export const falsch = (code: string, abstand = 1): string =>
  String((Number(code) + abstand) % 1_000_000).padStart(6, '0');

/** Verschiebt die Anforderungen einer Vollmacht in die Vergangenheit. */
export async function anforderungenAltern(poaId: string, minuten: number): Promise<void> {
  await owner.$executeRaw`
    UPDATE poa_signing_code SET requested_at = requested_at - make_interval(mins => ${minuten}::int)
     WHERE poa_id = ${poaId}::uuid`;
}
