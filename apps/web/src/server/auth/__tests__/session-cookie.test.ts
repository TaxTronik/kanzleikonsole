import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSessionCookieValue } from '../session-cookie';

function jar(cookies: Array<{ name: string; value: string }>) {
  return {
    get(name: string) {
      return cookies.find((cookie) => cookie.name === name);
    },
    getAll() {
      return cookies;
    },
  };
}

describe('readSessionCookieValue', () => {
  it('reads a direct cookie before chunk variants', () => {
    expect(
      readSessionCookieValue(
        jar([
          { name: '__Host-session', value: 'direct' },
          { name: '__Host-session.0', value: 'chunk' },
        ]),
        ['__Host-session'],
      ),
    ).toBe('direct');
  });

  it('joins contiguous Auth.js chunks in numeric order', () => {
    expect(
      readSessionCookieValue(
        jar([
          { name: '__Host-session.1', value: 'def' },
          { name: '__Host-session.0', value: 'abc' },
          { name: '__Host-session.2', value: 'ghi' },
        ]),
        ['__Host-session'],
      ),
    ).toBe('abcdefghi');
  });

  it('rejects a chunk set with gaps instead of decoding partial JWT bytes', () => {
    expect(
      readSessionCookieValue(
        jar([
          { name: '__Host-session.0', value: 'abc' },
          { name: '__Host-session.2', value: 'ghi' },
        ]),
        ['__Host-session'],
      ),
    ).toBeNull();
  });
});

// Die Browsertests in CI laufen ohne TLS; Cookies mit `__Host-` nähme der Browser dort nicht an.
describe('Cookies über lokales HTTP nur im Browsertest', () => {
  const E2E = {
    NODE_ENV: 'production',
    CI: 'true',
    E2E_ALLOW_DEV_SKIP_TOTP_IN_PRODUCTION: 'true',
    E2E_BASE_URL: 'http://127.0.0.1:3001',
    NEXTAUTH_URL: 'https://127.0.0.1:3001',
    PORTAL_COOKIE_DOMAIN: '',
    STAFF_COOKIE_DOMAIN: '',
  };
  async function namen(env: Record<string, string>) {
    vi.resetModules();
    for (const [name, wert] of Object.entries({ ...E2E, ...env })) vi.stubEnv(name, wert);
    const modul = await import('../session-cookie');
    return [modul.STAFF_SESSION_COOKIE, modul.PORTAL_SESSION_COOKIE];
  }
  afterEach(() => vi.unstubAllEnvs());
  const LOKAL = ['__taxtronik_staff_session', '__taxtronik_portal_session'];
  const BETRIEB = ['__Host-taxtronik_staff_session', '__Host-taxtronik_portal_session'];

  it('das Portal kommt ohne den TOTP-Schalter der Kanzlei aus', async () => {
    await expect(namen({ TAXTRONIK_PROZESS: 'portal' })).resolves.toEqual(LOKAL);
  });
  it('die Kanzlei verlangt ihn weiter', async () => {
    const kanzlei = { TAXTRONIK_PROZESS: 'kanzlei', E2E_BASE_URL: 'http://localhost:3000' };
    await expect(namen(kanzlei)).resolves.toEqual(BETRIEB);
    await expect(namen({ ...kanzlei, DEV_SKIP_TOTP: 'true' })).resolves.toEqual(LOKAL);
  });
  it.each([
    ['ohne CI', { CI: '' }],
    ['ohne ausdrückliche Freigabe', { E2E_ALLOW_DEV_SKIP_TOTP_IN_PRODUCTION: '' }],
    ['unter einer öffentlichen Adresse', { E2E_BASE_URL: 'http://portal.example.test' }],
    ['ohne Testadresse', { E2E_BASE_URL: '' }],
  ])('das Portal behält %s das Präfix `__Host-`', async (_fall, env) => {
    await expect(namen({ TAXTRONIK_PROZESS: 'portal', ...env })).resolves.toEqual(BETRIEB);
  });
});
