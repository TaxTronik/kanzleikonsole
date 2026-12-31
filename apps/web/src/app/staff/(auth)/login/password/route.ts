import { NextRequest, NextResponse } from 'next/server';
import { completeStaffLogin } from '@/server/auth/staff-login';
import { staffSessionFactory, staffSessionToken } from '@/server/auth/staff-session';
import { checkPasswordAction } from '../actions';
import { ANMELDEGRENZEN } from '@/lib/anfragegrenzen';
import { DEFAULT_RETURN_TO, safeReturnTo } from '@/lib/return-to';
import { formularPasst } from '@/server/actions/form-data';
import { getClientIp } from '@/server/rate-limit';
import { isRequestBodyTooLargeError, parseFormDataBounded } from '@/server/http/bounded-form-data';
import { relativeRedirect } from '@/server/http/relative-redirect';

export const STAFF_PASSWORD_FORM_MAX_BYTES = 64 * 1024;

// B-04: pfadrelative Location; req.url trägt hinter dem Proxy die
// Bind-Adresse des Standalone-Servers (HOSTNAME=0.0.0.0).
function loginRedirect(error: string, returnTo: string): NextResponse {
  const query = new URLSearchParams({ error });
  // Der nächste Versuch soll weiterhin auf die zuerst aufgerufene Seite führen.
  if (returnTo !== DEFAULT_RETURN_TO.staff) query.set('returnTo', returnTo);
  return relativeRedirect(`/staff/login?${query}`);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  let formData: FormData;
  try {
    formData = await parseFormDataBounded(req, STAFF_PASSWORD_FORM_MAX_BYTES);
  } catch (error) {
    if (isRequestBodyTooLargeError(error)) {
      return NextResponse.json({ error: 'request_too_large' }, { status: 413 });
    }
    return NextResponse.json({ error: 'invalid_form' }, { status: 400 });
  }
  if (!formularPasst(formData, ANMELDEGRENZEN)) {
    return NextResponse.json({ error: 'request_too_large' }, { status: 413 });
  }
  const email = String(formData.get('email') ?? '');
  const password = String(formData.get('password') ?? '');
  const tenantSlug = String(formData.get('tenantSlug') ?? 'default');
  const returnTo = safeReturnTo('staff', new URL(req.url).searchParams.get('returnTo'));

  // R-04: derselbe Staff-Login-Service wie die Oberfläche — Passwortschritt
  // (Passwortvergleich, Einmal-Ticket), danach dieselbe Einlösung wie
  // der Auth.js-Credentials-Provider. Ohne DEV_SKIP_TOTP endet der Pfad nach
  // dem Passwortschritt (TOTP braucht die Oberfläche).
  const passwordResult = await checkPasswordAction(email, password, tenantSlug);
  if (!passwordResult.ok) {
    return loginRedirect('password-invalid', returnTo);
  }

  if (!passwordResult.devSkip || !passwordResult.loginTicket) {
    return loginRedirect('totp-required', returnTo);
  }

  const ip = (() => {
    try {
      return getClientIp(req.headers);
    } catch {
      return null;
    }
  })();
  const user = await completeStaffLogin({
    loginTicket: passwordResult.loginTicket,
    totpCode: '',
    ip,
  });
  if (!user) {
    return loginRedirect('session-invalid', returnTo);
  }

  // S-05: Cookie-Name, -Optionen, Codec und Claims aus der Staff-Session-
  // Fabrik — dieselbe Implementierung, mit der Auth.js die Session ausstellt.
  const response = relativeRedirect(returnTo);
  await staffSessionFactory.issue(await staffSessionToken(user), { request: req, response });
  return response;
}
