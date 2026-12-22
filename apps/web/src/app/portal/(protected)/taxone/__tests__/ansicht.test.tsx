// @vitest-environment jsdom
// Fachkatalog: FIBU-PORTAL-001, ACCESS-TENANT-RLS-001
// K-N01: Hülle um die echte Oberfläche (@taxone/ui). Der Mandant, den das
// Portal-Layout anzeigt, steht in jeder Aktion und in den Adressen der Routen;
// angefangene Stände des Beleg-Editors wechseln nicht zu einem anderen Mandanten.
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@taxone/core';
import { DocumentEditor, uploadInbound, useTaxone } from '@taxone/ui';
import { ShownClientProvider } from '@/components/shown-client';
import { PROFILE_SWITCHED } from '@/lib/shown-client';
import { TaxoneAnsicht, TaxonePortalProvider } from '../_components/ansicht';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/portal/taxone/rechnungen/neu',
}));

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

function portal(mandant: string, inhalt: ReactNode) {
  return (
    <ShownClientProvider clientId={mandant}>
      <TaxonePortalProvider
        basePath="/portal/taxone"
        advisorLabel="Ihre Betreuung"
        hints={{ dismissed: [], dismiss: dismissHint }}
      >
        {inhalt}
      </TaxonePortalProvider>
    </ShownClientProvider>
  );
}

/** Seite „Neue Rechnung“, wie sie page.tsx rendert, unter dem Layout von `mandant`. */
function neueRechnung(mandant: string) {
  return render(
    portal(
      mandant,
      <TaxoneAnsicht
        ansicht={DocumentEditor}
        kind="invoice"
        data={DATEN}
        actions={{ saveDraft, finalizeDraft: vi.fn(), saveCustomer: vi.fn() }}
      />,
    ),
  );
}

const notiz = () => screen.getByLabelText<HTMLTextAreaElement>(/Text unter dem Beleg/);
const schreibe = (text: string) => fireEvent.change(notiz(), { target: { value: text } });
const staende = () => Object.keys(window.localStorage).filter((k) => k.startsWith('tx1-editor:'));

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
      portal(
        mandant,
        <TaxoneAnsicht
          key={mandant}
          ansicht={DocumentEditor}
          kind="invoice"
          data={DATEN}
          actions={{ saveDraft, finalizeDraft: vi.fn(), saveCustomer: vi.fn() }}
        />,
      );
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
    expect(notiz().value).toBe('');
    lesen.mockRestore();
  });
});
