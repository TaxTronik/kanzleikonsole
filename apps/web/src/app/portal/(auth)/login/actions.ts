'use server';

import { z } from 'zod';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { ANMELDEGRENZEN } from '@/lib/anfragegrenzen';
import { requireProzess } from '@/lib/prozess';
import { DEFAULT_RETURN_TO, PORTAL_RETURN_TO_MAX, safeReturnTo } from '@/lib/return-to';
import { requestMagicLink, verifyMagicLink } from '@/server/auth/magic-link';
import { writePortalSession } from '@/server/auth/portal-session';
import { checkMagicLinkEntryLimit } from '@/server/auth/magic-link-entry';
import { checkIpOrGlobalLimit, emailRateLimitKey, getClientIp } from '@/server/rate-limit';
import { formularPasst, parseFormData } from '@/server/actions/form-data';

const MAGIC_LINK_REQUEST_LIMIT = { max: 5, windowSec: 900 };

const RequestSchema = z.object({
  email: z.string().email().max(320),
  tenantSlug: z.string().min(1).max(100).default('default'),
  // Rücksprungziel aus dem Proxy-Redirect (?returnTo=…); wird bis in die
  // Magic-Link-URL durchgereicht und überall via safeReturnTo geerdet.
  returnTo: z.string().max(PORTAL_RETURN_TO_MAX).optional().or(z.literal('')),
});

export interface RequestLinkResult {
  ok: boolean;
  /** Gerade läuft kein Versand; gilt für jede Adresse. */
  delayed?: boolean;
  error?: string;
}

export async function requestMagicLinkAction(
  _prev: RequestLinkResult | null,
  formData: FormData,
): Promise<RequestLinkResult> {
  requireProzess('portal');
  const parsed = parseFormData(RequestSchema, formData, { grenzen: ANMELDEGRENZEN });
  if (!parsed.ok) {
    return { ok: false, error: 'Bitte gültige E-Mail-Adresse eingeben.' };
  }

  // Rate-Limit (S-03) — Per-IP 5/15 min, wenn die IP bekannt ist, und immer
  // 5/15 min pro E-Mail-Hash, damit weder rotierende IPs noch fehlende
  // Client-IPs zu einem gemeinsamen, billig erschöpfbaren Zähler führen. Der
  // Schlüssel entsteht vor jedem Lookup, existierende und unbekannte Adressen
  // werden identisch gedrosselt (gleiche Meldung, kein Enumerations-Orakel).
  const ip = getClientIp(await headers());
  const rl = await checkIpOrGlobalLimit('portal-magic', ip, MAGIC_LINK_REQUEST_LIMIT, {
    key: emailRateLimitKey(parsed.data.email),
    limit: MAGIC_LINK_REQUEST_LIMIT,
  });
  if (!rl.ok) {
    return {
      ok: false,
      error: `Zu viele Anfragen. Bitte ${Math.ceil(rl.retryAfter / 60)} Min. warten.`,
    };
  }

  const returnTo = safeReturnTo('portal', parsed.data.returnTo);
  const { delayed } = await requestMagicLink({
    tenantSlug: parsed.data.tenantSlug,
    email: parsed.data.email,
    returnTo: returnTo === DEFAULT_RETURN_TO.portal ? undefined : returnTo,
    withoutIp: !ip,
  });
  return { ok: true, ...(delayed ? { delayed } : {}) };
}

export interface VerifyResult {
  ok: boolean;
  error?: string;
  rateLimited?: boolean;
}

export async function verifyMagicLinkAction(
  token: string,
  contactId?: string,
): Promise<VerifyResult> {
  requireProzess('portal');
  if (!token) return { ok: false, error: 'Token fehlt.' };

  const limit = await checkMagicLinkEntryLimit(await headers(), 'verify');
  if (!limit.ok) {
    return {
      ok: false,
      rateLimited: true,
      error: 'Zu viele Bestätigungsversuche. Bitte kurz warten.',
    };
  }

  const secret = await verifyMagicLink(token, contactId);
  if (!secret) return { ok: false, error: 'Link ungültig oder abgelaufen.' };

  await writePortalSession(secret);

  return { ok: true };
}

/**
 * Form-Action für die Verify-Seite. Der Magic-Link-Token wird NUR hier
 * (expliziter POST-Klick) konsumiert — niemals beim bloßen GET-Render der
 * Seite. Damit verbrauchen E-Mail-Security-Scanner / Link-Prefetcher
 * (Outlook SafeLinks, Mimecast, Virenfilter) den One-Time-Token nicht
 * mehr vorab, und ein Doppel-Render der Server-Component ist harmlos.
 */
export async function confirmMagicLinkAction(formData: FormData): Promise<void> {
  requireProzess('portal');
  if (!formularPasst(formData, ANMELDEGRENZEN)) redirect('/portal/login/verify?status=invalid');
  const token = String(formData.get('token') ?? '');
  const contactId = String(formData.get('contactId') ?? '') || undefined;
  const returnTo = safeReturnTo('portal', formData.get('returnTo'));
  const r = await verifyMagicLinkAction(token, contactId);
  // redirect() wirft NEXT_REDIRECT — muss AUSSERHALB des try/catch von
  // verifyMagicLinkAction laufen (tut es hier).
  redirect(
    r.ok ? returnTo : `/portal/login/verify?status=${r.rateLimited ? 'rate-limited' : 'invalid'}`,
  );
}
