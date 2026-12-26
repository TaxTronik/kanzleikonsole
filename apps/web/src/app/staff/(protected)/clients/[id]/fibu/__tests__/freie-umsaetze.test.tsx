// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001
// Fachkatalog: FIBU-UNIT-001
//
// A3: Transaktionen ohne Stapel fehlen in Büchern und Meldungen. Übersicht, Stapelliste und
// Werkbank nennen sie je Monat und führen zum Nachtragsstapel; was eine Befüllung nicht
// übernommen hat, steht in der Rückmeldung. Vielleicht doppelt eingelesene sind
// gesondert genannt: Sie warten auf die Antwort der Mandantin im Portal.
// Die Uhr steht auf 31.12.2026 23:30 UTC (Berlin: 01.01.2027).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StapelDetail } from '../buchungen/[batchId]/_workbench/typen';

const h = vi.hoisted(() => ({
  lesen: vi.fn(),
  bestaetigen: vi.fn(),
  router: { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() },
  aktionen: {
    arbeitspositionAuslagernAction: vi.fn(),
    berichtigungBestaetigenAction: vi.fn(),
    buchungErfassenAction: vi.fn(),
    buchungLoeschenAction: vi.fn(),
    buchungStornierenAction: vi.fn(),
    stapelAnlegenAction: vi.fn(),
    stapelBefuellenAction: vi.fn(),
    stapelEinreichenAction: vi.fn(),
    stapelFestschreibenAction: vi.fn(),
    stapelLoeschenAction: vi.fn(),
    stapelZurueckgebenAction: vi.fn(),
    vorgangBuchenAction: vi.fn(),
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
vi.mock('@/components/fibu/zustand', () => ({
  TonBadge: ({ zustand }: { zustand: { text: string } }) => <span>{zustand.text}</span>,
  FibuZustandHinweis: () => <p>Zustand</p>,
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
}));
vi.mock('../_aktionen/buchen', () => h.aktionen);
vi.mock('../_aktionen/belege', () => ({ belegeSuchenAction: vi.fn() }));
vi.mock('../_aktionen/einrichtung', () => ({ betriebAnlegenAction: vi.fn() }));

import FibuBatchesPage from '../buchungen/page';
import FibuOverviewPage from '../page';
import { Workbench } from '../buchungen/[batchId]/_workbench/workbench';
import { BETRIEB, KATALOG, KEINE_ZUORDNUNGEN, STAPEL, stapel } from './werkbank-daten';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const ZWEITER_BETRIEB = '55555555-5555-4555-8555-555555555556';
const BASIS = `/staff/clients/${MANDANT}/fibu`;

const FREI = {
  count: 15,
  withoutMoneyAccount: 2,
  withoutBusinessUnit: 0,
  months: [
    { month: '2026-11', count: 3 },
    { month: '2026-12', count: 12 },
  ],
};

const jahr = (year: number, businessUnitId: string) => ({
  id: `88888888-8888-4888-8888-88888888${String(year)}`,
  businessUnitId,
  year,
  startsOn: `${String(year)}-01-01`,
  endsOn: `${String(year)}-12-31`,
  bookingPeriodMode: 'MONTHLY',
  filingByTaxAdvisor: false,
  lockedAt: null,
  lockReason: null,
});
const betrieb = (id: string, name: string) => ({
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
});

function dienst(teil: { frei?: object; betriebe?: 1 | 2; batches?: readonly object[] }) {
  const units = [betrieb(BETRIEB, 'Beispiel GmbH'), betrieb(ZWEITER_BETRIEB, 'Beispiel Laden')];
  const aktiv = units.slice(0, teil.betriebe ?? 1);
  const daten: Record<string, unknown> = {
    uebersichtLesen: {
      ledger: { legalForm: null, createdAt: '2026-01-02T09:00:00.000Z' },
      units: aktiv,
      fiscalYears: aktiv.flatMap(({ id }) => [jahr(2027, id), jahr(2026, id)]),
      vatYears: [],
      accountCount: 10,
      chartId: 'TT-SKR03',
      batches: { DRAFT: 0, REVIEW: 0, POSTED: 0 },
      openWorkItems: 0,
      ...(teil.frei ? { freeTransactions: teil.frei } : {}),
      documents: 0,
      openFindings: 0,
      failedJobs: 0,
      deadlines: [],
      holidayNote: '',
      auditTrail: null,
    },
    stapelListeLesen: {
      batches: teil.batches ?? [],
      ...(teil.frei ? { freeTransactions: teil.frei } : {}),
    },
  };
  h.lesen.mockImplementation(async (_seite: unknown, endpunkt: { name: string }) => ({
    ok: true,
    daten: daten[endpunkt.name],
    requestId: null,
  }));
}

async function liste(searchParams: Record<string, string> = {}) {
  return render(
    await FibuBatchesPage({
      params: Promise.resolve({ id: MANDANT }),
      searchParams: Promise.resolve(searchParams),
    }),
  );
}
const uebersicht = async () =>
  render(await FibuOverviewPage({ params: Promise.resolve({ id: MANDANT }) }));

function werkbank(detail: StapelDetail, book = true) {
  return render(
    <Workbench
      clientId={MANDANT}
      detail={detail}
      catalog={KATALOG}
      titel={{}}
      zuordnungen={KEINE_ZUORDNUNGEN}
      rechte={{ book, post: true, admin: false, lead: true, any: true }}
      statusBadge={null}
      today="2027-01-01"
      buchungenHref="/buchungen"
    />,
  );
}

const wert = (label: string) => screen.getByLabelText<HTMLSelectElement>(label).value;
const klick = async (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-31T23:30:00.000Z'));
  h.bestaetigen.mockReset().mockResolvedValue(true);
  for (const aktion of Object.values(h.aktionen)) aktion.mockReset();
  for (const weg of Object.values(h.router)) weg.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('A3: Übersicht und Stapelliste', () => {
  it('nennen Umsätze ohne Stapel je Monat und führen zur Anlage für diesen Monat', async () => {
    dienst({ frei: FREI });
    for (const seite of [uebersicht, liste]) {
      await seite();
      expect(screen.getByText(/15 Transaktionen stehen in keinem Stapel/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Dezember 2026: 12' }).getAttribute('href')).toBe(
        `${BASIS}/buchungen?monat=2026-12#neuer-stapel`,
      );
      expect(screen.getByText(/2 davon lassen sich erst buchen, wenn das Bankkonto/)).toBeTruthy();
      // Bankkonten pflegt die Kanzlei im taxone-Bereich, nicht in den Einstellungen.
      expect(screen.getByRole('link', { name: 'Bankkonto zuordnen' }).getAttribute('href')).toBe(
        `${BASIS.replace(/fibu$/, 'taxone')}#bankkonten`,
      );
      cleanup();
    }
  });

  it('nennen vielleicht doppelte Umsätze und wer antworten muss, auch ohne freie Umsätze', async () => {
    dienst({
      frei: { ...FREI, count: 0, withoutMoneyAccount: 0, months: [], possibleDuplicates: 1 },
    });
    for (const seite of [uebersicht, liste]) {
      await seite();
      const text = screen.getByText(/vielleicht schon in einem anderen Kontoauszug/).textContent;
      expect(text).toMatch(/^1 Transaktion /);
      expect(text).toMatch(/Mandantin .*im Portal/);
      expect(screen.queryByText(/in keinem Stapel/)).toBeNull();
      cleanup();
    }
  });

  it('schweigen ohne freie Umsätze und bei älterer Antwort ohne das Feld', async () => {
    for (const frei of [{ ...FREI, count: 0, withoutMoneyAccount: 0, months: [] }, undefined]) {
      dienst(frei ? { frei } : {});
      await liste();
      expect(screen.queryByText(/in keinem Stapel/)).toBeNull();
      cleanup();
    }
  });
});

describe('A3: Anlage eines Nachtragsstapels', () => {
  const festgeschrieben = {
    id: STAPEL,
    label: 'Buchungen Dezember 2026',
    status: 'POSTED',
    version: 5,
    businessUnitName: 'Beispiel GmbH',
    fiscalYear: 2026,
    periodFrom: '2026-12-01',
    periodTo: '2026-12-31',
    requiresReview: false,
    entryCount: 3,
    openWorkItems: 0,
    workItems: 3,
    createdBy: null,
    submittedBy: null,
    postedBy: null,
    createdAt: '2026-12-01T08:00:00.000Z',
    postedAt: '2026-12-30T08:00:00.000Z',
  };

  it('wählt den Monat aus dem Link vor, nicht den Monat des Berliner Tages', async () => {
    dienst({ frei: FREI });
    await liste();
    expect([wert('Wirtschaftsjahr'), wert('Zeitraum')]).toEqual(['2027', '2027-01']);
    cleanup();
    await liste({ monat: '2026-12' });
    expect([wert('Wirtschaftsjahr'), wert('Zeitraum')]).toEqual(['2026', '2026-12']);
    cleanup();
    // Unbekannter Monat: wie ohne Angabe.
    await liste({ monat: '1999-13' });
    expect([wert('Wirtschaftsjahr'), wert('Zeitraum')]).toEqual(['2027', '2027-01']);
  });

  it('sagt, wenn der Monat des Links in keinem offenen Wirtschaftsjahr liegt', async () => {
    dienst({ frei: FREI });
    await liste({ monat: '2024-10' });
    expect(
      screen.getByText(/Oktober 2024 liegt in keinem offenen Wirtschaftsjahr dieses Betriebs/),
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Wirtschaftsjahre ansehen' }).getAttribute('href'),
    ).toBe(`${BASIS}/jahresabschluss`);
    cleanup();
    await liste({ monat: '2026-12' });
    expect(screen.queryByRole('link', { name: 'Wirtschaftsjahre ansehen' })).toBeNull();
  });

  it('schlägt nach dem Festschreiben des Zeitraums die Bezeichnung „Nachtrag“ vor', async () => {
    dienst({ frei: FREI, batches: [festgeschrieben] });
    h.aktionen.stapelAnlegenAction.mockResolvedValue({
      ok: true,
      batchId: STAPEL,
      assignedWorkItems: 12,
    });
    await liste({ monat: '2026-12' });
    expect(screen.getByText(/schon ein Stapel festgeschrieben/)).toBeTruthy();
    await klick('Stapel anlegen');
    expect(h.aktionen.stapelAnlegenAction.mock.lastCall?.[1]).toEqual({
      businessUnitId: BETRIEB,
      fiscalYear: 2026,
      label: 'Nachtrag Dezember 2026',
      periodFrom: '2026-12-01',
      periodTo: '2026-12-31',
      autoPopulate: true,
    });
    expect(h.router.push).toHaveBeenCalledWith(`${BASIS}/buchungen/${STAPEL}`);
  });

  // Der Dienst filtert nach Status und liefert höchstens `jeSeite` Stapel je Seite.
  describe('unabhängig von Filter und Seite der Liste', () => {
    const entwurf = { ...festgeschrieben, id: ZWEITER_BETRIEB, status: 'DRAFT' };
    const januar = { ...festgeschrieben, periodFrom: '2026-01-01', periodTo: '2026-01-31' };
    const andererBetrieb = { ...festgeschrieben, businessUnitName: 'Beispiel Laden' };

    function seitenweise(alle: readonly { status: string }[], jeSeite: number, fehlerBei?: string) {
      dienst({ frei: FREI });
      const uebrige = h.lesen.getMockImplementation()!;
      h.lesen.mockImplementation(
        async (
          seite: unknown,
          endpunkt: { name: string },
          eingabe?: { query?: { status?: string; seite?: string } },
        ) => {
          if (endpunkt.name !== 'stapelListeLesen') return uebrige(seite, endpunkt);
          const { status, seite: nr = '1' } = eingabe?.query ?? {};
          if (status !== undefined && status === fehlerBei) {
            return { ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: null } };
          }
          const passend = alle.filter((batch) => status === undefined || batch.status === status);
          const batches = passend.slice((Number(nr) - 1) * jeSeite, Number(nr) * jeSeite);
          return {
            ok: true,
            requestId: null,
            daten: {
              batches,
              freeTransactions: FREI,
              page: Number(nr),
              pageSize: jeSeite,
              total: passend.length,
              truncated: batches.length < passend.length,
            },
          };
        },
      );
    }

    it.each([
      ['Filter „Entwurf“', { status: 'DRAFT' }, [entwurf, festgeschrieben], 200],
      ['Filter „In Prüfung“ ohne Treffer', { status: 'REVIEW' }, [festgeschrieben], 200],
      ['festgeschrieben auf Seite 2', {}, [entwurf, festgeschrieben], 1],
      [
        'zweite Seite der festgeschriebenen',
        { status: 'POSTED' },
        [januar, andererBetrieb, festgeschrieben],
        1,
      ],
    ])('erkennt den Nachtrag: %s', async (_name, adresse, alle, jeSeite) => {
      seitenweise(alle, jeSeite);
      h.aktionen.stapelAnlegenAction.mockResolvedValue({
        ok: true,
        batchId: STAPEL,
        assignedWorkItems: 1,
      });
      await liste({ ...adresse, monat: '2026-12' });
      expect(screen.getByText(/schon ein Stapel festgeschrieben/)).toBeTruthy();
      await klick('Stapel anlegen');
      expect(h.aktionen.stapelAnlegenAction.mock.lastCall?.[1]).toMatchObject({
        label: 'Nachtrag Dezember 2026',
      });
    });

    it('meldet ohne festgeschriebenen Stapel dieses Betriebs und Zeitraums keinen Nachtrag', async () => {
      seitenweise([entwurf, januar, andererBetrieb], 1);
      await liste({ status: 'DRAFT', monat: '2026-12' });
      expect(screen.getByRole('button', { name: 'Stapel anlegen' })).toBeTruthy();
      expect(screen.queryByText(/schon ein Stapel festgeschrieben/)).toBeNull();
    });

    it('fragt bei vollständiger Liste nicht zusätzlich', async () => {
      h.lesen.mockClear();
      seitenweise([entwurf, festgeschrieben], 200);
      await liste({ monat: '2026-12' });
      expect(screen.getByText(/schon ein Stapel festgeschrieben/)).toBeTruthy();
      expect(h.lesen.mock.calls.filter(([, { name }]) => name === 'stapelListeLesen')).toHaveLength(
        1,
      );
    });

    it('rät nicht, wenn die festgeschriebenen Stapel nicht lesbar sind', async () => {
      seitenweise([entwurf, festgeschrieben], 200, 'POSTED');
      await liste({ status: 'DRAFT', monat: '2026-12' });
      expect(screen.getByText('Zustand')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Stapel anlegen' })).toBeNull();
    });
  });

  it('bietet Umsätze ohne Betrieb nur bei mehreren Betrieben an, nicht vorausgewählt', async () => {
    dienst({ frei: { ...FREI, withoutBusinessUnit: 4 } });
    await liste();
    expect(screen.queryByLabelText(/ohne Betrieb/)).toBeNull();
    cleanup();
    dienst({ frei: { ...FREI, withoutBusinessUnit: 4 }, betriebe: 2 });
    h.aktionen.stapelAnlegenAction.mockResolvedValue({
      ok: true,
      batchId: STAPEL,
      assignedWorkItems: 1,
    });
    await liste({ monat: '2026-12' });
    const auswahl = screen.getByLabelText<HTMLInputElement>(
      /Transaktionen ohne Betrieb übernehmen/,
    );
    expect(auswahl.checked).toBe(false);
    fireEvent.click(auswahl);
    await klick('Stapel anlegen');
    expect(h.aktionen.stapelAnlegenAction.mock.lastCall?.[1]).toMatchObject({
      includeUnassigned: true,
    });
  });

  it('nennt, was nicht übernommen wurde, bevor der Stapel geöffnet wird', async () => {
    dienst({ frei: FREI });
    h.aktionen.stapelAnlegenAction.mockResolvedValue({
      ok: true,
      batchId: STAPEL,
      assignedWorkItems: 2000,
      skippedUnassigned: 4,
      remaining: 120,
      transfersWithPostedLeg: 1,
    });
    await liste();
    await klick('Stapel anlegen');
    expect(h.router.push).not.toHaveBeenCalled();
    const meldung = screen.getByRole('status');
    expect(meldung.textContent).toMatch(/2.000 Transaktionen übernommen/);
    expect(meldung.textContent).toMatch(/120 weitere .*Nachtragsstapel/);
    expect(meldung.textContent).toMatch(/4 Transaktionen ohne Betrieb/);
    expect(meldung.textContent).toMatch(/1 Geldtransit.*Transitkonto/);
    expect(screen.getByRole('link', { name: 'Stapel öffnen' }).getAttribute('href')).toBe(
      `${BASIS}/buchungen/${STAPEL}`,
    );
  });

  it('verweist bei einem offenen Stapel desselben Zeitraums auf „Daten ergänzen“', async () => {
    dienst({ frei: FREI });
    h.aktionen.stapelAnlegenAction.mockResolvedValue({
      ok: false,
      error: 'x',
      errorCode: 'CONFLICT',
      konflikt: 'BEREITS_VORHANDEN',
    });
    await liste();
    await klick('Stapel anlegen');
    expect(screen.getByRole('alert').textContent).toMatch(/offenen Stapel.*„Daten ergänzen“/);
  });
});

describe('A3: Werkbank', () => {
  const dezember = {
    ...FREI,
    count: 3,
    withoutMoneyAccount: 0,
    months: [{ month: '2026-12', count: 3 }],
  };

  it('legt aus dem festgeschriebenen Stapel einen Nachtragsstapel desselben Zeitraums an', async () => {
    h.aktionen.stapelAnlegenAction.mockResolvedValue({
      ok: true,
      batchId: ZWEITER_BETRIEB,
      assignedWorkItems: 3,
    });
    werkbank(stapel({ status: 'POSTED' }, { freeTransactions: dezember }));
    expect(
      screen.getByText(/3 Transaktionen dieses Zeitraums stehen in keinem Stapel/),
    ).toBeTruthy();
    await klick('Nachtragsstapel anlegen');
    expect(h.aktionen.stapelAnlegenAction.mock.lastCall?.[1]).toEqual({
      businessUnitId: BETRIEB,
      fiscalYear: 2026,
      label: 'Nachtrag: Buchungen Dezember 2026',
      periodFrom: '2026-12-01',
      periodTo: '2026-12-31',
      autoPopulate: true,
    });
    expect(h.router.push).toHaveBeenCalledWith(`/buchungen/${ZWEITER_BETRIEB}`);
  });

  it.each(['Nachtrag Dezember 2026', 'Nachtrag: Buchungen Dezember 2026'])(
    'nennt den Nachtrag zu „%s“ nicht „Nachtrag: Nachtrag …“',
    async (label) => {
      h.aktionen.stapelAnlegenAction.mockResolvedValue({
        ok: true,
        batchId: ZWEITER_BETRIEB,
        assignedWorkItems: 3,
      });
      werkbank(stapel({ status: 'POSTED', label }, { freeTransactions: dezember }));
      await klick('Nachtragsstapel anlegen');
      expect(h.aktionen.stapelAnlegenAction.mock.lastCall?.[1]).toMatchObject({ label });
    },
  );

  it('führt Transaktionen ohne Geldkonto zum Bankkonto', () => {
    werkbank(stapel({ status: 'DRAFT' }, { freeTransactions: { ...dezember, ...FREI } }));
    expect(screen.getByRole('link', { name: 'Bankkonto zuordnen' }).getAttribute('href')).toBe(
      `/staff/clients/${MANDANT}/taxone#bankkonten`,
    );
  });

  it('nicht ohne Buchungsrecht und nicht im gesperrten Wirtschaftsjahr', () => {
    werkbank(stapel({ status: 'POSTED' }, { freeTransactions: dezember }), false);
    expect(screen.queryByRole('button', { name: 'Nachtragsstapel anlegen' })).toBeNull();
    cleanup();
    werkbank(stapel({ status: 'POSTED', fiscalYearLocked: true }, { freeTransactions: dezember }));
    expect(screen.queryByRole('button', { name: 'Nachtragsstapel anlegen' })).toBeNull();
    expect(screen.getByText(/Wirtschaftsjahr ist gesperrt/)).toBeTruthy();
  });

  it('verweist im offenen Stapel auf „Daten ergänzen“ und übernimmt Umsätze ohne Betrieb nur auf Wunsch', async () => {
    h.aktionen.stapelBefuellenAction.mockResolvedValue({
      ok: true,
      version: 4,
      assignedWorkItems: 1,
      skippedUnassigned: 2,
    });
    werkbank(
      stapel({ status: 'DRAFT' }, { freeTransactions: { ...dezember, withoutBusinessUnit: 2 } }),
    );
    await klick('Daten ergänzen');
    expect(h.aktionen.stapelBefuellenAction.mock.lastCall?.[1].body).toEqual({
      expectedVersion: 3,
    });
    expect(screen.getByText(/1 weitere Transaktion übernommen/).textContent).toMatch(
      /2 Transaktionen ohne Betrieb/,
    );
    await klick('Transaktionen ohne Betrieb übernehmen');
    expect(h.bestaetigen.mock.lastCall?.[0]).toContain('Beispiel GmbH');
    // Die Antwort auf „Daten ergänzen“ nennt Version 4; mit 3 wiese fibu den Aufruf ab.
    expect(h.aktionen.stapelBefuellenAction.mock.lastCall?.[1].body).toEqual({
      expectedVersion: 4,
      includeUnassigned: true,
    });
  });
});
