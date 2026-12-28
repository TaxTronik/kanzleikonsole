// @vitest-environment jsdom
// TCMS Stufe 3, Bereich C: Feststellungen (Liste und Detail) als Render-Tests
// mit Antworten des Dienstes (src/__tests__/tcms-fixtures). Seiten-Helfer und
// Aktionen sind gemockt. Schwerpunkte: maskierte vertrauliche Feststellungen
// ohne geratene Felder (RT-01), §-153-Würdigung mit vier gleichrangigen
// Optionen ohne Vorauswahl, sichtbare Sperren nach den Kennzeichen des Dienstes.
// Fachkatalog: TCMS-DIENST-001
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  lesenOptional: vi.fn(),
  namen: vi.fn(),
  tenantLesen: vi.fn(),
  aktion: () => vi.fn(async () => ({ ok: true })),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: () => {
    throw new Error('NEXT_REDIRECT');
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/server/tcms/seite', () => ({
  tcmsMandantSeite: h.seite,
  tcmsLesen: h.lesen,
  tcmsLesenOptional: h.lesenOptional,
  tcmsNamenLesen: h.namen,
  tcmsTenantLesen: h.tenantLesen,
}));
vi.mock('../actions', () => ({
  erklaerungAction: h.aktion(),
  feststellungErfassenAction: h.aktion(),
  feststellungWeiterAction: h.aktion(),
  massnahmeAnlegenAction: h.aktion(),
  massnahmeErledigenAction: h.aktion(),
  nachkontrolleAction: h.aktion(),
  p153EntscheidenAction: h.aktion(),
  verwerfenAblehnenAction: h.aktion(),
  verwerfenBeantragenAction: h.aktion(),
  verwerfenBestaetigenAction: h.aktion(),
  vertraulichAction: h.aktion(),
  wuerdigungAction: h.aktion(),
}));

import { DEMO, tcmsFixtures } from '@/__tests__/tcms-fixtures';
import { renderServer, resolveServerTree } from '@/__tests__/render-helpers';
import { erwarteIsoliert, markiert } from '@/__tests__/tcms-isolation';
import { ENDPUNKTE } from '@taxtronik/tcms-contract';
import { KEINE_PERSON, UNBEKANNTE_PERSON } from '@/server/tcms/namen';
import { TCMS_KEIN_RECHT } from '@/server/tcms/zustand';
import TcmsFeststellungenPage from '../page';
import TcmsFeststellungPage from '../[fid]/page';
import { p153EntscheidenAction, wuerdigungAction } from '../actions';

const BASIS = `/staff/clients/${DEMO.talwind}/tcms`;
const seiteVon = (staffId: string) => ({
  ok: true,
  art: 'MANDANT',
  session: { user: { tenantId: DEMO.tenant, staffId } },
  akteur: {},
  mandantId: DEMO.talwind,
  mandant: { id: DEMO.talwind, name: 'Talwind Outdoor GmbH', datevNo: null },
  basis: BASIS,
});
const NAMEN: Record<string, string> = {
  [DEMO.anna]: 'StB Dr. Anna Muster',
  [DEMO.leon]: 'Leon Mustermann',
  [DEMO.thomas]: 'Thomas Probe',
};
const VERTRAULICHER_TITEL = 'Erstattungen FR/IT';
/** Merkmal der Würdigungsangaben laut Dienst, je Schwere ein anderes. */
const MERKMAL: Readonly<Record<string, string>> = {
  MITTEL: '1a'.repeat(32),
  HOCH: '2b'.repeat(32),
};

let kontext = tcmsFixtures.kontextTalwind();

beforeEach(() => {
  vi.clearAllMocks();
  kontext = tcmsFixtures.kontextTalwind();
  h.seite.mockResolvedValue(seiteVon(DEMO.anna));
  h.namen.mockImplementation(async () => ({
    name: (id: string | null) => (id ? (NAMEN[id] ?? UNBEKANNTE_PERSON) : KEINE_PERSON),
    bekannt: (id: string | null) => !!id && id in NAMEN,
  }));
  h.tenantLesen.mockResolvedValue([
    [`KANZLEI:${DEMO.leon}`, 'Leon Mustermann (Kanzlei)'],
    [`MANDANT:${DEMO.jana}`, 'Jana Talwind (Mandant)'],
  ]);
});

function liste(daten: unknown, suche: Record<string, string> = {}) {
  h.lesenOptional.mockImplementation(async (_s: unknown, endpunkt: { name: string }) => ({
    ok: true,
    daten: endpunkt.name === 'kontextLesen' ? kontext : daten,
    requestId: 'r',
  }));
  return renderServer(
    TcmsFeststellungenPage({
      params: Promise.resolve({ id: DEMO.talwind }),
      searchParams: Promise.resolve(suche),
    }),
  );
}

function detail(daten: unknown, fid = 'cmvf9q0c40082fu7dh1ef2q31') {
  h.lesen.mockResolvedValue({ ok: true, daten, requestId: 'r' });
  h.lesenOptional.mockResolvedValue({ ok: true, daten: kontext, requestId: 'r' });
  return renderServer(
    TcmsFeststellungPage({
      params: Promise.resolve({ id: DEMO.talwind, fid }),
      searchParams: Promise.resolve({}),
    }),
  );
}

describe('Feststellungen – Liste', () => {
  it('zeigt Feststellungen über FeststellungBezeichnung mit Status, §-153-Stand und offenen Maßnahmen', async () => {
    await liste(tcmsFixtures.feststellungenTalwind());
    expect(
      screen.getByRole('heading', { level: 2, name: 'Feststellungen und Maßnahmen' }),
    ).toBeTruthy();
    const karte = screen.getByRole('region', { name: 'Feststellungen' });
    const link = within(karte).getByRole('link', { name: /F-2026-007 · Lager CZ/ });
    expect(link.getAttribute('href')).toBe(`${BASIS}/feststellungen/cmvf9q0c40082fu7dh1ef2q31`);
    expect(within(karte).getAllByText('Würdigung offen').length).toBeGreaterThan(0);
    const massnahmen = screen.getByRole('region', { name: 'Offene Maßnahmen' });
    expect(within(massnahmen).getAllByRole('row').length).toBeGreaterThan(1);
    expect(screen.getByRole('button', { name: /Feststellung erfassen/ })).toBeTruthy();
  });

  it('maskierte vertrauliche Feststellung: nur Nummer, Status, Hinweis – kein Titel, keine Maßnahmeninhalte', async () => {
    h.seite.mockResolvedValue(seiteVon(DEMO.thomas));
    const daten = tcmsFixtures.feststellungenTalwindThomas();
    const maskiert = daten.feststellungen.find((f) => f.maskiert)!;
    // Eine offene Wiedervorlage der maskierten Feststellung (ohne Inhalt).
    maskiert.massnahmen[0]!.status = 'OFFEN';
    const { container } = await liste(daten);
    const karte = screen.getByRole('region', { name: 'Feststellungen' });
    expect(
      within(karte).getByRole('link', { name: 'F-2026-006 · Vertrauliche Feststellung' }),
    ).toBeTruthy();
    expect(container.textContent).not.toContain(VERTRAULICHER_TITEL);
    const massnahmen = screen.getByRole('region', { name: 'Offene Maßnahmen' });
    const zeile = within(massnahmen)
      .getAllByRole('row')
      .find((r) => r.textContent?.includes('F-2026-006'))!;
    const zellen = within(zeile).getAllByRole('cell');
    expect(zellen[1]!.textContent).toBe('vertraulich');
    expect(zellen[3]!.textContent).toBe('—');
    expect(h.namen.mock.calls[0]![1]).not.toContain(undefined);
  });

  it('Rückblick: weicht „vertraulich“ heute vom Stichtag ab, stehen beide Werte da', async () => {
    const daten = tcmsFixtures.feststellungenTalwind();
    const [a, b, c] = daten.feststellungen;
    Object.assign(a!, { vertraulich: false, vertraulichAktuell: true });
    Object.assign(b!, { vertraulich: true, vertraulichAktuell: false });
    Object.assign(c!, { vertraulich: true, vertraulichAktuell: true });
    await liste(daten);
    const karte = screen.getByRole('region', { name: 'Feststellungen' });
    const zeile = (nummer: string) =>
      within(karte)
        .getAllByRole('row')
        .find((r) => r.textContent?.includes(nummer))!;
    const heuteVertraulich = within(zeile(a!.nummer)).getByText('heute: vertraulich');
    expect(heuteVertraulich.getAttribute('title')).toBe(
      'Zum Stichtag nicht vertraulich; heute nur für Beteiligte sichtbar',
    );
    expect(within(zeile(a!.nummer)).queryByText('vertraulich')).toBeNull();
    expect(within(zeile(b!.nummer)).getByText('vertraulich')).toBeTruthy();
    expect(
      within(zeile(b!.nummer)).getByText('heute: nicht vertraulich').getAttribute('title'),
    ).toBe('Zum Stichtag vertraulich; heute nicht mehr');
    expect(within(zeile(c!.nummer)).queryByText(/^heute:/)).toBeNull();
  });

  it('Filter per GET: offen blendet geschlossene aus; maskierte fallen bei Klassenfilter heraus', async () => {
    await liste(tcmsFixtures.feststellungenTalwind(), { status: 'offen' });
    const karte = screen.getByRole('region', { name: 'Feststellungen' });
    expect(within(karte).queryByText(/F-2026-004/)).toBeNull();
    h.seite.mockResolvedValue(seiteVon(DEMO.thomas));
    await liste(tcmsFixtures.feststellungenTalwindThomas(), { klasse: 'STEUERLICHER_FEHLER' });
    const gefiltert = screen.getAllByRole('region', { name: 'Feststellungen' }).at(-1)!;
    expect(within(gefiltert).queryByText(/F-2026-006/)).toBeNull();
  });

  it('Filterfelder folgen den Suchparametern, wenn die Seite montiert bleibt', async () => {
    const daten = tcmsFixtures.feststellungenTalwind();
    const { container, rerender } = await liste(daten, { status: 'offen', p153: '1' });
    const gesendet = () =>
      Object.fromEntries(
        new FormData(container.querySelector<HTMLFormElement>('form[aria-label^="Filter"]')!),
      );
    expect(gesendet()).toEqual({ status: 'offen', klasse: '', quelle: '', p153: '1' });
    const ohneFilter = TcmsFeststellungenPage({
      params: Promise.resolve({ id: DEMO.talwind }),
      searchParams: Promise.resolve({}),
    });
    rerender(<>{await resolveServerTree(ohneFilter)}</>);
    expect(gesendet()).toEqual({ status: '', klasse: '', quelle: '' });
  });

  it('Erfassen: jede Durchführung mit Handlungsbedarf ist als Quelle wählbar', async () => {
    const [vorlage] = kontext.durchfuehrungen;
    kontext.durchfuehrungen = Array.from({ length: 41 }, (_, i) => ({
      ...vorlage!,
      id: `durchfuehrung-${i}`,
      periodeLabel: `Periode ${i + 1}`,
      anzeige: 'UEBERFAELLIG' as const,
      faelligAm: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
    }));
    await liste(tcmsFixtures.feststellungenTalwind());
    fireEvent.click(screen.getByRole('button', { name: /Feststellung erfassen/ }));
    const auswahl = screen.getByLabelText(/Durchführung \(nur bei Quelle Kontrolle/);
    const angebot = within(auswahl)
      .getAllByRole('option')
      .map((option) => option.textContent);
    // Eine leere Vorgabe, dann die neuesten zuerst bis zur ältesten.
    expect(angebot).toHaveLength(42);
    expect(angebot[1]).toContain('Periode 41');
    expect(angebot[41]).toMatch(/Periode 1$/);
  });

  it('ohne Bearbeitungsrecht: Erfassen sichtbar gesperrt mit Grund', async () => {
    kontext.rechte = { bearbeiten: false, wuerdigen: false };
    await liste(tcmsFixtures.feststellungenTalwind());
    const knopf = screen.getByRole('button', {
      name: /Feststellung erfassen/,
    }) as HTMLButtonElement;
    expect(knopf.disabled).toBe(true);
    expect(knopf.title).toBe(TCMS_KEIN_RECHT.BEARBEITEN);
  });
});

describe('Feststellung – Detail', () => {
  it('§ 153: vier gleichrangige Optionen in fester Reihenfolge, keine vorausgewählt; Absenden erst mit Option und 30 Zeichen', async () => {
    await detail(tcmsFixtures.feststellungP153());
    const block = screen.getByRole('region', { name: /Würdigung durch Berufsträger erforderlich/ });
    const optionen = within(block).getAllByRole('radio') as HTMLInputElement[];
    expect(optionen.map((o) => o.value)).toEqual([
      'BERICHTIGUNG',
      'KEINE_PFLICHT',
      'WEITERE_KLAERUNG',
      'UEBERGABE',
    ]);
    expect(optionen.some((o) => o.checked)).toBe(false);
    const leer = within(block).getByLabelText('Frist') as HTMLInputElement;
    expect([leer.required, leer.disabled, leer.parentElement!.title]).toEqual([false, false, '']);
    const absenden = within(block).getByRole('button', { name: 'Entscheidung dokumentieren' });
    expect((absenden as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(optionen[2]!);
    // Ein Feld für alle Optionen, vor der Auswahl weder Pflicht noch gesperrt (keine Lenkung).
    const frist = within(block).getByLabelText('Frist') as HTMLInputElement;
    expect(frist.required).toBe(true);
    fireEvent.change(frist, { target: { value: '2026-12-31' } });
    fireEvent.change(within(block).getByLabelText(/^Begründung/), { target: { value: 'zu kurz' } });
    expect((absenden as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(block).getByLabelText(/^Begründung/), {
      target: { value: 'Registrierungspflicht in CZ wird mit der Beraterin vor Ort geklärt.' },
    });
    expect((absenden as HTMLButtonElement).disabled).toBe(false);
    // Ohne Frist gesperrt mit Grund: Ein schon eingetragenes Datum wird nicht gesendet.
    const gesendet = () => new FormData(block.querySelector('form')!).get('frist');
    expect(gesendet()).toBe('2026-12-31');
    for (const ohne of [optionen[1]!, optionen[3]!]) {
      fireEvent.click(ohne);
      expect([frist.required, frist.disabled, frist.value]).toEqual([false, true, '']);
      expect(frist.parentElement!.title).toBe('Die gewählte Entscheidung hat keine Frist.');
      expect(gesendet()).toBeNull();
    }
    fireEvent.click(optionen[0]!);
    expect([frist.required, frist.disabled, frist.value]).toEqual([true, false, '2026-12-31']);
  });

  it('§ 153 nach „Weitere Klärung“: Folgeentscheidung ohne Vorauswahl, Rückmeldung bleibt stehen', async () => {
    // Regression Vollprüfung 2026-12-21 (N68): Auswahl, Begründung und Datum
    // der ersten Entscheidung standen im Formular der Folgeentscheidung.
    const block = () => screen.getByRole('region', { name: /Würdigung durch Berufsträger/ });
    const feld = (name: RegExp) => within(block()).getByLabelText(name) as HTMLInputElement;
    const waehle = () => {
      fireEvent.click(within(block()).getByRole('radio', { name: /Weitere Klärung/ }));
      fireEvent.change(feld(/^Begründung/), {
        target: { value: 'Die Lagerbewegungen des dritten Quartals sind noch zu klären.' },
      });
      fireEvent.change(feld(/^Frist$/), { target: { value: '2026-12-31' } });
    };
    const leer = () => {
      const optionen = within(block()).getAllByRole('radio') as HTMLInputElement[];
      expect(optionen.map((o) => o.checked)).toEqual([false, false, false, false]);
      expect(feld(/^Begründung/).value).toBe('');
      expect(feld(/^Frist$/).value).toBe('');
      const absenden = within(block()).getByRole('button', { name: 'Entscheidung dokumentieren' });
      expect((absenden as HTMLButtonElement).disabled).toBe(true);
    };
    vi.mocked(p153EntscheidenAction).mockResolvedValue({
      ok: true,
      meldung: 'Entscheidung dokumentiert: Weitere Klärung · Wiedervorlage #41.',
    });
    const { rerender } = await detail(tcmsFixtures.feststellungP153());
    const neuLaden = async (am: string) => {
      const daten = {
        ...tcmsFixtures.feststellungP153(),
        p153: {
          entscheidung: 'WEITERE_KLAERUNG',
          begruendung: 'Die Lagerbewegungen des dritten Quartals sind noch zu klären.',
          frist: '2026-12-31',
          von: DEMO.anna,
          am,
        },
      };
      h.lesen.mockResolvedValue({ ok: true, daten, requestId: 'r' });
      const seite = TcmsFeststellungPage({
        params: Promise.resolve({ id: DEMO.talwind, fid: daten.id }),
        searchParams: Promise.resolve({}),
      });
      rerender(<>{await resolveServerTree(seite)}</>);
    };

    waehle();
    fireEvent.submit(block().querySelector('form')!);
    expect(await within(block()).findByText(/Wiedervorlage #41/)).toBeTruthy();
    await neuLaden('2026-12-10T09:00:00.000Z');
    leer();
    expect(within(block()).getByText(/Wiedervorlage #41/)).toBeTruthy();

    // Auch eine zweite „Weitere Klärung“ (gleiche Entscheidung, neuer Zeitpunkt)
    // lässt nichts stehen; gesendet wird der bisherige Stand.
    waehle();
    fireEvent.submit(block().querySelector('form')!);
    await waitFor(() => expect(p153EntscheidenAction).toHaveBeenCalledTimes(2));
    const gesendet = vi.mocked(p153EntscheidenAction).mock.calls[1]!.at(-1) as unknown as FormData;
    expect(gesendet.get('bisher')).toBe('WEITERE_KLAERUNG');
    await neuLaden('2026-12-11T09:00:00.000Z');
    leer();
  });

  it('historischer Stand ohne Merkmal: Würdigung gesperrt, heutige Vertraulichkeit genannt', async () => {
    kontext.historisch = true;
    await detail({
      ...tcmsFixtures.feststellungP153(),
      historisch: true,
      wuerdigungMerkmal: null,
      vertraulich: false,
      vertraulichAktuell: true,
    });
    const knopf = screen.getByRole('button', { name: 'Würdigung bearbeiten' });
    expect((knopf as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('heute: vertraulich')).toBeTruthy();
  });

  it('Würdigungsangaben: sendet den angezeigten Stand, auch nach neu geladenen Werten', async () => {
    // Vollprüfung 2026-12-21 (S2): Der Dialog ersetzt drei Angaben auf einmal.
    const mit = (schwere: string) => ({
      ...tcmsFixtures.feststellungP153(),
      status: 'IN_WUERDIGUNG',
      p153: null,
      schwere,
      auswirkung: 'UNKLAR',
      ursache: 'Stammdaten',
      wuerdigungMerkmal: MERKMAL[schwere],
    });
    const { rerender } = await detail(mit('MITTEL'));
    fireEvent.click(screen.getByRole('button', { name: 'Würdigung bearbeiten' }));
    h.lesen.mockResolvedValue({ ok: true, daten: mit('HOCH'), requestId: 'r' });
    const seite = TcmsFeststellungPage({
      params: Promise.resolve({ id: DEMO.talwind, fid: mit('HOCH').id }),
      searchParams: Promise.resolve({}),
    });
    rerender(<>{await resolveServerTree(seite)}</>);
    fireEvent.submit(screen.getByRole('dialog').querySelector('form')!);
    await waitFor(() => expect(wuerdigungAction).toHaveBeenCalledOnce());
    const gesendet = Object.fromEntries(vi.mocked(wuerdigungAction).mock.calls[0]![3]);
    expect(gesendet).toEqual({
      schwere: 'HOCH',
      auswirkung: 'UNKLAR',
      ursache: 'Stammdaten',
      bisher: MERKMAL.HOCH,
    });
  });

  it('Würdigungsangaben: bei offenen Eingaben bleibt der gesehene Stand der geöffnete', async () => {
    const mit = (schwere: string) => ({
      ...tcmsFixtures.feststellungP153(),
      status: 'IN_WUERDIGUNG',
      p153: null,
      schwere,
      auswirkung: 'UNKLAR',
      ursache: 'Stammdaten',
      wuerdigungMerkmal: MERKMAL[schwere],
    });
    const { rerender } = await detail(mit('MITTEL'));
    fireEvent.click(screen.getByRole('button', { name: 'Würdigung bearbeiten' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Ursache'), {
      target: { value: 'Eigener Text' },
    });
    h.lesen.mockResolvedValue({ ok: true, daten: mit('HOCH'), requestId: 'r' });
    const seite = TcmsFeststellungPage({
      params: Promise.resolve({ id: DEMO.talwind, fid: mit('HOCH').id }),
      searchParams: Promise.resolve({}),
    });
    rerender(<>{await resolveServerTree(seite)}</>);
    vi.mocked(wuerdigungAction).mockResolvedValue({
      ok: false,
      errorCode: 'CONFLICT',
      error: 'Die Würdigungsangaben wurden inzwischen geändert.',
    });
    fireEvent.submit(dialog.querySelector('form')!);
    expect(await within(dialog).findByText(/wurden inzwischen geändert/)).toBeTruthy();
    const gesendet = vi.mocked(wuerdigungAction).mock.calls[0]![3];
    expect(gesendet.get('bisher')).toBe(MERKMAL.MITTEL);
    // 409 verliert die Eingabe nicht.
    expect((within(dialog).getByLabelText('Ursache') as HTMLTextAreaElement).value).toBe(
      'Eigener Text',
    );
  });

  it('Erklärung: Land als Auswahl mit Ländercode ohne Vorauswahl; ausgeschriebener Altbestand bleibt sichtbar', async () => {
    const f = tcmsFixtures.feststellungP153();
    if (f.maskiert) throw new Error('Fixture');
    f.erklaerungen = [
      { ...f.erklaerungen[0]!, id: 'e-alt', land: 'Frankreich' },
      { ...f.erklaerungen[0]!, id: 'e-neu', land: 'CZ' },
    ];
    await detail(f);
    const karte = screen.getByRole('region', { name: 'Betroffene Erklärungen' });
    expect(within(karte).getByRole('cell', { name: 'Frankreich' })).toBeTruthy();
    expect(within(karte).getByRole('cell', { name: 'CZ' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '+ Erklärung' }));
    const land = within(screen.getByRole('dialog')).getByLabelText('Land') as HTMLSelectElement;
    expect([land.value, land.required]).toEqual(['', true]);
    const optionen = [...land.options].map((o) => [o.value, o.textContent]);
    expect(optionen[0]).toEqual(['', 'Land wählen …']);
    expect(optionen).toContainEqual(['FR', 'Frankreich (FR)']);
    expect(optionen.slice(1).every(([code]) => /^[A-Z]{2}$/.test(code!))).toBe(true);
  });

  it('§ 153 ohne Würdigungsrecht: sichtbar gesperrt mit Hinweis, Entscheidung beim Dienst', async () => {
    h.seite.mockResolvedValue(seiteVon(DEMO.leon));
    kontext.rechte = { bearbeiten: true, wuerdigen: false };
    await detail(tcmsFixtures.feststellungP153());
    const block = screen.getByRole('region', { name: /Würdigung durch Berufsträger erforderlich/ });
    expect(within(block).getByText(/Sie sind als Leon Mustermann angemeldet/)).toBeTruthy();
    const feld = within(block).getByRole('group', { name: 'Ergebnis der §-153-Würdigung' });
    expect((feld as HTMLFieldSetElement).disabled).toBe(true);
    expect(feld.getAttribute('title')).toBe(TCMS_KEIN_RECHT.WUERDIGEN);
    // Vertraulich markieren ebenfalls nur mit Würdigungsrecht (Grund WUERDIGEN
    // wie im Dienst; VERTRAULICH steht für Nicht-Beteiligte).
    const vertraulich = screen.getByRole('button', {
      name: 'Vertraulich markieren',
    }) as HTMLButtonElement;
    expect(vertraulich.disabled).toBe(true);
    expect(vertraulich.title).toBe(TCMS_KEIN_RECHT.WUERDIGEN);
  });

  it('nächster Schritt als Vorschau: blockiert ohne §-153-Entscheidung', async () => {
    await detail(tcmsFixtures.feststellungP153());
    const weiter = screen.getByRole('button', { name: /Weiter zu „Maßnahmen offen“/ });
    expect((weiter as HTMLButtonElement).disabled).toBe(true);
    expect(weiter.getAttribute('title')).toBe(
      'Noch nicht möglich: §-153-Würdigung durch Berufsträger steht aus',
    );
  });

  it('Maßnahme: Verantwortliche nur aus der Auswahl der kanzleikonsole', async () => {
    await detail(tcmsFixtures.feststellungP153());
    expect(h.tenantLesen).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '+ Maßnahme' }));
    const dialog = screen.getByRole('dialog');
    const auswahl = within(dialog).getByLabelText('Verantwortlich') as HTMLSelectElement;
    expect([...auswahl.options].map((o) => o.value)).toEqual([
      '',
      `KANZLEI:${DEMO.leon}`,
      `MANDANT:${DEMO.jana}`,
    ]);
  });

  it('Nachkontrolle und erledigte Maßnahmen mit Namen aus der kanzleikonsole', async () => {
    const { container } = await detail(
      tcmsFixtures.feststellungNachkontrolle(),
      'cmvf9q0bi007xfu7dqkshgfrc',
    );
    const nk = screen.getByRole('region', { name: 'Nachkontrolle' });
    expect(
      within(nk).getByRole('link', { name: /K-EC-04 · OSS-Abstimmung vor Abgabe/ }),
    ).toBeTruthy();
    expect(container.textContent).toContain('Entschieden: Berichtigung erforderlich');
    expect(container.textContent).toContain('StB Dr. Anna Muster');
    // Keine Personendaten aus dem Dienst: unbekannte IDs bleiben „Unbekannte Person“.
    expect(container.textContent).not.toContain('b1000000-0000-4000-8000');
  });

  // Regeln des Dienstes (Tax-CMS 84fc031): Schließen und Ersetzen folgen nur seinen
  // Kennzeichen, nie dem angezeigten Status der Durchführung.
  it.each([
    // Eigene Durchführung ohne Befund, danach neue Maßnahme: nicht schließen, ersetzen.
    ['OHNE_BEFUND', { ueberholt: true, ohneBefund: false, ersetzbar: true }],
    // Nachtrag mit Befund offen: nicht ersetzen, obwohl der Status „mit Befund“ lautet.
    ['MIT_BEFUND', { ueberholt: false, ohneBefund: false, ersetzbar: false }],
    ['OHNE_BEFUND', { ueberholt: false, ohneBefund: true, ersetzbar: false }],
  ] as const)('Nachkontrolle %s mit %j', async (anzeige, regeln) => {
    const f = tcmsFixtures.feststellungNachkontrolle();
    if (f.maskiert || !f.nachkontrolle) throw new Error('Fixture');
    const nachtrag = { id: 'cmnachtrag0001', periodeLabel: 'Q3 2026 – Nachtrag 1' };
    Object.assign(f.nachkontrolle, { anzeige, nachtrag, ...regeln });
    await detail(f, 'cmvf9q0bi007xfu7dqkshgfrc');
    const weiter = screen.getByRole('button', {
      name: /Weiter zu „Geschlossen“/,
    }) as HTMLButtonElement;
    expect(weiter.disabled).toBe(!regeln.ohneBefund);
    if (regeln.ueberholt) expect(weiter.title).toContain('erneute Nachkontrolle fehlt');
    const nk = screen.getByRole('region', { name: 'Nachkontrolle' });
    expect(within(nk).queryByRole('button', { name: 'Neue Nachkontrolle anlegen' }) !== null).toBe(
      regeln.ersetzbar,
    );
    expect(nk.textContent!.includes('ist eine erneute Nachkontrolle nötig')).toBe(regeln.ueberholt);
    expect(within(nk).getByRole('link', { name: nachtrag.periodeLabel }).getAttribute('href')).toBe(
      `${BASIS}/durchfuehrungen/${nachtrag.id}`,
    );
  });

  it('Verwerfen beantragt: Schließen gesperrt mit Grund, bis der Antrag entschieden ist', async () => {
    const f = tcmsFixtures.feststellungNachkontrolle();
    if (f.maskiert || !f.nachkontrolle) throw new Error('Fixture');
    Object.assign(f.nachkontrolle, { ohneBefund: true, ueberholt: false });
    f.verwerfen = {
      antragId: '01234567-aaaa-4444-8444-0123456789ab',
      begruendung: 'Doppelt erfasst, siehe F-2026-005 mit demselben Sachverhalt.',
      beantragtVon: DEMO.anna,
      bestaetigtVon: null,
    };
    await detail(f, 'cmvf9q0bi007xfu7dqkshgfrc');
    const weiter = screen.getByRole('button', {
      name: /Weiter zu „Geschlossen“/,
    }) as HTMLButtonElement;
    expect(weiter.disabled).toBe(true);
    const text = 'Das Verwerfen ist beantragt – zuerst bestätigen oder ablehnen';
    expect(weiter.title).toContain(text);
    expect(screen.getByRole('region', { name: 'Status der Feststellung' }).textContent).toContain(
      text,
    );
  });

  it('Verwerfen beantragt: antragstellende Person bestätigt nicht (Vier-Augen-Anzeige)', async () => {
    const f = tcmsFixtures.feststellungP153();
    if (f.maskiert) throw new Error('Fixture');
    f.verwerfen = {
      antragId: '01234567-aaaa-4444-8444-0123456789ab',
      begruendung: 'Doppelt erfasst, siehe F-2026-005 mit demselben Sachverhalt.',
      beantragtVon: DEMO.anna,
      bestaetigtVon: null,
    };
    await detail(f);
    const bestaetigen = screen.getByRole('button', { name: 'Verwerfen bestätigen' });
    expect((bestaetigen as HTMLButtonElement).disabled).toBe(true);
    expect(bestaetigen.getAttribute('title')).toBe(TCMS_KEIN_RECHT.VIER_AUGEN);
    expect(screen.getByRole('button', { name: 'Antrag zurückziehen' })).toBeTruthy();

    h.seite.mockResolvedValue(seiteVon(DEMO.leon));
    await detail(f);
    const zweite = screen.getAllByRole('button', { name: 'Verwerfen bestätigen' }).at(-1)!;
    expect((zweite as HTMLButtonElement).disabled).toBe(false);
    const form = zweite.closest('form')!;
    expect(form.querySelector<HTMLInputElement>('input[name="antragId"]')?.value).toBe(
      f.verwerfen.antragId,
    );
    expect(form.querySelector<HTMLInputElement>('input[name="auswirkung"]')?.value).toBe(
      f.auswirkung,
    );
    expect(screen.getAllByRole('button', { name: 'Ablehnen' }).length).toBe(1);
  });

  it('maskiert (Thomas): nur Nummer und Hinweis, keine Bedienung, keine Namen', async () => {
    h.seite.mockResolvedValue(seiteVon(DEMO.thomas));
    const { container } = await detail(
      tcmsFixtures.feststellungMaskiert(),
      'cmvf9q0bi007xfu7dqkshgfrc',
    );
    expect(
      screen.getByRole('heading', { level: 2, name: 'F-2026-006 · Vertrauliche Feststellung' }),
    ).toBeTruthy();
    expect(container.textContent).toContain('nur für Beteiligte sichtbar');
    expect(container.textContent).not.toContain(VERTRAULICHER_TITEL);
    expect(screen.queryAllByRole('button').filter((b) => b.textContent !== 'Anzeigen')).toEqual([]);
    expect(h.namen).not.toHaveBeenCalled();
    expect(h.tenantLesen).not.toHaveBeenCalled();
  });

  it('historischer Stand: alle Bedienelemente gesperrt', async () => {
    kontext.historisch = true;
    await detail(tcmsFixtures.feststellungP153());
    expect((screen.getByRole('button', { name: '+ Maßnahme' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      (screen.getByRole('button', { name: 'Feststellung verwerfen …' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(h.tenantLesen).not.toHaveBeenCalled();
  });

  it('ungültige Feststellungs-ID: 404 ohne Dienstaufruf', async () => {
    await expect(detail({}, 'x/../y')).rejects.toThrow('NEXT_NOT_FOUND');
    expect(h.lesen).not.toHaveBeenCalled();
  });
});

// kk-tcms-qual (s9-Rest): Texte des Dienstes mit Richtungsmarken (RLM) am
// Anfang und Ende ordnen die Anzeige nicht um – jeder steht in <bdi> bzw.
// unter dir="auto".
describe('Feststellungen – Richtungsisolation', () => {
  it('Liste: Titel, Maßnahmen und Kontext isoliert', async () => {
    kontext = markiert(kontext, ENDPUNKTE.kontextLesen.antwortSchema);
    const { container } = await liste(
      markiert(tcmsFixtures.feststellungenTalwind(), ENDPUNKTE.feststellungenLesen.antwortSchema),
    );
    erwarteIsoliert(container, 5);
  });

  it('Detail: Titel, Sachverhalt, Würdigung, Maßnahmen und Verlauf isoliert', async () => {
    kontext = markiert(kontext, ENDPUNKTE.kontextLesen.antwortSchema);
    for (const daten of [
      tcmsFixtures.feststellungP153(),
      tcmsFixtures.feststellungNachkontrolle(),
      tcmsFixtures.feststellungMaskiert(),
    ]) {
      const { container, unmount } = await detail(
        markiert(daten, ENDPUNKTE.feststellungLesen.antwortSchema),
      );
      erwarteIsoliert(container, 1);
      unmount();
    }
  });
});
