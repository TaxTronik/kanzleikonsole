// @vitest-environment jsdom
// Fachkatalog: FIBU-AKTEUR-001, FIBU-NACHWEIS-001
// F6 (ADR 0016): Arbeitsliste /staff/fibu. Einstieg fibuKanzleiSeite (Akteur
// ohne Mandant, Mandantenliste der Konsole), Lesen über arbeitslisteLesen;
// Namen der Mandanten ergänzt die Konsole, Zeilen zu Mandanten, die sie nicht
// kennt, erscheinen nicht. „Zuletzt festgeschrieben“ ist der Berliner Tag
// (31.12.2026 23:30 UTC → 01.01.2027). Zustände ohne Daten zeigen den festen
// Hinweis. Die Zahl „Zur Freigabe“ (Vertragsregel FIBU-POST-FOUREYES-001 von
// fibu) berechnet fibu. FP-A9-10: Belege, die fibu nicht übernommen hat, stehen
// mit Mandant, Beleg und Grund darüber, auch wenn fibu nicht antwortet.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  findMany: vi.fn(),
  nichtUebergeben: vi.fn(),
}));

vi.mock('@/server/fibu/seite', () => ({
  fibuKanzleiSeite: h.seite,
  fibuLesen: h.lesen,
  fibuTenantLesen: (_seite: unknown, fn: (tx: unknown) => unknown) =>
    fn({ client: { findMany: h.findMany } }),
}));
vi.mock('@/server/fibu/uebergabe', () => ({ nichtUebergebeneBelegeTx: h.nichtUebergeben }));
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
});
