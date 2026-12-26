// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001
//
// AfA buchen (C3): Die Buchung nennt die offenen Zeilen des Plans
// (`depreciationLineIds`), lautet auf ihre Summe und ist unbar. Geprüft werden die
// Gruppierung nach Wirtschaftsjahr, die Vorgaben am Berliner Tageswechsel, der Body
// gegen den Vertrag und das Formular der Seite.
import { ManuelleBuchungBodySchema } from '@taxtronik/fibu-contract';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANLAGE, anlagegut, BETRIEB, JAHR_2026, MANDANT, zeile } from './anlagen-daten';

const h = vi.hoisted(() => ({
  lesen: vi.fn(),
  buchen: vi.fn(),
  refresh: vi.fn(),
  rechte: ['buchen'] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: h.refresh, push: vi.fn() }),
}));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('@/components/fibu/zustand', () => ({ FibuZustandHinweis: () => <p>Zustand</p> }));
vi.mock('@/server/fibu/seite', () => ({
  fibuMandantSeite: async (id: string) => ({
    ok: true,
    akteur: { rechte: h.rechte, ltg: false },
    mandantId: id,
    mandant: { id, name: 'Beispiel Handel' },
    session: { user: { tenantId: 'kanzlei' } },
  }),
  fibuLesen: h.lesen,
  fibuTenantLesen: async () => null,
}));
vi.mock('../_aktionen/anlagen', () => ({}));
vi.mock('../_aktionen/buchen', () => ({ buchungErfassenAction: h.buchen }));

import FibuAssetPage from '../anlagen/[anlageId]/page';
import {
  buchbareJahre,
  buchungstag,
  planNachJahren,
  summeDer,
  vorgabeBisMonat,
} from '../anlagen/afa-plan';

const STAPEL = '88888888-8888-4888-8888-888888888888';
const ENTWURF = '99999999-9999-4999-8999-999999999999';

describe('Plan je Wirtschaftsjahr', () => {
  it('ordnet Monate dem Wirtschaftsjahr zu, in dem ihr Monatsende liegt', () => {
    const jahr = (id: string, year: number, startsOn: string, endsOn: string) => ({
      id,
      year,
      startsOn,
      endsOn,
      lockedAt: null,
    });
    const zeilen = [zeile(2027, 1), zeile(2026, 6), zeile(2026, 7), zeile(2027, 7)];
    // Abweichendes Wirtschaftsjahr ab Juli; 2027/2028 gibt es noch nicht.
    const plan = planNachJahren(
      zeilen,
      [jahr('a', 2025, '2025-07-01', '2026-06-30'), jahr('b', 2026, '2026-07-01', '2027-06-30')],
      7,
    );
    expect(plan.map(({ titel, zeilen: monate }) => [titel, monate.length])).toEqual([
      ['2025', 1],
      ['2026', 2],
      ['2027/2028', 1],
    ]);
    expect(planNachJahren([zeile(2027, 1)], [], 1)[0]).toMatchObject({ titel: '2027', jahr: null });
  });

  it('nennt nur angelegte, offene Jahre mit offenen Zeilen buchbar', () => {
    const gesperrt = { ...JAHR_2026, id: 'x', year: 2025, startsOn: '2025-01-01' };
    const plan = planNachJahren(
      [zeile(2025, 12), zeile(2026, 12), zeile(2027, 12)],
      [{ ...gesperrt, endsOn: '2025-12-31', lockedAt: '2026-05-01T00:00:00.000Z' }, JAHR_2026],
      1,
    );
    expect(buchbareJahre(plan).map(({ titel }) => titel)).toEqual(['2026']);
    const gebucht = planNachJahren([zeile(2026, 12, 'gebucht')], [JAHR_2026], 1);
    expect(buchbareJahre(gebucht)).toEqual([]);
  });

  it('summiert in Cent, nicht mit Gleitkommazahlen', () => {
    expect(summeDer([{ amount: '0.10' }, { amount: '0.20' }, { amount: '1190.05' }])).toBe(
      '1190.35',
    );
  });

  it('schlägt den letzten offenen Monat bis heute vor, sonst den frühesten', () => {
    const offen = [zeile(2026, 3), zeile(2026, 6), zeile(2026, 12)];
    expect(vorgabeBisMonat(offen, '2026-07-11')).toBe('2026-06-30');
    expect(vorgabeBisMonat(offen, '2026-06-01')).toBe('2026-06-30');
    expect(vorgabeBisMonat(offen, '2026-01-05')).toBe('2026-03-31');
    expect(buchungstag('2026-06-30', { startsOn: '2026-01-01', endsOn: '2026-06-15' })).toBe(
      '2026-06-15',
    );
  });
});

describe('AfA buchen', () => {
  const konten = [
    { code: '0410', name: 'Betriebsausstattung', kind: 'ASSET', tags: ['requires_fixed_asset'] },
    { code: '1200', name: 'Bank', kind: 'ASSET', tags: [] },
    { code: '4930', name: 'Büromaterial', kind: 'EXPENSE', tags: [] },
    { code: '4830', name: 'Abschreibung auf Sachanlagen', kind: 'EXPENSE', tags: [] },
  ];
  const stapel = (mehr: Record<string, unknown>) => ({
    id: ENTWURF,
    label: 'Umbuchungen',
    fiscalYear: 2026,
    periodFrom: null,
    periodTo: null,
    ...mehr,
  });
  let entwuerfe: unknown[];
  let zeilen: ReturnType<typeof zeile>[];
  let katalogOk: boolean;
  let kontenDesDienstes: Parameters<typeof anlagegut>[0];

  beforeEach(() => {
    h.rechte = ['buchen'];
    entwuerfe = [];
    zeilen = [zeile(2026, 5, 'gebucht'), zeile(2026, 6), zeile(2026, 7), zeile(2026, 8)];
    katalogOk = true;
    kontenDesDienstes = {};
    h.buchen.mockResolvedValue({ ok: true, batchId: STAPEL });
    h.lesen.mockImplementation(async (_seite: unknown, endpunkt: { name: string }) => {
      if (endpunkt.name === 'buchungskatalogLesen' && !katalogOk) {
        return { ok: false, zustand: { art: 'nicht-erreichbar' } };
      }
      const daten: Record<string, unknown> = {
        uebersichtLesen: {
          ledger: {},
          units: [{ id: BETRIEB, fiscalYearStartMonth: 1 }],
          fiscalYears: [JAHR_2026],
        },
        anlageLesen: anlagegut({ lines: zeilen, ...kontenDesDienstes }),
        stapelListeLesen: { batches: entwuerfe },
        buchungskatalogLesen: { accounts: konten },
      };
      return { ok: true, daten: daten[endpunkt.name] };
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  const zeige = async () =>
    render(await FibuAssetPage({ params: Promise.resolve({ id: MANDANT, anlageId: ANLAGE }) }));
  const feld = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
  const setze = (label: string, value: string) =>
    fireEvent.change(feld(label), { target: { value } });
  const optionen = (label: string) =>
    [...feld(label).querySelectorAll('option')].map((option) => option.textContent);
  const monat = 'Offene AfA bis einschließlich';

  it('belegt am Berliner Monatswechsel den neuen Monat vor', async () => {
    // 30. Juni, 23:30 Uhr UTC: In Berlin ist schon Juli.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-30T23:30:00Z') });
    await zeige();
    expect(feld(monat).value).toBe('2026-07-31');
    expect(feld('Buchungsdatum').value).toBe('2026-07-31');
    expect([feld('Buchungsdatum').min, feld('Buchungsdatum').max]).toEqual([
      '2026-01-01',
      '2026-12-31',
    ]);
    expect(screen.getByText(/2 AfA-Zeilen/).textContent).toContain('Juni 2026 bis Juli 2026');
    expect(screen.getByText(/2 AfA-Zeilen/).textContent).toContain('20,00');
    expect(feld('Belegnummer').value).toBe('AfA-INV-1-2026-07');
    // Ohne Konten des Dienstes rät die Seite keine.
    expect(feld('AfA-Konto (Soll)').value).toBe('');
    expect(feld('Anlagekonto (Haben)').value).toBe('');
    expect(optionen('Anlagekonto (Haben)')).toEqual(['bitte wählen', '0410 Betriebsausstattung']);
    expect(optionen('AfA-Konto (Soll)')).toEqual([
      'bitte wählen',
      '4830 Abschreibung auf Sachanlagen',
      '4930 Büromaterial',
    ]);
  });

  it('belegt die Konten vor, die fibu am Anlagegut nennt, und bucht darauf', async () => {
    kontenDesDienstes = { assetAccountCode: '0410', depreciationAccountCode: '4830' };
    await zeige();
    expect(feld('AfA-Konto (Soll)').value).toBe('4830');
    expect(feld('Anlagekonto (Haben)').value).toBe('0410');
    fireEvent.click(screen.getByRole('button', { name: 'AfA buchen' }));
    await waitFor(() => expect(h.buchen).toHaveBeenCalled());
    expect(
      h.buchen.mock.calls[0]![1].lines.map(
        ({ accountCode }: { accountCode: string }) => accountCode,
      ),
    ).toEqual(['4830', '0410']);
  });

  it('lässt ein Konto offen, das im gewählten Jahr nicht zur Auswahl steht', async () => {
    kontenDesDienstes = { assetAccountCode: '0999', depreciationAccountCode: '4999' };
    await zeige();
    expect(feld('AfA-Konto (Soll)').value).toBe('');
    expect(feld('Anlagekonto (Haben)').value).toBe('');
  });

  it('bucht die Zeilen unbar mit ihrer Summe in einen neuen Stapel', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-15T10:00:00Z') });
    await zeige();
    setze('AfA-Konto (Soll)', '4830');
    setze('Anlagekonto (Haben)', '0410');
    fireEvent.click(screen.getByRole('button', { name: 'AfA buchen' }));
    expect(await screen.findByText(/als Entwurf gebucht/)).toBeTruthy();
    const body = h.buchen.mock.calls[0]![1];
    expect(body).toEqual({
      businessUnitId: BETRIEB,
      target: { kind: 'CUSTOM', label: 'AfA 2026' },
      reference: 'AfA-INV-1-2026-07',
      postingDate: '2026-07-31',
      description: 'AfA INV-1 Schreibtisch Muster',
      euerRecognition: { rule: 'NON_CASH' },
      invoiceFields: {},
      lines: [
        { accountCode: '4830', debit: '20.00' },
        { accountCode: '0410', credit: '20.00', assetId: ANLAGE },
      ],
      depreciationLineIds: [zeile(2026, 6).id, zeile(2026, 7).id],
    });
    expect(ManuelleBuchungBodySchema.safeParse(body).success).toBe(true);
    expect(screen.getByRole('link', { name: 'Stapel öffnen' }).getAttribute('href')).toBe(
      `/staff/clients/${MANDANT}/fibu/buchungen/${STAPEL}`,
    );
  });

  it('nimmt mit „bis einschließlich“ nur die Zeilen bis zu diesem Monat', async () => {
    await zeige();
    setze(monat, '2026-08-31');
    expect(screen.getByText(/3 AfA-Zeilen/).textContent).toContain('30,00');
    setze(monat, '2026-06-30');
    expect(screen.getByText(/Eine AfA-Zeile/).textContent).toContain('10,00');
    expect(feld('Buchungsdatum').value).toBe('2026-06-30');
  });

  it('bucht weitere Anlagegüter in denselben Entwurf, wenn er zum Tag passt', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-15T10:00:00Z') });
    entwuerfe = [
      stapel({ id: 'andere' }),
      stapel({ label: 'AfA 2026' }),
      stapel({ id: 'maerz', label: 'März', periodFrom: '2026-03-01', periodTo: '2026-03-31' }),
      stapel({ id: 'vorjahr', label: 'AfA 2025', fiscalYear: 2025 }),
    ];
    await zeige();
    expect(feld('Stapel').value).toBe(ENTWURF);
    expect(optionen('Stapel')).toEqual([
      'neuer Stapel „AfA 2026“',
      'Entwurf „Umbuchungen“',
      'Entwurf „AfA 2026“',
    ]);
    setze('AfA-Konto (Soll)', '4830');
    setze('Anlagekonto (Haben)', '0410');
    fireEvent.click(screen.getByRole('button', { name: 'AfA buchen' }));
    await waitFor(() => expect(h.buchen).toHaveBeenCalled());
    expect(h.buchen.mock.calls[0]![1].target).toEqual({ kind: 'BATCH', batchId: ENTWURF });
  });

  it('zeigt eine Ablehnung am Konto', async () => {
    h.buchen.mockResolvedValue({
      ok: false,
      error: 'Bitte prüfen Sie die markierten Angaben.',
      fieldErrors: { 'lines.1.accountCode': ['Bitte prüfen Sie das Konto.'] },
    });
    await zeige();
    setze('AfA-Konto (Soll)', '4830');
    setze('Anlagekonto (Haben)', '0410');
    fireEvent.click(screen.getByRole('button', { name: 'AfA buchen' }));
    await waitFor(() =>
      expect(feld('Anlagekonto (Haben)').getAttribute('aria-invalid')).toBe('true'),
    );
  });

  it('nennt nach der Ablehnung eines anderen Aufwandskontos das AfA-Konto', async () => {
    h.buchen.mockResolvedValue({
      ok: false,
      error: 'Dieser Schritt ist im aktuellen Stand nicht möglich.',
      gruende: ['ZUSTAND_UNPASSEND'],
    });
    await zeige();
    setze('AfA-Konto (Soll)', '4830');
    setze('Anlagekonto (Haben)', '0410');
    fireEvent.click(screen.getByRole('button', { name: 'AfA buchen' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/kein AfA-Konto/);
  });

  it('bietet die Buchung nur an, wenn es etwas zu buchen gibt und die Person buchen darf', async () => {
    zeilen = [zeile(2026, 5, 'gebucht')];
    await zeige();
    expect(screen.queryByRole('button', { name: 'AfA buchen' })).toBeNull();
    cleanup();
    zeilen = [zeile(2026, 6)];
    h.rechte = ['festschreiben'];
    await zeige();
    expect(screen.queryByRole('button', { name: 'AfA buchen' })).toBeNull();
    cleanup();
    h.rechte = ['buchen'];
    katalogOk = false;
    await zeige();
    expect(screen.queryByRole('button', { name: 'AfA buchen' })).toBeNull();
    expect(screen.getByText(/konnten nicht vollständig geladen werden/)).toBeTruthy();
  });
});
