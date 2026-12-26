// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-UNIT-001, FIBU-AUDIT-TRAIL-001
// Übersicht der Buchhaltung: was ohne Hinweis falsch verstanden würde.
// FP-A2-09: Ohne Umsatzsteuerjahr fehlen Voranmeldungen in der Fristenliste; die
// Übersicht nennt das Jahr und führt zur Anlage. FP-A4-06: Eine ungültige oder nicht
// prüfbare Prüfkette steht sichtbar mit dem Satz des Dienstes da.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ daten: {} as object, rechte: ['buchen', 'verwalten'] }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/fibu/zustand', () => ({
  TonBadge: ({ zustand }: { zustand: { text: string } }) => <span>{zustand.text}</span>,
  FibuZustandHinweis: () => <p>Zustand</p>,
}));
vi.mock('@/server/fibu/seite', () => ({
  fibuMandantSeite: async () => ({
    ok: true,
    akteur: { rechte: h.rechte },
    mandant: { name: 'Beispiel GmbH' },
  }),
  fibuLesen: async () => ({ ok: true, daten: h.daten }),
}));
vi.mock('../_components/setup-form', () => ({ SetupForm: () => null }));

import { UebersichtAntwortSchema } from '@taxtronik/fibu-contract';
import FibuOverviewPage from '../page';

const MANDANT = '33333333-3333-4333-8333-333333333333';
const EINSTELLUNGEN = `/staff/clients/${MANDANT}/fibu/einstellungen`;

async function zeige(teil: object, rechte = ['buchen', 'verwalten']) {
  h.rechte = rechte;
  h.daten = UebersichtAntwortSchema.parse({
    ledger: { legalForm: null, createdAt: '2026-01-02T09:00:00.000Z' },
    units: [],
    fiscalYears: [],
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
    ...teil,
  });
  render(await FibuOverviewPage({ params: Promise.resolve({ id: MANDANT }) }));
}

afterEach(() => cleanup());

describe('FP-A2-09: Kalenderjahre ohne Umsatzsteuerjahr', () => {
  const hinweis = () => screen.queryByRole('region', { name: 'Fehlende Umsatzsteuerjahre' });

  it('nennt sie bei den Fristen und führt je Jahr zur Anlage', async () => {
    await zeige({ vatYearsMissing: [2026, 2027] });
    const bereich = within(hinweis()!);
    expect(hinweis()?.textContent).toContain(
      'Für 2026 und 2027 ist kein Umsatzsteuerjahr angelegt.',
    );
    expect(hinweis()?.textContent).toContain('Voranmeldungen und der Sondervorauszahlung');
    expect(bereich.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      `${EINSTELLUNGEN}?ustjahr=2026#umsatzsteuerjahre`,
      `${EINSTELLUNGEN}?ustjahr=2027#umsatzsteuerjahre`,
    ]);
  });

  it('ohne das Recht „Verwalten“ steht dort, wer es anlegen darf', async () => {
    await zeige({ vatYearsMissing: [2027] }, ['buchen']);
    expect(within(hinweis()!).queryByRole('link')).toBeNull();
    expect(hinweis()?.textContent).toContain('Für 2027 ist kein Umsatzsteuerjahr');
    expect(hinweis()?.textContent).toContain('„Verwalten“');
  });

  it('kein Hinweis, wenn keines fehlt', async () => {
    await zeige({ vatYearsMissing: [] });
    expect(hinweis()).toBeNull();
    cleanup();
    await zeige({});
    expect(hinweis()).toBeNull();
  });
});

describe('Gestattung der Ist-Versteuerung ohne Nachweis', () => {
  it('sagt, dass sie das Festschreiben aufhält, und führt zu den Steuern', async () => {
    await zeige({ cashVatApprovalsWithoutEvidence: 1 });
    const link = screen.getByRole('link', { name: 'Zur Ist-Versteuerung' });
    expect(link.getAttribute('href')).toBe(`/staff/clients/${MANDANT}/fibu/steuern`);
    expect(link.closest('p')?.textContent).toContain('erst festschreiben, wenn');
    cleanup();
    await zeige({ cashVatApprovalsWithoutEvidence: 0 });
    expect(screen.queryByRole('link', { name: 'Zur Ist-Versteuerung' })).toBeNull();
  });
});

describe('FP-A4-06: Stand der Prüfkette', () => {
  const stand = {
    // 23:30 UTC ist in Berlin schon der nächste Tag.
    checkedAt: '2026-12-31T23:30:00.000Z',
    valid: true,
    checkedThrough: 120,
    sealedThrough: 118,
    note: null,
  };

  it('zeigt den Satz des Dienstes, sobald die Kette ungültig oder nicht prüfbar ist', async () => {
    const note =
      'Die Prüfkette des Mandanten ist ungültig (Position 12): Bitte die Ursache klären.';
    await zeige({ auditTrail: { ...stand, valid: false, note } });
    const meldung = screen.getByRole('alert', { name: 'Prüfkette' });
    expect(meldung.textContent).toContain(note);
    expect(meldung.textContent).toContain('Geprüft am 01.01.2027');
    expect(within(meldung).getByRole('link', { name: 'Zur Prüfung' }).getAttribute('href')).toBe(
      `/staff/clients/${MANDANT}/fibu/pruefung`,
    );
    expect(screen.queryByText(/ohne Abweichung/)).toBeNull();
  });

  it('nennt eine Störung auch ohne Satz des Dienstes', async () => {
    await zeige({ auditTrail: { ...stand, valid: false } });
    expect(screen.getByRole('alert', { name: 'Prüfkette' }).textContent).toContain(
      'ungültig oder lässt sich nicht vollständig prüfen',
    );
  });

  it('nennt die letzte Prüfung ohne Abweichung; vor der ersten steht das da', async () => {
    await zeige({ auditTrail: stand });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      screen.getByText(/Prüfkette zuletzt geprüft am 01\.01\.2027.*ohne Abweichung/),
    ).toBeTruthy();
    cleanup();
    await zeige({ auditTrail: null });
    expect(screen.getByText(/noch nicht geprüft/)).toBeTruthy();
  });
});
