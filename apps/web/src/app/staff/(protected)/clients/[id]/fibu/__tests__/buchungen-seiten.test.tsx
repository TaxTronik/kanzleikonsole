// @vitest-environment jsdom
// Fachkatalog: FIBU-UNIT-001
// Fachkatalog: FIBU-POST-FOUREYES-001
// Fachkatalog: FIBU-POST-STEPUP-001
// Fachkatalog: FIBU-POST-IMMUTABLE-001
// Fachkatalog: FIBU-AKTEUR-001
//
// Seiten des Bereichs Buchungen (F6) am Einstieg: Die Seite liest über
// `fibuMandantSeite`/`fibuLesen` (Doppel), rendert die echten Komponenten und
// übergibt den Berliner Kalendertag des Servers. Die Uhr steht auf
// 31.12.2026 23:30 UTC: In UTC ist noch der 31.12.2026, in Berlin schon der
// 01.01.2027 (FIBU-UNIT-001). Geprüft wird, was die Konsole entscheidet:
// Vorbelegungen vor der ersten Eingabe innerhalb der Feldgrenzen, Jahr des
// Buchungskatalogs, Statusfilter, Bedienelemente nach Rechten, Titel der
// Belege aus der Konsole, feste Texte statt Texten des Dienstes und die
// Verdrahtung des Festschreibens mit erneuter Anmeldung. Die Entwurfslogik
// selbst (`entwurf.ts`) ist im fibu-Repo getestet.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { z } from 'zod';
import type { UebersichtAntwortSchema } from '@taxtronik/fibu-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Uebersicht = z.output<typeof UebersichtAntwortSchema>;

const h = vi.hoisted(() => ({
  rechte: ['buchen', 'festschreiben'] as string[],
  leitung: false,
  lesen: vi.fn(),
  titel: vi.fn(),
  router: { refresh: vi.fn(), push: vi.fn() },
  aktionen: {
    stapelAnlegenAction: vi.fn(),
    stapelBefuellenAction: vi.fn(),
    vorgangBuchenAction: vi.fn(),
    buchungErfassenAction: vi.fn(),
    buchungLoeschenAction: vi.fn(),
    stapelEinreichenAction: vi.fn(),
    stapelZurueckgebenAction: vi.fn(),
    stapelFestschreibenAction: vi.fn(),
    berichtigungBestaetigenAction: vi.fn(),
    buchungStornierenAction: vi.fn(),
  },
  stepUp: [] as string[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => h.router,
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.ComponentProps<'a'>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (action: string, run: () => Promise<unknown>) => {
    h.stepUp.push(action);
    return run();
  },
}));
vi.mock('@/components/ui/modal', async (original) => ({
  ...(await original<typeof import('@/components/ui/modal')>()),
  confirmDialog: async () => true,
}));
// Server-Anzeige der Zustände (lädt Logger und Akteur): hier ein schlichtes Doppel.
vi.mock('@/components/fibu/zustand', () => ({
  TonBadge: ({ zustand }: { zustand: { text: string } }) => <span>{zustand.text}</span>,
  FibuZustandHinweis: ({ zustand }: { zustand: { art: string } }) => (
    <p data-fibu-zustand={zustand.art}>Zustand</p>
  ),
}));
vi.mock('@/server/fibu/seite', () => ({
  fibuMandantSeite: async (id: string) => ({
    ok: true,
    art: 'MANDANT',
    akteur: { rechte: h.rechte, ltg: h.leitung },
    mandantId: id,
    mandant: { id, name: 'Beispiel GmbH', datevNo: null },
    session: { user: { tenantId: 'tenant-a', staffId: 'staff-a' } },
    basis: `/staff/clients/${id}/fibu`,
  }),
  fibuLesen: h.lesen,
}));
vi.mock('../_aktionen/buchen', () => h.aktionen);
vi.mock('../_aktionen/belege', () => ({ belegeSuchenAction: vi.fn() }));
vi.mock('../buchungen/[batchId]/belegtitel', () => ({ belegtitelLesen: h.titel }));

import FibuBatchesPage from '../buchungen/page';
import FibuBatchPage from '../buchungen/[batchId]/page';
import { postingBlocker, VIER_AUGEN_SPERRE } from '../buchungen/[batchId]/_workbench/batch-header';
import { correctionPrefill } from '../buchungen/[batchId]/_workbench/correction-prefill';
import {
  arbeitsposten,
  beleg,
  BETRIEB,
  buchung,
  BUCHUNG,
  DOK_FREI,
  DOK_OHNE,
  DOK_TITEL,
  KATALOG,
  PERSON,
  POSTEN,
  SHA,
  STAPEL,
  stapel,
  storno,
} from './werkbank-daten';

const MANDANT = '11111111-1111-4111-8111-111111111111';

// ------------------------------------------------------------------ Daten

function wirtschaftsjahr(year: number, startsOn: string, endsOn: string, locked = false) {
  return {
    id: `88888888-8888-4888-8888-88888888${String(year).padStart(4, '0')}`,
    businessUnitId: BETRIEB,
    year,
    startsOn,
    endsOn,
    bookingPeriodMode: 'MONTHLY',
    filingByTaxAdvisor: false,
    lockedAt: locked ? '2026-12-01T10:00:00.000Z' : null,
    lockReason: null,
  };
}

function uebersicht(fiscalYears: Uebersicht['fiscalYears'], eingerichtet = true): Uebersicht {
  return {
    ledger: eingerichtet ? { legalForm: null, createdAt: '2026-01-02T09:00:00.000Z' } : null,
    units: [
      {
        id: BETRIEB,
        name: 'Beispiel GmbH',
        shortName: null,
        kind: null,
        fiscalYearStartMonth: 1,
        profitMethod: 'EUER',
        datevConsultantNumber: null,
        datevClientNumber: null,
        datevAccountLength: 4,
        active: true,
      },
    ],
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
    auditTrail: null,
  };
}

// ---------------------------------------------------------------- Ablauf

/** Antworten von `fibuLesen` je Endpunkt. */
function dienstAntwortet(daten: Record<string, unknown>) {
  h.lesen.mockImplementation(async (_seite: unknown, endpunkt: { name: string }) =>
    Object.hasOwn(daten, endpunkt.name)
      ? { ok: true, daten: daten[endpunkt.name], requestId: null }
      : { ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: null } },
  );
}

function aufrufeVon(name: string): Array<{ params?: unknown; query?: unknown }> {
  return h.lesen.mock.calls
    .filter(([, endpunkt]) => (endpunkt as { name: string }).name === name)
    .map(([, , eingabe]) => (eingabe ?? {}) as { params?: unknown; query?: unknown });
}

async function listenseite(searchParams: Record<string, string> = {}) {
  const ui = await FibuBatchesPage({
    params: Promise.resolve({ id: MANDANT }),
    searchParams: Promise.resolve(searchParams),
  });
  return render(ui);
}

async function werkbank() {
  const ui = await FibuBatchPage({ params: Promise.resolve({ id: MANDANT, batchId: STAPEL }) });
  return render(ui);
}

function feld(name: string): HTMLInputElement | HTMLSelectElement {
  return screen.getByLabelText(name) as HTMLInputElement | HTMLSelectElement;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-31T23:30:00.000Z'));
  h.rechte = ['buchen', 'festschreiben'];
  h.leitung = false;
  h.stepUp.length = 0;
  h.lesen.mockReset();
  h.titel.mockReset();
  h.titel.mockResolvedValue({});
  for (const aktion of Object.values(h.aktionen)) aktion.mockReset();
  h.router.refresh.mockReset();
  h.router.push.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Uhr der Prüfung', () => {
  it('steht auf einem Zeitpunkt mit verschiedenen Tagen in UTC und Berlin', () => {
    expect(new Date().toISOString().slice(0, 10)).toBe('2026-12-31');
  });
});

describe('Stapelliste: neuer Periodenstapel (FIBU-UNIT-001)', () => {
  it('wählt Wirtschaftsjahr und Zeitraum des Berliner Tages vor (01.01.2027, nicht UTC)', async () => {
    dienstAntwortet({
      uebersichtLesen: uebersicht([
        wirtschaftsjahr(2027, '2027-01-01', '2027-12-31'),
        wirtschaftsjahr(2026, '2026-01-01', '2026-12-31'),
      ]),
      stapelListeLesen: { batches: [] },
    });
    await listenseite();
    expect(feld('Wirtschaftsjahr').value).toBe('2027');
    expect(feld('Zeitraum').value).toBe('2027-01');
    expect(feld('Bezeichnung')).toHaveProperty('placeholder', 'Buchungen Januar 2027');
  });

  it('wählt bei abweichendem Wirtschaftsjahr den Monat des Berliner Tages', async () => {
    dienstAntwortet({
      uebersichtLesen: uebersicht([wirtschaftsjahr(2026, '2026-07-01', '2027-06-30')]),
      stapelListeLesen: { batches: [] },
    });
    await listenseite();
    expect(feld('Wirtschaftsjahr').value).toBe('2026');
    expect(feld('Zeitraum').value).toBe('2027-01');
  });

  it('bestätigt nach dem Löschen eines Entwurfs, dass seine Transaktionen frei sind', async () => {
    dienstAntwortet({ uebersichtLesen: uebersicht([]), stapelListeLesen: { batches: [] } });
    await listenseite({ geloescht: '1' });
    expect(screen.getByText(/Der Stapel ist gelöscht/)).toBeTruthy();
  });

  it('bietet gesperrte Wirtschaftsjahre nicht an und fällt auf den ersten Zeitraum zurück', async () => {
    dienstAntwortet({
      uebersichtLesen: uebersicht([
        wirtschaftsjahr(2027, '2027-01-01', '2027-12-31', true),
        wirtschaftsjahr(2026, '2026-01-01', '2026-12-31'),
      ]),
      stapelListeLesen: { batches: [] },
    });
    await listenseite();
    const jahre = within(feld('Wirtschaftsjahr')).getAllByRole('option');
    expect(jahre.map((option) => option.getAttribute('value'))).toEqual(['2026']);
    expect(feld('Zeitraum').value).toBe('2026-01');
  });

  it('sendet den vorgewählten Zeitraum an stapelAnlegen und öffnet die Werkbank', async () => {
    dienstAntwortet({
      uebersichtLesen: uebersicht([wirtschaftsjahr(2027, '2027-01-01', '2027-12-31')]),
      stapelListeLesen: { batches: [] },
    });
    h.aktionen.stapelAnlegenAction.mockResolvedValue({
      ok: true,
      batchId: STAPEL,
      assignedWorkItems: 4,
    });
    await listenseite();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stapel anlegen' }));
    });
    expect(h.aktionen.stapelAnlegenAction).toHaveBeenCalledWith(MANDANT, {
      businessUnitId: BETRIEB,
      fiscalYear: 2027,
      label: 'Buchungen Januar 2027',
      periodFrom: '2027-01-01',
      periodTo: '2027-01-31',
      autoPopulate: true,
    });
    expect(h.router.push).toHaveBeenCalledWith(
      `/staff/clients/${MANDANT}/fibu/buchungen/${STAPEL}`,
    );
  });
});

describe('Stapelliste: Filter, Rechte, Einrichtung', () => {
  it('reicht nur gültige Statuswerte als Filter an stapelListeLesen weiter', async () => {
    dienstAntwortet({
      uebersichtLesen: uebersicht([]),
      stapelListeLesen: { batches: [] },
    });
    await listenseite({ status: 'REVIEW' });
    await listenseite({ status: 'GELOESCHT' });
    expect(aufrufeVon('stapelListeLesen').map((eingabe) => eingabe.query)).toEqual([
      { status: 'REVIEW' },
      // Für die Erkennung eines Nachtrags, unabhängig vom Filter.
      { status: 'POSTED' },
      {},
    ]);
  });

  it('zeigt die Stapelanlage nur mit dem Recht „Buchen“ und Personen mit Namen', async () => {
    h.rechte = ['festschreiben'];
    dienstAntwortet({
      uebersichtLesen: uebersicht([wirtschaftsjahr(2027, '2027-01-01', '2027-12-31')]),
      stapelListeLesen: { batches: [{ ...stapel().batch }] },
    });
    await listenseite();
    expect(screen.queryByRole('button', { name: 'Stapel anlegen' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Buchungen Dezember 2026' })).toHaveProperty(
      'href',
      expect.stringContaining(`/fibu/buchungen/${STAPEL}`),
    );
    expect(screen.getByText('Anna Muster · Anna Muster · –')).toBeTruthy();
  });

  it('zeigt ohne eingerichtete Buchhaltung nur den Hinweis, keine Stapelliste', async () => {
    dienstAntwortet({ uebersichtLesen: uebersicht([], false), stapelListeLesen: { batches: [] } });
    await listenseite();
    expect(screen.getByText(/noch keine Buchhaltung eingerichtet/)).toBeTruthy();
    expect(screen.queryByText(/Keine Buchungsstapel/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stapel anlegen' })).toBeNull();
  });

  it('FP-A9-14: fragt Übersicht und Stapel gleichzeitig ab', async () => {
    const antworten: Record<string, unknown> = {
      uebersichtLesen: uebersicht([]),
      stapelListeLesen: { batches: [] },
    };
    const offen = new Map<string, () => void>();
    h.lesen.mockImplementation(
      (_seite: unknown, endpunkt: { name: string }) =>
        new Promise((fertig) => {
          offen.set(endpunkt.name, () =>
            fertig({ ok: true, daten: antworten[endpunkt.name], requestId: null }),
          );
        }),
    );
    const seite = listenseite();
    await vi.waitFor(() =>
      expect([...offen.keys()].sort()).toEqual(['stapelListeLesen', 'uebersichtLesen']),
    );
    for (const beantworten of offen.values()) beantworten();
    await seite;
    expect(screen.getByText(/Keine Buchungsstapel/)).toBeTruthy();
  });
});

describe('Werkbank: Vorbelegungen am Berliner Tag (FIBU-UNIT-001)', () => {
  it('begrenzt das Buchungsdatum der manuellen Buchung auf den Stapelzeitraum', async () => {
    dienstAntwortet({ stapelLesen: stapel(), buchungskatalogLesen: KATALOG });
    await werkbank();
    expect(aufrufeVon('stapelLesen')[0]?.params).toEqual({ stapelId: STAPEL });
    expect(aufrufeVon('buchungskatalogLesen')[0]?.query).toEqual({ jahr: '2026' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Manuelle Buchung' }));
    });
    const datum = feld('Buchungsdatum') as HTMLInputElement;
    // Berlin 01.01.2027 liegt hinter dem Zeitraum: Vorgabe ist dessen Ende.
    expect(datum.value).toBe('2026-12-31');
    expect(datum.min).toBe('2026-12-01');
    expect(datum.max).toBe('2026-12-31');
  });

  it('nimmt ohne Zeitraum den Berliner Tag und das Berliner Jahr für den Katalog', async () => {
    dienstAntwortet({
      stapelLesen: stapel({ fiscalYear: null, periodFrom: null, periodTo: null }),
      buchungskatalogLesen: KATALOG,
    });
    await werkbank();
    expect(aufrufeVon('buchungskatalogLesen')[0]?.query).toEqual({ jahr: '2027' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Manuelle Buchung' }));
    });
    const datum = feld('Buchungsdatum') as HTMLInputElement;
    expect(datum.value).toBe('2027-01-01');
    expect(datum.min).toBe('');
    expect(datum.max).toBe('');
  });

  it('belegt das Buchungsdatum einer Transaktion innerhalb des Zeitraums vor', async () => {
    dienstAntwortet({
      stapelLesen: stapel(
        { workItems: 1, openWorkItems: 1 },
        { workItems: [arbeitsposten('2026-11-28')] },
      ),
      buchungskatalogLesen: KATALOG,
    });
    await werkbank();
    const editor = screen.getByRole('form', { name: 'Buchung der Transaktion' });
    const datum = within(editor).getByLabelText('Buchungsdatum') as HTMLInputElement;
    expect(datum.value).toBe('2026-12-01');
    expect(datum.min).toBe('2026-12-01');
    expect(datum.max).toBe('2026-12-31');
  });
});

describe('Werkbank: Belege mit Titeln der Konsole', () => {
  it('zeigt Titel aus der Konsole und bietet nur sichtbare Belege an', async () => {
    dienstAntwortet({
      stapelLesen: stapel(
        { workItems: 1, openWorkItems: 1 },
        {
          workItems: [arbeitsposten('2026-12-10')],
          documents: [beleg(DOK_TITEL), beleg(DOK_OHNE), beleg(DOK_FREI)],
        },
      ),
      buchungskatalogLesen: KATALOG,
    });
    h.titel.mockResolvedValue({
      [DOK_TITEL]: 'Rechnung Beispiel GmbH',
      [DOK_FREI]: 'Quittung Max Mustermann',
    });
    await werkbank();
    // Referenzen mit Version für die Bindungsprüfung; Vorschläge laufen darüber mit.
    expect(h.titel.mock.calls[0]?.[1]).toEqual([
      { dokumentId: DOK_TITEL, versionId: DOK_TITEL, sha256: SHA },
      { dokumentId: DOK_OHNE, versionId: DOK_OHNE, sha256: SHA },
      { dokumentId: DOK_FREI, versionId: DOK_FREI, sha256: SHA },
    ]);
    const zugeordnet = screen.getByRole('list', { name: 'Zugeordnete Belege' });
    expect(within(zugeordnet).getByText('Rechnung Beispiel GmbH')).toBeTruthy();
    expect(within(zugeordnet).getByText('Beleg nicht verfügbar')).toBeTruthy();
    const auswahl = within(screen.getByRole('list', { name: 'Belege zur Auswahl' }));
    expect(auswahl.getAllByRole('button').map((knopf) => knopf.getAttribute('aria-label'))).toEqual(
      ['Beleg Quittung Max Mustermann zuordnen'],
    );
  });
});

describe('Werkbank: Festschreiben (FIBU-POST-FOUREYES-001, FIBU-POST-STEPUP-001)', () => {
  it('zeigt die Vier-Augen-Sperre mit festem Text statt des Textes des Dienstes', async () => {
    dienstAntwortet({
      stapelLesen: stapel(
        {},
        {
          fourEyes: {
            viewerCreated: true,
            viewerSubmitted: true,
            allowed: false,
            selfApproval: false,
            reason: 'Text des Dienstes',
          },
        },
      ),
      buchungskatalogLesen: KATALOG,
    });
    await werkbank();
    expect(screen.getByRole('button', { name: 'Festschreiben' })).toHaveProperty('disabled', true);
    expect(screen.getByText(`Festschreiben gesperrt: ${VIER_AUGEN_SPERRE}`)).toBeTruthy();
    expect(screen.queryByText(/Text des Dienstes/)).toBeNull();
  });

  it('schreibt mit erneuter Anmeldung FIBU_BATCH_POST und der Version des Stapels fest', async () => {
    dienstAntwortet({ stapelLesen: stapel(), buchungskatalogLesen: KATALOG });
    h.aktionen.stapelFestschreibenAction.mockResolvedValue({
      ok: true,
      status: 'POSTED',
      version: 4,
      selfApproved: false,
      taxFactCount: 1,
      journalNumbers: 1,
    });
    await werkbank();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Festschreiben' }));
    });
    expect(h.stepUp).toEqual(['FIBU_BATCH_POST']);
    expect(h.aktionen.stapelFestschreibenAction).toHaveBeenCalledWith(MANDANT, {
      batchId: STAPEL,
      body: { expectedVersion: 3 },
    });
    expect(
      screen.getByText('Der Stapel ist festgeschrieben: 1 Journalnummer(n), 1 Steuerfakt(en).'),
    ).toBeTruthy();
  });

  it('nennt nach dem Festschreiben Voranmeldungen, die neu zu berechnen sind (A6)', async () => {
    dienstAntwortet({ stapelLesen: stapel(), buchungskatalogLesen: KATALOG });
    const geprueft = '13131313-1313-4313-8313-131313131311';
    const abgegeben = '13131313-1313-4313-8313-131313131312';
    h.aktionen.stapelFestschreibenAction.mockResolvedValue({
      ok: true,
      status: 'POSTED',
      version: 4,
      selfApproved: true,
      taxFactCount: 1,
      journalNumbers: 1,
      outdatedReturns: [
        {
          snapshotId: geprueft,
          returnType: 'VAT_ADVANCE',
          period: '2026-12',
          revision: 1,
          status: 'REVIEWED',
        },
        {
          snapshotId: abgegeben,
          returnType: 'VAT_ADVANCE',
          period: '2026-Q3',
          revision: 2,
          status: 'SUBMITTED',
        },
      ],
    });
    await werkbank();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Festschreiben' }));
    });
    const meldung = screen.getByText(/Der Stapel ist festgeschrieben/);
    expect(meldung.textContent).toContain('Die Selbstfreigabe der Leitung ist protokolliert.');
    expect(meldung.textContent).toMatch(/2 Voranmeldungen sind damit überholt/);
    // Ein Hinweis zum Handeln, kein bloßer Erfolg.
    expect(meldung.closest('[role="status"]')!.className).toContain('alert-warning');
    const ziel = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(ziel('Dezember 2026 (geprüft) neu berechnen')).toBe(
      `/staff/clients/${MANDANT}/fibu/steuern/voranmeldung/${geprueft}`,
    );
    expect(ziel('3. Quartal 2026 (abgegeben) neu berechnen')).toBe(
      `/staff/clients/${MANDANT}/fibu/steuern/voranmeldung/${abgegeben}`,
    );
  });

  it('bietet die Berichtigung nur der Leitung mit Recht „Festschreiben“ an', async () => {
    const mitKandidat = stapel({}, { periodCorrectionCandidates: ['VAT_ADVANCE:2026-11'] });
    dienstAntwortet({ stapelLesen: mitKandidat, buchungskatalogLesen: KATALOG });
    await werkbank();
    expect(screen.queryByRole('button', { name: 'Berichtigung bestätigen' })).toBeNull();
    h.leitung = true;
    await werkbank();
    expect(screen.getByRole('button', { name: 'Berichtigung bestätigen' })).toBeTruthy();
  });
});

describe('Werkbank: betroffene Buchungen und Hinweise des Dienstes', () => {
  const ANDERE = '33333333-3333-4333-8333-333333333334';

  it.each([
    ['Festschreiben', 'stapelFestschreibenAction', 'REVIEW'],
    ['Zur Prüfung geben', 'stapelEinreichenAction', 'DRAFT'],
  ] as const)(
    'FP-V2-N01: „%s“ nennt jede betroffene Buchung mit Belegnummer und Datum',
    async (knopf, aktion, status) => {
      h.leitung = true;
      dienstAntwortet({
        stapelLesen: stapel(
          { status, entryCount: 2 },
          { entries: [buchung(BUCHUNG, 'RE-7'), buchung(ANDERE, 'RE-8')] },
        ),
        buchungskatalogLesen: KATALOG,
      });
      h.aktionen[aktion].mockResolvedValue({
        ok: false,
        error: 'Die Angaben wurden nicht angenommen.',
        errorCode: 'VALIDATION_ERROR',
        buchungen: { [ANDERE]: ['Bitte prüfen Sie die Steuerangaben.'], unbekannt: ['x'] },
      });
      await werkbank();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: knopf }));
      });
      expect(screen.getByRole('alert').textContent).toBe(
        [
          'Die Angaben wurden nicht angenommen.',
          'Betroffene Buchungen:',
          'RE-8 vom 15.12.2026: Bitte prüfen Sie die Steuerangaben.',
        ].join('\n'),
      );
    },
  );

  it('sagt beim Festschreiben, was zu prüfen ist, wenn fibu die Buchung nicht nennt', async () => {
    h.leitung = true;
    dienstAntwortet({
      stapelLesen: stapel({ status: 'REVIEW' }, { entries: [buchung(BUCHUNG, 'RE-7')] }),
      buchungskatalogLesen: KATALOG,
    });
    h.aktionen.stapelFestschreibenAction.mockResolvedValue({
      ok: false,
      error: 'Die Buchung erfüllt die fachlichen Voraussetzungen nicht.',
      errorCode: 'VALIDATION_ERROR',
      gruende: ['BUCHUNG_UNGUELTIG'],
    });
    await werkbank();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Festschreiben' }));
    });
    const meldung = screen.getByRole('alert').textContent ?? '';
    expect(meldung).toContain('Mindestens eine Buchung des Stapels');
    expect(meldung).toContain('Bewirtung');
    expect(meldung).toContain('AfA');
    expect(meldung).toContain('unbar, angesetzt');
  });

  it('FP-S2-N05: Hinweise zur gespeicherten Buchung stehen hervorgehoben in der Rückmeldung', async () => {
    dienstAntwortet({
      stapelLesen: stapel(
        { status: 'DRAFT', workItems: 1, openWorkItems: 1 },
        { workItems: [arbeitsposten('2026-12-10')] },
      ),
      buchungskatalogLesen: KATALOG,
    });
    h.aktionen.vorgangBuchenAction.mockResolvedValue({
      ok: true,
      batchId: STAPEL,
      entryId: BUCHUNG,
      status: 'DRAFT',
      version: 4,
      missingRequiredFields: ['serviceDate', 'invoiceDate'],
      taxWarnings: [
        { code: 'STEUERKONTO_OHNE_SCHLUESSEL', message: 'Das Steuerkonto hat keinen Schlüssel.' },
        { code: 'POSTING_BLOCKED', message: 'So lässt sich die Buchung nicht festschreiben.' },
      ],
      taxPreview: [],
    });
    await werkbank();
    const editor = screen.getByRole('form', { name: 'Buchung der Transaktion' });
    fireEvent.change(within(editor).getByLabelText(/^Gegenkonto/), { target: { value: '4925' } });
    await act(async () => {
      fireEvent.submit(editor);
    });
    const meldung = screen.getByText(/^Transaktion gebucht\./);
    expect(meldung.textContent).toBe(
      [
        'Transaktion gebucht.',
        'So lässt sich die Buchung nicht festschreiben.',
        'Das Steuerkonto hat keinen Schlüssel.',
        'Für Freigabe und Festschreiben fehlt noch: Leistungsdatum, Rechnungsdatum.',
      ].join('\n'),
    );
    expect(meldung.className).toContain('alert-warning');
  });

  it('FP-S2-N05: ebenso nach einer manuellen Buchung, deren Dialog sich schließt', async () => {
    dienstAntwortet({ stapelLesen: stapel(), buchungskatalogLesen: KATALOG });
    h.aktionen.buchungErfassenAction.mockResolvedValue({
      ok: true,
      batchId: STAPEL,
      entryId: BUCHUNG,
      status: 'REVIEW',
      version: 4,
      appended: true,
      missingRequiredFields: [],
      taxWarnings: [{ code: 'POSTING_BLOCKED', message: 'So nicht festschreibbar.' }],
    });
    await werkbank();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Manuelle Buchung' }));
    });
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Belegnummer'), { target: { value: 'RE-9' } });
    await act(async () => {
      fireEvent.submit(dialog.querySelector('form')!);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/RE-9 erfasst\.\s+So nicht festschreibbar\./).className).toContain(
      'alert-warning',
    );
  });

  it('FP-L1-N08: eine Komponente ohne gültigen Betrag sperrt das Speichern', async () => {
    dienstAntwortet({
      stapelLesen: stapel(
        { status: 'DRAFT', workItems: 1, openWorkItems: 1 },
        { workItems: [arbeitsposten('2026-12-10')] },
      ),
      buchungskatalogLesen: KATALOG,
    });
    await werkbank();
    const speichern = () => screen.getByRole('button', { name: 'Buchung speichern' });
    expect(speichern()).toHaveProperty('disabled', false);
    fireEvent.click(screen.getByRole('button', { name: /Betrag aufteilen/ }));
    // Der Rest ist null, die neue Komponente aber leer: fibu lehnte sie ab.
    expect(speichern()).toHaveProperty('disabled', true);
    expect(screen.getByText('Betrag fehlt oder ist ungültig: Komponente 2.')).toBeTruthy();
  });
});

describe('Werkbank: Gesellschafter und Anlagegüter (FP-A4-03)', () => {
  const PRIVAT = { code: '1800', name: 'Privat', kind: 'EQUITY', tags: ['requires_shareholder'] };
  const ANLAGE = { code: '0420', name: 'Büro', kind: 'ASSET', tags: ['requires_fixed_asset'] };
  const rahmen = { ...KATALOG, accounts: [...KATALOG.accounts, PRIVAT, ANLAGE] };
  const offen = () =>
    stapel(
      { status: 'DRAFT', workItems: 1, openWorkItems: 1 },
      { workItems: [arbeitsposten('2026-12-10')] },
    );
  const person = {
    id: PERSON.id,
    code: '01',
    displayName: 'Anna Muster',
    validFrom: '2020-01-01',
    validTo: '2027-06-30',
    inUse: true,
  };
  const anlage = (id: string, name: string, mehr = {}) => ({
    id,
    inventoryNumber: 'INV-1',
    name,
    businessUnitId: BETRIEB,
    retiredAt: null,
    ...mehr,
  });

  it('bietet Personen und buchbare Anlagegüter des Betriebs an', async () => {
    dienstAntwortet({
      stapelLesen: offen(),
      buchungskatalogLesen: rahmen,
      gesellschafterLesen: { shareholders: [person] },
      anlagenLesen: {
        assets: [
          anlage(DOK_FREI, 'Schreibtisch'),
          anlage(DOK_OHNE, 'Stillgelegt', { retiredAt: '2026-12-01T08:00:00.000Z' }),
          anlage(DOK_TITEL, 'Anderer Betrieb', { businessUnitId: POSTEN }),
        ],
      },
    });
    await werkbank();
    const konto = () => screen.getByLabelText(/^Gegenkonto/);
    const namen = (label: string) =>
      within(screen.getByLabelText(label))
        .getAllByRole('option')
        .map((option) => option.textContent);
    fireEvent.change(konto(), { target: { value: '1800' } });
    expect(namen('Gesellschafter bzw. Inhaber')).toEqual([
      'bitte wählen',
      '01 Anna Muster (bis 30.06.2027)',
    ]);
    fireEvent.change(konto(), { target: { value: '0420' } });
    expect(namen('Anlagegut')).toEqual(['bitte wählen', 'INV-1 Schreibtisch']);
  });

  it('führt je nach Recht zum Anlegen im Betrieb des Stapels (C5)', async () => {
    const wege = async () => {
      dienstAntwortet({
        stapelLesen: offen(),
        buchungskatalogLesen: rahmen,
        gesellschafterLesen: { shareholders: [] },
        anlagenLesen: { assets: [] },
      });
      const ansicht = await werkbank();
      const ziele = ['1800', '0420'].map((konto) => {
        fireEvent.change(screen.getByLabelText(/^Gegenkonto/), { target: { value: konto } });
        return screen.queryByRole('link', { name: /neuer Tab/ })?.getAttribute('href') ?? null;
      });
      ansicht.unmount();
      return ziele;
    };
    const basis = `/staff/clients/${MANDANT}/fibu`;
    h.rechte = ['buchen', 'verwalten'];
    expect(await wege()).toEqual([
      `${basis}/gesellschafter`,
      `${basis}/anlagen/neu?betrieb=${BETRIEB}`,
    ]);
    h.rechte = ['buchen'];
    expect((await wege())[0]).toBeNull();
  });

  it('lädt die Listen nur bei Bedarf; ein Ausfall sperrt die Werkbank nicht', async () => {
    dienstAntwortet({ stapelLesen: offen(), buchungskatalogLesen: KATALOG });
    const ohne = await werkbank();
    expect(aufrufeVon('gesellschafterLesen')).toEqual([]);
    expect(aufrufeVon('anlagenLesen')).toEqual([]);
    ohne.unmount();
    dienstAntwortet({ stapelLesen: offen(), buchungskatalogLesen: rahmen });
    await werkbank();
    fireEvent.change(screen.getByLabelText(/^Gegenkonto/), { target: { value: '1800' } });
    expect(screen.getByText(/Die Liste konnte nicht geladen werden/)).toBeTruthy();
  });
});

describe('A1: Zuordnung für die Neubuchung aus einem festgeschriebenen Stornostapel', () => {
  const PRIVAT = { code: '1800', name: 'Privat', kind: 'EQUITY', tags: ['requires_shareholder'] };

  it('lädt die Personen, wenn der Stapel ein Storno enthält, sonst nicht', async () => {
    const antworten = (entry: ReturnType<typeof storno>) =>
      dienstAntwortet({
        stapelLesen: stapel({ status: 'POSTED' }, { entries: [entry] }),
        buchungskatalogLesen: { ...KATALOG, accounts: [...KATALOG.accounts, PRIVAT] },
        gesellschafterLesen: { shareholders: [] },
      });
    antworten({ ...storno(), reversalOfId: null });
    (await werkbank()).unmount();
    expect(aufrufeVon('gesellschafterLesen')).toEqual([]);
    antworten(storno());
    await werkbank();
    expect(aufrufeVon('gesellschafterLesen')).toHaveLength(1);
  });
});

describe('Sperrgründe beim Festschreiben (nur Hinweis, maßgeblich ist fibu)', () => {
  const rechte = (patch: Partial<Record<'book' | 'post' | 'admin' | 'lead', boolean>> = {}) => ({
    book: true,
    post: true,
    admin: false,
    lead: false,
    any: true,
    ...patch,
  });

  it('sperrt festgeschriebene, leere und offene Stapel und ohne Recht', () => {
    expect(postingBlocker(stapel({ status: 'POSTED' }), rechte())).toMatch(/festgeschrieben/);
    expect(postingBlocker(stapel(), rechte({ post: false }))).toMatch(/Recht „Festschreiben“/);
    expect(postingBlocker(stapel({ entryCount: 0 }), rechte())).toMatch(/leerer Stapel/);
    expect(postingBlocker(stapel({ openWorkItems: 1 }), rechte())).toMatch(/gebucht/);
  });

  it('sperrt nach Vier-Augen-Angabe von fibu mit festem Text', () => {
    const gesperrt = stapel(
      {},
      {
        fourEyes: {
          viewerCreated: true,
          viewerSubmitted: false,
          allowed: false,
          selfApproval: false,
          reason: 'Text des Dienstes',
        },
      },
    );
    expect(postingBlocker(gesperrt, rechte({ lead: true }))).toBe(VIER_AUGEN_SPERRE);
  });

  it('lässt einen Entwurf ohne Prüfung nur die Leitung festschreiben', () => {
    expect(postingBlocker(stapel({ status: 'DRAFT' }), rechte())).toMatch(/Leitung/);
    expect(postingBlocker(stapel({ status: 'DRAFT' }), rechte({ lead: true }))).toBeNull();
    expect(postingBlocker(stapel(), rechte())).toBeNull();
  });
});

describe('Neubuchung nach Storno (FIBU-POST-IMMUTABLE-001)', () => {
  it('übernimmt Belegnummer, Text, Datum und Zahlungstag aus dem Storno', () => {
    const vorgabe = correctionPrefill(storno(), KATALOG);
    expect(vorgabe.header).toEqual({
      reference: 'RE-7-N',
      postingDate: '2026-12-15',
      documentDate: '2026-12-14',
      description: 'Neubuchung: Internetkosten',
      euerRule: 'PAYMENT',
      paymentDate: '2026-12-15',
    });
    expect(vorgabe.correctionOf?.reversalOfId).toBe('12121212-1212-4212-8212-121212121212');
  });

  it('NP-30: übernimmt den Text des Originals, auch wenn Text und Grund „ – “ enthalten', () => {
    const vorgabe = correctionPrefill(
      {
        ...storno(),
        description: 'Storno: Internet – Dezember – Konto falsch – siehe Beleg',
        reversalOfDescription: 'Internet – Dezember',
      },
      KATALOG,
    );
    expect(vorgabe.header.description).toBe('Neubuchung: Internet – Dezember');
  });

  it('FP-S2-N05: übernimmt das Leistungsdatum des Originals, wenn es eines gibt', () => {
    // Fehlt es, fällt die Neubuchung in den Monat des Belegdatums statt in den
    // der Leistung; die Voranmeldung liefe auseinander.
    const vorgabe = correctionPrefill({ ...storno(), serviceDate: '2026-11-30' }, KATALOG);
    expect(vorgabe.header.serviceDate).toBe('2026-11-30');
    expect(correctionPrefill(storno(), KATALOG).header).not.toHaveProperty('serviceDate');
  });
});
