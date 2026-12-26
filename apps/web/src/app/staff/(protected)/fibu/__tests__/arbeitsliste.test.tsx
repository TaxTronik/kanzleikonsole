// @vitest-environment jsdom
// Fachkatalog: FIBU-AKTEUR-001, FIBU-NACHWEIS-001
// F6 (ADR 0016): Arbeitsliste /staff/fibu. Einstieg fibuKanzleiSeite (Akteur
// ohne Mandant, Mandantenliste der Konsole), Lesen über arbeitslisteLesen;
// Namen der Mandanten ergänzt die Konsole, Zeilen zu Mandanten, die sie nicht
// kennt, erscheinen nicht. „Zuletzt festgeschrieben“ ist der Berliner Tag
// (31.12.2026 23:30 UTC → 01.01.2027). Zustände ohne Daten zeigen den festen
// Hinweis. Die Zahl „Zur Freigabe“ (Vertragsregel FIBU-POST-FOUREYES-001 von
// fibu) berechnet fibu. FP-A9-10: Belege, die fibu nicht übernommen hat, stehen
// mit Mandant, Beleg und Grund darüber, auch wenn fibu nicht antwortet; „Erneut
// übergeben“ und „Erledigt“ nennen Mandant und Bindung. FP-A7-17: Darunter stehen
// Kontoauszüge, die fibu abgewiesen oder mit Hinweis übernommen hat.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  findMany: vi.fn(),
  nichtUebergeben: vi.fn(),
  hinweise: vi.fn(),
  hinweisErledigen: vi.fn(),
  erneut: vi.fn(),
  erledigen: vi.fn(),
}));

vi.mock('@/server/fibu/seite', () => ({
  fibuKanzleiSeite: h.seite,
  fibuLesen: h.lesen,
  fibuTenantLesen: (_seite: unknown, fn: (tx: unknown) => unknown) =>
    fn({ client: { findMany: h.findMany } }),
}));
vi.mock('@/server/fibu/uebergabe', () => ({
  nichtUebergebeneBelegeTx: h.nichtUebergeben,
  auszugshinweiseTx: h.hinweise,
}));
vi.mock('../actions', () => ({
  belegErneutUebergebenAction: h.erneut,
  belegErledigenAction: h.erledigen,
  auszugshinweisErledigenAction: h.hinweisErledigen,
}));
vi.mock('@/components/fibu/zustand', () => ({
  FibuZustandHinweis: ({ zustand }: { zustand: { art: string } }) => (
    <p data-fibu-zustand={zustand.art}>Zustand {zustand.art}</p>
  ),
}));

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import FibuWorklistPage from '../page';

const TENANT = '11111111-1111-4111-8111-111111111111';
const M1 = '33333333-3333-4333-8333-333333333331';
const M2 = '33333333-3333-4333-8333-333333333332';
const FREMD = '33333333-3333-4333-8333-333333333339';

const SEITE = {
  ok: true,
  art: 'KANZLEI',
  session: { user: { tenantId: TENANT } },
  akteur: { rechte: ['buchen'] },
  liste: { mandantIds: [M1, M2] },
};

function zeile(mandantId: string, teil: Record<string, unknown> = {}) {
  return {
    mandantId,
    businessUnits: 1,
    draftBatches: 0,
    reviewBatches: 0,
    reviewableByViewer: 0,
    openWorkItems: 0,
    failedExports: 0,
    rejectedPickups: 0,
    openFindings: 0,
    lastPostedAt: null,
    ...teil,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.seite.mockResolvedValue(SEITE);
  h.findMany.mockResolvedValue([
    { id: M1, name: 'Muster GbR' },
    { id: M2, name: 'Beispiel GmbH' },
  ]);
  h.nichtUebergeben.mockResolvedValue({ belege: [], gesamt: 0 });
  h.hinweise.mockResolvedValue({ hinweise: [], gesamt: 0 });
});

afterEach(() => cleanup());

describe('Arbeitsliste /staff/fibu', () => {
  it('liest über arbeitslisteLesen, ergänzt Namen der Konsole, sortiert und zeigt den Berliner Tag', async () => {
    h.lesen.mockResolvedValue({
      ok: true,
      requestId: 'r',
      daten: {
        rows: [
          zeile(M1, {
            reviewableByViewer: 2,
            rejectedPickups: 1,
            lastPostedAt: '2026-12-31T23:30:00.000Z',
          }),
          zeile(M2),
          zeile(FREMD, { openWorkItems: 9 }),
        ],
      },
    });
    render(await FibuWorklistPage());
    expect(h.lesen).toHaveBeenCalledWith(SEITE, ENDPUNKTE.arbeitslisteLesen);
    expect(h.findMany).toHaveBeenCalledWith({
      where: { tenantId: TENANT, id: { in: [M1, M2, FREMD] } },
      select: { id: true, name: true },
    });
    const namen = screen
      .getAllByRole('link')
      .map((a) => a.textContent)
      .filter((t) => /G/.test(t ?? ''));
    expect(namen).toEqual(['Beispiel GmbH', 'Muster GbR']);
    expect(screen.queryByText('9')).toBeNull();
    expect(screen.getByText('01.01.2027')).toBeTruthy();
    expect(screen.getByRole('link', { name: '1' }).getAttribute('href')).toBe(
      `/staff/clients/${M1}/fibu/jahresabschluss`,
    );
    expect(screen.getByRole('link', { name: '2' }).getAttribute('href')).toBe(
      `/staff/clients/${M1}/fibu/buchungen?status=REVIEW`,
    );
  });

  it('A3: zeigt Umsätze, die in keinem Stapel stehen, mit Weg zu den Buchungen', async () => {
    h.lesen.mockResolvedValue({
      ok: true,
      requestId: 'r',
      daten: { rows: [zeile(M1, { freeTransactions: 7 }), zeile(M2)] },
    });
    render(await FibuWorklistPage());
    expect(screen.getByRole('columnheader', { name: 'Ohne Stapel' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '7' }).getAttribute('href')).toBe(
      `/staff/clients/${M1}/fibu/buchungen`,
    );
  });

  it('nennt vielleicht doppelte Umsätze und fehlende Nachweise der Ist-Versteuerung', async () => {
    h.lesen.mockResolvedValue({
      ok: true,
      requestId: 'r',
      daten: {
        rows: [zeile(M1, { possibleDuplicates: 3, cashVatApprovalsWithoutEvidence: 1 }), zeile(M2)],
      },
    });
    render(await FibuWorklistPage());
    expect(screen.getByText('3 vielleicht doppelt')).toBeTruthy();
    expect(
      screen
        .getAllByRole('link', { name: 'Nachweis der Ist-Versteuerung fehlt' })
        .map((link) => link.getAttribute('href')),
    ).toEqual([`/staff/clients/${M1}/fibu/steuern`]);
  });

  it('ohne fibu-Recht kein Aufruf; Zustände des Einstiegs und des Lesens als Hinweis', async () => {
    h.seite.mockResolvedValue({ ...SEITE, akteur: { rechte: [] } });
    render(await FibuWorklistPage());
    expect(screen.getByText(/fehlt Ihnen ein Recht/)).toBeTruthy();
    expect(h.lesen).not.toHaveBeenCalled();
    cleanup();

    h.seite.mockResolvedValue({ ok: false, zustand: { art: 'NICHT_KONFIGURIERT' } });
    render(await FibuWorklistPage());
    expect(screen.getByText('Zustand NICHT_KONFIGURIERT')).toBeTruthy();
    cleanup();

    h.seite.mockResolvedValue(SEITE);
    h.lesen.mockResolvedValue({ ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: null } });
    render(await FibuWorklistPage());
    expect(screen.getByText('Zustand NICHT_ERREICHBAR')).toBeTruthy();
    expect(h.findMany).not.toHaveBeenCalled();
  });

  it('FP-A9-10: nennt nicht übergebene Belege der zugreifbaren Mandanten, auch wenn fibu nicht antwortet', async () => {
    const dokumentId = '44444444-4444-4444-8444-444444444444';
    h.nichtUebergeben.mockResolvedValue({
      gesamt: 51,
      belege: [
        {
          id: 'b1',
          mandant: { id: M1, name: 'Muster A GmbH' },
          dokument: { id: dokumentId, titel: 'Rechnung Beispiel' },
          eingereichtAm: new Date('2026-12-31T23:30:00.000Z'),
          grund: 'Die Finanzbuchführung war nicht erreichbar.',
          versuche: 8,
          abgelehnt: false,
          erneut: 'moeglich',
        },
      ],
    });
    h.lesen.mockResolvedValue({ ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: null } });
    render(await FibuWorklistPage());
    expect(screen.getByText('Zustand NICHT_ERREICHBAR')).toBeTruthy();
    expect(h.nichtUebergeben).toHaveBeenCalledWith(expect.anything(), {
      tenantId: TENANT,
      mandantIds: [M1, M2],
    });
    const abschnitt = within(screen.getByRole('region', { name: /Nicht übergebene Belege/ }));
    expect(abschnitt.getByText('51')).toBeTruthy();
    expect(abschnitt.getByText(/Angezeigt sind die ältesten 1\./)).toBeTruthy();
    expect(abschnitt.getByRole('link', { name: 'Muster A GmbH' }).getAttribute('href')).toBe(
      `/staff/clients/${M1}/fibu/belege`,
    );
    expect(abschnitt.getByRole('link', { name: 'Rechnung Beispiel' }).getAttribute('href')).toBe(
      `/staff/documents/${dokumentId}`,
    );
    expect(abschnitt.getByText('01.01.2027')).toBeTruthy();
    expect(abschnitt.getByText('Die Finanzbuchführung war nicht erreichbar.')).toBeTruthy();
    cleanup();

    // Ohne solche Belege kein Abschnitt; ohne fibu-Recht keine Abfrage.
    h.nichtUebergeben.mockResolvedValue({ belege: [], gesamt: 0 });
    render(await FibuWorklistPage());
    expect(screen.queryByText(/Nicht übergebene Belege/)).toBeNull();
    cleanup();
    h.nichtUebergeben.mockClear();
    h.seite.mockResolvedValue({ ...SEITE, akteur: { rechte: [] } });
    render(await FibuWorklistPage());
    expect(h.nichtUebergeben).not.toHaveBeenCalled();
  });

  it('FP-A7-17: abgewiesene Kontoauszüge und Hinweise stehen eigens und lassen sich erledigen', async () => {
    const hinweis = (id: string, abgewiesen: boolean, text: string) => ({
      id,
      mandant: { id: M1, name: 'Muster A GmbH' },
      dokument: { id: `d-${id}`, titel: `auszug-${id}.csv` },
      eingereichtAm: new Date('2026-12-31T23:30:00.000Z'),
      abgewiesen,
      text,
    });
    h.hinweise.mockResolvedValue({
      gesamt: 70,
      hinweise: [hinweis('h1', true, 'Mehrere Konten.'), hinweis('h2', false, 'Bitte prüfen.')],
    });
    h.hinweisErledigen.mockResolvedValue({ ok: true });
    h.lesen.mockResolvedValue({ ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: null } });
    render(await FibuWorklistPage());
    const abschnitt = screen.getByRole('region', { name: /Hinweise zu Kontoauszügen/ });
    const [, erste, zweite] = within(abschnitt).getAllByRole('row');
    expect(erste!.textContent).toContain('01.01.2027');
    expect(erste!.textContent).toContain('Nicht übernommenMehrere Konten.');
    expect(zweite!.textContent).not.toContain('Nicht übernommen');
    expect(zweite!.textContent).toContain('Bitte prüfen.');
    expect(abschnitt.textContent).toContain('Angezeigt sind die ältesten 2.');
    fireEvent.click(within(abschnitt).getByRole('button', { name: 'Erledigt: auszug-h1.csv' }));
    await waitFor(() => expect(h.hinweisErledigen).toHaveBeenCalled());
    const [mandantId, , daten] = h.hinweisErledigen.mock.calls[0] as [string, unknown, FormData];
    expect([mandantId, daten.get('bindungId')]).toEqual([M1, 'h1']);
  });

  it('FP-A7-16: Fehlt das Bankkonto, führt der Grund zu dessen Einrichtung, neben „Erneut übergeben“', async () => {
    const zeileMit = (id: string, bankkonto: boolean) => ({
      id,
      mandant: { id: M1, name: 'Muster A GmbH' },
      dokument: { id: `d-${id}`, titel: `auszug-${id}.csv` },
      eingereichtAm: new Date('2026-12-01T10:00:00.000Z'),
      grund: 'Für den Kontoauszug fehlt ein Bankkonto.',
      versuche: 1,
      abgelehnt: true,
      bankkonto,
      erneut: 'moeglich',
    });
    h.nichtUebergeben.mockResolvedValue({
      gesamt: 2,
      belege: [zeileMit('b1', true), zeileMit('b2', false)],
    });
    h.lesen.mockResolvedValue({ ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: null } });
    render(await FibuWorklistPage());
    const links = screen.getAllByRole('link', { name: 'Bankkonten von Muster A GmbH öffnen' });
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      `/staff/clients/${M1}/taxone#bankkonten`,
    ]);
    expect(screen.getByRole('button', { name: 'Erneut übergeben: auszug-b1.csv' })).toBeTruthy();
  });

  it('FP-A9-10: erneut übergeben und erledigt senden Mandant und Bindung; Knöpfe je nach Stand', async () => {
    const beleg = (id: string, titel: string, teil: Record<string, unknown>) => ({
      id,
      mandant: { id: M1, name: 'Muster A GmbH' },
      dokument: { id: `d-${id}`, titel },
      eingereichtAm: new Date('2026-12-01T10:00:00.000Z'),
      grund: 'Die Finanzbuchführung hat diesen Beleg abgelehnt.',
      versuche: 7,
      ...teil,
    });
    h.nichtUebergeben.mockResolvedValue({
      gesamt: 3,
      belege: [
        beleg('b1', 'Abgelehnt', { abgelehnt: true, erneut: 'moeglich' }),
        beleg('b2', 'Angefordert', { abgelehnt: false, erneut: 'angefordert' }),
        beleg('b3', 'Mandant ruht', { abgelehnt: false, erneut: null }),
      ],
    });
    h.lesen.mockResolvedValue({ ok: true, requestId: 'r', daten: { rows: [] } });
    h.erneut.mockResolvedValue({ ok: true });
    h.erledigen.mockResolvedValue({ ok: false, error: 'Dieser Beleg hat einen anderen Stand.' });
    render(await FibuWorklistPage());
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Erneut übergeben: Abgelehnt',
      'Erledigt: Abgelehnt',
    ]);
    expect(screen.getByText('Erneute Übergabe angefordert')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Erneut übergeben: Abgelehnt' }));
    await waitFor(() => expect(h.erneut).toHaveBeenCalledTimes(1));
    expect(h.erneut.mock.calls[0]![0]).toBe(M1);
    expect(Object.fromEntries(h.erneut.mock.calls[0]![2] as FormData)).toEqual({ bindungId: 'b1' });
    fireEvent.click(screen.getByRole('button', { name: 'Erledigt: Abgelehnt' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Dieser Beleg hat einen anderen Stand.',
    );
    expect(h.erledigen.mock.calls[0]![0]).toBe(M1);
    expect(Object.fromEntries(h.erledigen.mock.calls[0]![2] as FormData)).toEqual({
      bindungId: 'b1',
    });
  });
});
