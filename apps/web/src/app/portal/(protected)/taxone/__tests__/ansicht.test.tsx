// @vitest-environment jsdom
// Fachkatalog: FIBU-PORTAL-001, ACCESS-TENANT-RLS-001
// K-N01: Hülle um die echte Oberfläche (@taxone/ui). Der Mandant, den das
// Portal-Layout anzeigt, steht in jeder Aktion und in den Adressen der Routen;
// angefangene Stände des Beleg-Editors wechseln nicht zu einem anderen Mandanten.
// Gehören Seite und Layout nach einem Profilwechsel in einem anderen Tab zu
// verschiedenen Mandanten, steht statt der Ansicht der Hinweis zum Neuladen.
import { Fragment, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@taxone/core';
import * as ui from '@taxone/ui';
import * as angezeigt from '@/components/shown-client';
import { PROFILE_SWITCHED } from '@/lib/shown-client';
import * as huelle from '../_components/ansicht';

const { SettingsForm, uploadInbound, useTaxone } = ui;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/portal/taxone/rechnungen/neu',
}));

/**
 * Ein Browser-Tab: eigene Modulinstanzen (Arbeitsspeicher des Tabs), aber
 * derselbe localStorage. `storage`-Ereignisse kennt jsdom nur zwischen Fenstern;
 * die Tests lösen sie selbst aus.
 */
type Tab = Pick<typeof angezeigt, 'ShownClientProvider'> &
  Pick<typeof huelle, 'TaxoneAnsicht' | 'TaxonePortalProvider'> &
  Pick<typeof ui, 'DocumentEditor'>;
const TAB: Tab = { ...angezeigt, ...huelle, ...ui };

async function neuerTab(): Promise<Tab> {
  vi.resetModules();
  return {
    ...(await import('@/components/shown-client')),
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
  catalog: [],
  document: null,
  today: '2027-01-15',
  projectHours: {},
};

/** Layouts für `mandant`; das taxone-Layout kann zu einem anderen gehören. */
function portal(mandant: string, inhalt: ReactNode, tab = TAB, taxoneLayout = mandant) {
  return (
    <tab.ShownClientProvider clientId={mandant}>
      <tab.TaxonePortalProvider
        mandant={taxoneLayout}
        basePath="/portal/taxone"
        advisorLabel="Ihre Betreuung"
        hints={{ dismissed: [], dismiss: dismissHint }}
      >
        {inhalt}
      </tab.TaxonePortalProvider>
    </tab.ShownClientProvider>
  );
}

/** Seite „Neue Rechnung“, wie sie page.tsx für `mandant` rendert. */
function rechnungsseite(mandant: string, tab = TAB) {
  return (
    <tab.TaxoneAnsicht
      ansicht={tab.DocumentEditor}
      mandant={mandant}
      kind="invoice"
      data={DATEN}
      actions={{ saveDraft, finalizeDraft: vi.fn(), saveCustomer: vi.fn() }}
    />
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
const eingabefelder = () => document.querySelectorAll('input, textarea, select');

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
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
    expect(await screen.findByText(PROFILE_SWITCHED)).toBeTruthy();
    // Die Eingabe bleibt stehen.
    expect(notiz().value).toBe('Vielen Dank');
  });

  it('Hochladen und Dateien laufen über den Pfad des angezeigten Mandanten', async () => {
    const fetchen = vi.fn(async () =>
      Response.json({ ok: false, error: PROFILE_SWITCHED }, { status: 409 }),
    );
    vi.stubGlobal('fetch', fetchen);
    let taxone!: ReturnType<typeof useTaxone>;
    function Sonde() {
      taxone = useTaxone();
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
    expect(await uploadInbound(paths.inboundUpload, [new File(['x'], 'rechnung.pdf')])).toEqual({
      ok: false,
      error: PROFILE_SWITCHED,
      status: 409,
    });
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
    const seite = (mandant: string) =>
      portal(mandant, <Fragment key={mandant}>{rechnungsseite(mandant)}</Fragment>);
    const { rerender } = render(seite('mandant-a'));
    schreibe('Nur für A');
    rerender(seite('mandant-b'));
    expect(notiz().value).toBe('');
    expect(staende()).toEqual([]);
  });

  it('Profilwechsel in einem anderen Tab: der offene Editor legt nichts mehr ab', () => {
    neueRechnung('mandant-a');
    schreibe('Nur für A');
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'taxone-portal-mandant', newValue: 'mandant-b' }),
      );
    });
    schreibe('Noch mehr für A');
    cleanup();
    expect(staende()).toEqual([]);
  });

  it('gesperrter Speicher: die Ansicht erscheint trotzdem', () => {
    const lesen = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('gesperrt');
    });
    neueRechnung('mandant-a');
    cleanup();
    neueRechnung('mandant-a');
    expect(notiz().value).toBe('');
    lesen.mockRestore();
  });

  it('veralteter Tab öffnet per Link eine Seite: der Stand des gültigen Mandanten bleibt', async () => {
    const tab2 = await neuerTab();
    neueRechnung('mandant-a');
    cleanup();
    neueRechnung('mandant-b', tab2);
    schreibe('Nur für B');
    cleanup();

    // Tab 1: Layout noch von A, Seite schon für B.
    render(portal('mandant-a', rechnungsseite('mandant-b')));
    const gezeigt = hinweis();
    cleanup();

    neueRechnung('mandant-b', tab2);
    expect(notiz().value).toBe('Nur für B');
    schreibe('Mehr für B');
    cleanup();
    neueRechnung('mandant-b', tab2);
    expect(notiz().value).toBe('Mehr für B');
    expect(gezeigt).toBeTruthy();
  });

  it('veralteter Tab geht zurück zu einer Seite aus dem Router-Cache: ebenso', async () => {
    const tab2 = await neuerTab();
    neueRechnung('mandant-a');
    cleanup();
    neueRechnung('mandant-b', tab2);
    schreibe('Nur für B');
    cleanup();

    // Tab 1: Layout und Seite aus der Zeit vor dem Wechsel, beide von A.
    neueRechnung('mandant-a');
    const gezeigt = hinweis();
    const felder = eingabefelder().length;
    cleanup();

    neueRechnung('mandant-b', tab2);
    expect(notiz().value).toBe('Nur für B');
    expect(gezeigt).toBeTruthy();
    expect(felder).toBe(0);
    cleanup();

    // Neu geladen für A (nach einem Rückwechsel): Der Stand von B kommt nicht mit.
    neueRechnung('mandant-a', await neuerTab());
    expect(notiz().value).toBe('');
    expect(staende()).toEqual([]);
  });
});

describe('Seite und Layout für verschiedene Mandanten', () => {
  // Tab 1 zeigt A, Tab 2 wechselt zu B, Tab 1 öffnet die Einstellungen (Felder
  // von B), Tab 2 wechselt zurück: Gate und Sitzung sagen wieder A.
  it('zeigt den Hinweis statt der Einstellungen; nichts lässt sich speichern', () => {
    const saveSettings = vi.fn();
    const seite = (
      <TAB.TaxoneAnsicht
        ansicht={SettingsForm}
        mandant="mandant-b"
        settings={{ ...DEFAULT_SETTINGS, greetingName: 'Betrieb B' }}
        saveSettings={saveSettings}
      />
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
