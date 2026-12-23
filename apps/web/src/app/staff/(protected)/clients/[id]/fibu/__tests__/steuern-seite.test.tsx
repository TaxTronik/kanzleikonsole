// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-USTVA-001
// Seite „Steuern“ mit Antworten in der Form des Vertrags.
// FP-A9-13: Ohne Jahr in der Adresse öffnet sie das Jahr des letzten abgelaufenen
// Voranmeldungszeitraums. Die Uhr steht an der Tagesgrenze 31.12.2026 23:30 UTC, in
// Berlin ist schon der 01.01.2027.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Antworten = Record<string, Record<string, unknown>>;
const h = vi.hoisted(() => ({
  aufrufe: [] as string[],
  jahre: {} as Antworten,
  rechte: ['buchen'],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/fibu/zustand', () => ({
  TonBadge: ({ zustand }: { zustand: { text: string } }) => <span>{zustand.text}</span>,
  FibuZustandHinweis: () => <p>Dienst gestört</p>,
}));
vi.mock('@taxtronik/elster', () => ({ isElsterConfigured: () => false }));
vi.mock('@/server/elster/privacy-notice', () => ({
  elsterPrivacyStatusTx: async () => ({ notice: null, problem: null, acknowledgedAt: null }),
}));
vi.mock('../_aktionen/auswertungen', () => ({ abgabeAnfordernAction: vi.fn() }));
vi.mock('../_aktionen/abgaben', () => ({
  elsterRueckmeldungNachholenAction: vi.fn(),
  elsterUebermittelnAction: vi.fn(),
  pruefvermerkSetzenAction: vi.fn(),
}));
vi.mock('@/server/elster/privacy-actions', () => ({
  acknowledgeElsterPrivacyNoticeAction: vi.fn(),
}));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('@/server/fibu/seite', () => ({
  fibuMandantSeite: async () => ({
    ok: true,
    akteur: { rechte: h.rechte },
    mandant: { name: 'Beispiel GmbH' },
    session: { user: { tenantId: 'tenant-a', staffId: 'staff-a' } },
  }),
  fibuLesenOptional: async (
    _seite: unknown,
    endpunkt: { name: string },
    { query }: { query: { jahr: string } },
  ) => {
    h.aufrufe.push(`${endpunkt.name} ${query.jahr}`);
    const daten = h.jahre[query.jahr]?.[endpunkt.name];
    return daten === undefined ? { ok: false, zustand: { art: 'GESTOERT' } } : { ok: true, daten };
  },
  fibuTenantLesen: async (_seite: unknown, lesen: (tx: unknown) => unknown) => lesen({}),
}));

import {
  SteuerUebersichtAntwortSchema,
  VoranmeldungenAntwortSchema,
} from '@taxtronik/fibu-contract';
import FibuSteuernPage from '../steuern/page';

const MANDANT = '33333333-3333-4333-8333-333333333333';
const BASIS = `/staff/clients/${MANDANT}/fibu`;

const ohneSumme = { specialPrepaymentBase: null, specialPrepaymentBaseNote: null };
const MONAT = { filingMode: 'MONTHLY', durationExtension: false, ...ohneSumme };
const QUARTAL = { ...MONAT, filingMode: 'QUARTERLY' };
const NUR_JAHR = { ...MONAT, filingMode: 'ANNUAL' };

/** Zeile eines Voranmeldungszeitraums ohne Entwurf. */
const zeile = (period: string, ended: boolean, teil: object = {}) => ({
  id: `VAT_ADVANCE:${period}`,
  returnType: 'VAT_ADVANCE',
  period,
  label: period,
  dueDate: '2027-01-11',
  statutoryDueDate: '2027-01-10',
  timing: 'UPCOMING',
  ended,
  latest: null,
  revisions: 0,
  latestElster: null,
  ...teil,
});

function jahr(year: number, vat: object, tax: object = {}) {
  h.jahre[String(year)] = {
    voranmeldungenLesen: VoranmeldungenAntwortSchema.parse({
      year,
      vatYear: MONAT,
      holidayNote: 'Feiertage Berlin',
      rows: [],
      otherDrafts: [],
      ...vat,
    }),
    steuerUebersichtLesen: SteuerUebersichtAntwortSchema.parse({
      year,
      facts: [],
      snapshots: [],
      cashVatApprovals: [],
      ...tax,
    }),
  };
}

async function zeige(suche: Record<string, string> = {}) {
  render(
    await FibuSteuernPage({
      params: Promise.resolve({ id: MANDANT }),
      searchParams: Promise.resolve(suche),
    }),
  );
}

const titel = () => screen.getByRole('heading', { level: 1 }).textContent;
const zeitraum = () => (screen.getByLabelText('Zeitraum') as HTMLSelectElement).value;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-31T23:30:00Z'), toFake: ['Date'] });
  h.aufrufe.length = 0;
  h.jahre = {};
  h.rechte = ['buchen'];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('FP-A9-13: Jahr ohne Angabe in der Adresse', () => {
  it('Anfang Januar: das Vorjahr mit Dezember, dazu der Weg ins laufende Jahr', async () => {
    jahr(2026, { rows: [zeile('2026-11', true), zeile('2026-12', true)] });
    jahr(2027, { rows: [zeile('2027-01', false), zeile('2027-02', false)] });
    await zeige();
    expect(titel()).toContain('Steuern 2026');
    expect(zeitraum()).toBe('VAT_ADVANCE:2026-12');
    expect(screen.getByRole('link', { name: '2027 anzeigen' }).getAttribute('href')).toBe(
      `${BASIS}/steuern?year=2027`,
    );
    // OSS, ZM und VOEC folgen: das abgelaufene vierte Quartal.
    fireEvent.change(screen.getByLabelText('Erklärung'), { target: { value: 'ZM' } });
    expect((screen.getByLabelText('Quartal') as HTMLSelectElement).value).toBe('4');
  });

  it('Quartalszahler im März: das vierte Quartal des Vorjahres', async () => {
    vi.setSystemTime(new Date('2027-03-31T12:00:00Z'));
    jahr(2026, { vatYear: QUARTAL, rows: [zeile('2026-Q4', true)] });
    jahr(2027, { vatYear: QUARTAL, rows: [zeile('2027-Q1', false)] });
    await zeige();
    expect(titel()).toContain('Steuern 2026');
    expect(zeitraum()).toBe('VAT_ADVANCE:2026-Q4');
  });

  it('gilt auch, solange für das neue Jahr kein Umsatzsteuerjahr angelegt ist', async () => {
    jahr(2026, { rows: [zeile('2026-12', true)] });
    jahr(2027, { vatYear: null });
    await zeige();
    expect(titel()).toContain('Steuern 2026');
  });

  it('das laufende Jahr, sobald dort ein Zeitraum abgelaufen ist; ohne zweiten Abruf', async () => {
    vi.setSystemTime(new Date('2027-02-05T12:00:00Z'));
    jahr(2027, { rows: [zeile('2027-01', true), zeile('2027-02', false)] });
    await zeige();
    expect(titel()).toContain('Steuern 2027');
    expect(zeitraum()).toBe('VAT_ADVANCE:2027-01');
    expect(h.aufrufe).toEqual(['voranmeldungenLesen 2027', 'steuerUebersichtLesen 2027']);
    expect(screen.queryByText(/letzte abgelaufene Voranmeldungszeitraum/)).toBeNull();
  });

  it('das laufende Jahr, wenn auch das Vorjahr keinen Zeitraum hat', async () => {
    jahr(2026, { vatYear: NUR_JAHR });
    jahr(2027, { rows: [zeile('2027-01', false)] });
    await zeige();
    expect(titel()).toContain('Steuern 2027');
    expect(zeitraum()).toBe('VAT_ADVANCE:2027-01');
  });

  it('ein gewähltes Jahr bleibt', async () => {
    jahr(2026, { rows: [zeile('2026-12', true)] });
    jahr(2027, { rows: [zeile('2027-01', false)] });
    await zeige({ year: '2027' });
    expect(titel()).toContain('Steuern 2027');
    expect(h.aufrufe).toHaveLength(2);
  });
});
