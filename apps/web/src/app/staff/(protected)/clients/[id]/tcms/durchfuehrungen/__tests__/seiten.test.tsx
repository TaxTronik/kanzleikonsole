// @vitest-environment jsdom
// TCMS Stufe 3, Bereich C: Durchführungen (Liste und Kontrolldurchführung) als
// Render-Tests mit Antworten des Dienstes (src/__tests__/tcms-fixtures). Die
// Seiten-Helfer und die Aktionen sind gemockt; die Prüfkette testet
// server/tcms/__tests__/seite.test.ts, die Aktionen actions.test.ts.
// Fachkatalog: TCMS-NACHWEIS-001, TCMS-DIENST-001
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  lesenOptional: vi.fn(),
  namen: vi.fn(),
  tenantLesen: vi.fn(),
  abgleich: vi.fn(async () => ({ bestaetigt: 0, freigegeben: 0, offen: 0 })),
  aktion: () => vi.fn(async () => ({ ok: true })),
}));

// Der DOM-Renderer überschreitet keine echte RSC-Grenze. Prüfe deshalb an der
// Übergabestelle dieselbe Werteliste, die React im Browser transportieren muss.
vi.mock('@/components/tcms/durchfuehrung/editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/components/tcms/durchfuehrung/editor')>();
  return {
    ...original,
    DurchfuehrungEditor: (props: Parameters<typeof original.DurchfuehrungEditor>[0]) => {
      expect(
        Array.isArray(props.werte),
        'TCMS-DIENST-001: übertragbare Liste der Editorwerte',
      ).toBe(true);
      return <original.DurchfuehrungEditor {...props} />;
    },
  };
});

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
vi.mock('@/server/tcms/durchfuehrung/abgleich', () => ({
  offeneNachweiseAbgleichen: h.abgleich,
}));
vi.mock('../[did]/actions', () => ({
  durchfuehrungBeginnenAction: h.aktion(),
  durchfuehrungGegenzeichnenAction: h.aktion(),
  durchfuehrungSpeichernAction: h.aktion(),
  durchfuehrungZurueckweisenAction: h.aktion(),
  entfallenAblehnenAction: h.aktion(),
  entfallenBeantragenAction: h.aktion(),
  entfallenFreigebenAction: h.aktion(),
  nachtragAnlegenAction: h.aktion(),
  nachweisAuswaehlenAction: h.aktion(),
  nachweisEntfernenAction: h.aktion(),
  nachweisHochladenAction: h.aktion(),
}));

import { DEMO, tcmsFixtures } from '@/__tests__/tcms-fixtures';
import { renderServer, resolveServerTree } from '@/__tests__/render-helpers';
import { erwarteIsoliert, MARKE, markiert } from '@/__tests__/tcms-isolation';
import { ENDPUNKTE } from '@taxtronik/tcms-contract';
import { KEINE_PERSON, UNBEKANNTE_PERSON } from '@/server/tcms/namen';
import TcmsDurchfuehrungenPage from '../page';
import { nachweisHochladenAction } from '../[did]/actions';
import TcmsDurchfuehrungPage from '../[did]/page';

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

type Kanzlei = {
  abgleich: Map<string, string>;
  dokumente: Array<{
    id: string;
    titel: string;
    mime: string;
    groesse: number;
    erstelltAm: string;
  }>;
  berufstraeger: string[];
  dateinamen?: Map<string, string>;
};
let kanzlei: Kanzlei;

beforeEach(() => {
  vi.clearAllMocks();
  h.seite.mockResolvedValue(seiteVon(DEMO.leon));
  h.namen.mockImplementation(async () => ({
    name: (id: string | null) => (id ? (NAMEN[id] ?? UNBEKANNTE_PERSON) : KEINE_PERSON),
    bekannt: (id: string | null) => !!id && id in NAMEN,
  }));
  kanzlei = { abgleich: new Map(), dokumente: [], berufstraeger: [DEMO.anna] };
  h.tenantLesen.mockImplementation(async () => kanzlei);
  h.lesenOptional.mockResolvedValue({
    ok: true,
    daten: tcmsFixtures.kontextTalwind(),
    requestId: 'r',
  });
});

function durchfuehrung(daten: unknown) {
  h.lesen.mockResolvedValue({ ok: true, daten, requestId: 'r' });
}

const detailSeite = (did: string, suche: Record<string, string> = {}) =>
  TcmsDurchfuehrungPage({
    params: Promise.resolve({ id: DEMO.talwind, did }),
    searchParams: Promise.resolve(suche),
  });
const detail = (did: string, suche?: Record<string, string>) =>
  renderServer(detailSeite(did, suche));

describe('Durchführungen – Liste', () => {
  it('zeigt offene Durchführungen aus dem Kontext mit Status des Dienstes und Links zur Durchführung', async () => {
    const ctx = tcmsFixtures.kontextTalwind();
    await renderServer(
      TcmsDurchfuehrungenPage({
        params: Promise.resolve({ id: DEMO.talwind }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Durchführungen' })).toBeTruthy();
    const offen = ctx.durchfuehrungen.filter((d) =>
      ['FAELLIG', 'IN_DURCHFUEHRUNG', 'ZURUECKGEWIESEN', 'UEBERFAELLIG'].includes(d.anzeige),
    );
    const liste = screen.getByRole('region', { name: /Offen ·/ });
    const zeilen = within(liste).getAllByRole('row').slice(1);
    expect(zeilen).toHaveLength(offen.length);
    const erste = offen.sort((a, b) => a.faelligAm.localeCompare(b.faelligAm))[0]!;
    expect(within(zeilen[0]!).getByRole('link').getAttribute('href')).toBe(
      `${BASIS}/durchfuehrungen/${erste.id}`,
    );
    // Aktive Gruppe mit aria-current; Pflichthinweis bei Statusangaben.
    expect(screen.getByRole('link', { current: 'page' }).textContent).toContain('Offen');
    expect(screen.getByRole('note')).toBeTruthy();
    expect(h.namen).toHaveBeenCalledOnce();
  });

  it('durch Neuplanung entfernte Durchführung: ohne Link, mit Grund', async () => {
    const ctx = tcmsFixtures.kontextTalwind();
    const d = ctx.durchfuehrungen.find((x) => x.anzeige === 'FAELLIG')!;
    Object.assign(d, { entfernt: true, periodeLabel: 'Periode entfernt' });
    ctx.durchfuehrungen = [d];
    h.lesenOptional.mockResolvedValue({ ok: true, daten: ctx, requestId: 'r' });
    await renderServer(
      TcmsDurchfuehrungenPage({
        params: Promise.resolve({ id: DEMO.talwind }),
        searchParams: Promise.resolve({}),
      }),
    );
    const zeile = within(screen.getByRole('table')).getAllByRole('row')[1]!;
    expect(within(zeile).queryByRole('link')).toBeNull();
    expect(zeile.textContent).toContain('nach dem Stichtag durch eine Neuplanung entfernt');
  });

  it('filtert per Query und gibt nur einen gültigen Stichtag an den Dienst', async () => {
    await renderServer(
      TcmsDurchfuehrungenPage({
        params: Promise.resolve({ id: DEMO.talwind }),
        searchParams: Promise.resolve({ status: 'abgeschlossen', stand: 'kaputt' }),
      }),
    );
    expect(h.lesenOptional.mock.calls[0]![2]).toEqual({ query: {} });
    const liste = screen.getByRole('region', { name: /Abgeschlossen ·/ });
    for (const zeile of within(liste).getAllByRole('row').slice(1)) {
      expect(zeile.textContent).toMatch(/abgeschlossen – (ohne|mit) Befund/);
    }
  });

  // Der Status „Fällig“ gilt ab dem Ende der Periode, auch wenn die Frist noch weiter weg
  // ist. Der Filter heißt deshalb nicht wie der Status.
  it('nennt am Filter der fälligen Durchführungen dessen Zeitraum', async () => {
    const ctx = tcmsFixtures.kontextTalwind();
    const spaeter = ctx.durchfuehrungen.find(
      (d) => d.anzeige === 'FAELLIG' && d.faelligAm.startsWith('2026-11-29'),
    )!;
    await renderServer(
      TcmsDurchfuehrungenPage({
        params: Promise.resolve({ id: DEMO.talwind }),
        searchParams: Promise.resolve({ status: 'faellig' }),
      }),
    );
    const aktiv = within(screen.getByRole('navigation', { name: /Filter/ }))
      .getAllByRole('link')
      .find((link) => link.getAttribute('aria-current') === 'page');
    const zeilen = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(aktiv?.textContent).toBe(`Fällig in 14 Tagen (${zeilen.length})`);
    expect(zeilen).toHaveLength(11);
    expect(zeilen.some((zeile) => zeile.textContent?.includes(spaeter.code))).toBe(false);
  });

  it('blättert bis zur ältesten Durchführung und behält dabei die Filter', async () => {
    const ctx = tcmsFixtures.kontextTalwind();
    const [vorlage] = ctx.durchfuehrungen;
    ctx.durchfuehrungen = Array.from({ length: 201 }, (_, i) => ({
      ...vorlage!,
      id: `durchfuehrung-${i}`,
      periodeLabel: `Periode ${i + 1}`,
      anzeige: 'OHNE_BEFUND' as const,
      partei: 'KANZLEI' as const,
      faelligAm: new Date(Date.UTC(2020, 0, 1 + i)).toISOString(),
    }));
    h.lesenOptional.mockResolvedValue({ ok: true, daten: ctx, requestId: 'r' });
    const seite = async (suche: Record<string, string>) =>
      renderServer(
        TcmsDurchfuehrungenPage({
          params: Promise.resolve({ id: DEMO.talwind }),
          searchParams: Promise.resolve(suche),
        }),
      );
    let ansicht = await seite({ status: 'abgeschlossen', partei: 'KANZLEI' });
    const gesehen: string[] = [];
    for (;;) {
      const liste = within(ansicht.container).getByRole('region', { name: /Abgeschlossen · 201/ });
      for (const zeile of within(liste).getAllByRole('row').slice(1)) {
        gesehen.push(/Periode \d+/.exec(zeile.textContent ?? '')![0]);
      }
      const weiter = within(liste).queryByRole('link', { name: 'Weiter' });
      if (!weiter) break;
      const ziel = new URL(weiter.getAttribute('href')!, 'https://local.test');
      expect(ziel.pathname).toBe(`${BASIS}/durchfuehrungen`);
      expect(ziel.searchParams.get('partei')).toBe('KANZLEI');
      ansicht.unmount();
      ansicht = await seite(Object.fromEntries(ziel.searchParams));
    }
    expect(gesehen).toHaveLength(201);
    expect(new Set(gesehen).size).toBe(201);
    expect(gesehen.at(-1)).toBe('Periode 1');
  });

  it('ohne Programm: Hinweis statt Liste', async () => {
    h.lesenOptional.mockResolvedValue({ ok: true, daten: null, requestId: null });
    await renderServer(
      TcmsDurchfuehrungenPage({
        params: Promise.resolve({ id: DEMO.talwind }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(screen.getByText(/noch kein Tax-CMS-Programm eingerichtet/)).toBeTruthy();
  });
});

describe('Kontrolldurchführung', () => {
  it('in Durchführung (Leon): Editor, Nachweis abrufbar nur nach Abgleich, Upload und Auswahl', async () => {
    const d = tcmsFixtures.durchfuehrungInDurchfuehrung();
    durchfuehrung(d);
    kanzlei.abgleich = new Map([[d.nachweise[0]!.id, 'OK']]);
    kanzlei.dokumente = [
      {
        id: 'd1000000-0000-4000-8000-000000000001',
        titel: 'Kontoauszug',
        mime: 'application/pdf',
        groesse: 2048,
        erstelltAm: '2026-10-01T00:00:00.000Z',
      },
    ];
    const { container } = await detail(d.id);
    expect(container.querySelector<HTMLInputElement>('input[name="bisher"]')?.value).toBe(d.inhalt);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'K-EC-03 · Bestellstichprobe Steuerausweis',
    );
    const nachweise = screen.getByRole('region', { name: 'Nachweise' });
    const link = within(nachweise).getByRole('link', { name: 'Kontoabstimmung September.pdf' });
    expect(link.getAttribute('href')).toBe(
      `/api/staff/clients/${DEMO.talwind}/tcms/nachweise/${d.nachweise[0]!.id}`,
    );
    expect(within(nachweise).getByRole('button', { name: /Entfernen/ })).toBeTruthy();
    expect(within(nachweise).getByLabelText('Datei hochladen')).toBeTruthy();
    expect(within(nachweise).getByRole('option', { name: /Kontoauszug/ })).toBeTruthy();
    // Bearbeitbar: Eingaben gehören zum Entwurfsformular, Einreichen angeboten.
    const schritt = screen.getByRole('checkbox', { name: /Stichprobe ziehen/ });
    expect((schritt as HTMLInputElement).disabled).toBe(false);
    expect(schritt.getAttribute('form')).toBe('tcms-durchfuehrung-entwurf');
    expect(screen.getByRole('button', { name: /Zur Gegenzeichnung einreichen/ })).toBeTruthy();
    // Voraussetzungen aus der Prüfung des Dienstes.
    expect(container.textContent).toContain('Schritte 1/3');
    // Daten der kanzleikonsole: Abgleich und Dokumente nur dieses Mandanten.
    expect(h.tenantLesen).toHaveBeenCalledOnce();
    expect(h.lesen.mock.calls[0]![2]).toEqual({ params: { durchfuehrungId: d.id }, query: {} });
  });

  it('neuer Stand der Angaben: Felder folgen, das Nachweisformular behält Datei und Meldung', async () => {
    const d = tcmsFixtures.durchfuehrungInDurchfuehrung();
    durchfuehrung(d);
    vi.mocked(nachweisHochladenAction).mockResolvedValue({
      ok: false,
      error: 'Der Virenscan läuft noch.',
    });
    const { rerender } = await detail(d.id);
    const datei = screen.getByLabelText<HTMLInputElement>('Datei hochladen');
    fireEvent.change(datei, { target: { files: [new File(['a'], 'abstimmung.pdf')] } });
    await act(async () => void fireEvent.submit(datei.form!));
    expect(screen.getByText('Der Virenscan läuft noch.')).toBeTruthy();
    const kommentar = () => screen.getByLabelText<HTMLInputElement>('Kommentar zu Schritt 1');
    const befund = () => screen.getByRole<HTMLInputElement>('radio', { name: 'ohne Befund' });
    expect(befund().checked).toBe(false);
    fireEvent.change(kommentar(), { target: { value: ' Gezogen ' } });

    durchfuehrung({
      ...d,
      inhalt: 'nach dem Speichern',
      ergebnis: 'OHNE_BEFUND',
      schritte: d.schritte.map((s, i) => (i === 0 ? { ...s, kommentar: 'Gezogen' } : s)),
    });
    rerender(<>{await resolveServerTree(detailSeite(d.id))}</>);
    expect([kommentar().value, befund().checked]).toEqual(['Gezogen', true]);
    expect(screen.getByLabelText('Datei hochladen')).toBe(datei);
    expect(screen.getByText('abstimmung.pdf')).toBeTruthy();
    expect(screen.getByText('Der Virenscan läuft noch.')).toBeTruthy();
  });

  it('RT3B-K-04: Dateiname des Nachweises aus der eigenen Ablage, auch am Entfernen', async () => {
    const d = tcmsFixtures.durchfuehrungInDurchfuehrung();
    d.nachweise[0]!.dateiname = 'Rechnung\u202efdp.exe';
    durchfuehrung(d);
    kanzlei.abgleich = new Map([[d.nachweise[0]!.id, 'OK']]);
    kanzlei.dateinamen = new Map([[d.nachweise[0]!.id, 'Kassenbericht Oktober.pdf']]);
    const { container } = await detail(d.id);
    const nachweise = screen.getByRole('region', { name: 'Nachweise' });
    expect(within(nachweise).getByRole('link', { name: 'Kassenbericht Oktober.pdf' })).toBeTruthy();
    expect(
      within(nachweise).getByRole('button', { name: /Entfernen.*Kassenbericht Oktober\.pdf/ }),
    ).toBeTruthy();
    expect(container.innerHTML).not.toContain('fdp.exe');
  });

  it('Abweichung oder fehlendes Dokument: kein Abruf, sichtbarer Hinweis', async () => {
    const d = tcmsFixtures.durchfuehrungInDurchfuehrung();
    d.nachweise.push({ ...d.nachweise[0]!, id: 'zweiter', dateiname: 'fehlt.pdf' });
    durchfuehrung(d);
    kanzlei.abgleich = new Map([[d.nachweise[0]!.id, 'ABWEICHUNG']]);
    await detail(d.id);
    const nachweise = screen.getByRole('region', { name: 'Nachweise' });
    expect(within(nachweise).queryByRole('link', { name: /Kontoabstimmung/ })).toBeNull();
    expect(within(nachweise).queryByRole('link', { name: /Herunterladen/ })).toBeNull();
    expect(within(nachweise).getByText('Abweichung zur Ablage – nicht abrufbar')).toBeTruthy();
    expect(within(nachweise).getByText('Dokument in der Ablage nicht verfügbar')).toBeTruthy();
  });

  it('zur Gegenzeichnung (Anna): Prüferansicht, Zurückweisen als Gefahrendialog, Demo-Nachweis ohne Dokument nicht abrufbar', async () => {
    h.seite.mockResolvedValue(seiteVon(DEMO.anna));
    const d = tcmsFixtures.durchfuehrungGegenzeichnung();
    durchfuehrung(d);
    await detail(d.id);
    expect(screen.getByText(/Prüferansicht — StB Dr. Anna Muster/)).toBeTruthy();
    const nachweise = screen.getByRole('region', { name: 'Nachweise' });
    expect(within(nachweise).queryByRole('link', { name: /Herunterladen/ })).toBeNull();
    expect(within(nachweise).queryByLabelText('Datei hochladen')).toBeNull();
    expect(within(nachweise).getByText('Nach Einreichung gesperrt')).toBeTruthy();
    const zurueck = screen.getByRole('button', { name: /Zurückweisen/ });
    expect(zurueck.className).toContain('btn-danger-outline');
    fireEvent.click(zurueck);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(/Begründung/)).toBeTruthy();
    // Absenden erst ab 30 Zeichen.
    expect(
      (within(dialog).getByRole('button', { name: 'Zurückweisen' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/Begründung/), {
      target: { value: 'Stichprobe unvollständig, bitte zweite Liste ergänzen.' },
    });
    expect(
      (within(dialog).getByRole('button', { name: 'Zurückweisen' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('Gegenzeichnen sendet die gezeigte Fassung', async () => {
    h.seite.mockResolvedValue(seiteVon(DEMO.anna));
    const d = tcmsFixtures.durchfuehrungGegenzeichnung();
    d.ergebnis = 'OHNE_BEFUND';
    d.rechte.gegenzeichnen = { erlaubt: true, grund: null, verweigerung: null };
    durchfuehrung(d);
    await detail(d.id);
    const form = screen.getByRole('button', { name: 'Gegenzeichnen' }).closest('form')!;
    expect(new FormData(form).get('bisher')).toBe(d.fassung);
  });

  it('Gegenzeichnen mit Befund: Der offene Dialog behält die beim Öffnen gesehene Fassung', async () => {
    h.seite.mockResolvedValue(seiteVon(DEMO.anna));
    const d = tcmsFixtures.durchfuehrungGegenzeichnung();
    Object.assign(d, { ergebnis: 'MIT_BEFUND', feststellungen: [], risiken: [] });
    d.rechte.gegenzeichnen = { erlaubt: true, grund: null, verweigerung: null };
    durchfuehrung(d);
    const { rerender } = await detail(d.id);
    fireEvent.click(screen.getByRole('button', { name: /Gegenzeichnen …/ }));
    const daten = () => new FormData(screen.getByRole('dialog').querySelector('form')!);
    expect(daten().get('bisher')).toBe(d.fassung);
    // Kontrolle ohne übernommenes Risiko: Hinweis statt Auswahl, Markierung für die Prüfung.
    expect(screen.getByRole('dialog').textContent).toContain('entsteht ohne Risikobezug');
    expect(daten().get('fOhneRisiko')).toBe('1');
    durchfuehrung({ ...d, fassung: '0'.repeat(64) });
    rerender(<>{await resolveServerTree(detailSeite(d.id))}</>);
    expect(daten().get('bisher')).toBe(d.fassung);
  });

  it.each([
    ['VERWORFEN', true],
    ['IN_KLAERUNG', false],
  ])('Gegenzeichnen mit Befund, Feststellung %s: Dialog nötig %s', async (status, dialog) => {
    h.seite.mockResolvedValue(seiteVon(DEMO.anna));
    const d = tcmsFixtures.durchfuehrungGegenzeichnung();
    d.ergebnis = 'MIT_BEFUND';
    d.feststellungen = [
      { maskiert: true, id: 'cmfeststellung', nummer: 'F-2026-009', status, vertraulich: true },
    ];
    d.rechte.gegenzeichnen = { erlaubt: true, grund: null, verweigerung: null };
    durchfuehrung(d);
    await detail(d.id);
    expect(screen.queryByRole('button', { name: /Gegenzeichnen …/ }) !== null).toBe(dialog);
    expect(screen.queryByRole('button', { name: 'Gegenzeichnen' }) !== null).toBe(!dialog);
  });

  it('gesperrte Handlungen zeigen den Grund des Dienstes', async () => {
    const d = tcmsFixtures.durchfuehrungFaellig();
    d.rechte.beginnen = {
      erlaubt: false,
      grund: 'Durchführung durch Leon Mustermann oder Vertretung Thomas Probe',
      verweigerung: 'DURCHFUEHREN',
    };
    durchfuehrung(d);
    await detail(d.id);
    const beginnen = screen.getByRole('button', { name: /Durchführung beginnen/ });
    expect((beginnen as HTMLButtonElement).disabled).toBe(true);
    expect(beginnen.getAttribute('title')).toBe(
      'Durchführung durch Leon Mustermann oder Vertretung Thomas Probe',
    );
  });

  it('abgeschlossen mit Befund: verknüpfte Feststellung, maskiert ohne Titel', async () => {
    h.seite.mockResolvedValue(seiteVon(DEMO.anna));
    const d = tcmsFixtures.durchfuehrungMitBefund();
    const titel = d.feststellungen[0]!.maskiert ? '' : d.feststellungen[0]!.titel;
    d.feststellungen = [
      {
        maskiert: true,
        id: d.feststellungen[0]!.id,
        nummer: 'F-2026-004',
        status: 'GESCHLOSSEN',
        vertraulich: true,
      },
    ];
    durchfuehrung(d);
    const { container } = await detail(d.id);
    expect(
      screen.getByRole('link', {
        name: /Verknüpfte Feststellung F-2026-004 · Vertrauliche Feststellung/,
      }),
    ).toBeTruthy();
    expect(container.textContent).not.toContain(titel);
    expect(screen.getByRole('button', { name: /Nachtrag anlegen/ })).toBeTruthy();
  });

  it('Werte und Toleranz laut Dienst (TCMS s7): Differenz und Lage aus `pruefung.kennzahlen`, keine eigene Rechnung', async () => {
    h.seite.mockResolvedValue(seiteVon(DEMO.anna));
    const d = tcmsFixtures.durchfuehrungMitBefund();
    // Erfasste Werte ergäben 153 €; der Dienst meldet für den gespeicherten Stand 812,40 €.
    const diff = d.pruefung.kennzahlen.find((k) => k.key === 'differenz')!;
    diff.wert = 812.4;
    diff.abweichung = 812.4;
    diff.lage = 'AUSSERHALB';
    const paypal = d.pruefung.kennzahlen.find((k) => k.key === 'clearing_paypal')!;
    paypal.lage = 'ERKLAERT';
    durchfuehrung(d);
    await detail(d.id);
    const werte = screen.getByRole('region', { name: 'Werte & Toleranz' });
    const zeile = within(werte).getByRole('rowheader', { name: 'Differenz' }).closest('tr')!;
    expect(zeile.textContent).toContain('812,40');
    expect(zeile.textContent).not.toContain('153,00');
    expect(zeile.textContent).toContain('außerhalb Toleranz');
    const pp = within(werte)
      .getByRole('rowheader', { name: 'Clearingkonto PayPal' })
      .closest('tr')!;
    expect(pp.textContent).toContain('Differenz erklärt');
    // Toleranzkarte mit dem Wert des Dienstes.
    expect(screen.getByText(/außerhalb der Toleranz und nicht erklärt/)).toBeTruthy();
    expect(screen.getAllByText('812,40 €').length).toBeGreaterThan(0);
  });

  it('klärt offene Nachweis-Verknüpfungen beim Öffnen (TCMS s7), nur am aktuellen Stand', async () => {
    const d = tcmsFixtures.durchfuehrungInDurchfuehrung();
    durchfuehrung(d);
    await detail(d.id);
    expect(h.abgleich).toHaveBeenCalledTimes(1);
    expect(h.abgleich).toHaveBeenCalledWith(
      expect.objectContaining({ mandantId: DEMO.talwind }),
      expect.objectContaining({ id: d.id, nachweise: d.nachweise }),
    );
    // Vor dem Abgleich der Ablage (Kanzlei-Daten), damit diese den geklärten Stand sieht.
    expect(h.abgleich.mock.invocationCallOrder[0]!).toBeLessThan(
      h.tenantLesen.mock.invocationCallOrder[0]!,
    );
    h.abgleich.mockClear();
    document.body.innerHTML = '';
    const alt = tcmsFixtures.durchfuehrungInDurchfuehrung();
    alt.historisch = true;
    alt.stand = '2026-10-01';
    durchfuehrung(alt);
    await detail(alt.id, { stand: '2026-10-01' });
    expect(h.abgleich).not.toHaveBeenCalled();
  });

  it('historischer Stand: nur Lesen, keine Formulare, Stichtag an den Dienst', async () => {
    const d = tcmsFixtures.durchfuehrungInDurchfuehrung();
    d.historisch = true;
    d.stand = '2026-10-01';
    durchfuehrung(d);
    await detail(d.id, { stand: '2026-10-01' });
    expect(h.lesen.mock.calls[0]![2]).toEqual({
      params: { durchfuehrungId: d.id },
      query: { stand: '2026-10-01' },
    });
    expect(screen.getByText(/Historischer Stand – nur Lesen/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Entwurf speichern/ })).toBeNull();
    expect(screen.queryByLabelText('Datei hochladen')).toBeNull();
    // Eingaben schreibgeschützt, auch wenn `rechte.bearbeiten` erlaubt wäre.
    expect(d.rechte.bearbeiten.erlaubt).toBe(true);
    const schritt = screen.getByRole('checkbox', { name: /Stichprobe ziehen/ }) as HTMLInputElement;
    expect(schritt.disabled).toBe(true);
    expect(schritt.getAttribute('form')).toBeNull();
    expect(h.tenantLesen).toHaveBeenCalledOnce();
  });

  it('letzte Durchführungen: im Rückblick entfernte Periode ohne Link, mit Grund', async () => {
    const d = tcmsFixtures.durchfuehrungFaellig();
    const [entfernt, vorhanden] = d.letzte;
    entfernt!.entfernt = true;
    durchfuehrung(d);
    await detail(d.id);
    const karte = screen.getByRole('region', { name: 'Letzte Durchführungen' });
    const zeilen = within(karte).getAllByRole('listitem');
    expect(within(zeilen[0]!).queryByRole('link')).toBeNull();
    expect(zeilen[0]!.textContent).toContain('nach dem Stichtag durch eine Neuplanung entfernt');
    expect(within(zeilen[1]!).getByRole('link').getAttribute('href')).toBe(
      `${BASIS}/durchfuehrungen/${vorhanden!.id}`,
    );
  });

  it.each([
    ['ANGEMESSEN', 'Designbeurteilung: angemessen · StB Dr. Anna Muster · 14.10.2026'],
    ['MANGEL', 'Designbeurteilung: Mangel · StB Dr. Anna Muster · 14.10.2026'],
  ] as const)(
    'Designbeurteilung %s: Person und Tag, getrennt von der Version',
    async (design, text) => {
      const d = tcmsFixtures.durchfuehrungFaellig();
      Object.assign(d.kontrolle, {
        design,
        designVon: DEMO.anna,
        designAm: '2026-10-14T09:00:00.000Z',
      });
      durchfuehrung(d);
      await detail(d.id);
      expect(screen.getByText(text)).toBeTruthy();
    },
  );

  it('überfällig: Abschlag entfällt nur, wenn die Kontrolle dadurch überfällig ist', async () => {
    const d = tcmsFixtures.durchfuehrungFaellig();
    d.anzeige = 'UEBERFAELLIG';
    durchfuehrung(d);
    await detail(d.id);
    expect(screen.getByRole('alert').textContent).toContain(
      'Steht die Kontrolle dadurch auf „überfällig“, entfällt ihr Abschlag im Netto (Betrieb).',
    );
  });

  it('ungültige Durchführungs-ID: 404 ohne Dienstaufruf', async () => {
    await expect(detail('../x')).rejects.toThrow('NEXT_NOT_FOUND');
    expect(h.lesen).not.toHaveBeenCalled();
  });

  it('Zustand statt Daten, wenn der Dienst nicht lesbar ist', async () => {
    h.lesen.mockResolvedValue({ ok: false, zustand: { art: 'KEIN_ZUGRIFF', neuAnmelden: false } });
    await detail('cmvf9pzy3003jfu7d4oo44g6s');
    expect(screen.getByRole('status').textContent).toMatch(/Kein Zugriff/);
    expect(h.tenantLesen).not.toHaveBeenCalled();
  });
});

// kk-tcms-qual (s9-Rest): Titel, Schritte, Befunde, Kommentare und die
// Nachweisliste (Dateinamen) mit Richtungsmarken bleiben isoliert.
describe('Kontrolldurchführung – Richtungsisolation', () => {
  it.each([
    ['in Durchführung', () => tcmsFixtures.durchfuehrungInDurchfuehrung()],
    ['zur Gegenzeichnung', () => tcmsFixtures.durchfuehrungGegenzeichnung()],
    ['mit Befund', () => tcmsFixtures.durchfuehrungMitBefund()],
    ['fällig', () => tcmsFixtures.durchfuehrungFaellig()],
  ])('%s: Texte des Dienstes isoliert', async (_fall, fixture) => {
    const d = markiert(fixture(), ENDPUNKTE.durchfuehrungLesen.antwortSchema);
    h.lesenOptional.mockResolvedValue({
      ok: true,
      daten: markiert(tcmsFixtures.kontextTalwind(), ENDPUNKTE.kontextLesen.antwortSchema),
      requestId: 'r',
    });
    durchfuehrung(d);
    kanzlei.abgleich = new Map(d.nachweise.map((n) => [n.id, 'OK']));
    const { container } = await detail(d.id);
    erwarteIsoliert(container, 2);
  });

  // Angezeigt wird der Name aus der eigenen Ablage (RT3B-K-04); der Dienstwert
  // verliert seine Marken schon in der Zeichenregel. Der markierte Name kommt
  // deshalb über die eigene Ablage (Grenze des Mocks): Link, Herunterladen und
  // Entfernen isolieren ihn, unabhängig von der Bereinigung.
  it('Nachweisliste: Dateinamen isoliert', async () => {
    const d = markiert(
      tcmsFixtures.durchfuehrungInDurchfuehrung(),
      ENDPUNKTE.durchfuehrungLesen.antwortSchema,
    );
    durchfuehrung(d);
    kanzlei.abgleich = new Map([[d.nachweise[0]!.id, 'OK']]);
    kanzlei.dateinamen = new Map([
      [d.nachweise[0]!.id, `${MARKE}Kassenbericht Oktober.pdf${MARKE}`],
    ]);
    await detail(d.id);
    erwarteIsoliert(screen.getByRole('region', { name: 'Nachweise' }), 3);
  });

  it('Liste: Kontrollen und Perioden isoliert', async () => {
    h.lesenOptional.mockResolvedValue({
      ok: true,
      daten: markiert(tcmsFixtures.kontextTalwind(), ENDPUNKTE.kontextLesen.antwortSchema),
      requestId: 'r',
    });
    const { container } = await renderServer(
      TcmsDurchfuehrungenPage({
        params: Promise.resolve({ id: DEMO.talwind }),
        searchParams: Promise.resolve({}),
      }),
    );
    erwarteIsoliert(container, 3);
  });
});
