// @vitest-environment jsdom
// Fachkatalog: ACCESS-TENANT-RLS-001
// Profilwechsel in einem anderen Tab: Next behält das Portal-Layout des früheren
// Mandanten und rendert nur die Seite für den neuen. Keine Portalseite darf unter
// dem Namen eines anderen Mandanten oder einer anderen Person erscheinen
// (Bedienfall mit zwei Tabs).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { notFound } from 'next/navigation';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.session }));
vi.mock('../settings/actions', () => ({
  revokeOwnConsentAction: vi.fn(),
  saveNotificationSettingAction: vi.fn(),
}));
vi.mock('@/components/accessible-display', () => ({ AccessibleDisplaySettings: () => null }));
vi.mock('@/server/settings/instanz-name', () => ({ readInstanzName: async () => 'Kanzlei' }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      clientContact: {
        findUnique: async () => ({
          fullName: 'Anna Muster',
          email: 'anna@example.test',
          notificationsEnabled: true,
          clientId: 'mandant-b',
        }),
      },
      clientConsent: { findFirst: async () => null },
    }),
}));

import { portalPage } from '@/components/portal-page';
import { ShownClientProvider } from '@/components/shown-client';
import PortalSettingsPage from '../settings/page';

const ROOT = join(process.cwd(), 'src/app/portal/(protected)');
const name = (file: string) => relative(ROOT, file).replaceAll('\\', '/');
// Alles, was Next bei einer Navigation unterhalb des Portal-Layouts neu rendert.
const RENDERED = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
  .filter((file) => /[\\/](?:page|layout|template|default)\.(?:tsx?|jsx?)$/.test(`/${file}`))
  .map((file) => join(ROOT, file))
  .filter((file) => name(file) !== 'layout.tsx')
  .sort();
// Die Seiten von taxone verantwortet das Modul fibu; ihr Abgleich gehört dorthin.
const FIBU = /^taxone\//;

/** Nennt die Datei ihren Mandanten, also jeden Rückgabezweig über `portalPage`? */
const namesClient = (source: string) =>
  /^import \{ portalPage \} from '@\/components\/portal-page';$/m.test(source) &&
  /^export default portalPage\(\w+\);$/m.test(source);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Seite eines anderen Mandanten', () => {
  const show = async (
    layoutClient: string | null,
    { contactId = 'kontakt-b', Page = PortalSettingsPage } = {},
  ) => {
    h.session = { user: { tenantId: 'tenant', contactId: 'kontakt-b', clientId: 'mandant-b' } };
    const page = await Page();
    return render(
      layoutClient === null ? (
        page
      ) : (
        <ShownClientProvider clientId={layoutClient} contactId={contactId}>
          {page}
        </ShownClientProvider>
      ),
    );
  };

  it('zeigt unter dem Layout des früheren Mandanten nur den Hinweis', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    const { container } = await show('mandant-a');
    expect(container.textContent).not.toContain('Anna Muster');
    expect(container.querySelector('form')).toBeNull();
    expect(screen.getByRole('heading').textContent).toBe('Mandantenprofil gewechselt');
    expect(screen.getByRole('status').textContent).toContain('laden Sie die Seite neu');
    fireEvent.click(screen.getByRole('button', { name: 'Seite neu laden' }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('zeigt ohne Angabe des Layouts keine Daten', async () => {
    const { container } = await show(null);
    expect(container.textContent).not.toContain('Anna Muster');
  });

  it('zeigt unter dem Layout einer anderen Person desselben Mandanten keine Daten', async () => {
    const { container } = await show('mandant-b', { contactId: 'kontakt-x' });
    expect(container.textContent).not.toContain('Anna Muster');
    expect(screen.getByRole('heading').textContent).toBe('Mandantenprofil gewechselt');
  });

  // Einen Vorgang des früheren Mandanten gibt es für den neuen nicht.
  it('erklärt einen Vorgang des früheren Mandanten nicht für gelöscht', async () => {
    const Page = portalPage(async () => notFound());
    await show('mandant-a', { Page });
    expect(screen.getByRole('heading').textContent).toBe('Mandantenprofil gewechselt');
  });

  it('meldet unter dem passenden Layout eine Seite, die es nicht gibt', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Page = portalPage(async () => notFound());
    await expect(show('mandant-b', { Page })).rejects.toMatchObject({
      digest: 'NEXT_HTTP_ERROR_FALLBACK;404',
    });
  });

  it('gibt andere Fehler einer Seite unverändert weiter', async () => {
    const Page = portalPage(async () => {
      throw new Error('Datenbank nicht erreichbar');
    });
    await expect(Page()).rejects.toThrow('Datenbank nicht erreichbar');
  });

  it('zeigt die Seite unter dem Layout desselben Mandanten', async () => {
    const { container } = await show('mandant-b');
    expect(container.textContent).toContain('Anna Muster');
    expect(container.querySelector<HTMLInputElement>('[name=shownClientId]')?.value).toBe(
      'mandant-b',
    );
  });
});

describe('Portalseiten nennen ihren Mandanten', () => {
  it('findet die Portalseiten', () => {
    expect(RENDERED.filter((file) => !FIBU.test(name(file))).length).toBeGreaterThan(20);
  });

  it.each(RENDERED.map(name).filter((file) => !FIBU.test(file)))('%s', (file) => {
    expect(namesClient(readFileSync(join(ROOT, file), 'utf8'))).toBe(true);
  });

  it('meldet eine neue Seite ohne die Angabe', () => {
    const page = (end: string, head = "import { portalPage } from '@/components/portal-page';") =>
      `${head}\n\nasync function Page() {\n  return null;\n}\n\n${end}\n`;
    expect(namesClient(page('export default portalPage(Page);'))).toBe(true);
    expect(namesClient(page('export default Page;'))).toBe(false);
    expect(namesClient(page('// export default portalPage(Page);'))).toBe(false);
    expect(namesClient(page('export default portalPage(Page);', ''))).toBe(false);
    expect(namesClient('export default async function Page() {}')).toBe(false);
  });
});
