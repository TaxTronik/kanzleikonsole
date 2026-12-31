'use server';

import { z } from 'zod';
import { headers } from 'next/headers';
import { requireProzess } from '@/lib/prozess';
import { checkIpOrGlobalLimit, getClientIp } from '@/server/rate-limit';
import type { ActionResult } from '@/server/actions/types';
import {
  openSigningLink,
  requestSigningCode,
  signWithCode,
  type SigningView,
} from '@/server/poa/signing-link';

// =============================================================================
// ÖFFENTLICHER Signaturweg ohne Anmeldung: Wer das Linktoken besitzt, sieht den versendeten
// Inhalt; unterschreiben kann nur, wer zusätzlich den Code aus dem Postfach kennt. Läuft im
// Portalprozess. Token, Zähler und Code prüft die Datenbank (server/poa/signing-link.ts).
// =============================================================================

// N5: eine Meldung für jeden Zustand des Links, auch bei erreichter IP-Grenze. Wer Token
// ausprobiert, erfährt so nicht, ob es den Link je gab.
const GENERIC_TOKEN_ERROR = 'Link ungültig oder abgelaufen. Bitte fordern Sie einen neuen Link an.';
const GENERIC_ERROR = 'Link oder Code ungültig. Bitte fordern Sie einen neuen Signaturcode an.';

const CODE_MAIL_FAILED =
  'Der Bestätigungscode konnte nicht versendet werden. Bitte versuchen Sie es später erneut oder wenden Sie sich an Ihre Kanzlei.';
const CODE_MAIL_UNCERTAIN =
  'Es ließ sich nicht feststellen, ob der Bestätigungscode angekommen ist. Bitte prüfen Sie Ihr Postfach oder fordern Sie einen neuen Code an.';

const minutes = (seconds: number) => Math.ceil(seconds / 60);

export async function loadPoaForSigning(
  rawToken: string,
): Promise<{ ok: true; poa: SigningView } | { ok: false; error: string }> {
  requireProzess('portal');
  if (!rawToken) return { ok: false, error: 'Kein Token in der URL.' };

  // Auch als Server Action direkt erreichbar: je IP 30 Prüfungen in 10 Minuten.
  const limit = await checkIpOrGlobalLimit('poa-load', getClientIp(await headers()), {
    max: 30,
    windowSec: 600,
  });
  if (!limit.ok) return { ok: false, error: GENERIC_TOKEN_ERROR };

  const poa = await openSigningLink(rawToken);
  return poa ? { ok: true, poa } : { ok: false, error: GENERIC_TOKEN_ERROR };
}

/**
 * Schritt 2: Bestätigungscode an die hinterlegte Adresse.
 *
 * `ok` nur, wenn der Mailserver die Nachricht angenommen hat. Bei ungewissem Ausgang
 * (`versandUngewiss`) bleibt der Code gültig und zählt als ausgegeben. Nach einem sicheren
 * Fehlschlag gilt er nicht und belastet die Obergrenze je Link nicht.
 */
export async function requestSigningOtpAction(input: {
  rawToken: string;
  consentAccepted: boolean;
}): Promise<ActionResult & { versandUngewiss?: true }> {
  requireProzess('portal');
  const parsed = z
    .object({ rawToken: z.string().min(1).max(500), consentAccepted: z.literal(true) })
    .safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: 'Bitte bestätigen Sie den Vollmachtsinhalt ausdrücklich.' };
  }

  const delivery = await requestSigningCode(parsed.data.rawToken);
  switch (delivery.result) {
    case 'SENT':
      return { ok: true };
    case 'UNCERTAIN':
      return { ok: false, error: CODE_MAIL_UNCERTAIN, versandUngewiss: true };
    case 'FAILED':
      return { ok: false, error: CODE_MAIL_FAILED };
    case 'WAIT':
      return {
        ok: false,
        error: `Zu viele Anfragen. Bitte ${minutes(delivery.seconds)} Min. warten.`,
      };
    case 'LINK_LIMIT':
      return {
        ok: false,
        error:
          'OTP-Limit für diesen Link erreicht. Bitte beim Steuerberater eine neue Signatur-Einladung anfordern.',
      };
    case 'INVALID_LINK':
      return { ok: false, error: GENERIC_TOKEN_ERROR };
  }
}

/** Schritt 3: Code eingeben und die Vollmacht unterschreiben. */
export async function signPoaAction(input: {
  rawToken: string;
  otp: string;
  consentAccepted: boolean;
}): Promise<ActionResult> {
  requireProzess('portal');
  const parsed = z
    .object({
      rawToken: z.string().min(1).max(500),
      otp: z.string().regex(/^\d{6}$/),
      consentAccepted: z.literal(true),
    })
    .safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: input.consentAccepted
        ? 'Token und ein sechsstelliger Bestätigungscode sind erforderlich.'
        : 'Bitte bestätigen Sie den Vollmachtsinhalt ausdrücklich.',
    };
  }

  // N1: IP-Adresse und Browser gehen in den Nachweis; der Browser liefert sie nicht selbst.
  const h = await headers();
  const ip = getClientIp(h);

  // N-5: bremst Serien über viele Links. Die Fehlversuche je Code und Link zählt die Datenbank.
  const limit = await checkIpOrGlobalLimit('poa-sign', ip, { max: 20, windowSec: 600 });
  if (!limit.ok) {
    return {
      ok: false,
      error: `Zu viele Versuche. Bitte ${minutes(limit.retryAfter)} Min. warten.`,
    };
  }

  try {
    const signed = await signWithCode({
      rawToken: parsed.data.rawToken,
      code: parsed.data.otp,
      consentAccepted: parsed.data.consentAccepted,
      ip,
      userAgent: h.get('user-agent')?.slice(0, 500) ?? null,
    });
    return signed ? { ok: true } : { ok: false, error: GENERIC_ERROR };
  } catch {
    // Den Grund hat signWithCode protokolliert.
    return {
      ok: false,
      error: 'Die Signatur konnte nicht sicher abgeschlossen werden. Bitte erneut versuchen.',
    };
  }
}
