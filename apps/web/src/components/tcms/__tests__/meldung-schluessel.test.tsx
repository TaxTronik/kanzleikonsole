// @vitest-environment jsdom
// kk-tcms-s10nach (TCMS s10, TCMS-NACHWEIS-001): Idempotenzschlüssel des
// Meldeformulars im Portal. Schutzregeln:
//   - je Einhängen des Formulars ein eigener Schlüssel, nie der vom Server
//     mitgegebene einer früheren Darstellung (Seite aus dem Verlauf, „Zurück“):
//     sonst würde eine neue Meldung mit dem Schlüssel einer angenommenen
//     gesendet (dasselbe Ereignis bzw. IDEMPOTENZ_ABWEICHUNG);
//   - innerhalb desselben Formulars bleibt er stehen, auch wenn die Seite nach
//     einem offenen Ausgang mit neuen Props neu gerendert wird – das erneute
//     Absenden ist dann eine Wiederholung derselben Meldung;
//   - hat die Klärung genau diese Meldung bestätigt, beginnt das Formular leer
//     mit neuem Schlüssel (Vollprüfung 2026-12-21, N67); sonst würde dieselbe
//     Meldung mit einem verbrauchten Schlüssel noch einmal gesendet;
//   - die Wiederholung enthält dieselben Anlagen: Zum selben Schlüssel gehört
//     genau ein Inhalt, ohne die Dateien wäre es eine andere Meldung.
// Fachkatalog: TCMS-NACHWEIS-001
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { act } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseFiles, filesIn, sentFiles } from '@/__tests__/file-input';
import { PORTAL_KACHELN } from '../ereignisse/texte';
import { ShownClientProvider } from '@/components/shown-client';
import { Meldebereich } from '../portal/meldebereich';
import { MeldungFormular } from '../portal/meldung-formular';
import type { OffeneMeldungAnzeige } from '../portal/offene-meldungen';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SERVER_1 = '3f2b8c1d-6e4a-4b7f-9a0c-1d2e3f4a5b6c';
const SERVER_2 = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const PROPS = {
  kacheln: PORTAL_KACHELN,
  heute: '2026-10-21',
  darf: true,
  sperrHinweis: null,
  upload: true,
  grenzen: {
    maxDateien: 5,
    maxBytes: 10_000_000,
    maxGesamt: 25_000_000,
    minTitel: 5,
    minBeschreibung: 20,
  },
  accept: '.pdf,.csv',
  uploadHinweis: 'Bis zu 5 Dateien.',
};

afterEach(() => vi.unstubAllGlobals());

function formular(schluessel: string) {
  return <MeldungFormular {...PROPS} aktion={vi.fn()} schluessel={schluessel} />;
}

function schluesselVon(container: HTMLElement): string | null {
  const form = container.querySelector('form[aria-label="Ereignis melden"]') as HTMLFormElement;
  const feld = form.querySelector<HTMLInputElement>('input[name="idempotenzSchluessel"]');
  expect(feld?.type).toBe('hidden');
  // Genau dieser Wert geht mit den Formulardaten an die Aktion.
  expect(new FormData(form).get('idempotenzSchluessel')).toBe(feld!.value);
  return feld!.value;
}

it('sendet den angezeigten Mandanten zum Abgleich mit der Sitzung mit', () => {
  const { container } = render(
    <ShownClientProvider clientId="mandant-a">{formular(SERVER_1)}</ShownClientProvider>,
  );
  expect(new FormData(container.querySelector('form')!).get('shownClientId')).toBe('mandant-a');
});

describe('Idempotenzschlüssel des Meldeformulars (kk-tcms-s10nach)', () => {
  it('je Einhängen ein eigener Schlüssel, nie der vom Server mitgegebene', () => {
    const erst = render(formular(SERVER_1));
    const k1 = schluesselVon(erst.container);
    expect(k1).toMatch(UUID);
    expect(k1).not.toBe(SERVER_1);
    erst.unmount();
    // Dieselben (alten) Props, neu eingehängt – etwa „Zurück“ aus dem Verlauf.
    const wieder = render(formular(SERVER_1));
    const k2 = schluesselVon(wieder.container);
    expect(k2).toMatch(UUID);
    expect(k2).not.toBe(k1);
    expect(k2).not.toBe(SERVER_1);
  });

  it('Server-Markup mit dem Schlüssel des Servers, nach der Hydrierung ein eigener – ohne Abweichung', async () => {
    const html = renderToString(formular(SERVER_1));
    expect(html).toContain(`value="${SERVER_1}"`);
    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const fehler = vi.spyOn(console, 'error').mockImplementation(() => {});
    const abweichungen: unknown[] = [];
    let root: Root | null = null;
    try {
      await act(async () => {
        root = hydrateRoot(container, formular(SERVER_1), {
          onRecoverableError: (e) => abweichungen.push(e),
        });
      });
      const k = schluesselVon(container);
      expect(k).toMatch(UUID);
      expect(k).not.toBe(SERVER_1);
      expect(abweichungen).toEqual([]);
      expect(fehler.mock.calls.map((c) => String(c[0]).slice(0, 300))).toEqual([]);
    } finally {
      fehler.mockRestore();
      act(() => (root as Root | null)?.unmount());
      container.remove();
    }
  });

  it('bleibt im selben Formular stehen, auch bei neuen Props (Revalidierung)', () => {
    const r = render(formular(SERVER_1));
    const k1 = schluesselVon(r.container);
    r.rerender(formular(SERVER_2));
    expect(schluesselVon(r.container)).toBe(k1);
  });

  it('ohne crypto.randomUUID (unsicherer Kontext): der Schlüssel des Servers', () => {
    const original = globalThis.crypto.randomUUID;
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      value: undefined,
      configurable: true,
    });
    try {
      const r = render(formular(SERVER_1));
      expect(schluesselVon(r.container)).toBe(SERVER_1);
    } finally {
      Object.defineProperty(globalThis.crypto, 'randomUUID', {
        value: original,
        configurable: true,
      });
    }
  });
});

it('offener Ausgang: die Wiederholung sendet Schlüssel und angezeigte Anlagen erneut', async () => {
  const gesendet: Array<{ schluessel: unknown; anlagen: string[] }> = [];
  const aktion = async (_vorher: unknown, daten: FormData) => {
    gesendet.push({
      schluessel: daten.get('idempotenzSchluessel'),
      anlagen: sentFiles(daten, 'anlagen'),
    });
    return { ok: true as const, warnung: 'Ihre Meldung konnte nicht sicher übermittelt werden.' };
  };
  render(<MeldungFormular {...PROPS} aktion={aktion} schluessel={SERVER_1} />);
  const form = screen.getByRole<HTMLFormElement>('form', { name: 'Ereignis melden' });
  const anlagen = screen.getByLabelText<HTMLInputElement>('Anlagen (optional)');
  chooseFiles(anlagen, [new File(['a'], 'vertrag.pdf'), new File(['b'], 'umsatz.csv')]);

  await act(async () => void fireEvent.submit(form));
  expect(await screen.findByText(/nicht sicher übermittelt/)).toBeTruthy();
  expect(screen.getByText(/vertrag\.pdf \(.*umsatz\.csv \(/)).toBeTruthy();
  expect(filesIn(anlagen)).toEqual(['vertrag.pdf', 'umsatz.csv']);

  await act(async () => void fireEvent.submit(form));
  expect(gesendet).toHaveLength(2);
  expect(gesendet[1]).toEqual(gesendet[0]);
  expect(gesendet[1]!.anlagen).toEqual(['vertrag.pdf', 'umsatz.csv']);
});

describe('Klärung bestätigt die Meldung des Formulars (N67)', () => {
  const VORGANG: OffeneMeldungAnzeige = {
    id: 'v1',
    gesendetAm: '2026-10-21T08:00:00.000Z',
    versuche: 1,
    anlagen: 1,
    faellig: true,
  };
  const OFFEN = 'Ihre Meldung konnte nicht sicher übermittelt werden.';

  /** Melden mit offenem Ausgang, danach neue Props mit dem offenen Vorgang (Revalidierung). */
  async function meldenMitOffenemAusgang(klaeren: (schluessel: string) => readonly string[]) {
    const melden = vi.fn(async (_v: unknown, _fd: FormData) => ({ ok: true, warnung: OFFEN }));
    let schluessel = '';
    const klaerung = vi.fn(async () => ({
      ok: true as const,
      meldung: 'Ihre Meldung ist eingegangen (Vorgangsnummer 2026-T-0400).',
      geklaert: klaeren(schluessel),
    }));
    const bereich = (offene: readonly OffeneMeldungAnzeige[], server: string) => (
      <Meldebereich
        offene={offene}
        klaeren={klaerung}
        formular={{ ...PROPS, aktion: melden as never, schluessel: server }}
      />
    );
    const r = render(bereich([], SERVER_1));
    schluessel = schluesselVon(r.container)!;
    const form = screen.getByRole('form', { name: 'Ereignis melden' });
    fireEvent.click(within(form).getAllByRole('radio')[0]!);
    const titel = () => screen.getByLabelText('Bezeichnung') as HTMLInputElement;
    fireEvent.change(titel(), { target: { value: 'Start auf Kaufland.de' } });
    fireEvent.change(screen.getByLabelText('Beschreibung'), {
      target: { value: 'Ab Dezember verkaufen wir zusätzlich über Kaufland.de.' },
    });
    fireEvent.submit(form);
    expect(await screen.findByText(OFFEN)).toBeTruthy();
    expect(schluesselVon(r.container)).toBe(schluessel);
    r.rerender(bereich([VORGANG], SERVER_2));
    expect(await screen.findByText(/Vorgangsnummer 2026-T-0400/)).toBeTruthy();
    expect(klaerung).toHaveBeenCalledOnce();
    return { r, schluessel, titel };
  }

  it('dieselbe Meldung: leeres Formular mit neuem Schlüssel, kein Hinweis zum Wiederholen', async () => {
    const { r, schluessel, titel } = await meldenMitOffenemAusgang((k) => [k]);
    await waitFor(() => expect(schluesselVon(r.container)).not.toBe(schluessel));
    expect(schluesselVon(r.container)).toMatch(UUID);
    expect(titel().value).toBe('');
    expect(screen.queryByText(OFFEN)).toBeNull();
    for (const kachel of screen.getAllByRole('radio')) {
      expect((kachel as HTMLInputElement).checked).toBe(false);
    }
  });

  it('eine andere Meldung: Eingaben und Schlüssel bleiben stehen', async () => {
    const { r, schluessel, titel } = await meldenMitOffenemAusgang(() => [SERVER_2]);
    expect(schluesselVon(r.container)).toBe(schluessel);
    expect(titel().value).toBe('Start auf Kaufland.de');
  });
});
