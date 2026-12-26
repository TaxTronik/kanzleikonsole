// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-USTVA-001
// Seite „Steuern“ mit Antworten in der Form des Vertrags.
// FP-A9-13: Ohne Jahr in der Adresse öffnet sie das Jahr des letzten abgelaufenen
// Voranmeldungszeitraums. Die Uhr steht an der Tagesgrenze 31.12.2026 23:30 UTC, in
// Berlin ist schon der 01.01.2027.
// FP-S1-N05, FP-S2-N02, FP-A1-05, FP-A1-13: Überholte Fassungen, nicht festgeschriebene
// Transaktionen, Entwürfe einer früheren Einstellung, Hinweise der Berechnung und
// ausgelassene Revisionen stehen sichtbar auf der Seite.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Antworten = Record<string, Record<string, unknown>>;
const h = vi.hoisted(() => ({
  aufrufe: [] as string[],
  jahre: {} as Antworten,
  rechte: ['buchen'],
  detail: {} as object,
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
vi.mock('@/server/fibu/elster', () => ({ elsterProtokollTx: async () => [] }));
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
  fibuLesen: async () => ({ ok: true, daten: h.detail }),
  fibuTenantLesen: async (_seite: unknown, lesen: (tx: unknown) => unknown) => lesen({}),
}));

import {
  SteuerUebersichtAntwortSchema,
  VoranmeldungDetailAntwortSchema,
  VoranmeldungenAntwortSchema,
} from '@taxtronik/fibu-contract';
import { SnapshotTable } from '../_components/snapshot-table';
import FibuSteuernPage from '../steuern/page';
import FibuVoranmeldungPage from '../steuern/voranmeldung/[snapshotId]/page';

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

const ENTWURF = '66666666-6666-4666-8666-666666666666';
const entwurf = (teil: object = {}) => ({
  id: ENTWURF,
  returnType: 'VAT_ADVANCE',
  period: '2026-11',
  revision: 1,
  status: 'REVIEWED',
  createdAt: '2026-12-01T08:00:00.000Z',
  createdBy: null,
  reviewedAt: null,
  reviewedBy: null,
  submittedAt: null,
  amount: '190.00',
  transmittable: true,
  correction: false,
  warningCount: 0,
  entriesSinceCutoff: 0,
  ...teil,
});
const stand = (teil: object) => ({
  id: ENTWURF,
  returnType: 'VAT_ANNUAL' as const,
  period: '2026',
  revision: 1,
  status: 'DRAFT',
  businessUnitName: null,
  createdAt: '2026-12-01T08:00:00.000Z',
  createdBy: null,
  totals: [],
  ...teil,
});
const bereich = (name: string) => screen.queryByRole('region', { name });
const notiz = () => screen.queryByRole('note', { name: 'Nicht festgeschriebene Transaktionen' });

describe('FP-S2-N02: nicht festgeschriebene Transaktionen', () => {
  it('nennt sie je Zeitraum auch ohne Entwurf und für das Jahr, mit dem Weg zu den Stapeln', async () => {
    jahr(
      2026,
      {
        rows: [
          zeile('2026-11', true, { unpostedTransactions: { count: 0, withoutBatch: 0 } }),
          zeile('2026-12', true, { unpostedTransactions: { count: 3, withoutBatch: 2 } }),
        ],
      },
      { unpostedTransactions: { count: 1200, withoutBatch: 2 } },
    );
    await zeige({ year: '2026' });
    const dezember = screen.getByTestId('vat-row-VAT_ADVANCE-2026-12');
    const link = within(dezember).getByRole('link', {
      name: '3 Transaktionen nicht festgeschrieben',
    });
    expect(link.getAttribute('href')).toBe(`${BASIS}/buchungen`);
    expect(screen.getByTestId('vat-row-VAT_ADVANCE-2026-11').textContent).not.toContain(
      'festgeschrieben',
    );
    expect(notiz()?.textContent).toContain(
      '1.200 Transaktionen mit Buchungstag im Jahr 2026 sind nicht festgeschrieben, 2 davon in keinem Stapel.',
    );
    expect(notiz()?.textContent).toContain('gesperrt ist dadurch nichts');
  });

  it('kein Hinweis ohne offene Transaktionen und ohne Angabe des Dienstes', async () => {
    jahr(2026, {}, { unpostedTransactions: { count: 0, withoutBatch: 0 } });
    await zeige({ year: '2026' });
    expect(notiz()).toBeNull();
    cleanup();
    jahr(2026, {});
    await zeige({ year: '2026' });
    expect(notiz()).toBeNull();
  });
});

describe('Umsatzsteuerjahr und seine Voranmeldungen', () => {
  it('nennt den Feiertagskalender als eigenen Satz, nicht in doppelten Klammern', async () => {
    jahr(2026, { holidayNote: 'Nur bundeseinheitliche Feiertage (kein Kanzleisitz hinterlegt)' });
    await zeige({ year: '2026' });
    expect(bereich('Umsatzsteuer-Voranmeldungen 2026')?.textContent).toContain(
      'Fälligkeiten nach Werktagsverschiebung sind Kontrollvorschläge. Nur bundeseinheitliche Feiertage (kein Kanzleisitz hinterlegt).',
    );
  });

  it('ohne Umsatzsteuerjahr führt die Liste zur Anlage; ohne Recht steht, wer es darf', async () => {
    jahr(2027, { vatYear: null });
    h.rechte = ['buchen', 'verwalten'];
    await zeige({ year: '2027' });
    expect(
      screen.getByRole('link', { name: 'Umsatzsteuerjahr 2027 anlegen' }).getAttribute('href'),
    ).toBe(`${BASIS}/einstellungen?ustjahr=2027#umsatzsteuerjahre`);
    cleanup();
    h.rechte = ['buchen'];
    await zeige({ year: '2027' });
    expect(screen.queryByRole('link', { name: /anlegen/ })).toBeNull();
    expect(screen.getByText(/Anlegen darf es, wer das Recht „Verwalten“ hat/)).toBeTruthy();
  });

  it('FP-A9-06: nennt die Sondervorauszahlung ohne erfasste Vorjahressumme', async () => {
    h.rechte = ['buchen', 'verwalten'];
    const mitDauerfrist = { ...MONAT, durationExtension: true };
    jahr(2026, { vatYear: mitDauerfrist });
    await zeige({ year: '2026' });
    expect(screen.getByRole('link', { name: 'Vorjahressumme erfassen' }).getAttribute('href')).toBe(
      `${BASIS}/einstellungen?ustjahr=2026#umsatzsteuerjahre`,
    );
    for (const vatYear of [MONAT, { ...mitDauerfrist, specialPrepaymentBase: '11000.00' }]) {
      cleanup();
      jahr(2026, { vatYear });
      await zeige({ year: '2026' });
      expect(screen.queryByRole('link', { name: 'Vorjahressumme erfassen' })).toBeNull();
    }
  });

  it('FP-A1-05: zeigt Entwürfe einer früheren Einstellung mit Status und Link', async () => {
    jahr(
      2026,
      {
        vatYear: QUARTAL,
        otherDrafts: [
          { returnType: 'VAT_ADVANCE', period: '2026-01', revisions: 2, latestStatus: 'SUBMITTED' },
          {
            returnType: 'VAT_SPECIAL_PREPAYMENT',
            period: '2026',
            revisions: 1,
            latestStatus: 'DRAFT',
          },
        ],
      },
      {
        snapshots: [
          stand({ id: MANDANT, returnType: 'VAT_ADVANCE', period: '2026-01', revision: 1 }),
          stand({ returnType: 'VAT_ADVANCE', period: '2026-01', revision: 2 }),
        ],
      },
    );
    await zeige({ year: '2026' });
    const liste = bereich('Entwürfe einer früheren Einstellung')!;
    // Der Link führt zur jüngsten Revision.
    expect(within(liste).getByRole('link', { name: 'Januar 2026' }).getAttribute('href')).toBe(
      `${BASIS}/steuern/voranmeldung/${ENTWURF}`,
    );
    expect(liste.textContent).toContain('Abgegeben');
    expect(liste.textContent).toContain('2 Revisionen');
    expect(liste.textContent).toContain('Sondervorauszahlung 2026');
    cleanup();
    jahr(2026, {});
    await zeige({ year: '2026' });
    expect(bereich('Entwürfe einer früheren Einstellung')).toBeNull();
  });
});

describe('FP-S1-N05: überholte Fassung', () => {
  const detail = (snapshot: object, mehr: object = {}) =>
    VoranmeldungDetailAntwortSchema.parse({
      snapshot: entwurf(snapshot),
      latestRevision: true,
      periodEnded: true,
      mappingStatus: null,
      fields: [],
      lines: [],
      totals: [],
      warnings: [],
      blockingIssues: [],
      dueDate: '2026-12-10',
      statutoryDueDate: '2026-12-10',
      holidayNote: null,
      correctionOfRevision: null,
      correctionChanges: [],
      basisNote: null,
      revisions: [],
      elster: [],
      ...mehr,
    });
  async function zeigeDetail(daten: object) {
    h.detail = daten;
    h.rechte = ['buchen', 'festschreiben'];
    render(
      await FibuVoranmeldungPage({
        params: Promise.resolve({ id: MANDANT, snapshotId: ENTWURF }),
      }),
    );
  }
  const meldung = () => screen.queryByRole('alert', { name: 'Überholte Fassung' });

  it('die Liste nennt die Zahl der Buchungen seit der Berechnung', async () => {
    const latest = entwurf({ transmittable: false, entriesSinceCutoff: 2 });
    jahr(2026, { rows: [zeile('2026-11', true, { latest, revisions: 1 })] });
    await zeige({ year: '2026' });
    expect(screen.getByTestId('vat-row-VAT_ADVANCE-2026-11').textContent).toContain(
      'überholt, bitte neu berechnen (2 Buchungen seit der Berechnung)',
    );
  });

  it('das Detail sagt es oben, ohne von Abweichungen zu sprechen', async () => {
    await zeigeDetail(
      detail(
        { transmittable: false, entriesSinceCutoff: 1 },
        { unpostedTransactions: { count: 1, withoutBatch: 1 } },
      ),
    );
    expect(meldung()?.textContent).toContain(
      'Seit der Berechnung wurde 1 Buchung für diesen Zeitraum festgeschrieben.',
    );
    expect(document.body.textContent).not.toContain('sperrende Abweichung');
    expect(notiz()?.textContent).toContain(
      '1 Transaktion mit Buchungstag in diesem Zeitraum ist nicht festgeschrieben und in keinem Stapel. Sie fehlt',
    );
  });

  it('nennt eine beendete Gestattung statt einer sperrenden Abweichung', async () => {
    const teil = {
      transmittable: false,
      entriesSinceCutoff: 0,
      cashVatEndedSinceCutoff: true,
    };
    jahr(2026, {
      rows: [zeile('2026-11', true, { latest: entwurf(teil), revisions: 1 })],
    });
    await zeige({ year: '2026' });
    const inListe = screen.getByTestId('vat-row-VAT_ADVANCE-2026-11').textContent;
    expect(inListe).toContain('Gestattung der Ist-Versteuerung beendet');
    expect(inListe).not.toContain('sperrende Abweichung');
    cleanup();
    await zeigeDetail(detail(teil));
    expect(meldung()?.textContent).toContain('Die Gestattung der Ist-Versteuerung endete seither');
    // Die Beträge stimmen in diesem Fall noch.
    expect(meldung()?.textContent).not.toContain('entsprechen nicht mehr den Büchern');
  });

  it('trennt neu festgeschriebene von nur verschobenen Buchungen', async () => {
    await zeigeDetail(
      detail({ transmittable: false, entriesSinceCutoff: 3, entriesMovedSinceCutoff: 2 }),
    );
    expect(meldung()?.textContent).toContain('wurde 1 Buchung für diesen Zeitraum festgeschrieben');
    expect(meldung()?.textContent).toContain('zählen 2 Buchungen in einem anderen Zeitraum');
  });

  it('eine Sondervorauszahlung mit geändertem Vorjahr bekommt nur einen Hinweis', async () => {
    await zeigeDetail(
      detail({ returnType: 'VAT_SPECIAL_PREPAYMENT', period: '2026', entriesSinceCutoff: 4 }),
    );
    expect(meldung()).toBeNull();
    expect(screen.getByRole('note', { name: 'Vorjahr geändert' }).textContent).toContain(
      '4 Buchungen',
    );
    expect(document.body.textContent).not.toContain('Der Entwurf ist überholt');
  });

  it('nicht bei aktueller Fassung und nicht bei einer älteren Revision', async () => {
    await zeigeDetail(detail({}));
    expect(meldung()).toBeNull();
    expect(notiz()).toBeNull();
    cleanup();
    await zeigeDetail(detail({ entriesSinceCutoff: 3 }, { latestRevision: false }));
    expect(meldung()).toBeNull();
  });
});

describe('Steuerdaten in Worten', () => {
  it('nennt Steuerarten und eine Gestattung ohne Nachweis', async () => {
    jahr(
      2026,
      {},
      {
        facts: [
          {
            reportingPeriod: '2026-11',
            taxKind: 'DOMESTIC_INPUT',
            formField: '66',
            jurisdiction: 'DE',
            netAmount: '100.00',
            taxAmount: '19.00',
            count: 1,
          },
        ],
        cashVatApprovals: [
          {
            validFrom: '2026-01-01',
            validTo: null,
            authorityReference: '',
            grantedOn: '2025-12-15',
          },
        ],
      },
    );
    await zeige({ year: '2026' });
    expect(screen.getByRole('cell', { name: 'Vorsteuer im Inland' })).toBeTruthy();
    expect(screen.getByText(/Gestattung ohne Nachweis vom/)).toBeTruthy();
    expect(screen.getByText(/lassen sich erst/)).toBeTruthy();
  });
});

describe('Arbeitsstände (_components/snapshot-table.tsx)', () => {
  it('zeigt Hinweise der Berechnung, bei der jüngsten Revision aufgeklappt', () => {
    render(
      <SnapshotTable
        title="Arbeitsstände"
        snapshots={[
          stand({ id: 'neu', revision: 2, warnings: ['Umsätze ohne Steuerfakt: 100,00 €.'] }),
          stand({ id: 'alt', revision: 1, warnings: ['Erster Hinweis.', 'Zweiter Hinweis.'] }),
        ]}
      />,
    );
    const offen = (text: string) => screen.getByText(text).closest('details')?.open;
    expect(offen('Umsätze ohne Steuerfakt: 100,00 €.')).toBe(true);
    expect(offen('Zweiter Hinweis.')).toBe(false);
    expect(screen.getByText('1 Hinweis zur Berechnung')).toBeTruthy();
    expect(screen.getByText('2 Hinweise zur Berechnung')).toBeTruthy();
  });

  it('FP-A1-13: nennt ausgelassene ältere Revisionen, sonst nichts', async () => {
    jahr(2026, {}, { snapshots: [stand({})], olderSnapshotsOmitted: 1500 });
    await zeige({ year: '2026' });
    expect(screen.getByText(/1\.500 ältere Revisionen sind hier nicht aufgeführt/)).toBeTruthy();
    cleanup();
    jahr(2026, {}, { snapshots: [stand({})] });
    await zeige({ year: '2026' });
    expect(screen.queryByText(/nicht aufgeführt/)).toBeNull();
  });
});
