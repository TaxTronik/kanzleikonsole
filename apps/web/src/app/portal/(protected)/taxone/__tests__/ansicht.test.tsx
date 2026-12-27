// @vitest-environment jsdom
// Fachkatalog: FIBU-PORTAL-001, ACCESS-TENANT-RLS-001
// K-N01: Hülle um die echte Oberfläche (@taxone/ui). Der Mandant, den das
// Portal-Layout anzeigt, steht in jeder Aktion und in den Adressen der Routen;
// angefangene Stände des Beleg-Editors wechseln nicht zu einem anderen Mandanten.
// Gehören Seite und Layout nach einem Profilwechsel in einem anderen Tab zu
// verschiedenen Mandanten, steht statt der Ansicht der Hinweis zum Neuladen.
// Aufgebaut wie im Portal: BrowserDataOwner und ShownClientProvider im Layout,
// taxone-Layout und Seite je in ShownClientPage (portalPage).
import { Fragment, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@taxone/core';
import type * as ui from '@taxone/ui';
import type * as browserdaten from '@/components/browser-data';
import type * as angezeigt from '@/components/shown-client';
import { BROWSER_OWNER_KEY } from '@/lib/browser-data';
import { NOT_SIGNED_IN, PROFILE_SWITCHED } from '@/lib/shown-client';
import type * as huelle from '../_components/ansicht';

const { nachladen } = vi.hoisted(() => ({ nachladen: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  unstable_rethrow: (fehler: unknown) => {
    if (fehler instanceof Error && fehler.message === 'NEXT_REDIRECT') throw fehler;
  },
  useRouter: () => ({ push: vi.fn(), refresh: nachladen, replace: vi.fn() }),
  usePathname: () => '/portal/taxone/rechnungen/neu',
}));

/**
 * Ein Browser-Tab: eigene Modulinstanzen (Arbeitsspeicher des Tabs), aber
 * derselbe localStorage. `storage`-Ereignisse kennt jsdom nur zwischen Fenstern;
 * die Tests lösen sie selbst aus.
 */
type Tab = Pick<typeof angezeigt, 'ShownClientPage' | 'ShownClientProvider'> &
  Pick<typeof browserdaten, 'BrowserDataOwner'> &
  Pick<typeof huelle, 'TaxoneAnsicht' | 'TaxoneEditor' | 'TaxonePortalProvider'> &
  Pick<typeof ui, 'MonthlyView' | 'SettingsForm' | 'uploadInbound' | 'useTaxone'>;
/** Tab dieses Tests, frisch geladen. */
let TAB: Tab;

async function neuerTab(): Promise<Tab> {
  vi.resetModules();
  return {
    ...(await import('@/components/shown-client')),
    ...(await import('@/components/browser-data')),
    ...(await import('../_components/ansicht')),
    ...(await import('@taxone/ui')),
  };
}

const saveDraft = vi.fn();
const dismissHint = vi.fn();
const DATEN = {
  settings: DEFAULT_SETTINGS,
  businessUnits: [],
  customers: [],
  customerCount: 0,
  catalog: [],
  document: null,
  today: '2027-01-15',
  projectHours: {},
};

/** Kontakt der Person für `mandant`: je Mandant ein eigener. */
const kontakt = (mandant: string) => `kontakt-${mandant}`;

/** Layouts für `mandant`; das taxone-Layout kann zu einem anderen gehören. */
function portal(mandant: string, inhalt: ReactNode, tab = TAB, taxoneLayout = mandant) {
  return (
    <Fragment key={mandant}>
      <tab.BrowserDataOwner owner={kontakt(mandant)} editorPath="/portal/taxone" />
      <tab.ShownClientProvider clientId={mandant} contactId={kontakt(mandant)}>
        <tab.ShownClientPage clientId={taxoneLayout} contactId={kontakt(taxoneLayout)}>
          <tab.TaxonePortalProvider
            basePath="/portal/taxone"
            advisorLabel="Ihre Betreuung"
            hints={{ dismissed: [], dismiss: dismissHint }}
          >
            {inhalt}
          </tab.TaxonePortalProvider>
        </tab.ShownClientPage>
      </tab.ShownClientProvider>
    </Fragment>
  );
}

/** Seite „Neue Rechnung“, wie sie page.tsx für `mandant` rendert. */
function rechnungsseite(mandant: string, tab = TAB) {
  return (
    <tab.ShownClientPage clientId={mandant} contactId={kontakt(mandant)}>
      <tab.TaxoneEditor
        kind="invoice"
        data={DATEN}
        actions={{
          saveDraft,
          finalizeDraft: vi.fn(),
          saveCustomer: vi.fn(),
          findEditorCustomers: vi.fn(),
        }}
      />
    </tab.ShownClientPage>
  );
}

/** Die Seite unter dem Layout desselben Mandanten. */
function neueRechnung(mandant: string, tab = TAB) {
  return render(portal(mandant, rechnungsseite(mandant, tab), tab));
}

const notiz = () => screen.getByLabelText<HTMLTextAreaElement>(/Text unter dem Beleg/);
const schreibe = (text: string) => fireEvent.change(notiz(), { target: { value: text } });
const staende = () => Object.keys(window.localStorage).filter((k) => k.startsWith('tx1-editor:'));
const hinweis = () => screen.queryByText('Mandantenprofil gewechselt');
const ohneAblage = () => screen.queryByText(/gehen beim Verlassen der Seite aber verloren/);
const eingabefelder = () => document.querySelectorAll('input, textarea, select');
/** Das Portal-Layout lädt das Räumen offener Editoren nach. */
const geladen = () => act(async () => void (await import('@taxone/ui')));

/** Andere Seite desselben Tabs: Das Layout bleibt stehen, der Editor wird abgebaut. */
const uebersicht = (mandant: string, tab = TAB) => portal(mandant, <p>Übersicht</p>, tab);

/** Ein anderer Tab hat das Portal für `mandant` geöffnet bzw. sich abgemeldet (`null`). */
function andererTab(mandant: string | null) {
  window.localStorage.clear();
  if (mandant !== null) window.localStorage.setItem(BROWSER_OWNER_KEY, kontakt(mandant));
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: BROWSER_OWNER_KEY }));
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  window.localStorage.clear();
  TAB = await neuerTab();
  // jsdom rollt nicht: Der Editor holt damit nur die Meldung in den Blick.
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Aktionen und Adressen', () => {
  it('Speichern nennt den angezeigten Mandanten; die Absage steht im Editor', async () => {
    saveDraft.mockResolvedValue({ ok: false, error: PROFILE_SWITCHED });
    neueRechnung('mandant-a');
    schreibe('Vielen Dank');
    fireEvent.click(screen.getAllByRole('button', { name: /Entwurf speichern/ })[0]!);
    await waitFor(() =>
      expect(saveDraft).toHaveBeenCalledWith(
        'mandant-a',
        expect.objectContaining({ kind: 'invoice', notes: 'Vielen Dank' }),
      ),
    );
    // Die Absage der Aktion rät zum Neuladen; hier gingen die Eingaben dabei verloren.
    const absage = await screen.findByText(/Es wurde nichts gespeichert/);
    expect(absage.textContent).toMatch(/im anderen Tab zurück/);
    expect(absage.textContent).not.toContain('laden Sie die Seite neu');
    expect(notiz().value).toBe('Vielen Dank');
  });

  // Ohne Sitzungs-Cookie leitet der Proxy den Aufruf zur Anmeldung um; Next lehnt ihn dann ab
  // wie bei einer abgebrochenen Verbindung.
  it('abgelaufene Anmeldung: der Editor nennt sie statt einer abgebrochenen Verbindung', async () => {
    saveDraft.mockRejectedValue(new Error('An unexpected response was received from the server.'));
    const seite = window.location.href;
    const antworten: Array<() => Promise<unknown>> = [
      async () => ({ redirected: true, url: new URL('/portal/login?returnTo=x', seite).href }),
      async () => ({ redirected: false, url: seite }),
      async () => ({ redirected: true, url: new URL('/portal/dashboard', seite).href }),
      () => Promise.reject(new TypeError('Failed to fetch')),
    ];
    const fetchen = vi.fn(() => antworten.shift()!());
    vi.stubGlobal('fetch', fetchen);
    neueRechnung('mandant-a');
    schreibe('Vielen Dank');
    const speichere = async () => {
      const knopf = screen.getAllByRole<HTMLButtonElement>('button', {
        name: /Entwurf speichern/,
      })[0]!;
      await waitFor(() => expect(knopf.disabled).toBe(false));
      fireEvent.click(knopf);
    };
    await speichere();
    const meldung = await screen.findByText(/Ihre Anmeldung ist abgelaufen/);
    expect(meldung.textContent).toContain('in einem anderen Tab');
    expect(screen.queryByText(/Verbindung ist abgebrochen/)).toBeNull();
    expect(notiz().value).toBe('Vielen Dank');
    expect(fetchen).toHaveBeenCalledWith(seite, { method: 'HEAD', cache: 'no-store' });
    // Gegenproben: angemeldet, anderswohin umgeleitet, Netz wirklich fort.
    while (antworten.length > 0) {
      const offen = antworten.length;
      await speichere();
      await waitFor(() => expect(antworten).toHaveLength(offen - 1));
      expect(await screen.findByText(/Verbindung ist abgebrochen/)).toBeTruthy();
      expect(screen.queryByText(/Ihre Anmeldung ist abgelaufen/)).toBeNull();
    }
  });

  // NP-29: Der Monatslauf lädt auch nach einem Fehlschlag nach. Bei abgelaufener Anmeldung
  // führte das zur Anmeldeseite, und die Meldung mit dem Ausweg wäre weg.
  it('abgelaufene Anmeldung: der Monatslauf lädt nicht nach, nach einer Ablehnung schon', async () => {
    const prepareMonth = vi.fn();
    const seite = window.location.href;
    vi.stubGlobal('fetch', async () => ({
      redirected: true,
      url: new URL('/portal/login?returnTo=x', seite).href,
    }));
    render(
      portal(
        'mandant-a',
        <TAB.TaxoneAnsicht
          ansicht={TAB.MonthlyView}
          run={{
            month: '2027-01',
            label: 'Januar 2027',
            previous: '2026-12',
            next: null,
            series: [
              {
                id: 'serie-1',
                customerName: 'Beispiel GmbH',
                summary: '1 × Beratung',
                done: false,
                missing: ['Januar 2027'],
              },
            ],
            dueCount: 1,
            dueLabel: 'Januar 2027',
            drafts: [],
            unsent: [],
            mailReady: false,
          }}
          actions={{
            prepareMonth,
            issueDrafts: vi.fn(),
            sendDocuments: vi.fn(),
            stopSeries: vi.fn(),
          }}
        />,
      ),
    );
    const vorbereiten = async () => {
      const knopf = screen.getByRole<HTMLButtonElement>('button', { name: /vorbereiten/i });
      await waitFor(() => expect(knopf.disabled).toBe(false));
      fireEvent.click(knopf);
    };
    prepareMonth.mockRejectedValueOnce(
      new Error('An unexpected response was received from the server.'),
    );
    await vorbereiten();
    expect(await screen.findByText(/Ihre Anmeldung ist abgelaufen/)).toBeTruthy();
    expect(prepareMonth.mock.calls[0]?.[0]).toBe('mandant-a');
    // Auf einem anderen Gerät abgemeldet: Das Cookie ist noch da, die Aktion selbst lehnt ab.
    prepareMonth.mockResolvedValueOnce({ ok: false, error: NOT_SIGNED_IN });
    await vorbereiten();
    await waitFor(() => expect(prepareMonth).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Ihre Anmeldung ist abgelaufen/)).toBeTruthy();
    expect(screen.queryByText(NOT_SIGNED_IN)).toBeNull();
    expect(nachladen).not.toHaveBeenCalled();
    // Gegenprobe: Eine Ablehnung des Servers bringt den Stand von jetzt.
    prepareMonth.mockResolvedValueOnce({ ok: false, error: 'Der Monat ist schon vorbereitet.' });
    await vorbereiten();
    expect(await screen.findByText('Der Monat ist schon vorbereitet.')).toBeTruthy();
    await waitFor(() => expect(nachladen).toHaveBeenCalledOnce());
  });

  it('Hochladen und Dateien laufen über den Pfad des angezeigten Mandanten', async () => {
    const fetchen = vi.fn(async () =>
      Response.json({ ok: false, error: PROFILE_SWITCHED }, { status: 409 }),
    );
    vi.stubGlobal('fetch', fetchen);
    let taxone!: ReturnType<typeof ui.useTaxone>;
    function Sonde() {
      taxone = TAB.useTaxone();
      return null;
    }
    render(portal('mandant-a', <Sonde />));
    const { paths, hints } = taxone;
    for (const adresse of [
      paths.file('beleg', 'pdf'),
      paths.inboundUpload,
      paths.inboundFile('eingang', 'datei'),
      paths.accountsExport(2027),
      paths.logo('ab'),
      paths.designSample,
    ]) {
      expect(adresse).toMatch(/^\/api\/portal\/taxone\/mandant-a\//);
    }
    expect(await TAB.uploadInbound(paths.inboundUpload, [new File(['x'], 'rechnung.pdf')])).toEqual(
      {
        ok: false,
        error: PROFILE_SWITCHED,
        status: 409,
      },
    );
    expect(fetchen).toHaveBeenCalledWith(
      '/api/portal/taxone/mandant-a/eingang',
      expect.objectContaining({ method: 'POST' }),
    );
    await hints!.dismiss('start');
    expect(dismissHint).toHaveBeenCalledWith('mandant-a', 'start');
  });
});

describe('Angefangene Stände des Beleg-Editors', () => {
  it('kommen beim selben Mandanten zurück, bei einem anderen nicht', () => {
    neueRechnung('mandant-a');
    schreibe('Nur für A');
    cleanup();
    expect(staende()).toHaveLength(1);
    neueRechnung('mandant-a');
    expect(notiz().value).toBe('Nur für A');
    cleanup();

    neueRechnung('mandant-b');
    expect(notiz().value).toBe('');
    expect(staende()).toEqual([]);
    // Der neue Editor legt seinen eigenen Stand wieder ab.
    schreibe('Nur für B');
    cleanup();
    neueRechnung('mandant-b');
    expect(notiz().value).toBe('Nur für B');
  });

  it('Profilwechsel im selben Tab: der verlassene Editor legt noch ab, der neue liest es nicht', () => {
    // Schlüssel des Kontakts wie im Portal-Layout.
    const seite = (mandant: string) => portal(mandant, rechnungsseite(mandant));
    const { rerender } = render(seite('mandant-a'));
    schreibe('Nur für A');
    rerender(seite('mandant-b'));
    expect(notiz().value).toBe('');
    expect(staende()).toEqual([]);
  });

  it('Hin- und Rückwechsel im selben Tab: das Portal arbeitet ohne Neuladen weiter', () => {
    const { rerender } = render(portal('mandant-a', rechnungsseite('mandant-a')));
    // Für B öffnet die Person keine Ansicht von taxone.
    rerender(uebersicht('mandant-b'));
    rerender(portal('mandant-a', rechnungsseite('mandant-a')));
    expect(hinweis()).toBeNull();
    expect(notiz().value).toBe('');
  });

  it('Profilwechsel in einem anderen Tab: der offene Editor legt nichts mehr ab', async () => {
    neueRechnung('mandant-a');
    await geladen();
    schreibe('Nur für A');
    andererTab('mandant-b');
    schreibe('Noch mehr für A');
    // Die offene Ansicht behält ihre Eingaben; Speichern lehnt der Server ab.
    expect(hinweis()).toBeNull();
    expect(notiz().value).toBe('Noch mehr für A');
    // Der Hinweis nennt den Weg, der hilft: erst das Profil zurück, dann speichern.
    expect(ohneAblage()?.textContent).toMatch(
      /Speichern ist hier erst wieder möglich.*im anderen Tab.*zurück.*neu an.*nicht neu/s,
    );
    cleanup();
    expect(staende()).toEqual([]);
  });

  // Der angehaltene Editor legt auch nach dem Rückwechsel nichts mehr ab: Wer
  // weiterschreibt und die Seite verlässt, muss es vorher wissen (FIBU-AKTEUR-001).
  it('Hin- und Rückwechsel in einem anderen Tab: der offene Editor sagt, dass er nichts mehr ablegt', async () => {
    saveDraft.mockResolvedValue({ ok: false, error: 'Absage' });
    const alt = neueRechnung('mandant-a');
    await geladen();
    schreibe('Nur für A');
    expect(ohneAblage()).toBeNull();
    andererTab('mandant-b');
    expect(ohneAblage()?.textContent).not.toContain('als Entwurf');
    andererTab('mandant-a');
    schreibe('Weiter für A');
    expect(ohneAblage()?.textContent).toMatch(/wieder angemeldet.*Speichern Sie.*als Entwurf/s);
    // Der Ausweg aus dem Hinweis: Speichern für den wieder gültigen Mandanten.
    fireEvent.click(screen.getAllByRole('button', { name: /Entwurf speichern/ })[0]!);
    await waitFor(() =>
      expect(saveDraft).toHaveBeenCalledWith(
        'mandant-a',
        expect.objectContaining({ notes: 'Weiter für A' }),
      ),
    );
    alt.rerender(uebersicht('mandant-a'));
    expect(staende()).toEqual([]);
    // Ein neu geöffneter Editor legt wieder ab.
    alt.rerender(portal('mandant-a', rechnungsseite('mandant-a')));
    expect(ohneAblage()).toBeNull();
    schreibe('Neu für A');
    alt.rerender(uebersicht('mandant-a'));
    expect(staende()).toHaveLength(1);
  });

  // Die Meldung steht im Editor bis zum nächsten Speichern, also auch nach dem Rückwechsel.
  it('die Absage bleibt nach dem Rückwechsel richtig und widerspricht dem Hinweis nicht', async () => {
    saveDraft.mockResolvedValue({ ok: false, error: PROFILE_SWITCHED });
    neueRechnung('mandant-a');
    await geladen();
    andererTab('mandant-b');
    fireEvent.click(screen.getAllByRole('button', { name: /Entwurf speichern/ })[0]!);
    const absage = await screen.findByText(/Es wurde nichts gespeichert/);
    andererTab('mandant-a');
    expect(ohneAblage()?.textContent).toContain('ist wieder angemeldet');
    expect(absage.textContent).toContain('Beim Speichern war');
    expect(absage.textContent).toContain('sobald das Profil dieses Belegs wieder angemeldet ist');
    expect(absage.textContent).not.toMatch(/wurde inzwischen gewechselt/);
  });

  it('gesperrter Speicher: die Ansicht erscheint trotzdem', () => {
    const lesen = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('gesperrt');
    });
    neueRechnung('mandant-a');
    cleanup();
    neueRechnung('mandant-a');
    const gezeigt = hinweis();
    const wert = notiz().value;
    lesen.mockRestore();
    expect(gezeigt).toBeNull();
    expect(wert).toBe('');
  });

  it('veralteter Tab öffnet per Link eine Seite: der Stand des gültigen Mandanten bleibt', async () => {
    const alt = neueRechnung('mandant-a');
    alt.rerender(uebersicht('mandant-a'));
    const tab2 = await neuerTab();
    const neu = neueRechnung('mandant-b', tab2);
    schreibe('Nur für B');
    neu.rerender(uebersicht('mandant-b', tab2));

    // Tab 1: Layout noch von A, Seite schon für B.
    alt.rerender(portal('mandant-a', rechnungsseite('mandant-b')));
    const gezeigt = hinweis();
    alt.rerender(uebersicht('mandant-a'));

    neu.rerender(portal('mandant-b', rechnungsseite('mandant-b', tab2), tab2));
    expect(notiz().value).toBe('Nur für B');
    schreibe('Mehr für B');
    neu.rerender(uebersicht('mandant-b', tab2));
    neu.rerender(portal('mandant-b', rechnungsseite('mandant-b', tab2), tab2));
    expect(notiz().value).toBe('Mehr für B');
    expect(gezeigt).toBeTruthy();
  });

  it('veralteter Tab geht zurück zu einer Seite aus dem Router-Cache: ebenso', async () => {
    const alt = neueRechnung('mandant-a');
    alt.rerender(uebersicht('mandant-a'));
    const tab2 = await neuerTab();
    const neu = neueRechnung('mandant-b', tab2);
    schreibe('Nur für B');
    neu.rerender(uebersicht('mandant-b', tab2));

    // Tab 1: Layout und Seite aus der Zeit vor dem Wechsel, beide von A.
    alt.rerender(portal('mandant-a', rechnungsseite('mandant-a')));
    const gezeigt = hinweis();
    const felder = eingabefelder().length;
    alt.rerender(uebersicht('mandant-a'));

    neu.rerender(portal('mandant-b', rechnungsseite('mandant-b', tab2), tab2));
    expect(notiz().value).toBe('Nur für B');
    expect(gezeigt).toBeTruthy();
    expect(felder).toBe(0);
    cleanup();

    // Neu geladen für A (nach einem Rückwechsel): Der Stand von B kommt nicht mit.
    neueRechnung('mandant-a', await neuerTab());
    expect(notiz().value).toBe('');
    expect(staende()).toEqual([]);
  });

  it('Abmelden in einem anderen Tab: der Weg zurück legt nichts Neues ab', () => {
    const { rerender } = neueRechnung('mandant-a');
    rerender(uebersicht('mandant-a'));
    andererTab(null);
    rerender(portal('mandant-a', rechnungsseite('mandant-a')));
    expect(hinweis()).toBeTruthy();
    expect(eingabefelder()).toHaveLength(0);
    cleanup();
    expect(staende()).toEqual([]);
  });

  it('nach einem Rückwechsel im anderen Tab arbeitet der alte Tab ohne Neuladen weiter', () => {
    const { rerender } = neueRechnung('mandant-a');
    rerender(uebersicht('mandant-a'));
    andererTab('mandant-b');
    andererTab('mandant-a');
    rerender(portal('mandant-a', rechnungsseite('mandant-a')));
    expect(hinweis()).toBeNull();
    expect(notiz().value).toBe('');
  });
});

describe('Seite und Layout für verschiedene Mandanten', () => {
  // Tab 1 zeigt A, Tab 2 wechselt zu B, Tab 1 öffnet die Einstellungen (Felder
  // von B), Tab 2 wechselt zurück: Gate und Sitzung sagen wieder A.
  it('zeigt den Hinweis statt der Einstellungen; nichts lässt sich speichern', () => {
    const saveSettings = vi.fn();
    const seite = (
      <TAB.ShownClientPage clientId="mandant-b" contactId={kontakt('mandant-b')}>
        <TAB.TaxoneAnsicht
          ansicht={TAB.SettingsForm}
          settings={{ ...DEFAULT_SETTINGS, greetingName: 'Betrieb B' }}
          saveSettings={saveSettings}
        />
      </TAB.ShownClientPage>
    );
    render(portal('mandant-a', seite));
    expect(screen.queryByDisplayValue('Betrieb B')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
    expect(hinweis()).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Seite neu laden' })).toBeTruthy();
    cleanup();

    // Gegenprobe: unter dem Layout von B erscheint das Formular.
    render(portal('mandant-b', seite));
    expect(screen.getByDisplayValue('Betrieb B')).toBeTruthy();
    expect(hinweis()).toBeNull();
  });

  it('ohne angezeigten Mandanten ebenso', () => {
    render(rechnungsseite('mandant-a'));
    expect(hinweis()).toBeTruthy();
    expect(eingabefelder()).toHaveLength(0);
  });

  it('taxone-Layout eines anderen Mandanten: Hinweis statt Bereich', () => {
    render(portal('mandant-a', <p>Inhalt</p>, TAB, 'mandant-b'));
    expect(screen.getAllByText('Mandantenprofil gewechselt')).toHaveLength(1);
    expect(screen.queryByText('Inhalt')).toBeNull();
  });
});
