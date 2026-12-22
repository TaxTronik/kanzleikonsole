// Fachkatalog: ACCESS-TENANT-RLS-001
// Klick auf einen Link in einem offenen Tab, dessen Sitzung inzwischen
// widerrufen ist: Der Proxy lässt den Aufruf durch (das Cookie liegt noch vor),
// und das Layout rendert bei der Client-Navigation nicht erneut. Jede Portalseite
// muss deshalb selbst mit dem aufgerufenen Ziel zur Anmeldung schicken.
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ returnTo: null as string | null }));

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(h.returnTo ? { 'x-taxtronik-return-to': h.returnTo } : {}),
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: (target: string) => {
    throw new Error(`redirect:${target}`);
  },
}));

const ROOT = join(process.cwd(), 'src/app/portal/(protected)');
// Die Seiten von taxone leitet server/fibu/seite.ts um (Modul fibu).
const PAGES = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
  .filter((file) => /(?:^|[\\/])page\.tsx$/.test(file) && !/^taxone[\\/]/.test(file))
  .map((file) => join(ROOT, file))
  .sort();

type Page = (props: { params: Promise<unknown>; searchParams: Promise<unknown> }) => unknown;

async function open(file: string): Promise<void> {
  const page = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as { default: Page };
  await page.default({
    params: Promise.resolve({ id: '4b1f0000-0000-4000-8000-000000000001' }),
    searchParams: Promise.resolve({}),
  });
}

beforeEach(() => {
  h.returnTo = null;
});

describe('Portalseite ohne gültige Sitzung', () => {
  it('findet die Portalseiten', () => {
    expect(PAGES.length).toBeGreaterThan(20);
  });

  it.each(PAGES.map((file) => [relative(ROOT, file).replaceAll('\\', '/'), file]))(
    '%s: Anmeldung mit dem aufgerufenen Ziel',
    async (_name, file) => {
      h.returnTo = '/portal/requests/4b1f?tab=dateien&q=a%20b';
      await expect(open(file)).rejects.toThrow(
        new Error(
          'redirect:/portal/login?returnTo=%2Fportal%2Frequests%2F4b1f%3Ftab%3Ddateien%26q%3Da%2520b',
        ),
      );
    },
    60_000,
  );

  it.each([
    null,
    '/portal/dashboard',
    'https://evil.example.de/portal/',
    '//evil.example.de/portal/',
    '/portal/..//evil.example.de',
    '/staff/dashboard',
  ])('nimmt %s nicht als Ziel', async (returnTo) => {
    h.returnTo = returnTo;
    await expect(open(join(ROOT, 'inbox/page.tsx'))).rejects.toThrow(
      new Error('redirect:/portal/login'),
    );
  });
});
