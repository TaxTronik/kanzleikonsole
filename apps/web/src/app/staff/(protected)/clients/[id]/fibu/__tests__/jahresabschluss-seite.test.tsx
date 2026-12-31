// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001, FIBU-NACHWEIS-001; im Dienst FIBU-EXPORT-GOBD-001,
// FIBU-BP-SIM-001, FIBU-UNIT-001
// FP-V4-N02: GoBD-Export und Prüfdossier gehen auch über alle Betriebe, ein einzelner
// Prüfungsbestand lässt sich für das Dossier wählen; den DATEV-Buchungsstapel gibt es nur
// je Betrieb. FP-G1-N01: Beginnt ein Wirtschaftsjahr in einem anderen Monat als der
// Betrieb, sagt die Seite vor der Sperre, was einzustellen ist.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  daten: {} as Record<string, unknown>,
  rechte: ['buchen', 'festschreiben', 'verwalten'],
  exportieren: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('@/components/fibu/zustand', () => ({
  TonBadge: ({ zustand }: { zustand: { text: string } }) => <span>{zustand.text}</span>,
  FibuZustandHinweis: () => <p>Zustand</p>,
}));
vi.mock('@/server/fibu/zustand', () => ({ auftragFehlerText: (code: string) => code }));
vi.mock('../_aktionen/auswertungen', () => ({
  abgabeAnfordernAction: vi.fn(),
  exportAnfordernAction: h.exportieren,
  pruefungAnfordernAction: vi.fn(),
}));
vi.mock('../_aktionen/einrichtung', () => ({
  umsatzsteuerjahrSetzenAction: vi.fn(),
  wirtschaftsjahrAnlegenAction: vi.fn(),
  wirtschaftsjahrSperrenAction: vi.fn(),
}));
vi.mock('@/server/fibu/seite', () => {
  const lesen = async (_seite: unknown, endpunkt: { name: string }) => ({
    ok: true,
    daten: h.daten[endpunkt.name],
  });
  return {
    fibuMandantSeite: async (id: string) => ({
      ok: true,
      akteur: { rechte: h.rechte },
      mandantId: id,
      mandant: { name: 'Beispiel GmbH' },
      session: { user: { tenantId: 'tenant-a', staffId: 'staff-a' } },
    }),
    fibuLesen: lesen,
    fibuLesenOptional: lesen,
    fibuTenantLesen: (_seite: unknown, lesenTx: (tx: unknown) => Promise<unknown>) =>
      lesenTx({ fibuDocumentReference: { findMany: h.findMany } }),
  };
});

import {
  ExporteAntwortSchema,
  JahresabschlussAntwortSchema,
  UebersichtAntwortSchema,
} from '@taxtronik/fibu-contract';
import FibuYearEndPage from '../jahresabschluss/page';

const MANDANT = '33333333-3333-4333-8333-333333333333';
const LADEN = '44444444-4444-4444-8444-444444444444';
const HOF = '55555555-5555-4555-8555-555555555555';
const BESTAND = '66666666-6666-4666-8666-666666666666';
const uuid = (n: number) => `88888888-8888-4888-8888-${String(n).padStart(12, '0')}`;

const betrieb = (id: string, name: string, teil: object = {}) => ({
  id,
  name,
  shortName: null,
  kind: null,
  fiscalYearStartMonth: 1,
  profitMethod: 'EUER',
  datevConsultantNumber: null,
  datevClientNumber: null,
  datevAccountLength: 4,
  active: true,
  ...teil,
});
const jahr = (businessUnitId: string, teil: object = {}) => ({
  id: uuid(1),
  businessUnitId,
  year: 2026,
  startsOn: '2026-01-01',
  endsOn: '2026-12-31',
  bookingPeriodMode: 'MONTHLY',
  filingByTaxAdvisor: false,
  lockedAt: null,
  lockReason: null,
  ...teil,
});
const exportzeile = (n: number, teil: object = {}) => ({
  id: uuid(n),
  exportType: 'GOBD_Z3',
  status: 'COMPLETE',
  periodFrom: '2026-01-01',
  periodTo: '2026-12-31',
  businessUnitId: null,
  createdAt: '2026-12-23T08:00:00.000Z',
  completedAt: null,
  createdBy: null,
  archiveSha256: null,
  dokument: null,
  abweisung: null,
  fehlercode: null,
  ...teil,
});

async function zeige({
  units = [betrieb(LADEN, 'Laden')],
  fiscalYears = [] as object[],
  exports = [] as object[],
  abschluss = {},
  bestaende = [] as object[],
} = {}) {
  h.daten = {
    uebersichtLesen: UebersichtAntwortSchema.parse({
      ledger: { legalForm: null, createdAt: '2026-01-02T09:00:00.000Z' },
      units,
      fiscalYears,
      vatYears: [],
      accountCount: 10,
      chartId: 'TT-SKR03',
      batches: { DRAFT: 0, REVIEW: 0, POSTED: 0 },
      openWorkItems: 0,
      documents: 0,
      openFindings: 0,
      failedJobs: 0,
      deadlines: [],
      holidayNote: '',
    }),
    jahresabschlussLesen: JahresabschlussAntwortSchema.parse({
      exports: [],
      euerSnapshots: [],
      fiscalYearStatus: [],
      ...abschluss,
    }),
    exporteLesen: ExporteAntwortSchema.parse({
      exports,
      page: 1,
      pageSize: 100,
      total: exports.length,
      truncated: false,
    }),
    abholungAbweisungenLesen: { eintraege: [] },
  };
  h.findMany.mockResolvedValue(bestaende);
  render(
    await FibuYearEndPage({
      params: Promise.resolve({ id: MANDANT }),
      searchParams: Promise.resolve({}),
    }),
  );
}

const formular = () =>
  within(screen.getByRole('button', { name: 'Export anfordern' }).closest('form')!);
const feld = (name: string) => formular().getByLabelText(name) as HTMLSelectElement;
const auswahl = (name: string) => [...feld(name).options].map((option) => option.textContent);
const knopf = () => screen.getByRole('button', { name: 'Export anfordern' }) as HTMLButtonElement;
const waehle = (name: string, value: string) => fireEvent.change(feld(name), { target: { value } });
async function anfordern() {
  await act(async () => {
    fireEvent.click(knopf());
  });
}

beforeEach(() => {
  h.exportieren.mockReset().mockResolvedValue({ ok: true, exportJobId: 'e-1' });
  h.findMany.mockReset();
  h.rechte = ['buchen', 'festschreiben', 'verwalten'];
});
afterEach(() => cleanup());

describe('FP-V4-N02: Export über alle Betriebe', () => {
  const zwei = [betrieb(LADEN, 'Laden'), betrieb(HOF, 'Hof')];

  it('GoBD-Export: bei mehreren Betrieben ausdrücklich wählen, „Alle Betriebe“ sendet keinen', async () => {
    await zeige({ units: zwei });
    expect(auswahl('Betrieb')).toEqual(['Laden', 'Hof']);
    waehle('Export', 'GOBD_Z3');
    expect(auswahl('Betrieb')).toEqual(['Bitte wählen', 'Alle Betriebe', 'Laden', 'Hof']);
    expect(knopf().disabled).toBe(true);
    waehle('Betrieb', 'ALLE');
    waehle('Von', '2026-01-01');
    waehle('Bis', '2026-12-31');
    await anfordern();
    expect(h.exportieren).toHaveBeenCalledWith(MANDANT, {
      exportType: 'GOBD_Z3',
      periodFrom: '2026-01-01',
      periodTo: '2026-12-31',
    });
  });

  it('der DATEV-Buchungsstapel bleibt je Betrieb, auch nach der Wahl aller', async () => {
    await zeige({ units: zwei });
    waehle('Export', 'AUDIT_DOSSIER');
    waehle('Betrieb', 'ALLE');
    waehle('Export', 'DATEV_EXTF');
    expect(auswahl('Betrieb')).toEqual(['Laden', 'Hof']);
    expect(feld('Betrieb').value).toBe(LADEN);
  });

  it('ein einziger Betrieb bleibt vorgewählt', async () => {
    await zeige();
    waehle('Export', 'GOBD_Z3');
    expect(feld('Betrieb').value).toBe(LADEN);
    waehle('Von', '2026-01-01');
    waehle('Bis', '2026-12-31');
    await anfordern();
    expect(h.exportieren.mock.calls[0]?.[1]).toMatchObject({ businessUnitId: LADEN });
  });

  it('die Liste nennt Exporte ohne Betrieb als „Alle Betriebe“', async () => {
    await zeige({
      units: zwei,
      exports: [exportzeile(1), exportzeile(2, { businessUnitId: HOF })],
    });
    const tabelle = screen.getByRole('columnheader', { name: 'Archiv (SHA-256)' });
    const gobd = [...tabelle.closest('table')!.tBodies[0]!.rows].map((zeile) => zeile.textContent);
    expect(gobd).toHaveLength(2);
    expect(gobd[0]).toContain('Alle Betriebe');
    expect(gobd[1]).toContain('Hof');
  });
});

describe('FP-V4-N02: Prüfungsbestand für das Dossier', () => {
  const bestaende = [
    // 23:30 UTC ist in Berlin schon der nächste Tag.
    { fibuBezugId: BESTAND, createdAt: new Date('2026-12-31T23:30:00.000Z') },
  ];

  it('nur beim Dossier; die Kennung kommt aus den Bindungen dieses Mandanten', async () => {
    await zeige({ bestaende });
    expect(formular().queryByLabelText('Prüfungsbestand')).toBeNull();
    waehle('Export', 'AUDIT_DOSSIER');
    expect(auswahl('Prüfungsbestand')).toEqual([
      'Vollprüfungen im Zeitraum',
      // Eine Abholung legt oft mehrere in derselben Minute ab; der Anfang der Kennung steht
      // auch im Dateinamen in der Ablage (`bp-snapshot-….json`).
      expect.stringContaining(`Bestand ${BESTAND.slice(0, 8)}, abgelegt am 01.01.2027`),
    ]);
    expect(h.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        tenantId: 'tenant-a',
        clientId: MANDANT,
        fibuAblageklasse: 'PRUEFMANIFEST',
        fibuBezugArt: 'PRUEFUNG',
        document: { deletedAt: null },
      },
    });
    waehle('Von', '2026-01-01');
    waehle('Bis', '2026-12-31');
    waehle('Prüfungsbestand', BESTAND);
    await anfordern();
    expect(h.exportieren.mock.calls[0]?.[1]).toMatchObject({
      exportType: 'AUDIT_DOSSIER',
      snapshotId: BESTAND,
    });
    // Nach dem Wechsel zu einer anderen Art geht der Bestand nicht mit.
    waehle('Export', 'GOBD_Z3');
    await anfordern();
    expect(h.exportieren.mock.calls[1]?.[1]).not.toHaveProperty('snapshotId');
  });

  it.each([
    [100, false],
    [101, true],
  ])('bei %i Beständen stehen 100 zur Wahl; Hinweis auf ältere: %s', async (vorhanden, mehr) => {
    await zeige({
      bestaende: Array.from({ length: vorhanden }, (_, i) => ({
        fibuBezugId: `bestand-${i}`,
        createdAt: new Date('2026-12-31T23:30:00.000Z'),
      })),
    });
    waehle('Export', 'AUDIT_DOSSIER');
    expect(auswahl('Prüfungsbestand')).toHaveLength(1 + 100);
    expect(screen.queryByText(/stehen die 100 jüngsten Bestände; es gibt ältere/) !== null).toBe(
      mehr,
    );
  });

  it('schreibt eine andere Ursache nicht dem gewählten Bestand zu', async () => {
    h.exportieren.mockResolvedValue({
      ok: false,
      error: 'Der Betrieb ist nicht aktiv.',
      konflikt: 'STATUS_UNPASSEND',
      ursache: 'BETRIEB_INAKTIV',
    });
    await zeige({ bestaende });
    waehle('Export', 'AUDIT_DOSSIER');
    waehle('Von', '2026-01-01');
    waehle('Bis', '2026-12-31');
    waehle('Prüfungsbestand', BESTAND);
    await anfordern();
    expect(screen.getByText('Der Betrieb ist nicht aktiv.')).toBeTruthy();
    expect(screen.queryByText(/nach der Aufbewahrungsfrist/)).toBeNull();
  });

  it.each([
    [{ gruende: ['ZEITRAUM_UNGUELTIG'] }, /liegt nicht ganz im Zeitraum des Exports/],
    [{ konflikt: 'STATUS_UNPASSEND' }, /nach der Aufbewahrungsfrist/],
  ])('nennt bei einer Ablehnung den Bestand als Ursache (%j)', async (grund, text) => {
    h.exportieren.mockResolvedValue({ ok: false, error: 'Allgemeiner Text.', ...grund });
    await zeige({ bestaende });
    waehle('Export', 'AUDIT_DOSSIER');
    waehle('Von', '2026-01-01');
    waehle('Bis', '2026-12-31');
    await anfordern();
    expect(screen.getByText('Allgemeiner Text.')).toBeTruthy();
    waehle('Prüfungsbestand', BESTAND);
    await anfordern();
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('ohne das Recht „Festschreiben“ liest die Seite keine Bestände', async () => {
    h.rechte = ['buchen'];
    await zeige({ bestaende });
    expect(h.findMany).not.toHaveBeenCalled();
  });
});

describe('FP-G1-N01: Sperre eines Wirtschaftsjahres mit abweichendem Beginn', () => {
  it('nennt Jahr, Beginn und einzustellenden Monat statt des Formulars', async () => {
    await zeige({
      units: [betrieb(LADEN, 'Laden')],
      fiscalYears: [jahr(LADEN, { startsOn: '2026-07-01', endsOn: '2027-06-30' })],
    });
    expect(screen.queryByRole('button', { name: 'Sperren' })).toBeNull();
    const hinweis = screen.getByText(/Zum Festschreiben und Sperren/);
    expect(hinweis.textContent).toContain(
      'Das Jahr 2026 beginnt am 01.07.2026, eingestellt ist für Laden aber Januar.',
    );
    expect(hinweis.textContent).toContain('stellen Sie den Beginn auf Juli');
    expect(within(hinweis).getByRole('link').getAttribute('href')).toBe(
      `/staff/clients/${MANDANT}/taxone/betreuung`,
    );
  });

  it('sonst bleibt das Formular; ohne „Verwalten“ steht nur der Stand', async () => {
    await zeige({ fiscalYears: [jahr(LADEN)] });
    expect(screen.getByRole('button', { name: 'Sperren' })).toBeTruthy();
    cleanup();
    h.rechte = ['buchen'];
    await zeige({ fiscalYears: [jahr(LADEN, { startsOn: '2026-07-01', endsOn: '2027-06-30' })] });
    expect(screen.queryByText(/Zum Festschreiben und Sperren/)).toBeNull();
    expect(screen.getByText('offen')).toBeTruthy();
  });
});

it('nennt die Beträge eines Arbeitsstands in deutscher Schreibweise', async () => {
  const stand = {
    id: BESTAND,
    returnType: 'EUER',
    period: '2026',
    revision: 1,
    status: 'DRAFT',
    businessUnitName: 'Laden',
    createdAt: '2026-12-01T08:00:00.000Z',
    createdBy: null,
    totals: [
      { key: 'profit', value: '-1234.50 EUR' },
      { key: 'sonstiges', value: '3 Zeilen' },
    ],
  };
  await zeige({ abschluss: { euerSnapshots: [stand] } });
  const zeile = within(screen.getByRole('region', { name: 'EÜR-Arbeitsstände' })).getAllByRole(
    'row',
  )[1]!;
  expect(zeile.textContent).toContain('Gewinn/Verlust: -1.234,50 €');
  expect(zeile.textContent).toContain('3 Zeilen');
});

describe('DATEV-Buchungsstapel ohne Kopfdaten', () => {
  it('sagt, dass die Nummern nur beim Anlegen des Betriebs entstehen', async () => {
    await zeige({ units: [{ ...betrieb(LADEN, 'Laden'), datevClientNumber: null }] });
    expect(knopf().disabled).toBe(true);
    expect(screen.getByText(/fehlen Berater- oder Mandantennummer/).textContent).toContain(
      'nur beim Anlegen eines Betriebs',
    );
  });
});

it('FP-A1-13: nennt ausgelassene ältere EÜR-Revisionen', async () => {
  await zeige({ abschluss: { olderSnapshotsOmitted: 1 } });
  expect(screen.getByText(/1 ältere Revision ist hier nicht aufgeführt/)).toBeTruthy();
});
