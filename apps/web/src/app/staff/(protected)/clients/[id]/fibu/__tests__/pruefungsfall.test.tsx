// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-BP-SIM-001, FIBU-AUDIT-TRAIL-001
// FP-V4-N01: Erledigte Hinweise stehen abgesetzt, nicht als offene Punkte. FP-A3-06: Die
// Schnellprüfung sagt, welche Bestände sie nicht gelesen hat. FP-A4-06: Eine ungültige
// Prüfkette steht voran. Geprüft wird am Einstieg, der Seite „Simulierte Betriebsprüfung“.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ daten: {} as Record<string, unknown> }));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('@/server/auth/rbac', () => ({ hasStaffPermission: () => false }));
vi.mock('@/server/fibu/prueferkonto', () => ({
  PRUEFERKONTO_RECHT: 'FIBU_AUDITOR_MANAGE',
  prueferkontenLesenTx: vi.fn(),
}));
vi.mock('@/components/fibu/zustand', () => ({ FibuZustandHinweis: () => <p>Zustand</p> }));
vi.mock('@/server/fibu/zustand', () => ({ auftragFehlerText: (code: string) => code }));
vi.mock('../_components/auditor-access', () => ({ AuditorGrantForm: () => null }));
vi.mock('../pruefung/freigaben', () => ({ AuditorGrantList: () => null }));
vi.mock('../_aktionen/auswertungen', () => ({ pruefungAnfordernAction: vi.fn() }));
vi.mock('@/server/fibu/seite', () => {
  const lesen = async (_seite: unknown, endpunkt: { name: string }) => ({
    ok: true,
    daten: h.daten[endpunkt.name],
  });
  return {
    fibuMandantSeite: async (id: string) => ({
      ok: true,
      akteur: { rechte: ['buchen'] },
      mandantId: id,
      mandant: { name: 'Beispiel GmbH' },
      session: { user: { tenantId: 'tenant-a' } },
    }),
    fibuLesen: lesen,
    fibuLesenOptional: lesen,
    fibuTenantLesen: vi.fn(),
  };
});

import { PruefungenAntwortSchema } from '@taxtronik/fibu-contract';
import FibuAuditPage from '../pruefung/page';

const uuid = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;
const hinweis = (n: number, teil: object = {}) => ({
  id: uuid(n),
  testId: 'source-without-booking',
  title: `Hinweis ${n}`,
  explanation: `Erklärung ${n}.`,
  status: 'OPEN',
  ruleRisk: 60,
  reach: 1,
  potentialTaxAmount: null,
  ...teil,
});

async function zeige(teil: { findings?: object[] } & Record<string, unknown>) {
  h.daten = {
    uebersichtLesen: { ledger: {}, units: [], fiscalYears: [] },
    pruefungenLesen: PruefungenAntwortSchema.parse({
      page: 1,
      pageSize: 20,
      total: 1,
      truncated: false,
      cases: [
        {
          id: uuid(900),
          label: 'Schnellprüfung 2026-12-01 bis 2026-12-31',
          status: 'COMPLETE',
          periodFrom: '2026-12-01',
          periodTo: '2026-12-31',
          mode: 'QUICK',
          // 23:30 UTC ist in Berlin schon der nächste Tag.
          createdAt: '2026-12-31T23:30:00.000Z',
          snapshots: 1,
          snapshotList: [],
          findings: [],
          potentialTaxTotal: '0.00',
          openPotentialTaxTotal: '0.00',
          ...teil,
        },
      ],
    }),
  };
  render(
    await FibuAuditPage({
      params: Promise.resolve({ id: uuid(1) }),
      searchParams: Promise.resolve({}),
    }),
  );
  return within(screen.getByRole('article'));
}

beforeEach(() => {
  h.daten = {};
});
afterEach(() => cleanup());

describe('Hinweise eines Prüfungsfalls', () => {
  it('nennt den Zeitraum im Titel als deutsches Datum', async () => {
    const fall = await zeige({});
    expect(fall.getByRole('heading').textContent).toContain(
      'Schnellprüfung 01.12.2026 bis 31.12.2026',
    );
  });

  it('FP-V4-N01: erledigte Hinweise stehen zugeklappt unter den offenen, ohne Risiko', async () => {
    const fall = await zeige({
      findings: [
        hinweis(1),
        hinweis(2, {
          status: 'RESOLVED',
          explanation: 'Erledigt laut Prüfung mit Stichtag 15.12.2026.',
        }),
      ],
    });
    const erledigt = fall.getByText('Erledigte Hinweise (1)').closest('details')!;
    expect(erledigt.open).toBe(false);
    expect(within(erledigt).getByText('Hinweis 2')).toBeTruthy();
    expect(erledigt.textContent).not.toContain('Risiko');
    expect(within(erledigt).queryByText('Hinweis 1')).toBeNull();
    expect(fall.getByText('Risiko 60')).toBeTruthy();
  });

  it('FP-V4-N01: nur erledigte Hinweise heißt „Keine offenen Hinweise“', async () => {
    const fall = await zeige({ findings: [hinweis(2, { status: 'RESOLVED' })] });
    expect(fall.getByText('Keine offenen Hinweise.')).toBeTruthy();
  });

  it('FP-V4-N01: Zahlen gewechselter und nicht aufgeführter Hinweise sind keine Hinweise', async () => {
    const sammel = { status: 'RESOLVED', ruleRisk: 0 };
    const fall = await zeige({
      findings: [
        hinweis(3, {
          ...sammel,
          testId: 'fortgefuehrt',
          title: 'Fortgeführte Hinweise',
          explanation: '7 Hinweise dieser Prüfung stehen in einer neueren Prüfung.',
          reach: 7,
        }),
        hinweis(4, {
          ...sammel,
          testId: 'nicht-aufgefuehrt',
          title: 'Weitere Hinweise',
          explanation: '12 weitere Hinweise dieser Prüfung sind hier nicht aufgeführt.',
          reach: 12,
        }),
      ],
    });
    expect(fall.getByText(/7 Hinweise dieser Prüfung stehen in einer neueren/)).toBeTruthy();
    expect(fall.getByText(/12 weitere Hinweise dieser Prüfung sind hier nicht/)).toBeTruthy();
    expect(fall.queryByText(/Erledigte Hinweise/)).toBeNull();
    expect(fall.queryByText(/Regel fortgefuehrt/)).toBeNull();
  });

  it('FP-A4-06: eine ungültige Prüfkette steht voran und außerhalb des Regelkatalogs', async () => {
    const fall = await zeige({
      findings: [
        hinweis(1),
        hinweis(5, {
          testId: 'audit-trail-integrity',
          title: 'Prüfkette ungültig',
          ruleRisk: 100,
          reach: 2,
        }),
      ],
    });
    const kette = fall.getByText('Prüfkette ungültig').closest('.alert-error')!;
    expect(kette.textContent).toContain('Kein Hinweis aus dem Regelkatalog');
    const regel = fall.getByText('Hinweis 1');
    expect(kette.compareDocumentPosition(regel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fall.queryByText(/Regel audit-trail-integrity/)).toBeNull();
  });
});

describe('Umfang und Stand einer Prüfung', () => {
  it.each([
    ['QUICK', 'Schnellprüfung ·', /Zu Belegen, Steuerdaten, Meldungen und Anlagen sagt/],
    ['FULL', 'Vollprüfung ·', /Gelesen wurden Quelldatensätze, Buchungen, Belege/],
    [null, 'Prüfungsart nicht vermerkt ·', /Welche Bestände diese Prüfung gelesen hat, ist/],
  ])('FP-A3-06: nennt die nicht gelesenen Bestände (%s)', async (mode, art, text) => {
    const fall = await zeige({ mode });
    expect(fall.getByText(text)).toBeTruthy();
    const kopf = fall.getByText(/angelegt am/).textContent;
    expect(kopf).toContain(art);
    expect(kopf).toContain('01.01.2027');
    expect(fall.getByText('Keine Hinweise.')).toBeTruthy();
  });

  it('nennt die Zahlen des jüngsten Bestands und was er nicht gelesen hat', async () => {
    const bestand = (n: number, sourceCoverage: object | null) => ({
      id: uuid(n),
      createdAt: '2026-12-31T10:00:00.000Z',
      asOf: '2026-12-31T10:00:00.000Z',
      effectiveTo: '2026-12-31',
      content: 'AVAILABLE',
      sourceCoverage,
    });
    const leer = { documents: null, taxFacts: null, returnSnapshots: null, assets: null };
    const fall = await zeige({
      // Die Art allein versprach auch Belege und Anlagen.
      mode: 'FULL',
      snapshots: 2,
      snapshotList: [
        bestand(801, { ...leer, sourceRecords: 1200, journalEntries: 0 }),
        bestand(800, { ...leer, sourceRecords: 1, journalEntries: 1 }),
      ],
    });
    expect(fall.getByText(/^Gelesen wurden/).textContent).toBe(
      'Gelesen wurden Quelldatensätze (1.200) und Buchungen (0). Nicht gelesen: Belege, Steuerdaten, Meldungen und Anlagen; dazu sagt diese Prüfung nichts.',
    );
  });

  it('nennt die Steuerwirkung der offenen Hinweise, erledigte getrennt', async () => {
    const fall = await zeige({ potentialTaxTotal: '500.00', openPotentialTaxTotal: '120.00' });
    expect(fall.getByText(/angelegt am/).textContent).toMatch(
      /der offenen Hinweise 120,00\s€, mit erledigten 500,00\s€/,
    );
  });

  it.each([
    ['FAILED', /fehlgeschlagen und hat kein Ergebnis/],
    ['RUNNING', /Das Ergebnis steht noch aus/],
  ])('ohne Ergebnis heißt es nicht „Keine Hinweise“ (%s)', async (status, text) => {
    const fall = await zeige({ status });
    expect(fall.getByText(text)).toBeTruthy();
    expect(fall.queryByText('Keine Hinweise.')).toBeNull();
    expect(fall.queryByText(/Gelesen wurden/)).toBeNull();
  });
});
