// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001
//
// FP-L1-N06: Ungespeicherte Eingaben der Buchungsmaske gehen nicht still verloren.
// Der Wechsel der Transaktion fragt nach, eine neue Stapelversion (eigene Aktion
// oder andere Person) lässt den Entwurf stehen, und eine inzwischen geänderte
// Buchung wird nicht ungesehen überschrieben.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import Link from 'next/link';
import type { ComponentProps, MouseEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Belegtitel, StapelDetail } from '../buchungen/[batchId]/_workbench/typen';

const h = vi.hoisted(() => ({
  router: { refresh: vi.fn(), push: vi.fn() },
  bestaetigen: vi.fn(),
  aktionen: {
    stapelBefuellenAction: vi.fn(),
    vorgangBuchenAction: vi.fn(),
    buchungErfassenAction: vi.fn(),
    buchungLoeschenAction: vi.fn(),
    stapelEinreichenAction: vi.fn(),
    stapelZurueckgebenAction: vi.fn(),
    stapelFestschreibenAction: vi.fn(),
    berichtigungBestaetigenAction: vi.fn(),
    buchungStornierenAction: vi.fn(),
  },
}));

vi.mock('next/navigation', () => ({ useRouter: () => h.router }));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('@/components/ui/modal', async (original) => ({
  ...(await original<typeof import('@/components/ui/modal')>()),
  confirmDialog: h.bestaetigen,
}));
vi.mock('../_aktionen/buchen', () => h.aktionen);
vi.mock('../_aktionen/belege', () => ({ belegeSuchenAction: vi.fn() }));

import { Workbench } from '../buchungen/[batchId]/_workbench/workbench';
import {
  arbeitsposten,
  beleg,
  buchung,
  BUCHUNG,
  DOK_FREI,
  DOK_OHNE,
  DOK_TITEL,
  KATALOG,
  komponente,
  POSTEN,
  stapel,
  KEINE_ZUORDNUNGEN,
} from './werkbank-daten';

const ZWEITER = '44444444-4444-4444-8444-444444444445';

function posten(id: string, name: string, mehr: Partial<StapelDetail['workItems'][number]> = {}) {
  const vorlage = arbeitsposten('2026-12-10');
  return { ...vorlage, id, source: { ...vorlage.source, text: name }, ...mehr };
}

function offen(version = 3, rest: Partial<Omit<StapelDetail, 'batch'>> = {}): StapelDetail {
  return stapel(
    { status: 'DRAFT', workItems: 2, openWorkItems: 2, version },
    { workItems: [posten(POSTEN, 'Internet'), posten(ZWEITER, 'Telefon')], ...rest },
  );
}

function ansicht(detail: StapelDetail, titel: Belegtitel = {}) {
  return (
    <Workbench
      clientId="11111111-1111-4111-8111-111111111111"
      detail={detail}
      catalog={KATALOG}
      titel={titel}
      zuordnungen={KEINE_ZUORDNUNGEN}
      rechte={{ book: true, post: true, admin: false, lead: true, any: true }}
      statusBadge={null}
      today="2026-12-20"
      buchungenHref="/buchungen"
    />
  );
}

const editor = () => screen.getByRole('form', { name: 'Buchung der Transaktion' });
const text = () => within(editor()).getByLabelText<HTMLInputElement>('Buchungstext');
const tippen = (wert: string) => fireEvent.change(text(), { target: { value: wert } });
const klick = async (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
const geladen = (id: string, description: string, version = 4): StapelDetail =>
  offen(version, {
    workItems: [
      posten(POSTEN, 'Internet', { status: 'BOOKED', entryId: id }),
      posten(ZWEITER, 'Telefon', { status: 'BOOKED', entryId: ZWEITER }),
    ],
    entries: [
      { ...buchung(id, 'RE-1'), description, components: [komponente()] },
      buchung(ZWEITER, 'RE-2'),
    ],
  });

beforeEach(() => {
  h.bestaetigen.mockReset().mockResolvedValue(true);
  h.router.refresh.mockReset();
  for (const aktion of Object.values(h.aktionen)) aktion.mockReset();
});

describe('FP-L1-N06: Wechsel der Transaktion', () => {
  it('fragt bei ungespeicherten Eingaben nach und bleibt ohne Bestätigung', async () => {
    h.bestaetigen.mockResolvedValue(false);
    render(ansicht(offen()));
    tippen('Internet Dezember');
    await klick(/Telefon/);
    expect(h.bestaetigen).toHaveBeenCalledOnce();
    expect(text().value).toBe('Internet Dezember');
  });

  it('wechselt nach der Bestätigung und ohne Eingaben ohne Rückfrage', async () => {
    render(ansicht(offen()));
    await klick(/Telefon/);
    expect(h.bestaetigen).not.toHaveBeenCalled();
    expect(text().value).toBe('Telefon');
    tippen('Telefon Dezember');
    await klick(/Internet/);
    expect(h.bestaetigen).toHaveBeenCalledOnce();
    expect(text().value).toBe('Internet');
  });

  it('fragt nicht, wenn die Eingabe zurückgenommen wurde', async () => {
    render(ansicht(offen()));
    tippen('Internet Dezember');
    tippen('Internet');
    await klick(/Telefon/);
    expect(h.bestaetigen).not.toHaveBeenCalled();
  });

  it('warnt der Browser beim Verlassen der Seite nur mit ungespeicherten Eingaben', () => {
    render(ansicht(offen()));
    const verlassen = () => {
      const ereignis = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ereignis);
      return ereignis.defaultPrevented;
    };
    expect(verlassen()).toBe(false);
    tippen('Internet Dezember');
    expect(verlassen()).toBe(true);
  });

  it.each([
    ['Festschreiben', 'stapelFestschreibenAction'],
    ['Zur Prüfung geben', 'stapelEinreichenAction'],
  ] as const)('fragt vor „%s“', async (knopf, aktion) => {
    h.bestaetigen.mockResolvedValue(false);
    const gebucht = geladen(BUCHUNG, 'Internetkosten');
    render(ansicht({ ...gebucht, batch: { ...gebucht.batch, openWorkItems: 0 } }));
    tippen('Internet Dezember');
    await klick(knopf);
    expect(String(h.bestaetigen.mock.calls[0]?.[0])).toContain('nicht gespeichert');
    expect(h.aktionen[aktion]).not.toHaveBeenCalled();
  });
});

describe('FP-L1-N06: Links innerhalb der Konsole', () => {
  // `next/link` wechselt die Seite ohne `beforeunload`.
  const gewechselt = vi.fn((ereignis: MouseEvent<HTMLAnchorElement>) => ereignis.preventDefault());
  const seite = (attribute: Partial<ComponentProps<typeof Link>> = {}) => (
    <>
      <Link href="/staff/clients" onClick={gewechselt} {...attribute}>
        Alle Mandanten
      </Link>
      {ansicht(offen())}
    </>
  );
  const link = (init: MouseEventInit = {}) =>
    act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'Alle Mandanten' }), init);
    });
  beforeEach(() => {
    gewechselt.mockClear();
  });

  it('fragt nur mit ungespeicherten Eingaben und wechselt erst nach der Bestätigung', async () => {
    render(seite());
    await link();
    expect(h.bestaetigen).not.toHaveBeenCalled();
    expect(gewechselt).toHaveBeenCalledOnce();
    tippen('Internet Dezember');
    h.bestaetigen.mockResolvedValue(false);
    await link();
    expect(String(h.bestaetigen.mock.lastCall?.[0])).toContain('nicht gespeichert');
    expect(gewechselt).toHaveBeenCalledOnce();
    expect(text().value).toBe('Internet Dezember');
    h.bestaetigen.mockResolvedValue(true);
    await link();
    expect(gewechselt).toHaveBeenCalledTimes(2);
    // Die Bestätigung gilt nur diesem einen Wechsel.
    await link();
    expect(h.bestaetigen).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['neuer Tab', { target: '_blank' }, {}],
    ['Datei', { download: '' }, {}],
    ['Sprungmarke der Seite', { href: '#journal' }, {}],
    ['mit Strg', {}, { ctrlKey: true }],
  ])('hält nicht auf, was die Seite stehen lässt: %s', async (_name, attribute, init) => {
    render(seite(attribute));
    tippen('Internet Dezember');
    await link(init);
    expect(h.bestaetigen).not.toHaveBeenCalled();
    expect(gewechselt).toHaveBeenCalledOnce();
  });
});

describe('A5: Belegnummer eines Bankumsatzes', () => {
  const nummer = () =>
    within(editor()).getByLabelText<HTMLInputElement>('Belegnummer (Belegfeld 1)');
  const bank = (mehr: Partial<StapelDetail['workItems'][number]> = {}) => {
    const vorlage = posten(POSTEN, 'Überweisung', { documentMatches: [], ...mehr });
    const source = { ...vorlage.source, sourceSystem: 'BANK', externalId: 'f'.repeat(64) };
    return offen(3, { workItems: [{ ...vorlage, source }] });
  };
  const hinweis = () =>
    document.getElementById(nummer().getAttribute('aria-describedby') ?? '')?.textContent;

  it('bleibt leer, ist Pflicht und sagt, was einzutragen ist', () => {
    render(ansicht(bank()));
    expect(nummer().value).toBe('');
    expect(nummer().required).toBe(true);
    expect(nummer().validity.valueMissing).toBe(true);
    expect(hinweis()).toMatch(/Der Bankumsatz nennt keine Belegnummer/);
    // Der Hinweis gilt nur, solange die Angabe fehlt.
    fireEvent.change(nummer(), { target: { value: 'RE-7' } });
    expect(nummer().checkValidity()).toBe(true);
    expect(nummer().getAttribute('aria-describedby')).toBeNull();
  });

  it('nimmt keine Eingabe aus Leerzeichen an', () => {
    render(ansicht(bank()));
    fireEvent.change(nummer(), { target: { value: '   ' } });
    expect(nummer().checkValidity()).toBe(false);
    expect(hinweis()).toMatch(/Der Bankumsatz nennt keine Belegnummer/);
  });

  it('übernimmt die Nummer der ausgeglichenen Rechnung; andere Quellen behalten ihre', () => {
    const ausgeglichen = bank({
      documentMatches: [
        {
          dokumentId: ZWEITER,
          disposition: 'AUTO_CONFIRMED',
          confidence: '1',
          origin: 'SETTLEMENT',
          invoiceNumber: 'RE-2026-7',
        },
      ],
    });
    const { unmount } = render(ansicht(ausgeglichen));
    expect(nummer().value).toBe('RE-2026-7');
    unmount();
    render(ansicht(offen()));
    expect(nummer().value).toBe('qonto-1');
    expect(nummer().getAttribute('aria-describedby')).toBeNull();
  });
});

describe('FP-L1-N05: Belege der Transaktion', () => {
  it('sendet die Vorschläge und was in der Maske zugeordnet ist', async () => {
    render(
      ansicht(offen(3, { documents: [beleg(DOK_TITEL), beleg(DOK_FREI)] }), {
        [DOK_TITEL]: 'Rechnung Beispiel GmbH',
        [DOK_FREI]: 'Quittung Max Mustermann',
      }),
    );
    await klick('Beleg Quittung Max Mustermann zuordnen');
    h.aktionen.vorgangBuchenAction.mockResolvedValue({ ok: true, version: 4 });
    await act(async () => {
      fireEvent.submit(editor());
    });
    expect(h.aktionen.vorgangBuchenAction.mock.lastCall?.[1]).toMatchObject({
      body: { workItemId: POSTEN, documentIds: [DOK_TITEL, DOK_OHNE, DOK_FREI] },
    });
  });
});

describe('FP-L1-N06: neue Stapelversion', () => {
  it('behält die Eingaben und speichert mit der neuen Version', async () => {
    h.aktionen.vorgangBuchenAction.mockResolvedValue({ ok: false, error: 'x' });
    const { rerender } = render(ansicht(offen(3)));
    tippen('Internet Dezember');
    rerender(ansicht(offen(4)));
    expect(text().value).toBe('Internet Dezember');
    fireEvent.change(within(editor()).getByLabelText(/^Gegenkonto/), { target: { value: '4925' } });
    await act(async () => {
      fireEvent.submit(editor());
    });
    expect(h.aktionen.vorgangBuchenAction.mock.calls[0]?.[1]).toMatchObject({
      body: { expectedVersion: 4, description: 'Internet Dezember' },
    });
  });

  it('zeigt nach dem Speichern den Stand des Dienstes ohne Rückfrage', async () => {
    h.aktionen.vorgangBuchenAction.mockResolvedValue({ ok: true, version: 4 });
    const { rerender } = render(ansicht(offen(3)));
    tippen('Internet  Dezember');
    await act(async () => {
      fireEvent.submit(editor());
    });
    rerender(ansicht(geladen(BUCHUNG, 'Internet Dezember')));
    expect(text().value).toBe('Internet Dezember');
    expect(screen.getByRole('button', { name: 'Änderungen speichern' })).toBeTruthy();
    await klick(/Telefon/);
    expect(h.bestaetigen).not.toHaveBeenCalled();
  });

  it('übernimmt ohne eigene Eingaben die Änderung einer anderen Person', () => {
    const { rerender } = render(ansicht(geladen(BUCHUNG, 'Internetkosten', 3)));
    rerender(ansicht(geladen(BUCHUNG, 'Internet und Telefon')));
    expect(text().value).toBe('Internet und Telefon');
  });

  it('überschreibt eine inzwischen geänderte Buchung nicht ungesehen', async () => {
    const { rerender } = render(ansicht(geladen(BUCHUNG, 'Internetkosten', 3)));
    tippen('Mein Text');
    rerender(ansicht(geladen(BUCHUNG, 'Text der Kollegin')));
    expect(text().value).toBe('Mein Text');
    expect(screen.getByText(/inzwischen geändert/)).toBeTruthy();
    const speichern = () => screen.getByRole('button', { name: 'Änderungen speichern' });
    expect(speichern()).toHaveProperty('disabled', true);
    await klick('Meine Eingaben behalten');
    expect(screen.queryByText(/inzwischen geändert/)).toBeNull();
    expect(speichern()).toHaveProperty('disabled', false);
    expect(text().value).toBe('Mein Text');
    rerender(ansicht(geladen(BUCHUNG, 'Noch ein Text', 5)));
    await klick('Gespeicherten Stand laden');
    expect(text().value).toBe('Noch ein Text');
  });

  describe('während und nach dem Speichern', () => {
    /** Speichert „Internet Dezember“; die Antwort kommt erst mit `antworten`. */
    function speichernBeginnen() {
      let antwort: (ergebnis: { ok: true; version: number }) => void = () => undefined;
      h.aktionen.vorgangBuchenAction.mockReturnValueOnce(
        new Promise((resolve) => {
          antwort = resolve;
        }),
      );
      fireEvent.submit(editor());
      return () => act(async () => antwort({ ok: true, version: 4 }));
    }

    it('behält, was während des Speicherns getippt wird, ohne fremde Änderung zu melden', async () => {
      const { rerender } = render(ansicht(offen(3)));
      tippen('Internet  Dezember');
      const antworten = speichernBeginnen();
      tippen('Internet und Telefon');
      await antworten();
      // Der gespeicherte Stand kommt erst mit dem Neuladen, vom Dienst vereinheitlicht.
      rerender(ansicht(geladen(BUCHUNG, 'Internet Dezember')));
      expect(text().value).toBe('Internet und Telefon');
      expect(screen.queryByText(/inzwischen geändert/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Änderungen speichern' })).toHaveProperty(
        'disabled',
        false,
      );
      await klick(/^(?!.*Internet).*Telefon/);
      expect(h.bestaetigen).toHaveBeenCalledOnce();
    });

    it('behält ebenso, was zwischen Antwort und Neuladen getippt wird', async () => {
      const { rerender } = render(ansicht(offen(3)));
      tippen('Internet Dezember');
      await speichernBeginnen()();
      tippen('Internet Dezember 2026');
      rerender(ansicht(geladen(BUCHUNG, 'Internet Dezember')));
      expect(text().value).toBe('Internet Dezember 2026');
      expect(screen.queryByText(/inzwischen geändert/)).toBeNull();
    });

    it('meldet eine fremde Änderung, die gleichzeitig dazukam', async () => {
      const { rerender } = render(ansicht(offen(3)));
      tippen('Internet Dezember');
      const antworten = speichernBeginnen();
      tippen('Internet und Telefon');
      await antworten();
      rerender(ansicht(geladen(BUCHUNG, 'Text der Kollegin', 5)));
      expect(text().value).toBe('Internet und Telefon');
      expect(screen.getByText(/inzwischen geändert/)).toBeTruthy();
    });

    it('speichert die nächste Transaktion schon vor dem Neuladen mit der neuen Version', async () => {
      render(ansicht(offen(3)));
      tippen('Internet Dezember');
      await speichernBeginnen()();
      await klick(/Telefon/);
      expect(h.bestaetigen).not.toHaveBeenCalled();
      h.aktionen.vorgangBuchenAction.mockResolvedValue({ ok: true, version: 5 });
      await act(async () => {
        fireEvent.submit(editor());
      });
      expect(
        h.aktionen.vorgangBuchenAction.mock.calls.map(([, eingabe]) => eingabe.body),
      ).toMatchObject([
        { workItemId: POSTEN, expectedVersion: 3 },
        { workItemId: ZWEITER, expectedVersion: 4 },
      ]);
    });
  });

  describe('Ersatzwahl, wenn die gewählte Transaktion fehlt', () => {
    const DRITTER = '44444444-4444-4444-8444-444444444446';
    const telefon = (version: number, gebucht?: string) =>
      offen(version, {
        workItems: [
          posten(ZWEITER, 'Telefon', gebucht ? { status: 'BOOKED', entryId: ZWEITER } : {}),
          posten(DRITTER, 'Strom'),
        ],
        entries: gebucht
          ? [{ ...buchung(ZWEITER, 'RE-2'), description: gebucht, components: [komponente()] }]
          : [],
      });

    it('bleibt nach dem Zurückstellen bei der gezeigten Transaktion, auch wenn sie gebucht ist', async () => {
      const { rerender } = render(ansicht(offen(3)));
      // „Internet“ ist zurückgestellt, die Maske zeigt die nächste offene.
      rerender(ansicht(telefon(4)));
      expect(text().value).toBe('Telefon');
      h.aktionen.vorgangBuchenAction.mockResolvedValue({ ok: true, version: 5 });
      await act(async () => {
        fireEvent.submit(editor());
      });
      tippen('Telefon, noch getippt');
      rerender(ansicht(telefon(5, 'Telefon')));
      expect(text().value).toBe('Telefon, noch getippt');
      await klick(/Strom/);
      expect(h.bestaetigen).toHaveBeenCalledOnce();
    });

    it('behält im anfangs leeren Stapel Eingaben und meldet die fremde Buchung', () => {
      const { rerender } = render(ansicht(offen(3, { workItems: [] })));
      rerender(ansicht(telefon(4)));
      tippen('Meine Eingabe');
      rerender(ansicht(telefon(5, 'Text der Kollegin')));
      expect(text().value).toBe('Meine Eingabe');
      expect(screen.getByText(/inzwischen geändert/)).toBeTruthy();
    });
  });

  it('zeigt nach dem Festschreiben die festgeschriebene Buchung, nicht den Entwurf', () => {
    const { rerender } = render(ansicht(geladen(BUCHUNG, 'Internetkosten', 3)));
    tippen('Mein Text');
    const fest = geladen(BUCHUNG, 'Internetkosten', 5);
    rerender(ansicht({ ...fest, batch: { ...fest.batch, status: 'POSTED' } }));
    expect(text().value).toBe('Internetkosten');
  });
});
