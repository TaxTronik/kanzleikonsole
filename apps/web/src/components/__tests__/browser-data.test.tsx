// @vitest-environment jsdom
// Fachkatalog: ACCESS-TENANT-RLS-001, ACCESS-SEARCH-SCOPE-001
// Vollprüfung 2026-12-21 (P2): Der Beleg-Editor von taxone hält angefangene Eingaben
// bis zu 14 Tage im Browser. Nach dem Abmelden und nach dem Wechsel der Person darf
// davon nichts übrig sein, auch nicht aus einem noch offenen Editor. Geprüft mit dem
// Editor selbst: Er legt seinen Stand beim Verlassen der Seite erneut ab.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_SETTINGS } from '@taxone/core';
import { DocumentEditor } from '@taxone/ui';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ pathname: '' }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => h.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { RecordClientVisit } from '@/components/recent-clients';
import { BROWSER_OWNER_KEY } from '@/lib/browser-data';
import { BrowserDataOwner, LogoutForm } from '../browser-data';

const EDITOR_PATH = '/portal/taxone';
const DATA = {
  settings: DEFAULT_SETTINGS,
  businessUnits: [],
  customers: [],
  customerCount: 0,
  catalog: [],
  document: null,
  today: '2026-12-22',
  projectHours: {},
};
const actions = {
  saveDraft: vi.fn(),
  finalizeDraft: vi.fn(),
  saveCustomer: vi.fn(),
  findEditorCustomers: vi.fn(),
};

/** Portal mit offenem Beleg-Editor, wie im Layout: Kennung vor dem Seiteninhalt. */
function Portal({ owner, editor = true }: { owner: string; editor?: boolean }) {
  return (
    <div key={owner}>
      <BrowserDataOwner owner={owner} editorPath={EDITOR_PATH} />
      <LogoutForm action="/api/portal/logout">
        <button type="submit">Abmelden</button>
      </LogoutForm>
      {editor && <DocumentEditor kind="invoice" data={DATA} actions={actions} />}
    </div>
  );
}

const stashes = () => Object.keys(localStorage).filter((key) => key.startsWith('tx1-editor:'));
const notes = () => document.querySelector<HTMLTextAreaElement>('#tx1-notes')!;

/** Schreibt in den Editor und wartet, bis er den Stand abgelegt hat. */
async function write(text: string) {
  fireEvent.change(notes(), { target: { value: text } });
  await waitFor(() => expect(JSON.stringify({ ...localStorage })).toContain(text));
}

/** Ereignisse des Browsers beim Verlassen der Seite, in seiner Reihenfolge. */
function hidePage() {
  fireEvent(window, new Event('pagehide'));
  const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  fireEvent(document, new Event('visibilitychange'));
  state.mockRestore();
}

/** Der Browser verlässt die Seite; der Editor legt seinen Stand dabei erneut ab. */
function leavePage() {
  hidePage();
  cleanup();
}

/** Klick auf „Abmelden“; sagt, ob das Formular abgeht. */
function logout(): boolean {
  let sent = false;
  const onSubmit = (event: Event) => {
    sent = !event.defaultPrevented;
    event.preventDefault();
  };
  window.addEventListener('submit', onSubmit);
  fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));
  window.removeEventListener('submit', onSubmit);
  return sent;
}

/** Ein anderer Tab hat den Speicher geändert. */
const fromOtherTab = (key: string | null) =>
  fireEvent(window, new StorageEvent('storage', { key }));

// Das Nachladen des Pakets abwarten.
const settle = () => act(async () => void (await import('@taxone/ui')));

beforeEach(() => {
  h.pathname = `${EDITOR_PATH}/rechnungen/neu`;
});
afterEach(() => {
  leavePage();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe('Abmelden', () => {
  it('lässt auch aus dem offenen Editor nichts zurück', async () => {
    render(<Portal owner="kontakt-a" />);
    await settle();
    await write('Beratung für Anna Muster');
    sessionStorage.setItem('zwischenstand', 'x');
    expect(logout()).toBe(true);
    leavePage();
    expect(Object.keys(localStorage)).toEqual([]);
    expect(Object.keys(sessionStorage)).toEqual([]);
  });

  it('lässt nichts zurück, solange das Paket des Editors noch lädt', async () => {
    // Frisches Modul: Das Räumen offener Editoren ist hier noch nicht bekannt.
    vi.resetModules();
    const { LogoutForm: EarlyLogoutForm } = await import('../browser-data');
    render(
      <>
        <EarlyLogoutForm action="/api/portal/logout">
          <button type="submit">Abmelden</button>
        </EarlyLogoutForm>
        <DocumentEditor kind="invoice" data={DATA} actions={actions} />
      </>,
    );
    await write('Beratung für Anna Muster');
    expect(logout()).toBe(true);
    hidePage();
    expect(stashes()).toEqual([]);
  });

  it('geht durch, wenn der Browser den Speicher sperrt', () => {
    render(<Portal owner="kontakt-a" editor={false} />);
    const locked = {
      get() {
        throw new DOMException('gesperrt', 'SecurityError');
      },
      configurable: true,
    };
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    sessionStorage.setItem('zwischenstand', 'x');
    Object.defineProperty(window, 'localStorage', locked);
    try {
      expect(logout()).toBe(true);
    } finally {
      Object.defineProperty(window, 'localStorage', original);
    }
    // Der andere Speicher ist trotzdem geräumt.
    expect(Object.keys(sessionStorage)).toEqual([]);
  });

  it('hält den Editor in einem anderen offenen Tab an', async () => {
    render(<Portal owner="kontakt-a" />);
    await settle();
    await write('Beratung für Anna Muster');
    localStorage.clear();
    fromOtherTab(BROWSER_OWNER_KEY);
    leavePage();
    expect(stashes()).toEqual([]);
  });

  it('behält Anzeigeeinstellungen und an das Kanzleikonto gebundene Angaben', () => {
    localStorage.setItem('theme', 'dark');
    localStorage.setItem('ui_mode', 'quantenlos');
    localStorage.setItem('notif-sound', '0');
    render(<RecordClientVisit id="mandant-1" tenantId="tenant" staffId="konto" />);
    const views = 'taxtronik:saved-views:v2:["tenant","konto"]';
    localStorage.setItem(views, '{}');
    const kept = Object.keys(localStorage).sort();
    expect(kept).toHaveLength(5);
    localStorage.setItem('taxtronik:neuer-schluessel', 'Eingabe');
    render(<Portal owner="kontakt-a" editor={false} />);
    logout();
    expect(Object.keys(localStorage).sort()).toEqual(kept);
  });
});

describe('Andere Person ohne vorheriges Abmelden', () => {
  it('bekommt beim Öffnen des Editors keine fremden Eingaben', async () => {
    const first = render(<Portal owner="kontakt-a" />);
    await write('Beratung für Anna Muster');
    leavePage();
    first.unmount();
    expect(stashes()).toHaveLength(1);
    render(<Portal owner="kontakt-b" />);
    expect(notes().value).toBe('');
    expect(stashes()).toEqual([]);
  });

  it('dieselbe Person findet ihren Stand nach abgelaufener Sitzung wieder', async () => {
    render(<Portal owner="kontakt-a" />);
    await write('Beratung für Anna Muster');
    leavePage();
    render(<Portal owner="kontakt-a" />);
    await waitFor(() => expect(notes().value).toBe('Beratung für Anna Muster'));
  });

  it('Profilwechsel im selben Tab: Der Stand vom Abbau des Editors zählt nicht für das neue Profil', async () => {
    const view = render(<Portal owner="kontakt-a" />);
    await settle();
    await write('Beratung für Anna Muster');
    view.rerender(<Portal owner="kontakt-b" />);
    expect(notes().value).toBe('');
    leavePage();
    expect(stashes()).toEqual([]);
  });

  it('Profilwechsel in einem anderen Tab hält den offenen Editor an', async () => {
    render(<Portal owner="kontakt-a" />);
    await settle();
    await write('Beratung für Anna Muster');
    localStorage.clear();
    localStorage.setItem(BROWSER_OWNER_KEY, 'kontakt-b');
    fromOtherTab(BROWSER_OWNER_KEY);
    leavePage();
    expect(Object.keys(localStorage)).toEqual([BROWSER_OWNER_KEY]);
  });

  it('eigene Einträge aus einem anderen Tab lassen den Editor weiterarbeiten', async () => {
    render(<Portal owner="kontakt-a" />);
    await settle();
    fromOtherTab('theme');
    fromOtherTab(BROWSER_OWNER_KEY);
    await write('Beratung für Anna Muster');
    leavePage();
    expect(stashes()).toHaveLength(1);
  });

  it('gilt auch im doppelten Effektlauf der Entwicklung', async () => {
    localStorage.setItem('tx1-editor:/portal/taxone|invoice|neu', 'fremd');
    render(
      <StrictMode>
        <Portal owner="kontakt-b" editor={false} />
      </StrictMode>,
    );
    expect(Object.keys(localStorage)).toEqual([BROWSER_OWNER_KEY]);
  });
});
