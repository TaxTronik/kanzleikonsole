// Prozessgrenze im Proxy: Wege des anderen Prozesses und unbekannte Pfade enden mit einem
// leeren 404, bevor Next eine Seite oder Route sucht.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';

const ORIGINAL_ENV = { ...process.env };
const KANZLEI = 'https://kanzlei.example.test';
const PORTAL = 'https://portal.example.test';

async function lade(prozess: string | undefined, env: Record<string, string> = {}) {
  process.env = {
    ...ORIGINAL_ENV,
    NODE_ENV: 'production',
    TAXTRONIK_PROZESS: prozess,
    NEXTAUTH_URL: KANZLEI,
    PORTAL_PUBLIC_URL: PORTAL,
    ...env,
  };
  vi.resetModules();
  const { proxy, config } = await import('../proxy');
  const rufe = (url: string, { method = 'GET', host = new URL(url).host } = {}) =>
    proxy(new NextRequest(url, { method, headers: { host } }));
  return { rufe, config };
}

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.resetModules();
});

const NUR_KANZLEI = [
  '/staff/login',
  '/staff/dashboard',
  '/api/staff/documents/1/download',
  '/api/health/detail',
  '/api/integrations/n8n/v1/requests',
  '/audit-verify/kennung',
];
const NUR_PORTAL = [
  '/portal/login',
  '/portal/login/verify',
  '/api/portal/ical/kennung',
  '/gwg-onboarding',
  '/poa/sign',
  '/poa/sign/document',
  '/payroll/employee',
];
const BEIDE = [
  '/',
  '/api/live',
  '/api/health',
  '/api/health/client-ip',
  '/.well-known/security.txt',
];

describe.each([
  ['kanzlei', KANZLEI, NUR_KANZLEI, NUR_PORTAL],
  ['portal', PORTAL, NUR_PORTAL, NUR_KANZLEI],
])('Prozess %s', (prozess, adresse, eigene, fremde) => {
  it('beantwortet fremde Wege mit einem leeren 404', async () => {
    const { rufe } = await lade(prozess);
    for (const pfad of fremde) {
      const antwort = rufe(`${adresse}${pfad}`);
      expect(antwort.status, pfad).toBe(404);
      expect(antwort.headers.get('cache-control'), pfad).toBe('no-store');
      expect(antwort.headers.get('location'), pfad).toBeNull();
      await expect(antwort.text()).resolves.toBe('');
    }
  });

  it('bedient eigene und gemeinsame Wege', async () => {
    const { rufe } = await lade(prozess);
    for (const pfad of [...eigene, ...BEIDE]) {
      expect(rufe(`${adresse}${pfad}`).status, pfad).not.toBe(404);
    }
  });

  it('beantwortet unbekannte Pfade mit 404', async () => {
    const { rufe } = await lade(prozess);
    for (const pfad of [
      '/unbekannt',
      '/staffel',
      '/portale',
      '/api',
      '/static/x',
      '/favicon.ico',
      // Auth.js und die Bildumrechnung von Next haben keinen Aufrufer.
      '/api/auth/staff/session',
      '/api/auth/portal/signout',
      '/_next/image',
    ]) {
      expect(rufe(`${adresse}${pfad}`).status, pfad).toBe(404);
    }
  });
});

describe('Kanzleiprozess unter der Portaladresse', () => {
  it('nimmt dort nur den Prüflink an', async () => {
    const { rufe } = await lade('kanzlei');
    expect(rufe(`${PORTAL}/audit-verify/kennung`).status).toBe(200);
    for (const pfad of ['/', '/staff/login', '/api/staff/live', '/api/live', '/audit-verify']) {
      expect(rufe(`${PORTAL}${pfad}`).status, pfad).toBe(404);
    }
  });

  it('erkennt die Portaladresse in jeder Schreibweise', async () => {
    const { rufe } = await lade('kanzlei');
    const name = new URL(PORTAL).host;
    for (const host of [name, name.toUpperCase(), `${name}:443`, `${name}.`, `${name}.:443`]) {
      expect(rufe(`${PORTAL}/staff/login`, { host }).status, host).toBe(404);
      expect(rufe(`${PORTAL}/audit-verify/kennung`, { host }).status, host).toBe(200);
    }
  });

  // Jede Seite führt jede Server-Action ihres Prozesses aus, auch die Anmeldung.
  it.each([PORTAL, KANZLEI])('nimmt am Prüflink unter %s nur Lesezugriffe an', async (adresse) => {
    const { rufe } = await lade('kanzlei');
    const status = (method: string) => rufe(`${adresse}/audit-verify/kennung`, { method }).status;
    for (const method of ['GET', 'HEAD']) expect(status(method), method).toBe(200);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      expect(status(method), method).toBe(404);
    }
  });

  it('unterscheidet Adressen nur, wenn Kanzlei und Portal getrennt sind', async () => {
    const { rufe } = await lade('kanzlei', { PORTAL_PUBLIC_URL: KANZLEI });
    expect(rufe(`${KANZLEI}/staff/login`).status).toBe(200);
  });
});

describe('Prozess ohne Rolle', () => {
  it('bricht in Produktion ab', async () => {
    const { rufe } = await lade(undefined);
    expect(() => rufe(`${KANZLEI}/staff/login`)).toThrow(/TAXTRONIK_PROZESS/u);
  });

  it('bedient in der Entwicklung beide Oberflächen', async () => {
    const { rufe } = await lade(undefined, { NODE_ENV: 'development' });
    for (const pfad of [...NUR_KANZLEI, ...NUR_PORTAL, ...BEIDE]) {
      expect(rufe(`http://localhost:3000${pfad}`).status, pfad).not.toBe(404);
    }
  });
});

describe('Matcher', () => {
  it('nimmt nur statische Dateien vom Proxy aus, keine Endungen', async () => {
    const { config } = await lade('kanzlei');
    const trifft = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });
    for (const url of [
      '/staff/login',
      '/api/staff/documents/1.png',
      '/api/portal/ical/kennung.svg',
      '/portal/login.webp',
      '/.well-known/security.txt',
      '/_next/image',
      '/_next/image/x',
      '/icon.svg/x',
      '/',
    ]) {
      expect(trifft(url), url).toBe(true);
    }
    for (const url of [
      '/_next/static/chunks/a.js',
      '/identity-assets/ocr-worker.js',
      '/icon.svg',
    ]) {
      expect(trifft(url), url).toBe(false);
    }
  });

  // Eine fehlende Datei beantwortet die 404-Seite, und auch sie führt Server-Actions aus.
  it('schickt Server-Actions auch unter den Ausweisdateien durch den Proxy', async () => {
    const { config } = await lade('kanzlei');
    const headers = { 'next-action': '00'.repeat(21) };
    for (const url of ['/identity-assets/fehlt', '/identity-assets/a/b.js']) {
      expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url, headers }), url).toBe(
        true,
      );
    }
  });
});
