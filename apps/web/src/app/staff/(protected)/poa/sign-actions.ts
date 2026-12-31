'use server';

import { randomInt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { leseInstanzNameTx } from '@taxtronik/db/instanz-name';
import { isModeTenantModuleEnabled } from '@taxtronik/db/tenant-modules';
import { evidenceService } from '@/server/container';
import { sendTemplateMail } from '@/server/mail/dispatch';
import { prismaOwner } from '@/server/db/prisma-owner';
import { prismaBytes } from '@/server/db/prisma-bytes';
import {
  checkRateLimit,
  checkIpOrGlobalLimit,
  getClientIp,
  releaseRateLimit,
} from '@/server/rate-limit';
import { headers } from 'next/headers';
import {
  BETREUENDE_ROLLEN,
  resolveClientEventRecipientsTx,
} from '@/server/notifications/client-recipients';
import { notifyMany } from '@/server/notifications/service';
import {
  isPoaExpired,
  readPoaSigningSnapshot,
  type PoaSigningSnapshot,
  snapshotDocumentMatches,
} from '@/server/poa/signing-snapshot';

import { hashToken } from '@/server/auth/token-hash';
import { SIGNING_TOKEN_TTL_HOURS } from '@/server/poa/signing-token';
import type { ActionResult } from './actions';
import { log } from '@/server/logger';

// =============================================================================
// OEFFENTLICHER Sign-Flow (kein Staff-Auth): Autorisierung ueber Besitz des
// rawToken (+ OTP). Aus actions.ts herausgeloest — die beiden Sicherheits-
// modelle (Staff-Session vs. Token-Besitz) leben damit in getrennten Dateien;
// die Authz-Guard-Allowlist zeigt hierher.
// =============================================================================

// ----- Public sign-flow (kein Auth) ------------------------------------------

// Anti-Enumeration (N5): einheitliche Fehlermeldung über alle
// Lebenszyklus-Phasen hinweg. Token-Hashes sind 32 Byte, Brute-Force
// praktisch ausgeschlossen — aber Defense in Depth gegen
// Information-Disclosure. Modul-Scope, damit auch der Rate-Limit-Pfad
// dieselbe Meldung liefert (kein Token-Probing-Orakel).
const GENERIC_TOKEN_ERROR = 'Link ungültig oder abgelaufen. Bitte fordern Sie einen neuen Link an.';

export async function loadPoaForSigning(rawToken: string): Promise<
  | {
      ok: true;
      poa: {
        id: string;
        subject: string;
        scope: string;
        signerName: string;
        signerEmail: string;
        validFrom: Date;
        validUntil: Date | null;
        status: string;
        documentId: string | null;
      };
      tenantName: string;
    }
  | { ok: false; error: string }
> {
  if (!rawToken) return { ok: false, error: 'Kein Token in der URL.' };

  // Rate-Limit für den unauthentifizierten Token-Lookup (analog
  // gwg-onboarding/page.tsx): die Funktion ist via /poa/sign UND als Server-
  // Action direkt erreichbar — pro IP 30 Validierungen / 10 min. Bei
  // Überschreitung DIESELBE generische Meldung wie bei ungültigem Token.
  const loadIp = getClientIp(await headers());
  const loadRl = await checkIpOrGlobalLimit('poa-load', loadIp, { max: 30, windowSec: 600 });
  if (!loadRl.ok) return { ok: false, error: GENERIC_TOKEN_ERROR };

  const tokenHash = hashToken(rawToken);

  const owner = prismaOwner;

  try {
    const poa = await owner.powerOfAttorney.findFirst({
      where: { signingTokenHash: tokenHash },
    });
    if (!poa) return { ok: false, error: GENERIC_TOKEN_ERROR };
    if (!poa.signingTokenExpiresAt || poa.signingTokenExpiresAt < new Date()) {
      return { ok: false, error: GENERIC_TOKEN_ERROR };
    }
    if (poa.status !== 'SENT' || isPoaExpired(poa.validUntil)) {
      return { ok: false, error: GENERIC_TOKEN_ERROR };
    }
    const snapshot = readPoaSigningSnapshot(poa.signingContentSnapshot, poa.signingContentSha256);
    if (!snapshot || isPoaExpired(snapshot.validUntil)) {
      return { ok: false, error: GENERIC_TOKEN_ERROR };
    }
    if ((snapshot.document?.versionId ?? null) !== poa.signingDocumentVersionId) {
      return { ok: false, error: GENERIC_TOKEN_ERROR };
    }
    const documentVersion = snapshot.document
      ? await owner.documentVersion.findFirst({
          where: {
            id: snapshot.document.versionId,
            documentId: snapshot.document.documentId,
          },
          select: { id: true, documentId: true, sha256: true },
        })
      : null;
    if (!snapshotDocumentMatches(snapshot, documentVersion)) {
      return { ok: false, error: GENERIC_TOKEN_ERROR };
    }
    // E21: angezeigter Name aus der zentralen Quelle (statt „Ihre Kanzlei“ als Rückfall).
    const tenantName = await leseInstanzNameTx(owner, poa.tenantId);
    return {
      ok: true,
      poa: {
        id: poa.id,
        subject: snapshot.subject,
        scope: snapshot.scope ?? '',
        signerName: snapshot.signerName,
        signerEmail: snapshot.signerEmail,
        validFrom: new Date(`${snapshot.validFrom}T00:00:00.000Z`),
        validUntil: snapshot.validUntil ? new Date(`${snapshot.validUntil}T00:00:00.000Z`) : null,
        status: poa.status,
        documentId: snapshot.document?.documentId ?? null,
      },
      tenantName,
    };
  } finally {
    // Singleton: kein $disconnect — Connection wird wiederverwendet.
  }
}

const SIGNING_OTP_TTL_MINUTES = 10;

const OTP_MAIL_FAILED =
  'Der Bestätigungscode konnte nicht versendet werden. Bitte versuchen Sie es später erneut oder wenden Sie sich an Ihre Kanzlei.';
const OTP_MAIL_UNCERTAIN =
  'Es ließ sich nicht feststellen, ob der Bestätigungscode angekommen ist. Bitte prüfen Sie Ihr Postfach oder fordern Sie einen neuen Code an.';

/**
 * Schritt 2: Anfordern eines zusätzlichen E-Mail-Codes für die Signatur.
 * Sendet einen 6-stelligen Code per Mail an die hinterlegte Adresse.
 *
 * Scheitert der Versand, meldet die Seite das. Bei ungewissem Ausgang
 * (`versandUngewiss`) bleibt der Code gültig und zählt als ausgegeben. Bei einem
 * sicheren Fehlschlag gilt er nicht, und die Obergrenze je Link wird nicht
 * belastet: Eine Mailstörung machte den Link sonst dauerhaft unbrauchbar. Das
 * Kurzzeitlimit zählt jeden Versuch.
 */
export async function requestSigningOtpAction(input: {
  rawToken: string;
  consentAccepted: boolean;
}): Promise<ActionResult & { versandUngewiss?: true }> {
  const parsedInput = z
    .object({ rawToken: z.string().min(1).max(500), consentAccepted: z.literal(true) })
    .safeParse(input);
  if (!parsedInput.success) {
    return { ok: false, error: 'Bitte bestätigen Sie den Vollmachtsinhalt ausdrücklich.' };
  }
  const { rawToken } = parsedInput.data;
  const tokenHash = hashToken(rawToken);

  // N4: Rate-Limit pro Token gegen Mail-Bombing + OTP-Invalidation-Race.
  // 3 Anforderungen pro 15 Minuten reichen für legitime Re-Sends (vergessene
  // Mail, Code abgelaufen). Mehr ist verdächtig.
  const rl = await checkRateLimit(`poa-otp-req:${tokenHash.slice(0, 16)}`, {
    max: 3,
    windowSec: 15 * 60,
  });
  if (!rl.ok) {
    return {
      ok: false,
      error: `Zu viele Anfragen. Bitte ${Math.ceil(rl.retryAfter / 60)} Min. warten.`,
    };
  }

  // N-5: Hard-Cap pro Token-Lebenszyklus. Der 15-min-Sliding-Window oben deckelt
  // Burst-Anfragen, lässt aber über 72 h Token-TTL ~864 OTP-Issues zu. Mit
  // einem zweiten Limiter über die volle Token-TTL kommen pro Token maximal
  // 10 OTP-Mails raus — verhindert „Smurf-Brute-Force" durch viele Cycles.
  const linkCapKey = `poa-otp-cap:${tokenHash.slice(0, 16)}`;
  const hardCap = await checkRateLimit(linkCapKey, {
    max: 10,
    windowSec: SIGNING_TOKEN_TTL_HOURS * 60 * 60,
  });
  if (!hardCap.ok) {
    return {
      ok: false,
      error:
        'OTP-Limit für diesen Link erreicht. Bitte beim Steuerberater eine neue Signatur-Einladung anfordern.',
    };
  }

  const owner = prismaOwner;

  try {
    const poa = await owner.powerOfAttorney.findFirst({ where: { signingTokenHash: tokenHash } });
    if (!poa) return { ok: false, error: 'Token ungültig.' };
    if (!poa.signingTokenExpiresAt || poa.signingTokenExpiresAt < new Date()) {
      return { ok: false, error: 'Token abgelaufen.' };
    }
    if (poa.status !== 'SENT') {
      return { ok: false, error: 'Vollmacht ist nicht mehr aktiv.' };
    }
    const snapshot = readPoaSigningSnapshot(poa.signingContentSnapshot, poa.signingContentSha256);
    if (!snapshot || isPoaExpired(snapshot.validUntil)) {
      return { ok: false, error: 'Vollmacht ist abgelaufen oder der Versandnachweis fehlt.' };
    }
    if ((snapshot.document?.versionId ?? null) !== poa.signingDocumentVersionId) {
      return { ok: false, error: 'Der Versandnachweis ist ungültig.' };
    }
    const documentVersion = snapshot.document
      ? await owner.documentVersion.findFirst({
          where: {
            id: snapshot.document.versionId,
            documentId: snapshot.document.documentId,
          },
          select: { id: true, documentId: true, sha256: true },
        })
      : null;
    if (!snapshotDocumentMatches(snapshot, documentVersion)) {
      return { ok: false, error: 'Das versendete Dokument ist nicht mehr nachweisbar.' };
    }

    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const otpHash = hashToken(otp);
    const otpExpires = new Date(Date.now() + SIGNING_OTP_TTL_MINUTES * 60 * 1000);

    // POA-SIGNING-CONFIRMATION-001: A lookup does not reserve this challenge.
    // A concurrent resend, completion or OTP issue must win permanently.
    const issued = await owner.powerOfAttorney.updateMany({
      where: {
        id: poa.id,
        status: 'SENT',
        signingTokenHash: tokenHash,
        signingTokenExpiresAt: { gt: new Date() },
        signingOtpHash: poa.signingOtpHash,
        signingOtpExpiresAt: poa.signingOtpExpiresAt,
      },
      data: {
        signingOtpHash: otpHash,
        signingOtpExpiresAt: otpExpires,
        // UX-Fix (Niedrig): Bei Reissue eines OTP signingOtpAttempts auf 0.
        // Vorher saß ein User mit 4 falschen Eingaben nach einem neuen Code-
        // Request immer noch auf 4/5 — ein weiterer Tipper-Fehler hätte den
        // Token komplett invalidiert. Das pro-Token-Hard-Cap (N-5,
        // poa-otp-cap, 10 Issues / 72 h) bleibt davon unberührt — ebenso
        // signingOtpAttemptsTotal (Audit 2026-06 Befund 2): der überlebt
        // Re-Issues und deckelt die Fehlversuche über den ganzen
        // Token-Lebenszyklus.
        signingOtpAttempts: 0,
      },
    });
    if (issued.count !== 1) return { ok: false, error: GENERIC_TOKEN_ERROR };

    const delivery = await sendTemplateMail({
      tenantId: poa.tenantId,
      clientId: poa.clientId,
      slug: 'poa-otp',
      to: snapshot.signerEmail,
      vars: {
        contact: { fullName: snapshot.signerName, email: snapshot.signerEmail },
        subject: snapshot.subject,
        otp,
        expiresMinutes: SIGNING_OTP_TTL_MINUTES,
      },
      fallback: {
        subject: 'Bestätigungscode zur Vollmachts-Signatur',
        bodyMd:
          'Sehr geehrte/r {{contact.fullName}},\n\nIhr Bestätigungscode zur Signatur der Vollmacht „{{subject}}":\n\n**{{otp}}**\n\nDer Code ist {{expiresMinutes}} Minuten gültig.',
      },
    });
    if (!delivery.ok && delivery.uncertainFailure) {
      return { ok: false, error: OTP_MAIL_UNCERTAIN, versandUngewiss: true };
    }
    if (!delivery.ok) {
      // Eine überholende Anforderung hat bereits einen eigenen Code gespeichert.
      await owner.powerOfAttorney.updateMany({
        where: { id: poa.id, status: 'SENT', signingOtpHash: otpHash },
        data: { signingOtpHash: null, signingOtpExpiresAt: null },
      });
      await releaseRateLimit(linkCapKey);
      return { ok: false, error: OTP_MAIL_FAILED };
    }

    return { ok: true };
  } finally {
    // Singleton: kein $disconnect — Connection wird wiederverwendet.
  }
}

/** Die PDF gehört der Kanzlei; der Unterzeichner erfährt nur Kennung und Hash. */
async function signingVersionTx(tx: TxClient, poaId: string, snapshot: PoaSigningSnapshot) {
  if (!snapshot.document) return null;
  const [version] = await tx.$queryRaw<
    Array<{ id: string; documentId: string; sha256: Uint8Array }>
  >`
    SELECT id, document_id AS "documentId", sha256
      FROM app.poa_signing_version(${poaId}::uuid)`;
  return version ?? null;
}

/**
 * Hinweis an die anlegende Person, ersatzweise an die Zuständigen oder die Leitung
 * (ACCESS-NOTIFICATION-RECIPIENT-001). POA-LIFECYCLE-001: Bei ausgeschaltetem Modul
 * ist die verlinkte Seite gesperrt; Status und Nachweis bleiben, der Hinweis entfällt.
 */
async function notifyPoaSigned(
  tx: TxClient,
  poa: { id: string; tenantId: string; clientId: string; createdByStaff: string },
  snapshot: PoaSigningSnapshot,
): Promise<void> {
  if (!(await isModeTenantModuleEnabled(tx, poa.tenantId, 'poa'))) return;
  const recipients = await resolveClientEventRecipientsTx(tx, {
    clientId: poa.clientId,
    preferredStaffId: poa.createdByStaff,
    roles: BETREUENDE_ROLLEN,
  });
  await notifyMany(tx, recipients, {
    tenantId: poa.tenantId,
    kind: 'POA_SIGNED',
    title: `Vollmacht „${snapshot.subject}" wurde unterschrieben`,
    body: `${snapshot.signerName} (${snapshot.signerEmail}) hat soeben unterzeichnet.`,
    href: `/staff/poa/${poa.id}`,
    resourceType: 'power_of_attorney',
    resourceId: poa.id,
  });
}

/**
 * Schritt 3: OTP eingeben → Vollmacht signieren.
 * Erfordert Token + OTP + Bestätigungs-Häkchen.
 */
export async function signPoaAction(input: {
  rawToken: string;
  otp: string;
  consentAccepted: boolean;
}): Promise<ActionResult> {
  const parsedInput = z
    .object({
      rawToken: z.string().min(1).max(500),
      otp: z.string().regex(/^\d{6}$/),
      consentAccepted: z.literal(true),
    })
    .safeParse(input);
  if (!parsedInput.success) {
    return {
      ok: false,
      error: input.consentAccepted
        ? 'Token und ein sechsstelliger Bestätigungscode sind erforderlich.'
        : 'Bitte bestätigen Sie den Vollmachtsinhalt ausdrücklich.',
    };
  }
  const { rawToken, otp } = parsedInput.data;

  // N1: IP und User-Agent für die technische Signatur-Beweisspur
  // müssen serverseitig erhoben werden. Vorher wurden sie vom Client geliefert
  // (manipulierbar). signedByIp + signedByUserAgent gehen ins audit_log und
  // werden im Staff-UI als forensisches Indiz gerendert.
  const h = await headers();
  const ip = getClientIp(h);
  const userAgent = h.get('user-agent')?.slice(0, 500) ?? null;

  // N-5: Per-IP-Rate-Limit auf den Sign-Pfad selbst. Das pro-OTP-Limit von 5
  // Fehlversuchen + N-5 Hard-Cap der OTP-Issues machen Brute-Force schon teuer,
  // aber ohne IP-Bremse könnte ein Angreifer mit Tausenden Versuchen pro Minute
  // an die Schwelle rennen. 20 Versuche / 10 min ist mehr als jeder legitime
  // Nutzer braucht. Ohne Client-IP gilt nur die Sturm-Obergrenze (S-03); die
  // OTP-Fehlversuchsgrenzen pro Link bleiben davon unabhängig.
  const ipLimit = await checkIpOrGlobalLimit('poa-sign', ip, { max: 20, windowSec: 600 });
  if (!ipLimit.ok) {
    return {
      ok: false,
      error: `Zu viele Versuche. Bitte ${Math.ceil(ipLimit.retryAfter / 60)} Min. warten.`,
    };
  }

  const tokenHash = hashToken(rawToken);
  const otpHash = hashToken(otp);

  const MAX_POA_OTP_ATTEMPTS = 5;
  // Audit 2026-06 Befund 2: Cap über den GESAMTEN Token-Lebenszyklus. Der
  // pro-OTP-Zähler wird beim Re-Issue zurückgesetzt (UX) — mit Issue-Cap 10
  // ergäbe das allein ~50 Versuche. Der Total-Zähler überlebt Re-Issues:
  // nach 15 Fehlversuchen ist der Signatur-Token endgültig hinüber, egal
  // wie viele frische OTPs angefordert wurden.
  const MAX_POA_OTP_ATTEMPTS_TOTAL = 15;

  // Generische Fehlermeldung (N5): kein Information-Disclosure über den
  // Token-Lebenszyklus oder den Snapshot-Zustand.
  const GENERIC_ERROR = 'Link oder Code ungültig. Bitte fordern Sie einen neuen Signaturcode an.';
  const lookup = await prismaOwner.powerOfAttorney.findFirst({
    where: { signingTokenHash: tokenHash },
    select: { id: true, tenantId: true, signerContactId: true },
  });
  if (!lookup) return { ok: false, error: GENERIC_ERROR };

  try {
    return await withTenantContext(
      {
        tenantId: lookup.tenantId,
        actorId: lookup.signerContactId,
        actorType: lookup.signerContactId ? 'CLIENT_CONTACT' : 'SYSTEM',
      },
      async (tx) => {
        const poa = await tx.powerOfAttorney.findFirst({
          where: { id: lookup.id, signingTokenHash: tokenHash },
        });
        if (!poa || poa.status !== 'SENT') return { ok: false, error: GENERIC_ERROR };
        if (!poa.signingTokenExpiresAt || poa.signingTokenExpiresAt < new Date()) {
          return { ok: false, error: GENERIC_ERROR };
        }
        if (!poa.signingOtpExpiresAt || poa.signingOtpExpiresAt < new Date()) {
          return { ok: false, error: GENERIC_ERROR };
        }

        const snapshot = readPoaSigningSnapshot(
          poa.signingContentSnapshot,
          poa.signingContentSha256,
        );
        if (!snapshot || isPoaExpired(snapshot.validUntil)) {
          return { ok: false, error: GENERIC_ERROR };
        }
        if ((snapshot.document?.versionId ?? null) !== poa.signingDocumentVersionId) {
          return { ok: false, error: GENERIC_ERROR };
        }
        if (!snapshotDocumentMatches(snapshot, await signingVersionTx(tx, poa.id, snapshot))) {
          return { ok: false, error: GENERIC_ERROR };
        }

        const otpMatches =
          !!poa.signingOtpHash &&
          poa.signingOtpHash.length === otpHash.length &&
          timingSafeEqual(Buffer.from(poa.signingOtpHash, 'hex'), Buffer.from(otpHash, 'hex'));
        if (!otpMatches) {
          const updated = await tx.powerOfAttorney.update({
            // Bind the debit to this still-current challenge. Once this UPDATE
            // locks the row, the following invalidation shares its transaction.
            where: {
              id: poa.id,
              status: 'SENT',
              signingTokenHash: tokenHash,
              signingTokenExpiresAt: { gt: new Date() },
              signingOtpHash: poa.signingOtpHash,
              signingOtpExpiresAt: { gt: new Date() },
              signingOtpAttempts: { lt: MAX_POA_OTP_ATTEMPTS },
              signingOtpAttemptsTotal: { lt: MAX_POA_OTP_ATTEMPTS_TOTAL },
            },
            data: {
              signingOtpAttempts: { increment: 1 },
              signingOtpAttemptsTotal: { increment: 1 },
            },
            select: { signingOtpAttempts: true, signingOtpAttemptsTotal: true },
          });
          if (
            updated.signingOtpAttempts >= MAX_POA_OTP_ATTEMPTS ||
            updated.signingOtpAttemptsTotal >= MAX_POA_OTP_ATTEMPTS_TOTAL
          ) {
            await tx.powerOfAttorney.update({
              where: { id: poa.id },
              data: {
                signingTokenHash: null,
                signingOtpHash: null,
                signingOtpAttempts: 0,
                signingOtpAttemptsTotal: 0,
              },
            });
          }
          return { ok: false, error: GENERIC_ERROR };
        }

        const signedAt = new Date();
        const contentSha256 = Buffer.from(poa.signingContentSha256!);
        const claim = await tx.powerOfAttorney.updateMany({
          // Recheck the OTP at the write, not only before asynchronous reads.
          where: {
            id: poa.id,
            status: 'SENT',
            signingTokenHash: tokenHash,
            signingTokenExpiresAt: { gt: signedAt },
            signingOtpHash: otpHash,
            signingOtpExpiresAt: { gt: signedAt },
            signingOtpAttempts: { lt: MAX_POA_OTP_ATTEMPTS },
            signingOtpAttemptsTotal: { lt: MAX_POA_OTP_ATTEMPTS_TOTAL },
          },
          data: {
            status: 'SIGNED',
            signedAt,
            signedByIp: ip,
            signedByUserAgent: userAgent,
            signedContentSha256: prismaBytes(contentSha256),
            signedDocumentVersionId: poa.signingDocumentVersionId,
            signingTokenHash: null,
            signingOtpHash: null,
            signingOtpAttempts: 0,
            signingOtpAttemptsTotal: 0,
          },
        });
        if (claim.count !== 1) return { ok: false, error: GENERIC_ERROR };

        // Statuswechsel und Evidence-Record liegen absichtlich in derselben
        // Tenant-Transaktion. Schlägt die Beweisspur fehl, wird SIGNED zurückgerollt.
        await evidenceService.record(tx, {
          tenantId: poa.tenantId,
          actorType: poa.signerContactId ? 'CLIENT_CONTACT' : 'SYSTEM',
          actorId: poa.signerContactId,
          action: 'poa.sign',
          resourceType: 'power_of_attorney',
          resourceId: poa.id,
          after: {
            signerEmail: snapshot.signerEmail,
            signerName: snapshot.signerName,
            signedAt: signedAt.toISOString(),
            explicitContentConsent: true,
            signedContentSha256: contentSha256.toString('hex'),
            signedDocumentVersionId: poa.signingDocumentVersionId,
            signedDocumentSha256: snapshot.document?.sha256 ?? null,
            snapshotSchemaVersion: snapshot.schemaVersion,
            ip,
            userAgent,
          },
          ip,
          userAgent,
        });
        await notifyPoaSigned(tx, poa, snapshot);

        return { ok: true };
      },
    );
  } catch (error) {
    // F-05: Der Unterzeichnende sieht eine neutrale Meldung, die Kanzlei im Log
    // den Grund (Vollmacht-ID und Fehler, keine Unterzeichnerdaten).
    log.error(
      {
        component: 'poa-sign',
        poaId: lookup.id,
        errName: error instanceof Error ? error.name : typeof error,
        err: error instanceof Error ? error.message : String(error),
      },
      'poa-sign: Signatur nicht abgeschlossen',
    );
    return {
      ok: false,
      error: 'Die Signatur konnte nicht sicher abgeschlossen werden. Bitte erneut versuchen.',
    };
  }
}
