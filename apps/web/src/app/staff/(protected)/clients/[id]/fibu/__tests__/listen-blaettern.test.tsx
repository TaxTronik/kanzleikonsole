// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001
// Fachkatalog: FIBU-NACHWEIS-001
//
// Lange Listen (FP-A9-09): fibu liefert Stapel, Belege, Kontoblatt, Prüfungen und
// Exporte seitenweise und nennt `total`, `pageSize` und `truncated`. Geprüft wird am
// Einstieg jeder Seite: Die Seite der Adresse geht an fibu, die Liste sagt oben, dass
// sie gekürzt ist, das Blättern behält die übrige Adresse, und eine Seite hinter dem
// Ende zeigt die letzte statt „Keine Einträge“.
import { cleanup, render, screen, within } from '@testing-library/react';
import { berlinerKalendertag } from '@taxtronik/fibu-contract/anzeige';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  lesen: vi.fn(),
  count: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.ComponentProps<'a'>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('@/components/fibu/zustand', () => ({
  TonBadge: ({ zustand }: { zustand: { text: string } }) => <span>{zustand.text}</span>,
  FibuZustandHinweis: ({ zustand }: { zustand: { art: string } }) => (
    <p data-fibu-zustand={zustand.art}>Zustand</p>
  ),
}));
vi.mock('@/server/fibu/zustand', () => ({ auftragFehlerText: (code: string) => code }));
vi.mock('@/server/auth/rbac', () => ({ hasStaffPermission: () => false }));
vi.mock('@/server/fibu/prueferkonto', () => ({
  PRUEFERKONTO_RECHT: 'FIBU_AUDITOR_MANAGE',
  prueferkontenLesenTx: vi.fn(),
}));
vi.mock('@/server/fibu/seite', () => ({
  fibuMandantSeite: async (id: string) => ({
    ok: true,
    art: 'MANDANT',
    akteur: { rechte: ['buchen'], ltg: false },
    mandantId: id,
    mandant: { id, name: 'Beispiel GmbH', datevNo: null },
    session: { user: { tenantId: 'tenant-a', staffId: 'staff-a' } },
    basis: `/staff/clients/${id}/fibu`,
  }),
  fibuLesen: h.lesen,
  fibuLesenOptional: h.lesen,
  fibuTenantLesen: (_seite: unknown, lesenTx: (tx: unknown) => Promise<unknown>) =>
    lesenTx({ fibuDocumentReference: { count: h.count, findMany: h.findMany } }),
}));
vi.mock('../_aktionen/buchen', () => ({
  stapelAnlegenAction: vi.fn(),
  stapelBefuellenAction: vi.fn(),
}));
vi.mock('../_aktionen/auswertungen', () => ({
  exportAnfordernAction: vi.fn(),
  euerAnfordernAction: vi.fn(),
  pruefungAnfordernAction: vi.fn(),
  umsatzsteuerAnfordernAction: vi.fn(),
}));
vi.mock('../_aktionen/einrichtung', () => ({
  wirtschaftsjahrAnlegenAction: vi.fn(),
  wirtschaftsjahrSperrenAction: vi.fn(),
}));
vi.mock('../_aktionen/prueferzugang', () => ({
  prueferfreigabeErteilenAction: vi.fn(),
  prueferfreigabeWiderrufenAction: vi.fn(),
}));

import FibuDocumentsPage from '../belege/page';
import FibuBatchesPage from '../buchungen/page';
import FibuYearEndPage from '../jahresabschluss/page';
import FibuAccountsPage from '../konten/page';
import FibuAuditPage from '../pruefung/page';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const BASIS = `/staff/clients/${MANDANT}/fibu`;
const BETRIEB = '22222222-2222-4222-8222-222222222222';
const JAHR = '88888888-8888-4888-8888-888888882026';
const uuid = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;

const UEBERSICHT = {
  ledger: { legalForm: null, createdAt: '2026-01-02T09:00:00.000Z' },
  units: [{ id: BETRIEB, name: 'Beispiel GmbH', active: true }],
  fiscalYears: [
    {
      id: JAHR,
      businessUnitId: BETRIEB,
      year: 2026,
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
      bookingPeriodMode: 'MONTHLY',
      lockedAt: null,
      lockReason: null,
    },
  ],
  chartId: 'TT-SKR03',
};

type Eingabe = { params?: Record<string, string>; query?: { seite?: string } };
type Liste = (seite: number) => unknown;

/** fibu mit einer Liste von `total` Einträgen; jenseits der letzten Seite ist sie leer. */
function dienst(name: string, liste: Liste, mehr: Record<string, unknown> = {}) {
  h.lesen.mockImplementation(async (_seite, endpunkt: { name: string }, eingabe?: Eingabe) => ({
    ok: true,
    requestId: null,
    daten:
      endpunkt.name === name
        ? liste(Number(eingabe?.query?.seite ?? '1'))
        : endpunkt.name === 'uebersichtLesen'
          ? UEBERSICHT
          : mehr[endpunkt.name],
  }));
}

function umfang(page: number, pageSize: number, total: number) {
  const anzahl = Math.max(0, Math.min(pageSize, total - (page - 1) * pageSize));
  return { page, pageSize, total, truncated: anzahl < total };
}

const abfragen = (name: string) =>
  h.lesen.mock.calls
    .filter(([, endpunkt]) => (endpunkt as { name: string }).name === name)
    .map(([, , eingabe]) => (eingabe as Eingabe | undefined)?.query);

type Seite = (props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string>>;
}) => Promise<React.ReactElement>;

async function zeige(seite: unknown, adresse: Record<string, string> = {}) {
  render(
    await (seite as Seite)({
      params: Promise.resolve({ id: MANDANT }),
      searchParams: Promise.resolve(adresse),
    }),
  );
}

const blaettern = () => screen.getByRole('navigation', { name: 'Seitennavigation' });

beforeEach(() => {
  h.lesen.mockReset();
  h.count.mockReset().mockResolvedValue(0);
  h.findMany.mockReset().mockResolvedValue([]);
});
afterEach(() => cleanup());

describe('Stapelliste', () => {
  /** Ohne die Abfrage der festgeschriebenen Zeiträume für die Anlage (freie-umsaetze.test.tsx). */
  const listenabfragen = () =>
    abfragen('stapelListeLesen').filter(
      (query) => (query as { status?: string } | undefined)?.status !== 'POSTED',
    );
  const liste: Liste = (seite) => ({
    batches:
      seite <= 3
        ? [
            {
              id: uuid(seite),
              label: `Stapel der Seite ${seite}`,
              status: 'DRAFT',
              version: 1,
              businessUnitName: 'Beispiel GmbH',
              fiscalYear: 2026,
              periodFrom: '2026-01-01',
              periodTo: '2026-01-31',
              requiresReview: false,
              entryCount: 1,
              workItems: 0,
              openWorkItems: 0,
              createdBy: null,
              submittedBy: null,
              postedBy: null,
              createdAt: '2026-02-01T09:00:00.000Z',
              postedAt: null,
            },
          ]
        : [],
    ...umfang(seite, 200, 450),
  });

  it('liest die Seite der Adresse, nennt den Umfang und behält den Statusfilter', async () => {
    dienst('stapelListeLesen', liste);
    await zeige(FibuBatchesPage, { status: 'DRAFT', seite: '2' });
    expect(listenabfragen()).toEqual([{ status: 'DRAFT', seite: '2' }]);
    expect(screen.getByText('Stapel der Seite 2')).toBeTruthy();
    expect(screen.getByText(/201 bis 400 von 450 Buchungsstapeln/)).toBeTruthy();
    const nav = blaettern();
    expect(within(nav).getByRole('link', { name: 'Zurück' }).getAttribute('href')).toBe(
      `${BASIS}/buchungen?status=DRAFT`,
    );
    expect(within(nav).getByRole('link', { name: 'Weiter' }).getAttribute('href')).toBe(
      `${BASIS}/buchungen?status=DRAFT&seite=3`,
    );
  });

  it('zeigt hinter dem Ende die letzte Seite statt einer leeren Liste', async () => {
    dienst('stapelListeLesen', liste);
    await zeige(FibuBatchesPage, { seite: '9' });
    expect(listenabfragen()).toEqual([{ seite: '9' }, { seite: '3' }]);
    expect(screen.getByText('Stapel der Seite 3')).toBeTruthy();
    expect(within(blaettern()).getByText('Seite 3 von 3')).toBeTruthy();
  });

  it('zeigt bei einer vollständigen Liste weder Hinweis noch Blättern', async () => {
    dienst('stapelListeLesen', (seite) => ({
      ...(liste(seite) as object),
      ...umfang(seite, 200, 1),
    }));
    await zeige(FibuBatchesPage);
    expect(listenabfragen()).toEqual([{}]);
    expect(screen.queryByRole('navigation', { name: 'Seitennavigation' })).toBeNull();
    expect(screen.queryByText(/bis .* von .* Buchungsstapeln/)).toBeNull();
  });

  it.each(['0', '-1', 'x', '1.5'])('nimmt „%s“ als Seite 1', async (seite) => {
    dienst('stapelListeLesen', liste);
    await zeige(FibuBatchesPage, { seite });
    expect(listenabfragen()).toEqual([{}]);
  });

  it('fragt bei einer Zahl über der Grenze des Vertrags nach der letzten Seite', async () => {
    dienst('stapelListeLesen', liste);
    await zeige(FibuBatchesPage, { seite: '999999999' });
    expect(listenabfragen()).toEqual([{ seite: '100000' }, { seite: '3' }]);
  });
});

describe('Belege', () => {
  const DOK = uuid(501);
  const liste: Liste = (seite) => ({
    documents:
      seite <= 2
        ? [
            {
              beleg: { dokumentId: DOK, versionId: DOK, sha256: 'a'.repeat(64) },
              // So nennt fibu ein Dokument mit der Endung .pdf.
              documentType: 'PDF_OR_ZUGFERD',
              logicalReference: null,
              receivedAt: '2026-03-01T08:00:00.000Z',
              allocations: 0,
              postedAllocations: 0,
              matches: [],
            },
          ]
        : [],
    ...umfang(seite, 500, 501),
  });

  it('blättert und grenzt nach Eingangstag ein', async () => {
    dienst('belegeLesen', liste);
    h.findMany.mockResolvedValue([
      {
        documentId: DOK,
        documentVersionId: DOK,
        document: { id: DOK, title: 'Rechnung', deletedAt: null },
      },
    ]);
    await zeige(FibuDocumentsPage, { von: '2026-01-01', bis: '2026-06-30', seite: '2' });
    expect(abfragen('belegeLesen')).toEqual([{ von: '2026-01-01', bis: '2026-06-30', seite: '2' }]);
    expect(screen.getByRole('link', { name: 'Rechnung' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'PDF' })).toBeTruthy();
    expect(screen.getByText(/501 bis 501 von 501 Belegen/)).toBeTruthy();
    expect(within(blaettern()).getByRole('link', { name: 'Zurück' }).getAttribute('href')).toBe(
      `${BASIS}/belege?von=2026-01-01&bis=2026-06-30`,
    );
    expect((screen.getByLabelText('Eingang von') as HTMLInputElement).value).toBe('2026-01-01');
    expect((screen.getByLabelText('bis') as HTMLInputElement).value).toBe('2026-06-30');
  });

  it('lässt einen Tag, den es nicht gibt, weg und ist ohne Angaben nicht vorbelegt', async () => {
    dienst('belegeLesen', (seite) => ({ ...umfang(seite, 500, 0), documents: [] }));
    await zeige(FibuDocumentsPage, { von: '2026-02-31' });
    expect(abfragen('belegeLesen')).toEqual([{}]);
    expect((screen.getByLabelText('Eingang von') as HTMLInputElement).value).toBe('');
    expect(screen.getByText(/Noch keine Belege erfasst\. Belege, die in taxone/)).toBeTruthy();
  });

  it('nennt bei einem Filter ohne Treffer den Weg zurück', async () => {
    dienst('belegeLesen', (seite) => ({ ...umfang(seite, 500, 0), documents: [] }));
    await zeige(FibuDocumentsPage, { von: '2026-05-01' });
    expect(screen.getByText(/Keine Belege zu dieser Auswahl/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Alle Belege anzeigen' }).getAttribute('href')).toBe(
      `${BASIS}/belege`,
    );
  });

  it('sucht nach dem Titel in der Konsole, weil fibu ihn nicht kennt', async () => {
    dienst('belegeLesen', liste);
    h.count.mockResolvedValue(501);
    h.findMany.mockResolvedValue([
      {
        // 23:30 UTC am 30. Juni ist in Berlin schon der 1. Juli.
        fibuAngenommenAm: new Date('2026-06-30T23:30:00.000Z'),
        document: { id: DOK, title: 'Tankquittung Beispiel' },
      },
    ]);
    await zeige(FibuDocumentsPage, { suche: ' Tank ', bis: '2026-07-01' });
    expect(abfragen('belegeLesen')).toEqual([]);
    expect(h.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        clientId: MANDANT,
        releasedAt: null,
        // Auch Ausgangsrechnungen, die fibu ausgestellt und die Konsole abgeholt hat.
        OR: [{ fibuSubject: 'BELEG' }, { fibuSubject: 'ABHOLUNG', fibuBezugArt: 'BELEG' }],
        document: { deletedAt: null, title: { contains: 'Tank', mode: 'insensitive' } },
      },
      skip: 0,
      take: 500,
    });
    expect(screen.getByRole('link', { name: 'Tankquittung Beispiel' }).getAttribute('href')).toBe(
      `/staff/documents/${DOK}`,
    );
    // Der Eingang in fibu kann davor liegen: Der Link grenzt nur nach oben ein.
    expect(screen.getByRole('link', { name: 'Zuordnung ansehen' }).getAttribute('href')).toBe(
      `${BASIS}/belege?bis=2026-07-01`,
    );
    expect(screen.getByRole('columnheader', { name: 'Übernommen' })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: 'Eingang' })).toBeNull();
    expect(screen.getByText(/gilt statt des Eingangs der Tag der Übernahme/)).toBeTruthy();
    expect(screen.getByText(/1 bis 500 von 501 Belegen/)).toBeTruthy();
    expect(within(blaettern()).getByRole('link', { name: 'Weiter' }).getAttribute('href')).toBe(
      `${BASIS}/belege?suche=Tank&bis=2026-07-01&seite=2`,
    );
  });

  // Ausgestellt am 14.12.2026 um 23:58 Uhr in Berlin, Übernahme vermerkt am 15.12. um 00:03 Uhr.
  it('führt bei Übernahme nach Mitternacht in eine Liste, die den Beleg enthält', async () => {
    const eingang = '2026-12-14T22:58:00.000Z';
    dienst('belegeLesen', liste);
    h.count.mockResolvedValue(1);
    h.findMany.mockResolvedValue([
      {
        fibuAngenommenAm: new Date('2026-12-14T23:03:00.000Z'),
        document: { id: DOK, title: 'Rechnung RE-2026-0001' },
      },
    ]);
    await zeige(FibuDocumentsPage, { suche: 'RE-2026' });
    expect(screen.getByRole('cell', { name: '15.12.2026' })).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Zuordnung ansehen' }).getAttribute('href')!;
    const adresse = Object.fromEntries(new URL(link, 'https://konsole.test').searchParams);
    const eingangstag = berlinerKalendertag(new Date(eingang));
    expect(eingangstag).toBe('2026-12-14');
    expect((adresse['von'] ?? '') <= eingangstag && adresse['bis']! >= eingangstag).toBe(true);
    cleanup();

    // Ohne Suchtext ist es der Eingang in fibu; dort steht der Hinweis nicht.
    h.findMany.mockResolvedValue([]);
    await zeige(FibuDocumentsPage, adresse);
    expect(abfragen('belegeLesen')).toEqual([{ bis: '2026-12-15' }]);
    expect(screen.getByRole('columnheader', { name: 'Eingang' })).toBeTruthy();
    expect(screen.queryByText(/Tag der Übernahme/)).toBeNull();
  });
});

describe('Kontoblatt', () => {
  const blatt: Liste = (seite) => ({
    accountCode: '1200',
    accountName: 'Bank',
    fiscalYear: { year: 2026, startsOn: '2026-01-01', endsOn: '2026-12-31' },
    lines: [
      {
        entryId: uuid(seite),
        batchId: uuid(900),
        journalNumber: seite,
        postingDate: '2026-02-01',
        reference: `RE-${seite}`,
        description: 'Zahlung',
        debit: '10.00',
        credit: '0.00',
        balance: '510.00',
        taxCode: null,
        reversal: false,
      },
    ],
    ...umfang(seite, 1000, 2500),
    openingBalance: seite === 1 ? '0.00' : '500.00',
    totalDebit: '2500.00',
    totalCredit: '100.00',
    balance: '2400.00',
  });

  it('liest seitenweise, zeigt den Übertrag und behält Konto, Jahr und Suche', async () => {
    dienst('kontoblattLesen', blatt, { kontenLesen: { fiscalYear: null, accounts: [] } });
    await zeige(FibuAccountsPage, { account: '1200', fy: JAHR, q: '12', used: '1', seite: '2' });
    expect(abfragen('kontoblattLesen')).toEqual([{ wirtschaftsjahrId: JAHR, seite: '2' }]);
    expect(screen.getByText(/1\.001 bis 2\.000 von 2\.500 Buchungszeilen/)).toBeTruthy();
    const uebertrag = screen.getByRole('row', { name: /Übertrag/ });
    expect(uebertrag.textContent).toMatch(/500,00/);
    // Die Summen gelten für das ganze Wirtschaftsjahr, nicht für die Seite.
    expect(screen.getByRole('row', { name: /Summe des Wirtschaftsjahres/ })).toBeTruthy();
    expect(within(blaettern()).getByRole('link', { name: 'Weiter' }).getAttribute('href')).toBe(
      `${BASIS}/konten?account=1200&fy=${JAHR}&q=12&used=1&seite=3`,
    );
  });

  it('liest auch die erste Seite seitenweise und zeigt dort keinen Übertrag', async () => {
    dienst('kontoblattLesen', blatt, { kontenLesen: { fiscalYear: null, accounts: [] } });
    await zeige(FibuAccountsPage, { account: '1200' });
    expect(abfragen('kontoblattLesen')).toEqual([{ wirtschaftsjahrId: JAHR, seite: '1' }]);
    expect(screen.queryByText(/Übertrag/)).toBeNull();
  });
});

describe('Kontenliste (FP-A2-14, FP-A9-09)', () => {
  const HOF = uuid(700);
  const jahr = (
    id: string,
    businessUnitId: string,
    year: number,
    startsOn: string,
    endsOn: string,
  ) => ({
    ...UEBERSICHT.fiscalYears[0]!,
    id,
    businessUnitId,
    year,
    startsOn,
    endsOn,
  });
  // Der Hof wirtschaftet von Juli bis Juni; fibu liefert die Jahre absteigend.
  const JAHRE = [
    jahr(uuid(701), BETRIEB, 2027, '2027-01-01', '2027-12-31'),
    jahr(uuid(702), HOF, 2026, '2026-07-01', '2027-06-30'),
    jahr(JAHR, BETRIEB, 2026, '2026-01-01', '2026-12-31'),
  ];
  const ZWEI = {
    ...UEBERSICHT,
    units: [
      { id: BETRIEB, name: 'Beispiel GmbH', active: true },
      { id: HOF, name: 'Hof', active: true },
    ],
    fiscalYears: JAHRE,
  };
  const konten = Array.from({ length: 450 }, (_, i) => ({
    code: String(1000 + i),
    name: `Konto ${1000 + i}`,
    kind: 'ASSET',
    tags: [],
    validFromYear: 2026,
    postedDebit: i % 2 === 0 ? '10.00' : '0.00',
    postedCredit: '0.00',
  }));

  /** fibu nennt in der Antwort Jahr und Betrieb der Summen. */
  function kontenDienst(stamm: typeof UEBERSICHT, liste = konten, gesamt = liste.length) {
    h.lesen.mockImplementation(
      async (_seite, endpunkt: { name: string }, eingabe?: { query?: Record<string, string> }) => {
        const gewaehlt = stamm.fiscalYears.find(
          (fy) => fy.id === eingabe?.query?.['wirtschaftsjahrId'],
        );
        return {
          ok: true,
          requestId: null,
          daten:
            endpunkt.name === 'uebersichtLesen'
              ? stamm
              : {
                  fiscalYear: gewaehlt
                    ? {
                        id: gewaehlt.id,
                        businessUnitId: gewaehlt.businessUnitId,
                        businessUnitName: stamm.units.find((u) => u.id === gewaehlt.businessUnitId)!
                          .name,
                        year: gewaehlt.year,
                        startsOn: gewaehlt.startsOn,
                        endsOn: gewaehlt.endsOn,
                      }
                    : null,
                  accounts: liste,
                  total: gesamt,
                  truncated: gesamt > liste.length,
                },
        };
      },
    );
  }

  afterEach(() => vi.useRealTimers());

  /** Arten, die der Kontenrahmen von fibu vergibt (FIBU-CHART-001). */
  const ARTEN = [
    ['ASSET', 'Aktiv'],
    ['LIABILITY', 'Passiv'],
    ['EQUITY', 'Eigenkapital'],
    ['REVENUE', 'Ertrag'],
    ['EXPENSE', 'Aufwand'],
    ['CLEARING', 'Verrechnung'],
    ['PRIVATE', 'Privat'],
    ['STATISTICAL', 'Statistisch'],
  ] as const;

  it('FP-A2-14: nennt die Kontoart in Worten, nicht als Code', async () => {
    kontenDienst(
      ZWEI,
      ARTEN.map(([kind], i) => ({ ...konten[i]!, kind })),
    );
    await zeige(FibuAccountsPage, {});
    const zeilen = screen.getAllByRole('row').slice(1);
    expect(zeilen.map((zeile) => within(zeile).getAllByRole('cell')[2]!.textContent)).toEqual(
      ARTEN.map(([, wort]) => wort),
    );
  });

  it('sagt es, wenn der Dienst nicht alle Konten liefert', async () => {
    kontenDienst(ZWEI, konten, 20_001);
    await zeige(FibuAccountsPage, {});
    expect(screen.getByText(/führt 20\.001 Konten in diesem Jahr/).textContent).toContain(
      'unvollständig',
    );
    cleanup();
    kontenDienst(ZWEI);
    await zeige(FibuAccountsPage, {});
    expect(screen.queryByText(/unvollständig/)).toBeNull();
  });

  it('liest das gewählte Wirtschaftsjahr und nennt es mit seinem Betrieb', async () => {
    kontenDienst(ZWEI);
    await zeige(FibuAccountsPage, { fy: uuid(702) });
    expect(abfragen('kontenLesen')).toEqual([{ wirtschaftsjahrId: uuid(702) }]);
    expect(
      screen.getByRole('heading', {
        name: 'Konten · Wirtschaftsjahr Hof · 2026 (01.07.2026–30.06.2027)',
      }),
    ).toBeTruthy();
    const wahl = screen.getByLabelText('Wirtschaftsjahr') as HTMLSelectElement;
    expect([...wahl.options].map((option) => option.text)).toEqual([
      'Beispiel GmbH · 2027 (01.01.2027–31.12.2027)',
      'Hof · 2026 (01.07.2026–30.06.2027)',
      'Beispiel GmbH · 2026 (01.01.2026–31.12.2026)',
    ]);
  });

  it('wählt ohne Angabe das Jahr des Berliner Tags', async () => {
    // 23:30 UTC am 31.12. ist in Berlin schon der 1.1.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T23:30:00.000Z') });
    kontenDienst(ZWEI);
    await zeige(FibuAccountsPage);
    expect(abfragen('kontenLesen')).toEqual([{ wirtschaftsjahrId: uuid(701) }]);
    cleanup();
    h.lesen.mockClear();
    vi.setSystemTime(new Date('2026-12-31T22:30:00.000Z'));
    // Der stillgelegte Hof geht nicht vor, auch wenn sein Jahr zuerst käme.
    kontenDienst({ ...ZWEI, units: [ZWEI.units[0]!, { ...ZWEI.units[1]!, active: false }] });
    await zeige(FibuAccountsPage);
    expect(abfragen('kontenLesen')).toEqual([{ wirtschaftsjahrId: JAHR }]);
  });

  it('blättert statt abzuschneiden und behält Jahr, Suche und Kontoblatt', async () => {
    kontenDienst(UEBERSICHT);
    await zeige(FibuAccountsPage, { fy: JAHR, liste: '3' });
    expect(screen.getByText(/401 bis 450 von 450 Konten/)).toBeTruthy();
    expect(screen.getByRole('link', { name: '1449' }).getAttribute('href')).toBe(
      `${BASIS}/konten?account=1449&fy=${JAHR}&liste=3`,
    );
    cleanup();
    await zeige(FibuAccountsPage, { fy: JAHR, q: 'konto', used: '1' });
    expect(screen.getByText(/1 bis 200 von 225 Konten/)).toBeTruthy();
    expect(within(blaettern()).getByRole('link', { name: 'Weiter' }).getAttribute('href')).toBe(
      `${BASIS}/konten?fy=${JAHR}&q=konto&used=1&liste=2`,
    );
  });

  it('nennt eine leere Auswahl und ein fehlendes Wirtschaftsjahr', async () => {
    kontenDienst(UEBERSICHT);
    await zeige(FibuAccountsPage, { q: 'gibt es nicht' });
    expect(screen.getByText(/Kein Konto passt zu dieser Auswahl/)).toBeTruthy();
    cleanup();
    h.lesen.mockClear();
    kontenDienst({ ...UEBERSICHT, fiscalYears: [] });
    await zeige(FibuAccountsPage);
    expect(abfragen('kontenLesen')).toEqual([{}]);
    expect(screen.getByText(/Noch kein Wirtschaftsjahr angelegt/)).toBeTruthy();
  });
});

describe('Prüfungen', () => {
  it('blättert in den Prüfungsläufen', async () => {
    dienst('pruefungenLesen', (seite) => ({
      ...umfang(seite, 20, 45),
      cases: [
        {
          id: uuid(seite),
          label: `Prüfung der Seite ${seite}`,
          status: 'COMPLETED',
          periodFrom: '2026-01-01',
          periodTo: '2026-12-31',
          mode: 'FULL',
          createdAt: '2026-12-01T09:00:00.000Z',
          snapshots: 1,
          findings: [],
          snapshotList: [],
          potentialTaxTotal: '0.00',
          openPotentialTaxTotal: '0.00',
        },
      ],
    }));
    await zeige(FibuAuditPage, { seite: '2' });
    expect(abfragen('pruefungenLesen')).toEqual([{ seite: '2' }]);
    expect(screen.getByText(/Prüfung der Seite 2/)).toBeTruthy();
    expect(screen.getByText(/21 bis 40 von 45 Prüfungen/)).toBeTruthy();
    expect(within(blaettern()).getByRole('link', { name: 'Weiter' }).getAttribute('href')).toBe(
      `${BASIS}/pruefung?seite=3`,
    );
  });
});

describe('Exporte', () => {
  it('blättert in allen Exporten statt nur die neuesten zu zeigen', async () => {
    dienst(
      'exporteLesen',
      (seite) => ({
        ...umfang(seite, 50, 120),
        exports: [
          {
            id: uuid(seite),
            exportType: 'DATEV_EXTF',
            status: 'COMPLETED',
            periodFrom: '2026-01-01',
            periodTo: '2026-01-31',
            businessUnitId: BETRIEB,
            createdAt: '2026-02-01T09:00:00.000Z',
            completedAt: '2026-02-01T09:01:00.000Z',
            createdBy: { id: uuid(700), name: 'Anna Muster' },
            archiveSha256: 'b'.repeat(64),
            dokument: null,
            abweisung: null,
            fehlercode: null,
          },
        ],
      }),
      {
        jahresabschlussLesen: {
          exports: [],
          exportsTotal: 120,
          exportsTruncated: true,
          euerSnapshots: [],
          fiscalYearStatus: [],
        },
        abholungAbweisungenLesen: { eintraege: [] },
      },
    );
    await zeige(FibuYearEndPage, { seite: '2' });
    expect(abfragen('exporteLesen')).toEqual([{ seite: '2' }]);
    expect(screen.getByText(/Anna Muster/)).toBeTruthy();
    expect(screen.getByText(/51 bis 100 von 120 Exporten/)).toBeTruthy();
    expect(within(blaettern()).getByRole('link', { name: 'Weiter' }).getAttribute('href')).toBe(
      `${BASIS}/jahresabschluss?seite=3`,
    );
  });
});
