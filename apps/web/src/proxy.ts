// =============================================================================
// taxtronik — Next.js Proxy (vormals: middleware)
//
// Seit Next.js 16 heißt das Convention-File `proxy.ts` statt `middleware.ts`.
// Verhalten ist identisch.
//
// Verantwortlichkeiten:
//   1. Prozessgrenze: Wege des anderen Prozesses und unbekannte Pfade enden mit
//      404 (lib/prozess-routen.ts)
//   2. Pfad-basiertes Auth-Surface-Routing (/staff/* vs /portal/*)
//   3. Session-Validierung pro Surface (separate Cookies, separate Auth.js-Instanzen)
//   4. Redirect zur richtigen Login-Seite, falls keine Session
//   5. Tenant-Resolution (Subdomain → tenant_slug → tenant_id) und Weitergabe
//      via Request-Header an Server Components / Route Handlers
//   6. Request-ID-Vergabe für strukturiertes Logging (F-06: wohlgeformte
//      eingehende `x-request-id` wird übernommen, sonst neu vergeben; steht
//      auf jeder Antwort des Proxys und in jeder Logzeile des Requests)
// =============================================================================

import { NextResponse, type NextRequest } from 'next/server';
// Cookie-Namen zentral (inkl. __Host-/__Secure-Präfix-Logik in Production) —
// session-cookie.ts ist bewusst dependency-frei (kein Config-/Zod-Import im
// Proxy-Bundle).
import {
  STAFF_SESSION_COOKIE,
  PORTAL_SESSION_COOKIE,
  STAFF_SESSION_COOKIE_BASE,
  PORTAL_SESSION_COOKIE_BASE,
  acceptedSessionCookieNames,
  readSessionCookieValue,
} from '@/server/auth/session-cookie';
// Ebenfalls abhängigkeitsfrei: Format und Vergabe der Request-ID.
import { REQUEST_ID_HEADER, resolveRequestId } from '@/server/log-request-id';
import { PORTAL_RETURN_TO_MAX } from '@/lib/return-to';
import { bedient, prozessrolle } from '@/lib/prozess';
import { prozessFuer } from '@/lib/prozess-routen';
import { setztEigeneCsp } from '@/lib/datei-csp';

const STAFF_PATH_PREFIX = '/staff';
const PORTAL_PATH_PREFIX = '/portal';
const STAFF_LOGIN_PATH = '/staff/login';
const PORTAL_LOGIN_PATH = '/portal/login';

// PORTAL_PUBLIC_URL = Mandanten-Domain, NEXTAUTH_URL = Kanzlei-Domain. Wird einmal
// beim Start aus den (Compose-injizierten) ENV gelesen.
function hostOf(u: string | undefined): string | null {
  if (!u) return null;
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return null;
  }
}
const PORTAL_HOST = hostOf(process.env['PORTAL_PUBLIC_URL']);
const STAFF_HOST = hostOf(process.env['NEXTAUTH_URL']);

/** Einziger Weg der Kanzlei unter der Portaladresse: Prüfende erreichen die Kanzleiadresse oft nicht. */
const PRUEFLINK_PREFIX = '/audit-verify/';
/**
 * Mehr braucht der Prüflink nicht. Eine Seite führt jede Server-Action ihres Prozesses aus;
 * ohne diese Grenze liefen dort die Anmeldung und alle Actions der Kanzlei.
 */
const PRUEFLINK_METHODEN = new Set(['GET', 'HEAD']);

// Pfade, die ohne Session erreichbar sein müssen.
const PUBLIC_PATHS = new Set<string>([
  '/',
  '/staff/login',
  '/portal/login',
  '/portal/login/verify', // Magic-Link-Callback
  '/poa/sign', // Public PoA-Signatur-Seite (Auth via Token)
  '/gwg-onboarding', // Public GwG-Onboarding-Wizard (Auth via Token)
  '/api/health',
]);

// Default-off Legacy-Pfad; nur explizit migrierte Alt-Workflows erreichen
// dahinter noch den globalen HMAC-Auth-Handler.
const N8N_PATH_PREFIX = '/api/n8n';

interface RequestSecurityContext {
  nonce: string;
  contentSecurityPolicy: string;
}

function createRequestSecurityContext(): RequestSecurityContext {
  // btoa keeps the nonce inside CSP's base64-value grammar. randomUUID gives
  // every document request an unpredictable, one-time value.
  const nonce = btoa(crypto.randomUUID());
  const isDev = process.env.NODE_ENV !== 'production';
  const loopbackDevOrigins = isDev ? ' http://localhost:* http://127.0.0.1:*' : '';

  const contentSecurityPolicy = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self' data:`,
    `connect-src 'self'${loopbackDevOrigins}${isDev ? ' ws: wss:' : ''}`,
    `frame-ancestors 'self'`,
    `form-action 'self'${loopbackDevOrigins}`,
    `base-uri 'self'`,
    `object-src 'none'`,
    `worker-src 'self' blob:`,
  ].join('; ');

  return { nonce, contentSecurityPolicy };
}

/**
 * Bedient dieser Prozess den Pfad? Unbekannte Pfade nicht: Eine neue Seite ohne Eintrag in
 * der Routenliste soll fehlen und nicht in beiden Prozessen erscheinen.
 */
function gehoertHierher(request: NextRequest, pathname: string): boolean {
  const prozess = prozessFuer(pathname);
  if (prozess === null || (prozess !== 'beide' && !bedient(prozess))) return false;
  if (pathname.startsWith(PRUEFLINK_PREFIX)) return PRUEFLINK_METHODEN.has(request.method);
  if (prozessrolle() !== 'kanzlei' || PORTAL_HOST === null || PORTAL_HOST === STAFF_HOST) {
    return true;
  }
  // `portal.example.de.` ist derselbe Host; Traefik leitet ihn unverändert weiter.
  const host = (request.headers.get('host') ?? '').split(':')[0]!.replace(/\.+$/u, '');
  return host.toLowerCase() !== PORTAL_HOST;
}

function nichtGefunden(security: RequestSecurityContext, requestId: string): NextResponse {
  return secureResponse(
    new NextResponse(null, { status: 404, headers: { 'cache-control': 'no-store' } }),
    security,
    requestId,
  );
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
  const security = createRequestSecurityContext();

  // 1. Prozessgrenze. Kein Redirect zur Gegenseite: Die Kanzleiadresse kann intern sein.
  if (!gehoertHierher(request, pathname)) return nichtGefunden(security, requestId);

  // 2. Globale Legacy-Callbacks sind default-off und werden bereits vor dem
  // Route-Handler für jede HTTP-Methode als 404 verborgen. Der Handler-Gate
  // bleibt als Defense in Depth bestehen. Nur der exakte String "true" darf
  // den alten HMAC-Auth-Pfad erreichen.
  if (pathname === N8N_PATH_PREFIX || pathname.startsWith(`${N8N_PATH_PREFIX}/`)) {
    if (process.env['N8N_LEGACY_CALLBACKS_ENABLED'] !== 'true') {
      return nichtGefunden(security, requestId);
    }
    return forwardWithHeaders(request, { requestId }, security);
  }

  // 3. Public-Pfade durchlassen.
  if (isPublicPath(pathname)) {
    return forwardWithHeaders(request, { requestId }, security);
  }

  // 4. Surface bestimmen.
  const surface = detectSurface(pathname);
  if (!surface) {
    // Weder Kanzlei- noch Portalseite: eigene Anmeldung (API, Token) oder öffentlich.
    return forwardWithHeaders(request, { requestId }, security);
  }

  // 5. Session-Cookie prüfen.
  const session = readSessionCookie(request, surface);
  if (!session) {
    // Nicht eingeloggt → zur Login-Seite des Surface umleiten.
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = surface === 'staff' ? STAFF_LOGIN_PATH : PORTAL_LOGIN_PATH;
    loginUrl.search = '';
    loginUrl.searchParams.set('returnTo', loginReturnTo(request, surface));
    return secureResponse(NextResponse.redirect(loginUrl), security, requestId);
  }

  // 6. Tenant-Resolution. Strategie:
  //    a) Subdomain (kanzlei.taxtronik.local → slug 'kanzlei')
  //    b) Fallback: leerer Slug → App löst über Default-Tenant auf
  //
  //    Die finale tenant_id-Auflösung passiert im Server-Code (Datenbank-
  //    Lookup), hier wird nur der Slug ermittelt und als Header durchgereicht.
  const tenantSlug = extractTenantSlug(request);

  return forwardWithHeaders(
    request,
    {
      requestId,
      surface,
      tenantSlug,
      returnTo: loginReturnTo(request, surface),
    },
    security,
  );
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

type Surface = 'staff' | 'portal';

/**
 * Rücksprungziel nach der Anmeldung: Pfad samt Query, weil manche Seiten ohne
 * ihre Parameter nicht existieren und Filter sonst verloren gehen. Die
 * Anmeldeseiten prüfen den Wert erneut (nur Pfade der eigenen Oberfläche).
 */
function loginReturnTo(request: NextRequest, surface: Surface): string {
  const { pathname, search, searchParams } = request.nextUrl;
  let query = search;
  if (searchParams.has('_rsc')) {
    // Cache-Parameter der Client-Navigation, kein Teil der Seite.
    const params = new URLSearchParams(search);
    params.delete('_rsc');
    query = params.size > 0 ? `?${params}` : '';
  }
  const target = `${pathname}${query}`;
  // Ein zu langes Ziel wiese das Portal-Anmeldeformular samt E-Mail-Adresse ab.
  return surface === 'portal' && target.length > PORTAL_RETURN_TO_MAX ? pathname : target;
}

function sessionCookieBase(surface: Surface): string {
  return surface === 'staff' ? STAFF_SESSION_COOKIE_BASE : PORTAL_SESSION_COOKIE_BASE;
}

function configuredSessionCookieName(surface: Surface): string {
  return surface === 'staff' ? STAFF_SESSION_COOKIE : PORTAL_SESSION_COOKIE;
}

function isLocalHttpRequest(request: NextRequest): boolean {
  const { protocol, hostname } = request.nextUrl;
  return (
    protocol === 'http:' &&
    (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1')
  );
}

function readSessionCookie(request: NextRequest, surface: Surface): string | null {
  // S-05: dieselbe Namensregel und derselbe Chunk-Leser wie die Server-
  // Session-Fabrik; im strikten Fall nur der konfigurierte Name.
  // CI/local E2E can run Next's proxy in an environment where non-public env
  // vars are unavailable while Node route handlers still see them. In that
  // case the proxy may compute the secure production prefix while the Node
  // login route correctly emits the local HTTP cookie name. Keep this fallback
  // limited to localhost HTTP so production still requires the configured
  // __Host-/__Secure-prefixed cookie.
  return readSessionCookieValue(
    request.cookies,
    acceptedSessionCookieNames(
      configuredSessionCookieName(surface),
      sessionCookieBase(surface),
      !isLocalHttpRequest(request),
    ),
  );
}

function detectSurface(pathname: string): Surface | null {
  if (pathname.startsWith(STAFF_PATH_PREFIX)) return 'staff';
  if (pathname.startsWith(PORTAL_PATH_PREFIX)) return 'portal';
  // /poa/sign hat eigene Token-Auth, kein Surface
  return null;
}

function isPublicPath(pathname: string): boolean {
  // Auch alles unter den Anmelde- und Linkseiten.
  return (
    PUBLIC_PATHS.has(pathname) ||
    pathname.startsWith('/staff/login') ||
    pathname.startsWith('/portal/login') ||
    pathname.startsWith('/poa/sign') ||
    pathname.startsWith('/gwg-onboarding')
  );
}

function extractTenantSlug(request: NextRequest): string | null {
  const host = request.headers.get('host') ?? '';
  // host kann sein: "localhost:3000", "kanzlei.taxtronik.local", "portal.kanzlei.taxtronik.local"
  const hostnameOnly = host.split(':')[0] ?? '';
  const labels = hostnameOnly.split('.');

  // Single-Tenant On-Premise (typischer Fall): Hostname hat 1-2 Labels (z. B. 'localhost'
  // oder 'taxtronik.local'). Tenant wird in der App als Default aufgelöst.
  if (labels.length <= 2) return null;

  // Multi-Subdomain: erstes Label ist Surface oder Slug.
  const first = labels[0]!;
  if (first === 'portal' || first === 'app' || first === 'staff') {
    // Slug ist das zweite Label.
    return labels[1] ?? null;
  }
  // Sonst: erstes Label IST der Slug (z. B. kanzlei.taxtronik.local).
  return first;
}

interface DecorationContext {
  requestId: string;
  surface?: Surface;
  tenantSlug?: string | null;
  /** Aufgerufene Seite samt Query, falls erst das Layout eine ungültige Sitzung feststellt. */
  returnTo?: string;
}

/**
 * K2: Header-Propagation an den Request, nicht an die Response.
 *
 * Vorher setzte `decorate(response.headers.set(...))` die Tenant-/Surface-
 * Header auf der Response — also an den Browser. Das hatte zwei Probleme:
 *  1. Tenant-Slug leakt nach außen (Browser sieht jetzt unsere interne
 *     Tenant-Resolution).
 *  2. Wenn ein zukünftiger Server-Component-Code den Header per
 *     `headers().get('x-taxtronik-tenant-slug')` lesen würde, käme dort gar
 *     nichts an (Request-Header ≠ Response-Header) — und sobald jemand
 *     diesen Lese-Pfad auf einen Client-supplied-Header umstellt, ist die
 *     Tenant-Trennung trivial spoofbar.
 *
 * Lösung: `NextResponse.next({ request: { headers: newRequestHeaders } })`
 * — Next.js merged die übergebenen Header IN den weiterfließenden Request,
 * sodass Server Components / Route Handlers sie via `headers()` lesen können.
 * Die x-request-id stellen wir zusätzlich auf jede Response (auch Redirects
 * und 404), damit sie im Browser/in Log-Aggregation sichtbar bleibt;
 * Tenant-Slug + Surface bleiben strikt interne Information.
 */
function secureResponse(
  response: NextResponse,
  security: RequestSecurityContext,
  requestId: string,
): NextResponse {
  response.headers.set('Content-Security-Policy', security.contentSecurityPolicy);
  response.headers.set(REQUEST_ID_HEADER, requestId);
  return response;
}

function forwardWithHeaders(
  request: NextRequest,
  ctx: DecorationContext,
  security: RequestSecurityContext,
): NextResponse {
  const reqHeaders = new Headers(request.headers);
  // N4: Client-supplied Werte für unsere Reservierten Header IMMER strippen,
  // bevor wir ggf. einen eigenen setzen. Sonst können Client-Header auf
  // frühen Return-Pfaden (n8n-Webhooks, statische Assets, Public-Pfade,
  // unbekannte Pfade) ungefiltert weitergereicht werden — sobald irgendwo
  // Server-Code den Header liest, hätten wir eine Spoofing-Lücke.
  reqHeaders.delete(REQUEST_ID_HEADER);
  reqHeaders.delete('x-taxtronik-surface');
  reqHeaders.delete('x-taxtronik-tenant-slug');
  reqHeaders.delete('x-taxtronik-pathname');
  reqHeaders.delete('x-taxtronik-return-to');
  reqHeaders.delete('x-nonce');

  reqHeaders.set(REQUEST_ID_HEADER, ctx.requestId);
  if (ctx.surface) reqHeaders.set('x-taxtronik-surface', ctx.surface);
  if (ctx.tenantSlug) reqHeaders.set('x-taxtronik-tenant-slug', ctx.tenantSlug);
  reqHeaders.set('x-taxtronik-pathname', request.nextUrl.pathname);
  if (ctx.returnTo) reqHeaders.set('x-taxtronik-return-to', ctx.returnTo);
  // Next.js parses the request CSP and applies this nonce to its framework
  // and RSC bootstrap scripts during dynamic rendering.
  reqHeaders.set('x-nonce', security.nonce);
  reqHeaders.set('Content-Security-Policy', security.contentSecurityPolicy);

  // Nur Request-ID auf die Response (secureResponse) — für Browser/Log-Korrelation.
  const response = secureResponse(
    NextResponse.next({ request: { headers: reqHeaders } }),
    security,
    ctx.requestId,
  );
  // Next ersetzt vorhandene Kopfzeilen nicht; dort setzt der Route Handler seine CSP selbst.
  if (setztEigeneCsp(request.nextUrl.pathname)) response.headers.delete('Content-Security-Policy');
  return response;
}

// -----------------------------------------------------------------------------
// Matcher — gilt für alle Pfade außer statischen Dateien, einzeln genannt: Eine Ausnahme
// nach Endung ließe jeden Pfad am Proxy vorbei, dessen letzter Teil auf `.png` endet, auch
// `/api/staff/documents/<id>.png`.
//
// Fehlt eine Datei, antwortet die 404-Seite, und auch sie führt Server-Actions aus. Unter
// `_next/static/` und bei `icon.svg` kommt es nicht dazu, bei den Ausweisdateien schon.
// -----------------------------------------------------------------------------
export const config = {
  matcher: [
    '/((?!_next/static/|identity-assets/|icon\\.svg$).*)',
    { source: '/identity-assets/:datei*', has: [{ type: 'header', key: 'next-action' }] },
  ],
};
