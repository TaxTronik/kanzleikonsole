// @vitest-environment jsdom
// Vollprüfung 2026-12-21 (H10): Beträge der Steuererklärung in deutscher Schreibweise.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tippe } from '@/components/ui/__tests__/tippen';
import { betragOptional } from '@/server/actions/betrag-schema';

const m = vi.hoisted(() => ({ speichern: vi.fn(), freigeben: vi.fn(), hinweis: vi.fn() }));
vi.mock('../actions', () => ({
  saveTaxFilingAction: m.speichern,
  shareTaxFilingAction: m.freigeben,
  deleteTaxFilingAction: vi.fn(),
}));
vi.mock('@/components/ui/modal', () => ({ confirmDialog: vi.fn(), noticeDialog: m.hinweis }));

import { FilingsSection } from '../filings-section';

const FELDER = [
  ['Festgesetzte Steuer (Soll)', 'expectedAssessed'],
  ['Bisherige VZ', 'expectedPrepaid'],
  ['Erwartete Erstattung', 'expectedRefund'],
  ['Erwartete Nachzahlung', 'expectedPay'],
] as const;

type Erklaerung = Parameters<typeof FilingsSection>[0]['filings'][number];
const erklaerung = (werte: Partial<Erklaerung> = {}): Erklaerung => ({
  id: 'e1',
  revision: 'stand-1',
  kind: 'EST',
  period: '2025',
  filingDate: null,
  expectedAssessed: null,
  expectedPrepaid: null,
  expectedRefund: null,
  expectedPay: null,
  clientNote: null,
  internalNote: null,
  sharedWithClient: false,
  sharedAt: null,
  document: null,
  matchedNoticeId: null,
  ...werte,
});

const feld = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const speichern = () => fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

beforeEach(() => {
  vi.clearAllMocks();
  m.speichern.mockResolvedValue({ ok: true });
});

describe('Erklärung erfassen: Beträge', () => {
  it.each<[string, number]>([
    ['1.500', 1500],
    ['2.500,00', 2500],
    ['2500,00', 2500],
    ['12,50', 12.5],
  ])('„%s“ kommt in allen vier Feldern als %s an', async (text, wert) => {
    render(<FilingsSection clientId="mandant" filings={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Erklärung erfassen' }));
    for (const [label] of FELDER) tippe(feld(label), text);
    speichern();
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    const gesendet = m.speichern.mock.calls[0]![0];
    expect(FELDER.map(([, name]) => betragOptional().parse(gesendet[name]))).toEqual(
      Array(4).fill(wert),
    );
  });

  it('leert einen unlesbaren Betrag nicht still, sondern zeigt die Ablehnung', async () => {
    m.speichern.mockResolvedValue({ ok: false, error: 'Bisherige VZ: Bitte einen Betrag …' });
    render(<FilingsSection clientId="mandant" filings={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Erklärung erfassen' }));
    tippe(feld('Bisherige VZ'), '1,234.56');
    expect(feld('Bisherige VZ').getAttribute('aria-invalid')).toBe('true');
    speichern();
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    expect(() => betragOptional().parse(m.speichern.mock.calls[0]![0].expectedPrepaid)).toThrow();
    expect(feld('Bisherige VZ').value).toBe('1,234.56');
  });

  it('zeigt gespeicherte Beträge wieder in lesbarer Schreibweise', () => {
    render(
      <FilingsSection
        clientId="mandant"
        filings={[erklaerung({ expectedAssessed: 1234.5, expectedRefund: 0, expectedPay: -20 })]}
      />,
    );
    fireEvent.click(screen.getByTitle('Bearbeiten'));
    expect(FELDER.map(([label]) => feld(label).value)).toEqual(['1234,50', '', '0,00', '-20,00']);
  });
});

// Vollprüfung 2026-12-21 (M84): Das Formular gehört immer zu der Erklärung, die
// gespeichert wird, auch wenn bei offenem Formular ein anderer Stift gewählt wird.
describe('Erklärung bearbeiten bei offenem Formular', () => {
  const est = erklaerung({ id: 'A', kind: 'EST', period: '2024', expectedAssessed: 100 });
  const kst = erklaerung({
    id: 'B',
    kind: 'KST',
    period: '2023',
    expectedAssessed: 9000,
    internalNote: 'Rücksprache',
  });
  const stift = (index: number) => fireEvent.click(screen.getAllByTitle('Bearbeiten')[index]!);

  it.each<[string, () => void]>([
    ['„Erklärung erfassen“', () => fireEvent.click(screen.getByText('Erklärung erfassen'))],
    ['einer anderen Erklärung', () => stift(0)],
  ])('zeigt und sendet nach %s die angeklickte Erklärung', async (_vorher, oeffnen) => {
    render(<FilingsSection clientId="mandant" filings={[est, kst]} />);
    oeffnen();
    stift(1);
    expect(screen.getByLabelText<HTMLSelectElement>('Steuerart').value).toBe('KST');
    expect(feld('Zeitraum').value).toBe('2023');
    expect(feld('Festgesetzte Steuer (Soll)').value).toBe('9000,00');
    speichern();
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    expect(m.speichern.mock.calls[0]![0]).toMatchObject({
      filingId: 'B',
      kind: 'KST',
      period: '2023',
      expectedAssessed: '9000,00',
      internalNote: 'Rücksprache',
    });
  });
});

// Schlussprüfung 2026-12-22: Das offene Formular behält seinen Stand; der Stift
// öffnet den neu geladenen.
describe('Erklärung bearbeiten nach einer fremden Änderung', () => {
  it('sendet immer den Stand, dessen Angaben das Formular zeigt', async () => {
    const abgelehnt = 'Die Angaben der Steuererklärung wurden inzwischen geändert.';
    m.speichern.mockResolvedValueOnce({ ok: false, error: abgelehnt });
    const seite = render(
      <FilingsSection clientId="mandant" filings={[erklaerung({ expectedAssessed: 100 })]} />,
    );
    fireEvent.click(screen.getByTitle('Bearbeiten'));
    seite.rerender(
      <FilingsSection
        clientId="mandant"
        filings={[erklaerung({ revision: 'stand-2', expectedAssessed: 4000 })]}
      />,
    );
    expect(feld('Festgesetzte Steuer (Soll)').value).toBe('100,00');
    speichern();
    expect((await screen.findByRole('alert')).textContent).toBe(abgelehnt);

    fireEvent.click(screen.getByTitle('Bearbeiten'));
    expect(feld('Festgesetzte Steuer (Soll)').value).toBe('4000,00');
    speichern();
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(2));
    expect(m.speichern.mock.calls.map(([e]) => [e.expectedRevision, e.expectedAssessed])).toEqual([
      ['stand-1', '100,00'],
      ['stand-2', '4000,00'],
    ]);
  });
});

// Vollprüfung 2026-12-21 (N32): Saldo = Erstattung minus Nachzahlung.
describe('Saldo der Erklärung', () => {
  it.each<[number | null, number | null, string, string]>([
    [0, 500, '-500,00', 'text-red-700'],
    [null, 500, '-500,00', 'text-red-700'],
    [500, null, '500,00', 'text-emerald-700'],
    [500, 0, '500,00', 'text-emerald-700'],
    [0, 0, '0,00', 'text-primary'],
    [null, null, '—', 'text-primary'],
  ])(
    'Erstattung %s, Nachzahlung %s ergibt %s in %s',
    (expectedRefund, expectedPay, erwartet, farbe) => {
      render(
        <FilingsSection
          clientId="mandant"
          filings={[erklaerung({ expectedRefund, expectedPay })]}
        />,
      );
      const saldo = screen.getAllByRole('row')[1]!.children[3]!;
      expect(saldo.textContent!.replace(/\s*€/, '')).toBe(erwartet);
      expect(saldo.className.split(' ').filter((k) => /^text-[a-z]+(-\d+)?$/.test(k))).toEqual([
        farbe,
      ]);
    },
  );
});

// Fachkatalog: DOC-PORTAL-SHARING-001
// Vollprüfung 2026-12-21 (M41): Die Freigabe der Erklärung gibt das PDF nicht frei.
describe('Freigabe einer Erklärung mit PDF', () => {
  const mitPdf = (portalAbruf: 'abrufbar' | 'nicht_freigegeben' | 'gesperrt', geteilt = true) =>
    erklaerung({
      sharedWithClient: geteilt,
      document: { id: 'd1', title: 'Berechnung.pdf', portalAbruf },
    });

  it('zeigt den Hinweis der Action nach dem Freigeben', async () => {
    m.freigeben.mockResolvedValue({ ok: true, hinweis: 'PDF fehlt im Portal.' });
    render(<FilingsSection clientId="mandant" filings={[mitPdf('nicht_freigegeben', false)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Privat' }));
    await waitFor(() =>
      expect(m.hinweis).toHaveBeenCalledWith('PDF fehlt im Portal.', {
        title: 'PDF nicht im Portal',
      }),
    );
  });

  it.each([
    ['nicht_freigegeben', 'PDF nicht freigegeben'],
    ['gesperrt', 'PDF nicht abrufbar'],
    ['abrufbar', null],
  ] as const)('zeigt bei „%s“ in der Liste „%s“', (stand, text) => {
    render(<FilingsSection clientId="mandant" filings={[mitPdf(stand)]} />);
    const link = screen.queryByRole('link', { name: /PDF nicht/ });
    expect(link?.textContent ?? null).toBe(text);
    if (link) expect(link.getAttribute('href')).toBe('/staff/documents?client=mandant');
  });
});

describe('Erklärung erfassen: Zeitraum', () => {
  const zeitzone = process.env['TZ'];
  beforeEach(() => {
    // Der Server rendert die Vorgabe zuerst; sie darf nicht von seiner Zeitzone abhängen.
    process.env['TZ'] = 'UTC';
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    if (zeitzone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zeitzone;
  });

  it.each([
    ['2026-12-31T22:59:59Z', '2025'],
    ['2026-12-31T23:00:00Z', '2026'],
  ])('belegt um %s das Berliner Vorjahr %s vor', (jetzt, jahr) => {
    vi.setSystemTime(new Date(jetzt));
    render(<FilingsSection clientId="mandant" filings={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Erklärung erfassen' }));
    expect(feld('Zeitraum').value).toBe(jahr);
  });
});
