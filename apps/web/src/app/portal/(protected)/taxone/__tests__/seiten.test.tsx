// Fachkatalog: FIBU-PORTAL-001
// F6 (ADR 0016): Seiten von taxone im Portal am Einstieg. Jede der 32 Seiten
// beginnt mit fibuPortalSeite() (Mandant nur aus der Sitzung) und zeigt ohne
// Dienst (FIBU_DEPLOYMENT=disabled → NICHT_KONFIGURIERT) oder bei Störung den
// festen Hinweis statt zu brechen. Jede liest genau die `portal*`-Sichten, die
// sie braucht, mit Parametern und Query aus der Adresse (ungültige Werte fallen
// weg). Listen kommen seitenweise (TX1-LST-001); die Gesamtprüfung der Startseite
// kommt nach der Seite. Dazu Umleitungen (Entwurf, Angebot, abgerechnete Fahrt), 404 bei
// ungültigen IDs und das Layout (Pfade, Bezeichnung der Betreuung).
// K-N01: Alle Aktionen einer Seite und die Routen tragen den Mandanten, den das
// Portal-Layout anzeigt. Ist die Seite schon für einen anderen gerendert, zeigt
// jede statt ihrer Ansicht den Hinweis zum Neuladen.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { prerenderToNodeStream } from 'react-dom/static';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: { ok: true } as Record<string, unknown>,
  lesen: vi.fn(),
  belegmeldungen: vi.fn(),
  auszugskonto: vi.fn(),
  fragen: vi.fn(),
  props: {} as Record<string, Record<string, unknown>>,
  aktion: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
// Sitzung passend zu SEITE: Für dieses Profil rendert portalPage.
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({
    user: {
      tenantId: '11111111-1111-4111-8111-111111111111',
      contactId: '22222222-2222-4222-8222-222222222222',
      clientId: '33333333-3333-4333-8333-333333333333',
    },
  }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/portal/taxone',
  notFound: () => {
    throw Object.assign(new Error('NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
  },
  redirect: (ziel: string) => {
    throw new Error(`REDIRECT:${ziel}`);
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: unknown }) => (
    <a href={href}>{children as string}</a>
  ),
}));
vi.mock('@/components/fibu/zustand', () => ({
  FibuZustandHinweis: ({ zustand }: { zustand: { art: string } }) => (
    <p data-fibu-zustand={zustand.art}>Hinweis</p>
  ),
}));
vi.mock('@/server/fibu/seite', () => ({
  fibuPortalSeite: async () => h.seite,
  fibuTenantLesen: (_seite: unknown, fn: (tx: unknown) => unknown) => fn({}),
  fibuLesenOptional: h.auszugskonto,
}));
vi.mock('@/server/fibu/taxone/belegstand', () => ({ belegmeldungenTx: h.belegmeldungen }));
vi.mock('@/server/fibu/taxone/sichten', () => ({
  taxoneLesen: (...args: unknown[]) => h.lesen(...args),
  taxoneLesenOptional: (...args: unknown[]) => h.lesen(...args),
}));
vi.mock('@/server/fibu/taxone/fragen', () => ({
  fragenMitTexten: async (_seite: unknown, liste: unknown) => {
    h.fragen(liste);
    return { liste, ohneVerlauf: null };
  },
}));
vi.mock('@taxone/ui', async (original) => {
  // Das Lesen der Adresse bleibt echt; ersetzt sind nur die Ansichten.
  const { readBankPage, readDocumentList, readPile, readTravelPages } =
    await original<typeof import('@taxone/ui')>();
  const ansicht =
    (name: string) =>
    ({ children, ...props }: Record<string, unknown>) => {
      h.props[name] = props;
      return <div data-ansicht={name}>{children as string}</div>;
    };
  const namen = [
    'TaxoneProvider',
    'TaxoneSubNav',
    'HomeView',
    'HealthCard',
    'DailyView',
    'WeekPlanView',
    'MonthlyView',
    'DocumentList',
    'DocumentEditor',
    'DocumentDetail',
    'CustomerList',
    'CustomerFormView',
    'CatalogView',
    'SettingsForm',
    'DesignForm',
    'TravelView',
    'PlacesView',
    'TripFormView',
    'TravelStatementDetail',
    'DriveView',
    'InboundView',
    'InboundDetail',
    'LedgerView',
    'LedgerAccountDetail',
    'QuestionsView',
    'HealthView',
    'HelpView',
    'SetupView',
  ];
  return {
    readBankPage,
    readDocumentList,
    readPile,
    readTravelPages,
    ...Object.fromEntries(namen.map((name) => [name, ansicht(name)])),
  };
});
vi.mock('@taxone/ui/styles/taxone.css', () => ({}));
vi.mock('../_aktionen/belege', (original) => aufgezeichnet(original));
vi.mock('../_aktionen/eingang', (original) => aufgezeichnet(original));
vi.mock('../_aktionen/fahrten', (original) => aufgezeichnet(original));
vi.mock('../_aktionen/fragen', (original) => aufgezeichnet(original));
vi.mock('../_aktionen/stammdaten', (original) => aufgezeichnet(original));

import { notFound } from 'next/navigation';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { ShownClientProvider } from '@/components/shown-client';

/** Aktionen eines Moduls, die nur Name und Argumente festhalten. */
async function aufgezeichnet(original: () => Promise<unknown>) {
  const modul = (await original()) as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(modul).map((name) => [
      name,
      (...argumente: unknown[]) => h.aktion(name, ...argumente),
    ]),
  );
}

const ID = '66666666-6666-4666-8666-666666666666';
const KONTAKT = '22222222-2222-4222-8222-222222222222';
const SEITE = {
  ok: true,
  art: 'PORTAL',
  mandantId: '33333333-3333-4333-8333-333333333333',
  session: { user: { tenantId: '11111111-1111-4111-8111-111111111111' } },
};

type Props = { params?: Record<string, string>; searchParams?: Record<string, string> };
type Seitenmodul = { default: (props: never) => Promise<ReactElement> };

/** Seite → Modul, Adresse und die Sichten, die sie liest. */
const SEITEN: Array<[string, () => Promise<Seitenmodul>, Props, string[]]> = [
  ['/', () => import('../page'), {}, ['portalUebersichtLesen', 'portalEinrichtungsstandLesen']],
  ['heute', () => import('../heute/page'), {}, ['portalTagesfrageLesen']],
  ['heute/plan', () => import('../heute/plan/page'), {}, ['portalWochenplanLesen']],
  ['monatslauf', () => import('../monatslauf/page'), {}, ['portalMonatslaufLesen']],
  ['rechnungen', () => import('../rechnungen/page'), {}, ['portalBelegeLesen']],
  ['rechnungen/neu', () => import('../rechnungen/neu/page'), {}, ['portalEditorLesen']],
  ['angebote', () => import('../angebote/page'), {}, ['portalBelegeLesen']],
  ['angebote/neu', () => import('../angebote/neu/page'), {}, ['portalEditorLesen']],
  [
    'angebote/[id]',
    () => import('../angebote/[id]/page'),
    { params: { id: ID } },
    ['portalBelegLesen'],
  ],
  [
    'angebote/[id]/bearbeiten',
    () => import('../angebote/[id]/bearbeiten/page'),
    { params: { id: ID } },
    ['portalEditorLesen'],
  ],
  [
    'belege/[id]',
    () => import('../belege/[id]/page'),
    { params: { id: ID } },
    ['portalBelegLesen'],
  ],
  [
    'belege/[id]/bearbeiten',
    () => import('../belege/[id]/bearbeiten/page'),
    { params: { id: ID } },
    ['portalEditorLesen'],
  ],
  ['kunden', () => import('../kunden/page'), {}, ['portalKundenLesen']],
  ['kunden/neu', () => import('../kunden/neu/page'), {}, ['portalEinstellungenLesen']],
  [
    'kunden/[id]',
    () => import('../kunden/[id]/page'),
    { params: { id: ID } },
    ['portalKundeLesen'],
  ],
  [
    'leistungen',
    () => import('../leistungen/page'),
    {},
    ['portalLeistungenLesen', 'portalBetriebeLesen', 'portalEinstellungenLesen'],
  ],
  ['einstellungen', () => import('../einstellungen/page'), {}, ['portalEinstellungenLesen']],
  [
    'einstellungen/design',
    () => import('../einstellungen/design/page'),
    {},
    ['portalEinstellungenLesen'],
  ],
  ['fahrten', () => import('../fahrten/page'), {}, ['portalFahrtenLesen']],
  ['fahrten/neu', () => import('../fahrten/neu/page'), {}, ['portalFahrteditorLesen']],
  [
    'fahrten/[id]',
    () => import('../fahrten/[id]/page'),
    { params: { id: ID } },
    ['portalFahrteditorLesen'],
  ],
  ['fahrten/orte', () => import('../fahrten/orte/page'), {}, ['portalFahrtenLesen']],
  ['fahrten/unterwegs', () => import('../fahrten/unterwegs/page'), {}, ['portalUnterwegsLesen']],
  [
    'fahrten/abrechnungen/[id]',
    () => import('../fahrten/abrechnungen/[id]/page'),
    { params: { id: ID } },
    ['portalFahrtabrechnungLesen'],
  ],
  [
    'eingang',
    () => import('../eingang/page'),
    {},
    ['portalEingaengeLesen', 'portalZuordnungenLesen', 'portalKontoauszugLesen'],
  ],
  [
    'eingang/[id]',
    () => import('../eingang/[id]/page'),
    { params: { id: ID } },
    ['portalEingangLesen'],
  ],
  ['konten', () => import('../konten/page'), {}, ['portalKontenLesen']],
  [
    'konten/[id]',
    () => import('../konten/[id]/page'),
    { params: { id: 'ohne-konto' } },
    ['portalKontoLesen'],
  ],
  ['fragen', () => import('../fragen/page'), {}, ['portalFragenLesen']],
  ['pruefung', () => import('../pruefung/page'), {}, ['portalPruefungLesen']],
  ['hilfe', () => import('../hilfe/page'), {}, ['portalEinrichtungsstandLesen']],
  ['einrichtung', () => import('../einrichtung/page'), {}, ['portalEinrichtungsstandLesen']],
];

async function zeige(
  modul: () => Promise<Seitenmodul>,
  props: Props = {},
  angezeigt = SEITE.mandantId,
  kontakt = KONTAKT,
): Promise<string> {
  const { default: Seite } = await modul();
  const element = await Seite({
    params: Promise.resolve(props.params ?? {}),
    searchParams: Promise.resolve(props.searchParams ?? {}),
  } as never);
  return renderToStaticMarkup(
    <ShownClientProvider clientId={angezeigt} contactId={kontakt}>
      {element}
    </ShownClientProvider>,
  );
}

function lese(daten: Record<string, unknown>) {
  h.lesen.mockImplementation(async (_seite: unknown, name: string) => ({
    ok: true,
    daten: daten[name],
    requestId: null,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  h.seite = SEITE;
  h.props = {};
  h.lesen.mockResolvedValue({ ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: null } });
  h.belegmeldungen.mockResolvedValue({ meldungen: [], gesamt: 0 });
  h.auszugskonto.mockResolvedValue({ ok: true, daten: { stand: 'VORHANDEN' }, requestId: null });
});

describe('alle Seiten', () => {
  it('sind vollständig erfasst', () => {
    const verzeichnis = readdirSync(fileURLToPath(new URL('..', import.meta.url)), {
      recursive: true,
      encoding: 'utf8',
    });
    const seiten = verzeichnis
      .map((pfad) => pfad.replaceAll('\\', '/'))
      .filter((pfad) => /(^|\/)page\.tsx$/.test(pfad))
      .map((pfad) => pfad.replace(/\/?page\.tsx$/, '') || '/');
    expect(SEITEN.map(([name]) => name).sort()).toEqual(seiten.sort());
  });

  it.each(SEITEN)('%s: ohne Dienst der feste Hinweis, kein Lesen', async (_n, modul, props) => {
    h.seite = { ok: false, zustand: { art: 'NICHT_KONFIGURIERT' } };
    expect(await zeige(modul, props)).toContain('data-fibu-zustand="NICHT_KONFIGURIERT"');
    expect(h.lesen).not.toHaveBeenCalled();
  });

  it.each(SEITEN)(
    '%s: liest genau ihre Sichten, Störung als Hinweis',
    async (_n, modul, props, sichten) => {
      const html = await zeige(modul, props);
      expect(h.lesen.mock.calls.map((c) => c[1])).toEqual(sichten);
      for (const aufruf of h.lesen.mock.calls) expect(aufruf[0]).toBe(SEITE);
      if (sichten.length > 0) expect(html).toContain('data-fibu-zustand="NICHT_ERREICHBAR"');
    },
  );
});

describe('Parameter aus der Adresse', () => {
  it('gültige Werte gehen als Query an fibu, ungültige fallen weg', async () => {
    await zeige(() => import('../heute/page'), { searchParams: { tag: '2027-01-01' } });
    await zeige(() => import('../heute/page'), { searchParams: { tag: '01.01.2027' } });
    await zeige(() => import('../monatslauf/page'), { searchParams: { monat: '2027-13' } });
    await zeige(() => import('../konten/page'), { searchParams: { jahr: '2027' } });
    await zeige(() => import('../rechnungen/page'));
    await zeige(() => import('../angebote/page'));
    expect(h.lesen.mock.calls.map((c) => c[2])).toEqual([
      { query: { tag: '2027-01-01' } },
      { query: {} },
      { query: {} },
      { query: { jahr: '2027' } },
      { query: { kind: 'invoice' } },
      { query: { kind: 'offer' } },
    ]);
  });

  // f8-1, f8-4: Listen seitenweise über die Adresse. Was der Vertrag nicht annimmt
  // (Jahr 1999, Seite 0, Beleg ohne Kennung), fällt weg statt mit 400 zu scheitern.
  const LISTEN: Array<
    [string, () => Promise<Seitenmodul>, string, Record<string, string>, Record<string, string>]
  > = [
    [
      'Rechnungen: Zustand, Jahr und Seite',
      () => import('../rechnungen/page'),
      'portalBelegeLesen',
      { ansicht: 'ueberfaellig', jahr: '2026', seite: '3' },
      { kind: 'invoice', zustand: 'overdue', jahr: '2026', seite: '3' },
    ],
    [
      'Rechnungen: ungültige Werte',
      () => import('../rechnungen/page'),
      'portalBelegeLesen',
      { ansicht: 'open', jahr: '1999', seite: '0' },
      { kind: 'invoice' },
    ],
    [
      'Angebote: Entwürfe, Seite 2',
      () => import('../angebote/page'),
      'portalBelegeLesen',
      { ansicht: 'entwurf', seite: '2' },
      { kind: 'offer', zustand: 'draft', seite: '2' },
    ],
    [
      'Fahrten: beide Listen',
      () => import('../fahrten/page'),
      'portalFahrtenLesen',
      { seite: '2', abrechnungen: '4' },
      { seite: '2', abrechnungSeite: '4' },
    ],
    [
      'Belege: Größe des Stapels und Beleg oben',
      () => import('../eingang/page'),
      'portalZuordnungenLesen',
      { stapel: '150', beleg: ID },
      { limit: '150', belegId: ID },
    ],
    [
      'Belege: ungültige Werte',
      () => import('../eingang/page'),
      'portalZuordnungenLesen',
      { stapel: '501', beleg: '<script>' },
      {},
    ],
    [
      'Kontofragen: Seite',
      () => import('../eingang/page'),
      'portalKontoauszugLesen',
      { konto: '2' },
      { seite: '2' },
    ],
    [
      'Kontofragen: ungültige Seite',
      () => import('../eingang/page'),
      'portalKontoauszugLesen',
      { konto: '100001' },
      {},
    ],
  ];

  it.each(LISTEN)('%s', async (_fall, modul, sicht, searchParams, query) => {
    await zeige(modul, { searchParams });
    const aufruf = h.lesen.mock.calls.find((c) => c[1] === sicht)!;
    expect(aufruf[2]).toEqual({ query });
  });

  it('IDs: ungültig → 404 ohne Lesen; gültig als Pfadparameter', async () => {
    for (const [modul, id] of [
      [() => import('../belege/[id]/page'), '../x'],
      [() => import('../kunden/[id]/page'), 'kein-uuid'],
      [() => import('../eingang/[id]/page'), '1'],
      [() => import('../konten/[id]/page'), 'fremdes-konto'],
    ] as const) {
      await expect(zeige(modul, { params: { id } })).rejects.toThrow('NOT_FOUND');
    }
    expect(h.lesen).not.toHaveBeenCalled();
    await zeige(() => import('../konten/[id]/page'), { params: { id: `einnahmen-${ID}` } });
    expect(h.lesen.mock.calls[0]![2]).toEqual({
      params: { kontoId: `einnahmen-${ID}` },
      query: {},
    });
  });
});

describe('Umleitungen und Darstellung', () => {
  it('Entwurf → Bearbeiten, Angebot unter /angebote', async () => {
    lese({ portalBelegLesen: { document: { kind: 'invoice', status: 'draft' } } });
    await expect(
      zeige(() => import('../belege/[id]/page'), { params: { id: ID } }),
    ).rejects.toThrow(`REDIRECT:/portal/taxone/belege/${ID}/bearbeiten`);
    lese({ portalBelegLesen: { document: { kind: 'offer', status: 'open' } } });
    await expect(
      zeige(() => import('../belege/[id]/page'), {
        params: { id: ID },
        searchParams: { neu: '1' },
      }),
    ).rejects.toThrow(`REDIRECT:/portal/taxone/angebote/${ID}?neu=1`);
    lese({ portalEditorLesen: { document: { id: ID, kind: 'invoice', status: 'issued' } } });
    await expect(
      zeige(() => import('../belege/[id]/bearbeiten/page'), { params: { id: ID } }),
    ).rejects.toThrow(`REDIRECT:/portal/taxone/belege/${ID}`);
    expect(h.lesen.mock.calls.at(-1)![2]).toEqual({ query: { id: ID } });
  });

  it('abgerechnete Fahrt → ihre Abrechnung', async () => {
    lese({ portalFahrteditorLesen: { trip: { id: ID, statementId: 'abc' } } });
    await expect(
      zeige(() => import('../fahrten/[id]/page'), { params: { id: ID } }),
    ).rejects.toThrow('REDIRECT:/portal/taxone/fahrten/abrechnungen/abc');
  });

  it('Ansichten bekommen die Sichten: Belege und Kunden als Seite, Fragen mit Texten', async () => {
    const belege = { page: 2, pages: 3, total: 120, documents: [{ id: 'a' }] };
    const kunden = { page: 1, pages: 2, total: 60, all: 60, text: '', customers: [{ id: 'k1' }] };
    lese({
      portalBelegeLesen: belege,
      portalKundenLesen: kunden,
      portalFragenLesen: { items: [] },
    });
    expect(await zeige(() => import('../rechnungen/page'))).toContain(
      'data-ansicht="DocumentList"',
    );
    expect(h.props['DocumentList']).toEqual({ kind: 'invoice', page: belege });
    await zeige(() => import('../kunden/page'));
    expect(h.props['CustomerList']).toEqual({
      page: kunden,
      actions: { findCustomers: expect.any(Function) },
    });
    await zeige(() => import('../fragen/page'));
    expect(h.fragen).toHaveBeenCalledWith({ items: [] });
    expect(h.props['QuestionsView']).toMatchObject({ advisor: false });
  });

  it('Eingang: Beleg oben nur mit gültiger ID, ohne Postfach und Bankabruf', async () => {
    lese({ portalEingaengeLesen: {}, portalZuordnungenLesen: {}, portalKontoauszugLesen: {} });
    await zeige(() => import('../eingang/page'), {
      searchParams: { beleg: ID, ansicht: 'abgegeben' },
    });
    expect(h.props['InboundView']).toMatchObject({
      initialId: ID,
      mailbox: null,
      bankConnections: [],
      showHandedOver: true,
    });
    await zeige(() => import('../eingang/page'), { searchParams: { beleg: '<script>' } });
    expect(h.props['InboundView']).toMatchObject({ initialId: null });
  });
});

// f8-5, TX1-LST-001: Die Gesamtprüfung rechnet den ganzen Bestand nach. Sie hält die
// Startseite nicht auf und nimmt sie nicht mit, wenn sie scheitert.
describe('Startseite: Gesamtprüfung nach der Seite', () => {
  type Antwort = { ok: boolean; daten?: unknown; zustand?: unknown; requestId?: null };
  let pruefung: { promise: Promise<Antwort>; resolve: (antwort: Antwort) => void };

  beforeEach(() => {
    let resolve!: (antwort: Antwort) => void;
    pruefung = { promise: new Promise((fertig) => (resolve = fertig)), resolve };
    h.lesen.mockImplementation((_seite: unknown, name: string) =>
      name === 'portalPruefungLesen'
        ? pruefung.promise
        : Promise.resolve({ ok: true, daten: { sicht: name }, requestId: null }),
    );
  });

  /** Die Seite, nachdem alles da ist. */
  async function fertig(): Promise<string> {
    const { default: Seite } = await import('../page');
    const { prelude } = await prerenderToNodeStream(
      <ShownClientProvider clientId={SEITE.mandantId} contactId={KONTAKT}>
        {await (Seite as () => Promise<ReactElement>)()}
        {h.props['HomeView']?.['health'] as ReactNode}
      </ShownClientProvider>,
    );
    let html = '';
    for await (const teil of prelude) html += String(teil);
    return html;
  }

  it('die Seite ist da, solange die Prüfung läuft', async () => {
    const html = await zeige(() => import('../page'));
    expect(html).toContain('data-ansicht="HomeView"');
    expect(h.props['HomeView']).toMatchObject({
      overview: { sicht: 'portalUebersichtLesen' },
      setup: { sicht: 'portalEinrichtungsstandLesen' },
    });
    renderToStaticMarkup(h.props['HomeView']!['health'] as ReactElement);
    expect(h.props['HealthCard']).toEqual({ state: 'pending' });
  });

  it('danach zeigt die Karte das Ergebnis', async () => {
    await zeige(() => import('../page'));
    pruefung.resolve({ ok: true, daten: { status: 'ok' }, requestId: null });
    await fertig();
    expect(h.props['HealthCard']).toEqual({ health: { status: 'ok' } });
  });

  it.each<[string, Antwort]>([
    ['gestört', { ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: null } }],
    ['nicht gefunden', { ok: true, daten: null, requestId: null }],
  ])('%s: nur die Karte sagt es, nie „alles in Ordnung“', async (_fall, antwort) => {
    await zeige(() => import('../page'));
    pruefung.resolve(antwort);
    expect(await fertig()).not.toContain('data-fibu-zustand');
    expect(h.props['HealthCard']).toEqual({ state: 'failed' });
  });
});

// Nach einem Profilwechsel im anderen Tab rendert die nächste Navigation die
// Seite schon für den neuen Mandanten (SEITE); darüber steht noch dieser.
const FRUEHERER = '44444444-4444-4444-8444-444444444444';

describe('K-N01: angezeigter Mandant', () => {
  /** Ansichten ohne Aktionen. */
  const NUR_LESEND = ['rechnungen', 'angebote', 'fahrten/abrechnungen/[id]', 'pruefung'];
  const beleg = (kind: string, status: string) => ({ document: { id: ID, kind, status } });
  /** Kleinste Sichten, mit denen die Seite ihre Ansicht zeigt (sonst leer). */
  const SICHTEN: Record<string, Record<string, unknown>> = {
    'angebote/[id]': { portalBelegLesen: beleg('offer', 'open') },
    'angebote/[id]/bearbeiten': { portalEditorLesen: beleg('offer', 'draft') },
    'belege/[id]': { portalBelegLesen: beleg('invoice', 'issued') },
    'belege/[id]/bearbeiten': { portalEditorLesen: beleg('invoice', 'draft') },
    'fahrten/[id]': { portalFahrteditorLesen: { trip: { id: ID, statementId: null } } },
    'eingang/[id]': { portalEingangLesen: { invoice: { status: 'open' } } },
    konten: { portalKontenLesen: { period: { start: '2027-01-01' } } },
  };

  function funktionen(wert: unknown): Array<(...argumente: unknown[]) => unknown> {
    if (typeof wert === 'function') return [wert as () => unknown];
    if (wert === null || typeof wert !== 'object' || Array.isArray(wert)) return [];
    if (isValidElement(wert)) return [];
    return Object.values(wert).flatMap(funktionen);
  }

  function leseSichten(name: string) {
    h.lesen.mockImplementation(async (_seite: unknown, sicht: string) => ({
      ok: true,
      daten: SICHTEN[name]?.[sicht] ?? {},
      requestId: null,
    }));
  }

  it.each(SEITEN)('%s: jede Aktion nennt ihn vor den Eingaben', async (name, modul, props) => {
    leseSichten(name);
    expect(await zeige(modul, props)).toContain('data-ansicht=');
    const aktionen = funktionen(h.props);
    expect(aktionen.length > 0).toBe(!NUR_LESEND.includes(name));
    for (const aktion of aktionen) aktion('eingabe', 2);
    expect(h.aktion).toHaveBeenCalledTimes(aktionen.length);
    for (const [aktion, ...argumente] of h.aktion.mock.calls) {
      expect(argumente, String(aktion)).toEqual([SEITE.mandantId, 'eingabe', 2]);
    }
  });

  it.each(SEITEN)(
    '%s: für einen anderen gerendert, nur der Hinweis',
    async (name, modul, props) => {
      leseSichten(name);
      const html = await zeige(modul, props, FRUEHERER);
      expect(html).toContain('Mandantenprofil gewechselt');
      expect(html).not.toContain('data-ansicht=');
      expect(h.props).toEqual({});
    },
  );

  it('für eine andere Person desselben Mandanten gerendert, nur der Hinweis', async () => {
    leseSichten('/');
    const html = await zeige(() => import('../page'), {}, SEITE.mandantId, 'kontakt-anderer');
    expect(html).toContain('Mandantenprofil gewechselt');
    expect(h.props).toEqual({});
  });

  // Den Beleg des früheren Mandanten gibt es für den neuen nicht (404 aus fibu).
  it('meldet einen Vorgang des früheren Mandanten nicht als „nicht gefunden“', async () => {
    h.lesen.mockImplementation(async () => notFound());
    const html = await zeige(
      () => import('../belege/[id]/page'),
      { params: { id: ID } },
      FRUEHERER,
    );
    expect(html).toContain('Mandantenprofil gewechselt');
  });
});

describe('Layout', () => {
  async function zeigeLayout(
    clientId = SEITE.mandantId,
    children: ReactNode = 'Inhalt',
  ): Promise<string> {
    const { default: Layout } = await import('../layout');
    return renderToStaticMarkup(
      <ShownClientProvider clientId={clientId} contactId={KONTAKT}>
        {await Layout({ children })}
      </ShownClientProvider>,
    );
  }
  /** Seite wie bei Next: Sie rendert neben dem Layout und steht in ihm. */
  async function imLayout(modul: () => Promise<{ default: unknown }>, id = ID) {
    const { default: Page } = (await modul()) as {
      default: (props: unknown) => Promise<ReactElement>;
    };
    const seite = await Page({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve({}),
    });
    return zeigeLayout(SEITE.mandantId, seite);
  }
  const KENNUNG = [
    ['belege/[id]', () => import('../belege/[id]/page')],
    ['kunden/[id]', () => import('../kunden/[id]/page')],
    ['eingang/[id]', () => import('../eingang/[id]/page')],
  ] as const;
  const GESTOERT: Array<[string, () => void]> = [
    ['NICHT_KONFIGURIERT', () => (h.seite = { ok: false, zustand: { art: 'NICHT_KONFIGURIERT' } })],
    [
      'KEIN_ZUGRIFF',
      () =>
        h.lesen.mockResolvedValue({
          ok: false,
          zustand: { art: 'KEIN_ZUGRIFF', neuAnmelden: false },
        }),
    ],
    [
      'NICHT_ERREICHBAR',
      () =>
        h.lesen.mockResolvedValue({
          ok: false,
          zustand: { art: 'NICHT_ERREICHBAR', requestId: null },
        }),
    ],
  ];

  it.each(GESTOERT)('%s: genau ein Hinweis statt der Ansichten', async (art, stelle) => {
    stelle();
    for (const modul of [KENNUNG[0][1], () => import('../kunden/neu/page')]) {
      const html = await imLayout(modul);
      expect(html.match(/data-fibu-zustand/g)).toHaveLength(1);
      expect(html).toContain(`data-fibu-zustand="${art}"`);
      // Nur der Rahmen (Provider), keine Ansicht.
      expect(html).not.toMatch(/data-ansicht="(?!TaxoneProvider")/);
    }
    expect(h.props).not.toHaveProperty('TaxoneSubNav');
  });

  it.each(GESTOERT)(
    '%s: ungültige Kennung ergibt trotzdem 404 (FIBU-DIENST-001)',
    async (_a, stelle) => {
      stelle();
      for (const [route, modul] of KENNUNG) {
        const fehler = await imLayout(modul, 'kaputt').then(
          () => null,
          (e: unknown) => e as { digest?: string },
        );
        expect(fehler?.digest, route).toBe('NEXT_HTTP_ERROR_FALLBACK;404');
      }
    },
  );

  it('Pfade des Portals mit dem angezeigten Mandanten und Bezeichnung der Betreuung aus fibu', async () => {
    lese({
      portalEinstellungenLesen: {
        advisorLabel: 'Ihre Betreuung',
        onboarding: { dismissedHints: ['start'] },
      },
    });
    const angezeigt = SEITE.mandantId;
    // K-N01: Portal-Layout noch vom früheren Mandanten, dieses schon vom neuen.
    const gewechselt = await zeigeLayout(FRUEHERER);
    expect(gewechselt).toContain('Mandantenprofil gewechselt');
    expect(gewechselt).not.toContain('Inhalt');
    expect(h.props).toEqual({});

    expect(await zeigeLayout()).toContain('Inhalt');
    expect(h.lesen.mock.calls[0]![1]).toBe('portalEinstellungenLesen');
    expect(h.props['TaxoneProvider']).toMatchObject({
      basePath: '/portal/taxone',
      apiBasePath: `/api/portal/taxone/${angezeigt}`,
      advisorLabel: 'Ihre Betreuung',
      assistant: false,
      hints: { dismissed: ['start'] },
    });
    expect(h.props['TaxoneSubNav']).toEqual({ hide: ['advisor'] });
    const { hints } = h.props['TaxoneProvider'] as { hints: { dismiss(id: string): unknown } };
    hints.dismiss('start');
    expect(h.aktion).toHaveBeenCalledWith('dismissHint', angezeigt, 'start');
  });
});

// FP-A7-16: Übernimmt fibu eine hochgeladene Datei nicht, steht das über den Seiten mit
// Upload, nur für den Mandanten der Sitzung und nur bei freigeschaltetem taxone.
describe('Hinweise zu hochgeladenen Dateien', () => {
  const MIT_UPLOAD = [
    ['Start', () => import('../page')],
    ['Belege', () => import('../eingang/page')],
  ] as const;
  const meldung = (id: string) => ({
    id,
    titel: `auszug-${id}.csv`,
    hochgeladenAm: new Date('2026-12-31T23:30:00.000Z'),
    text: 'Ihre Kanzlei muss erst das Bankkonto einrichten.',
  });

  it.each(MIT_UPLOAD)('%s: Datei, Berliner Tag und was zu tun ist', async (_n, modul) => {
    lese({});
    h.belegmeldungen.mockResolvedValue({ meldungen: [meldung('1'), meldung('2')], gesamt: 12 });
    const html = await zeige(modul);
    expect(h.belegmeldungen).toHaveBeenCalledWith(expect.anything(), {
      tenantId: SEITE.session.user.tenantId,
      mandantId: SEITE.mandantId,
    });
    // Gezählt ist je Mandant, auch was eine andere Kontaktperson hochgeladen hat.
    expect(html).toContain('Zu 12 hochgeladenen Dateien');
    expect(html).toContain('auszug-1.csv');
    expect(html).toContain('01.01.2027');
    expect(html).toContain('Ihre Kanzlei muss erst das Bankkonto einrichten.');
    expect(html).toContain('Angezeigt sind die neuesten 2.');
    expect(html).toContain('data-ansicht');
  });

  // Der Browser fokussiert beim Laden das erste Element mit autofocus. Ohne eines hier
  // rollte die Seite zur Frage des obersten Belegs, und der Hinweis war nicht zu sehen.
  it.each(MIT_UPLOAD)('%s: der Hinweis bekommt beim Laden den Fokus', async (_n, modul) => {
    lese({});
    h.belegmeldungen.mockResolvedValue({ meldungen: [meldung('1')], gesamt: 1 });
    const html = await zeige(modul);
    const fokus = html.search(/<div[^>]*tabindex="-1"[^>]*autofocus/i);
    expect(fokus).toBeGreaterThanOrEqual(0);
    expect(fokus).toBeLessThan(html.indexOf('Zu einer hochgeladenen Datei'));
    expect(fokus).toBeLessThan(html.indexOf('data-ansicht'));
  });

  it.each(MIT_UPLOAD)(
    '%s: Fehlt das Bankkonto, steht das vor dem Hochladen; ein nicht lesbarer Stand stört nicht',
    async (_n, modul) => {
      lese({});
      const stand = (daten: unknown) =>
        h.auszugskonto.mockResolvedValue({ ok: true, daten, requestId: null });
      stand({ stand: 'FEHLT', konto: null });
      expect(await zeige(modul)).toContain('Ihre Kanzlei muss erst das Bankkonto einrichten.');
      expect(h.auszugskonto).toHaveBeenCalledWith(SEITE, ENDPUNKTE.portalAuszugskontoLesen);
      stand({ stand: 'MEHRDEUTIG', konto: null });
      expect(await zeige(modul)).toContain('in welches Bankkonto Ihre Kontoauszüge kommen');
      h.auszugskonto.mockResolvedValue({ ok: false, zustand: { art: 'NICHT_ERREICHBAR' } });
      const html = await zeige(modul);
      expect(html).not.toContain('Bankkonto');
      expect(html).toContain('data-ansicht');
    },
  );

  it.each(MIT_UPLOAD)(
    '%s: ohne Meldungen kein Hinweis, bei Störung nur deren Text',
    async (_n, modul) => {
      lese({});
      expect(await zeige(modul)).not.toContain('taxone-belegmeldungen');
      h.belegmeldungen.mockResolvedValue({ meldungen: [meldung('1')], gesamt: 1 });
      h.lesen.mockResolvedValue({ ok: false, zustand: { art: 'KEIN_ZUGRIFF' } });
      const html = await zeige(modul);
      expect(html).toContain('data-fibu-zustand="KEIN_ZUGRIFF"');
      expect(html).not.toContain('auszug-1.csv');
    },
  );
});
