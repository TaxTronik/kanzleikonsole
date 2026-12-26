// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001
// Fachkatalog: FIBU-NACHWEIS-001
//
// Anlagegüter (C2): Verzeichnis, Anlegen, Ändern, Löschen, Abgang und Widerruf. Bis
// dahin verlangte fibu auf Anlagekonten ein Anlagegut, die Konsole konnte aber keines
// anlegen. Geprüft werden die Seiten mit ihren Vorgaben vor der ersten Eingabe, der
// Body und was eine Ablehnung am jeweiligen Schritt heißt.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AFA_STAPEL,
  ANLAGE,
  anlagegut,
  BELEG,
  BETRIEB,
  JAHR_2026,
  MANDANT,
  zeile,
} from './anlagen-daten';

const h = vi.hoisted(() => ({
  lesen: vi.fn(),
  tenantLesen: vi.fn(),
  rechte: ['buchen'] as string[],
  leitung: false,
  anlegen: vi.fn(),
  aendern: vi.fn(),
  loeschen: vi.fn(),
  abgang: vi.fn(),
  widerruf: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: h.refresh, push: h.push }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('@/components/fibu/zustand', () => ({
  FibuZustandHinweis: ({ zustand }: { zustand: { art: string } }) => (
    <p data-fibu-zustand={zustand.art}>Zustand</p>
  ),
}));
vi.mock('@/server/fibu/seite', () => ({
  fibuMandantSeite: async (id: string) => ({
    ok: true,
    akteur: { rechte: h.rechte, ltg: h.leitung },
    mandantId: id,
    mandant: { id, name: 'Beispiel Handel' },
    session: { user: { tenantId: 'kanzlei' } },
  }),
  fibuLesen: h.lesen,
  fibuTenantLesen: h.tenantLesen,
}));
vi.mock('../_aktionen/anlagen', () => ({
  anlageAnlegenAction: h.anlegen,
  anlageAendernAction: h.aendern,
  anlageLoeschenAction: h.loeschen,
  anlageAbgangErfassenAction: h.abgang,
  anlageAbgangWiderrufenAction: h.widerruf,
}));
vi.mock('../_aktionen/buchen', () => ({ buchungErfassenAction: vi.fn() }));
vi.mock('../_aktionen/belege', () => ({ belegeSuchenAction: vi.fn() }));

import { TEXT_JE_URSACHE } from '@/server/fibu/ursache-texte';
import { anlageFehlerText } from '../anlagen/rueckmeldung';
import FibuEditAssetPage from '../anlagen/[anlageId]/aendern/page';
import FibuAssetPage from '../anlagen/[anlageId]/page';
import FibuNewAssetPage from '../anlagen/neu/page';
import FibuAssetsPage from '../anlagen/page';
import { INZWISCHEN_GEAENDERT, standDer, type AnlagegutDetail } from '../anlagen/anlage-angaben';

const BETRIEB_MUSTER = {
  id: BETRIEB,
  name: 'Praxis Muster',
  active: true,
  fiscalYearStartMonth: 1,
};
const beleg = {
  beleg: { dokumentId: BELEG, versionId: BELEG, sha256: 'a'.repeat(64) },
  documentType: 'PDF_OR_ZUGFERD',
  logicalReference: 'RE-100',
  allocations: 0,
};

/** Antworten von fibu je Endpunkt. */
let antworten: Record<string, unknown>;

beforeEach(() => {
  h.rechte = ['buchen'];
  h.leitung = false;
  antworten = {
    uebersichtLesen: { ledger: {}, units: [BETRIEB_MUSTER], fiscalYears: [JAHR_2026] },
    anlagenLesen: { assets: [] },
    anlageLesen: anlagegut(),
    belegeLesen: { documents: [], total: 0 },
    stapelListeLesen: { batches: [] },
    buchungskatalogLesen: { accounts: [] },
  };
  h.lesen.mockImplementation(async (_seite: unknown, endpunkt: { name: string }) => ({
    ok: true,
    daten: antworten[endpunkt.name],
  }));
  h.tenantLesen.mockResolvedValue(null);
  for (const action of [h.anlegen, h.aendern, h.loeschen, h.abgang, h.widerruf]) {
    action.mockResolvedValue({ ok: true });
  }
  h.anlegen.mockResolvedValue({ ok: true, anlageId: ANLAGE });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const verzeichnis = async (adresse: Record<string, string> = {}) =>
  render(
    await FibuAssetsPage({
      params: Promise.resolve({ id: MANDANT }),
      searchParams: Promise.resolve(adresse),
    }),
  );
const neu = async (adresse: Record<string, string> = {}) =>
  render(
    await FibuNewAssetPage({
      params: Promise.resolve({ id: MANDANT }),
      searchParams: Promise.resolve(adresse),
    }),
  );
const einAnlagegut = async () =>
  render(await FibuAssetPage({ params: Promise.resolve({ id: MANDANT, anlageId: ANLAGE }) }));
const aendern = async () =>
  render(await FibuEditAssetPage({ params: Promise.resolve({ id: MANDANT, anlageId: ANLAGE }) }));

const feld = (label: string | RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const setze = (label: string | RegExp, value: string) =>
  fireEvent.change(feld(label), { target: { value } });
const klick = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const pfad = (rest: string) => `/staff/clients/${MANDANT}/fibu/anlagen${rest}`;

describe('Verzeichnis', () => {
  it('führt vom leeren Verzeichnis zum Anlegen', async () => {
    await verzeichnis();
    expect(screen.getByText(/Noch keine Anlagegüter erfasst/).textContent).toContain(
      'bevor Sie seinen Kauf auf ein Anlagekonto buchen',
    );
    expect(screen.getByRole('link', { name: 'Anlagegut anlegen' }).getAttribute('href')).toBe(
      pfad('/neu'),
    );
    expect(screen.queryByRole('search')).toBeNull();
  });

  it('bietet das Anlegen nur an, wer buchen darf', async () => {
    h.rechte = ['verwalten'];
    await verzeichnis();
    expect(screen.queryByRole('link', { name: 'Anlagegut anlegen' })).toBeNull();
    expect(screen.getByText(/Anlegen kann sie, wer buchen darf/)).toBeTruthy();
  });

  it('kennzeichnet prüfpflichtige, abgegangene, stillgelegte und nicht abgezogene AfA', async () => {
    antworten['anlagenLesen'] = {
      assets: [
        anlagegut({ id: 'a', name: 'Offen', movable: null, eligibilityReviewRequired: true }),
        anlagegut({
          id: 'b',
          name: 'Verkauft',
          disposedAt: '2026-11-30',
          disposal: { kind: 'SALE', proceeds: null, residualBookValue: '900.00' },
        }),
        anlagegut({
          id: 'c',
          name: 'Irrtum',
          eligibilityReviewRequired: true,
          retiredAt: '2026-12-01T10:00:00.000Z',
        }),
        anlagegut({
          id: 'd',
          name: 'Altbestand',
          openingDepreciation: {
            until: '2025-12-31',
            amount: '0.00',
            evidence: 'Verzeichnis 2025',
            omitted: '200.00',
          },
        }),
      ],
    };
    await verzeichnis();
    const zeilen = screen.getAllByRole('row').map((element) => element.textContent);
    expect(zeilen[1]).toContain('prüfpflichtig');
    expect(zeilen[2]).toContain('Abgang 30.11.2026');
    expect(zeilen[3]).toContain('stillgelegt');
    // Stillgelegt zählt nirgends mehr mit, auch nicht als prüfpflichtig.
    expect(zeilen[3]).not.toContain('prüfpflichtig');
    expect(zeilen[4]).toContain('AfA früherer Jahre nicht abgezogen');
    expect(screen.getByText(/Ein Anlagegut ist prüfpflichtig/).textContent).toContain(
      'lässt sich die EÜR des Betriebs nicht berechnen',
    );
    expect(screen.getByRole('link', { name: 'Offen' }).getAttribute('href')).toBe(pfad('/a'));
  });

  it('blättert und filtert, ohne ein gefülltes Verzeichnis leer zu zeigen', async () => {
    antworten['anlagenLesen'] = {
      assets: Array.from({ length: 53 }, (_, n) =>
        anlagegut({ id: `a${String(n)}`, inventoryNumber: `INV-${String(n)}`, name: `Gut ${n}` }),
      ),
    };
    await verzeichnis({ seite: '9' });
    expect(screen.getByText(/Angezeigt werden 51 bis 53 von 53 Anlagegütern/)).toBeTruthy();
    expect(screen.getAllByRole('row')).toHaveLength(4);
    cleanup();
    await verzeichnis({ suche: 'inv-52' });
    expect(screen.getAllByRole('row')).toHaveLength(2);
    expect(feld('Inventarnummer oder Bezeichnung').value).toBe('inv-52');
    cleanup();
    await verzeichnis({ stand: 'abgang' });
    expect(screen.getByText(/Keine Anlagegüter zu dieser Auswahl/)).toBeTruthy();
    cleanup();
    // Ein unbekannter Stand in der Adresse filtert nicht.
    await verzeichnis({ stand: 'constructor' });
    expect(screen.getAllByRole('row')).toHaveLength(51);
  });
});

describe('Anlegen', () => {
  function ausfuellen() {
    setze('Inventarnummer', 'INV-1');
    setze('Bezeichnung', 'Schreibtisch Muster');
    setze('Anschaffung am', '2026-03-10');
    setze('Anschaffungskosten (EUR)', '1.190,50');
    setze('Beweglich?', 'JA');
    setze('Selbständig nutzbar?', 'JA');
    setze('Abschreibungsmethode', 'LINEAR');
    setze('Nutzungsdauer in Monaten', '156');
    setze('Nachweis', 'AfA-Tabelle, Büromöbel');
  }

  it('belegt vor der ersten Eingabe nur vor, was feststeht', async () => {
    // 23:30 Uhr UTC am 10. Juli ist in Berlin schon der 11. Juli.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-10T23:30:00Z') });
    await neu();
    expect(feld('Betrieb').value).toBe(BETRIEB);
    expect(feld('Betriebliche Nutzung in Prozent').value).toBe('100');
    expect(feld('Anschaffung am').max).toBe('2026-07-11');
    for (const leer of [
      'Inventarnummer',
      'Anschaffung am',
      'Anschaffungskosten (EUR)',
      'Beweglich?',
      'Selbständig nutzbar?',
      'Abschreibungsmethode',
      'Nutzungsdauer in Monaten',
      'Nachweis',
    ]) {
      expect(feld(leer).value).toBe('');
      expect(feld(leer).required).toBe(true);
    }
  });

  it('wählt bei mehreren aktiven Betrieben keinen vor und bietet ruhende nicht an', async () => {
    antworten['uebersichtLesen'] = {
      ledger: {},
      units: [
        BETRIEB_MUSTER,
        { ...BETRIEB_MUSTER, id: 'b2', name: 'Laden Muster' },
        { ...BETRIEB_MUSTER, id: 'b3', name: 'Ruhend Muster', active: false },
      ],
      fiscalYears: [],
    };
    await neu();
    expect(feld('Betrieb').value).toBe('');
    expect(within(feld('Betrieb')).queryByText('Ruhend Muster')).toBeNull();
    cleanup();
    // Die Werkbank nennt den Betrieb ihres Stapels; ein ruhender zählt nicht.
    await neu({ betrieb: 'b2' });
    expect(feld('Betrieb').value).toBe('b2');
    cleanup();
    await neu({ betrieb: 'b3' });
    expect(feld('Betrieb').value).toBe('');
  });

  it('sendet die Angaben, führt zum AfA-Plan und stellt ein leeres Formular bereit', async () => {
    await neu();
    ausfuellen();
    klick('Anlagegut anlegen');
    expect(await screen.findByText(/INV-1 Schreibtisch Muster ist angelegt/)).toBeTruthy();
    expect(h.anlegen).toHaveBeenCalledWith(MANDANT, {
      businessUnitId: BETRIEB,
      inventoryNumber: 'INV-1',
      name: 'Schreibtisch Muster',
      acquisitionDate: '2026-03-10',
      acquisitionCost: '1190.50',
      businessUsePercent: '100',
      usefulLifeMonths: 156,
      movable: true,
      independentlyUsable: true,
      evidence: 'AfA-Tabelle, Büromöbel',
      depreciation: { method: 'LINEAR' },
    });
    expect(screen.getByRole('link', { name: 'AfA-Plan ansehen' }).getAttribute('href')).toBe(
      pfad(`/${ANLAGE}`),
    );
    expect(feld('Inventarnummer').value).toBe('');
  });

  it('fragt je Methode nach, was sie braucht', async () => {
    await neu();
    ausfuellen();
    setze('Abschreibungsmethode', 'DEGRESSIVE');
    setze('Jährlicher Satz in Prozent', '12,5');
    klick('Anlagegut anlegen');
    await waitFor(() => expect(h.anlegen).toHaveBeenCalledTimes(1));
    expect(h.anlegen.mock.calls[0]![1]).toMatchObject({
      depreciation: { method: 'DEGRESSIVE', annualRatePercent: '12.5' },
    });
    await waitFor(() => expect(feld('Inventarnummer').value).toBe(''));
    ausfuellen();
    setze('Abschreibungsmethode', 'DIGITAL_ONE_YEAR');
    expect(feld('Nutzungsdauer in Monaten').value).toBe('12');
    setze('Art des digitalen Wirtschaftsguts', 'SOFTWARE');
    klick('Anlagegut anlegen');
    await waitFor(() => expect(h.anlegen).toHaveBeenCalledTimes(2));
    expect(h.anlegen.mock.calls[1]![1]).toMatchObject({
      usefulLifeMonths: 12,
      depreciation: { method: 'DIGITAL_ONE_YEAR', digitalAssetCategory: 'SOFTWARE' },
    });
  });

  it('sagt bei „noch nicht geklärt“ die Folge und sendet unbekannt', async () => {
    await neu();
    ausfuellen();
    expect(screen.queryByText(/gilt das Anlagegut als prüfpflichtig/)).toBeNull();
    setze('Beweglich?', 'UNGEKLAERT');
    expect(screen.getByText(/gilt das Anlagegut als prüfpflichtig/)).toBeTruthy();
    klick('Anlagegut anlegen');
    await waitFor(() => expect(h.anlegen).toHaveBeenCalled());
    expect(h.anlegen.mock.calls[0]![1]).toMatchObject({ movable: null });
  });

  it.each(['33.333', '1.000', '100,5', '-5', '12,34567', 'halb'])(
    'rät bei „%s“ keinen Prozentwert',
    async (angabe) => {
      await neu();
      ausfuellen();
      setze('Betriebliche Nutzung in Prozent', angabe);
      klick('Anlagegut anlegen');
      expect(await screen.findByText(/Bitte einen Prozentwert angeben/)).toBeTruthy();
      expect(document.activeElement).toBe(feld('Betriebliche Nutzung in Prozent'));
      expect(h.anlegen).not.toHaveBeenCalled();
    },
  );

  it('hält unlesbare Beträge am Feld auf', async () => {
    await neu();
    ausfuellen();
    setze('Anschaffungskosten (EUR)', '1.19,5');
    klick('Anlagegut anlegen');
    await waitFor(() =>
      expect(feld('Anschaffungskosten (EUR)').getAttribute('aria-invalid')).toBe('true'),
    );
    expect(document.activeElement).toBe(feld('Anschaffungskosten (EUR)'));
    expect(h.anlegen).not.toHaveBeenCalled();
  });

  it('nimmt AfA früherer Jahre nur auf ausdrückliche Angabe auf', async () => {
    await neu();
    ausfuellen();
    setze('Anschaffung am', '2025-03-10');
    expect(screen.queryByLabelText('Abgezogen bis')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(feld('Abgezogen bis').min).toBe('2025-03-10');
    setze('Abgezogen bis', '2025-12-31');
    setze('Bis dahin abgezogene AfA (EUR)', '0');
    setze('Nachweis der früheren AfA', 'Verzeichnis 2025');
    klick('Anlagegut anlegen');
    await waitFor(() => expect(h.anlegen).toHaveBeenCalled());
    expect(h.anlegen.mock.calls[0]![1]).toMatchObject({
      openingDepreciation: { until: '2025-12-31', amount: '0.00', evidence: 'Verzeichnis 2025' },
    });
  });

  it('erklärt Konflikte mit ihrem Ausweg', async () => {
    await neu();
    const versuche = async (konflikt: string) => {
      h.anlegen.mockResolvedValueOnce({ ok: false, error: 'allgemein', konflikt });
      ausfuellen();
      klick('Anlagegut anlegen');
      return (await screen.findByRole('alert')).textContent;
    };
    expect(await versuche('BEREITS_VORHANDEN')).toContain('Inventarnummer');
    expect(feld('Inventarnummer').getAttribute('aria-invalid')).toBe('true');
    expect(await versuche('STATUS_UNPASSEND')).toContain('doppelt abgezogen');
    expect(await versuche('ZEITRAUM_GESPERRT')).toContain('AfA früherer Jahre');
  });

  it('nennt ein beanstandetes Feld wie im Formular', async () => {
    h.anlegen.mockResolvedValue({
      ok: false,
      error: 'Bitte prüfen Sie die markierten Angaben.',
      fieldErrors: {
        name: ['Bitte ausfüllen.'],
        'depreciation.method': ['Für dieses Anlagegut nicht zulässig.'],
      },
    });
    await neu();
    ausfuellen();
    klick('Anlagegut anlegen');
    const meldung = (await screen.findByRole('alert')).textContent;
    expect(meldung).toContain('Bezeichnung: Bitte ausfüllen.');
    expect(meldung).toContain('Abschreibungsmethode: Für dieses Anlagegut nicht zulässig.');
    expect(feld('Abschreibungsmethode').getAttribute('aria-invalid')).toBe('true');
  });

  it('ordnet höchstens einen Ursprungsbeleg zu', async () => {
    antworten['belegeLesen'] = { documents: [beleg], total: 1 };
    h.tenantLesen.mockResolvedValue(
      new Map([[`${BELEG}:${BELEG}`, { id: BELEG, titel: 'Rechnung Muster' }]]),
    );
    await neu();
    ausfuellen();
    klick('Beleg Rechnung Muster zuordnen');
    expect(screen.queryByLabelText(/Beleg suchen/)).toBeNull();
    klick('Anlagegut anlegen');
    await waitFor(() => expect(h.anlegen).toHaveBeenCalled());
    expect(h.anlegen.mock.calls[0]![1]).toMatchObject({ sourceDocumentId: BELEG });
  });

  it('zeigt ohne das Recht zu buchen kein Formular', async () => {
    h.rechte = ['verwalten'];
    await neu();
    expect(screen.getByText(/kann, wer buchen darf/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Anlagegut anlegen' })).toBeNull();
  });
});

describe('Ändern', () => {
  it('sendet gespeicherte Angaben wieder mit, die niemand angefasst hat', async () => {
    antworten['anlageLesen'] = anlagegut({
      method: 'DEGRESSIVE',
      annualRatePercent: '12.5',
      acquisitionDate: '2025-03-10',
      serviceStartDate: '2025-04-01',
      sourceDocumentId: BELEG,
      openingDepreciation: {
        until: '2025-12-31',
        amount: '50.00',
        evidence: 'Verzeichnis 2025',
        omitted: '0.00',
      },
    });
    h.tenantLesen.mockResolvedValue({ id: BELEG, titel: 'Rechnung Muster' });
    await aendern();
    // Der Beleg gehört nicht zu den geladenen, sein Titel steht trotzdem da.
    expect(screen.getByRole('button', { name: 'Beleg Rechnung Muster entfernen' })).toBeTruthy();
    setze('Bezeichnung', 'Schreibtisch, höhenverstellbar');
    klick('Änderungen speichern');
    await waitFor(() => expect(h.aendern).toHaveBeenCalled());
    expect(h.aendern).toHaveBeenCalledWith(MANDANT, {
      anlageId: ANLAGE,
      stand: standDer(antworten['anlageLesen'] as AnlagegutDetail),
      body: {
        inventoryNumber: 'INV-1',
        name: 'Schreibtisch, höhenverstellbar',
        acquisitionDate: '2025-03-10',
        serviceStartDate: '2025-04-01',
        acquisitionCost: '1190.50',
        businessUsePercent: '100',
        usefulLifeMonths: 156,
        movable: true,
        independentlyUsable: true,
        evidence: 'AfA-Tabelle, Büromöbel',
        depreciation: { method: 'DEGRESSIVE', annualRatePercent: '12.5' },
        sourceDocumentId: BELEG,
        openingDepreciation: {
          until: '2025-12-31',
          amount: '50.00',
          evidence: 'Verzeichnis 2025',
        },
      },
    });
  });

  it('warnt vor dem Verlassen, bis die Angaben gespeichert sind (FP-L1-N06)', async () => {
    const verlassen = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    await aendern();
    expect(verlassen()).toBe(false);
    setze('Bezeichnung', 'Tisch');
    expect(verlassen()).toBe(true);
    klick('Änderungen speichern');
    await waitFor(() => expect(verlassen()).toBe(false));
  });

  it('nennt die Änderung einer anderen Person und speichert danach auf dem eigenen Stand', async () => {
    h.aendern.mockResolvedValueOnce({
      ok: false,
      error: 'Wurde zwischenzeitlich geändert.',
      errorCode: 'CONFLICT',
      konflikt: 'ZWISCHENZEITLICH_GEAENDERT',
    });
    await aendern();
    setze('Bezeichnung', 'Tisch');
    klick('Änderungen speichern');
    expect((await screen.findByRole('alert')).textContent).toBe(INZWISCHEN_GEAENDERT);
    // Auch der nächste Versuch gilt dem geladenen Stand; erst die eigene Antwort ändert ihn.
    h.aendern.mockResolvedValue({ ok: true, stand: 'neu' });
    for (let versuch = 2; versuch <= 3; versuch += 1) {
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Änderungen speichern' })).toHaveProperty(
          'disabled',
          false,
        ),
      );
      klick('Änderungen speichern');
      await waitFor(() => expect(h.aendern).toHaveBeenCalledTimes(versuch));
    }
    const geladen = standDer(anlagegut());
    expect(h.aendern.mock.calls.map(([, eingabe]) => eingabe.stand)).toEqual([
      geladen,
      geladen,
      'neu',
    ]);
  });

  it('fragt eine Methode neu ab, die der Vertrag nicht annimmt', async () => {
    antworten['anlageLesen'] = anlagegut({ method: 'MANUAL' });
    await aendern();
    expect(feld('Abschreibungsmethode').value).toBe('');
  });

  it('sagt nach einem Abgang, was zuerst zu tun ist', async () => {
    antworten['anlageLesen'] = anlagegut({
      disposedAt: '2026-11-30',
      disposal: { kind: 'SALE', proceeds: null, residualBookValue: '900.00' },
    });
    await aendern();
    expect(screen.getByText(/widerrufen Sie ihn zuerst/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Änderungen speichern' })).toBeNull();
  });
});

describe('Ein Anlagegut', () => {
  it('zeigt Angaben, Ursprungsbeleg und den Plan je Wirtschaftsjahr', async () => {
    antworten['anlageLesen'] = anlagegut({
      sourceDocumentId: BELEG,
      lines: [zeile(2026, 11, 'gebucht'), zeile(2026, 12), zeile(2027, 1)],
    });
    h.tenantLesen.mockResolvedValue({ id: BELEG, titel: 'Rechnung Muster' });
    await einAnlagegut();
    expect(screen.getByRole('heading', { name: 'INV-1 Schreibtisch Muster' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Rechnung Muster' }).getAttribute('href')).toBe(
      `/staff/documents/${BELEG}`,
    );
    const plan = within(screen.getByRole('region', { name: 'AfA-Plan' }));
    const [, jahr2026, jahr2027] = plan.getAllByRole('row').map((element) => element.textContent);
    expect(jahr2026).toContain('2026');
    expect(jahr2026).toContain('November 2026, gebucht');
    expect(jahr2026).toContain('20,00');
    expect(jahr2026).toContain('offen');
    expect(jahr2027).toContain('Wirtschaftsjahr noch nicht angelegt');
  });

  it('weist versäumte AfA aus, ohne ihre Nachholung zu versprechen', async () => {
    antworten['anlageLesen'] = anlagegut({
      openingDepreciation: {
        until: '2025-12-31',
        amount: '0.00',
        evidence: 'Verzeichnis 2025',
        omitted: '200.00',
      },
    });
    await einAnlagegut();
    const hinweis = screen.getByText(/planmäßige AfA nicht abgezogen/).textContent!;
    expect(hinweis).toContain('200,00');
    expect(hinweis).toContain('31.12.2025');
    expect(hinweis).toContain('holt diesen Betrag nicht nach');
    expect(hinweis).toContain('entscheidet der Berufsträger');
  });

  it('bietet je Stand nur an, was fibu annimmt', async () => {
    const knoepfe = async (mehr: Parameters<typeof anlagegut>[0]) => {
      cleanup();
      antworten['anlageLesen'] = anlagegut(mehr);
      await einAnlagegut();
      return screen
        .queryAllByRole('button', { name: /Abgang|Löschen/ })
        .map((element) => element.textContent);
    };
    expect(await knoepfe({})).toEqual(['Abgang erfassen', 'Löschen']);
    expect(await knoepfe({ movable: null, eligibilityReviewRequired: true })).toEqual(['Löschen']);
    expect(
      await knoepfe({
        disposedAt: '2026-11-30',
        disposal: { kind: 'SALE', proceeds: null, residualBookValue: '900.00' },
      }),
    ).toEqual(['Abgang widerrufen']);
    expect(await knoepfe({ retiredAt: '2026-12-01T10:00:00.000Z' })).toEqual([]);
    h.rechte = ['festschreiben'];
    expect(await knoepfe({})).toEqual([]);
    expect(screen.queryByRole('link', { name: 'Angaben ändern' })).toBeNull();
  });

  it('erfasst einen Abgang ohne vorgegebenen Tag', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-10T23:30:00Z') });
    await einAnlagegut();
    klick('Abgang erfassen');
    const dialog = within(screen.getByRole('dialog', { name: 'Abgang erfassen' }));
    const tag = dialog.getByLabelText('Tag des Abgangs') as HTMLInputElement;
    expect([tag.value, tag.min, tag.max]).toEqual(['', '2026-03-10', '2026-07-11']);
    expect(dialog.getByRole('note').textContent).toContain('Einen Erlös buchen Sie gesondert');
    fireEvent.change(tag, { target: { value: '2026-07-01' } });
    fireEvent.change(dialog.getByLabelText('Art des Abgangs'), { target: { value: 'SALE' } });
    fireEvent.change(dialog.getByLabelText(/Erlös ohne Umsatzsteuer/), {
      target: { value: '500' },
    });
    fireEvent.change(dialog.getByLabelText('Nachweis'), { target: { value: 'Kaufvertrag' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Abgang erfassen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(h.abgang).toHaveBeenCalledWith(MANDANT, {
      anlageId: ANLAGE,
      body: {
        disposedOn: '2026-07-01',
        kind: 'SALE',
        proceeds: '500.00',
        evidence: 'Kaufvertrag',
      },
    });
  });

  it('widerruft einen Abgang mit Begründung und nennt die Folge für den Erlös', async () => {
    antworten['anlageLesen'] = anlagegut({
      disposedAt: '2026-11-30',
      disposal: { kind: 'SALE', proceeds: '500.00', residualBookValue: '900.00' },
    });
    await einAnlagegut();
    // Der Restbuchwert steht nur einmal da, als Betriebsausgabe des Abgangs.
    expect(screen.getByText('Restbuchwert beim Abgang (Betriebsausgabe)')).toBeTruthy();
    expect(screen.queryByText('Restbuchwert nach gebuchter AfA')).toBeNull();
    klick('Abgang widerrufen');
    const dialog = within(screen.getByRole('dialog', { name: 'Abgang widerrufen' }));
    expect(dialog.getByRole('note').textContent).toContain('stornieren Sie diese Buchung');
    fireEvent.change(dialog.getByLabelText('Begründung'), {
      target: { value: 'Falsches Anlagegut gewählt.' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Abgang widerrufen' }));
    await waitFor(() =>
      expect(h.widerruf).toHaveBeenCalledWith(MANDANT, {
        anlageId: ANLAGE,
        body: { reason: 'Falsches Anlagegut gewählt.' },
      }),
    );
  });

  it('löscht mit Begründung und kehrt zum Verzeichnis zurück', async () => {
    await einAnlagegut();
    klick('Löschen');
    const dialog = within(screen.getByRole('dialog', { name: 'Anlagegut löschen' }));
    expect(dialog.getByRole('note').textContent).toContain('erfassen Sie stattdessen den Abgang');
    h.loeschen.mockResolvedValueOnce({ ok: false, error: 'x', konflikt: 'STATUS_UNPASSEND' });
    fireEvent.change(dialog.getByLabelText('Begründung'), {
      target: { value: 'Doppelt erfasst.' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Anlagegut löschen' }));
    expect((await dialog.findByRole('alert')).textContent).toContain(
      'stornieren Sie festgeschriebene Buchungen',
    );
    expect(h.push).not.toHaveBeenCalled();
    h.loeschen.mockResolvedValueOnce({ ok: true, outcome: 'DELETED' });
    fireEvent.click(dialog.getByRole('button', { name: 'Anlagegut löschen' }));
    await waitFor(() => expect(h.push).toHaveBeenCalledWith(pfad('?entfernt=1')));
    expect(h.loeschen).toHaveBeenLastCalledWith(MANDANT, {
      anlageId: ANLAGE,
      body: { reason: 'Doppelt erfasst.' },
    });
    cleanup();
    await verzeichnis({ entfernt: '1' });
    expect(screen.getByText('Das Anlagegut ist entfernt.')).toBeTruthy();
  });

  it('sagt nach dem Löschen, wenn das Anlagegut nur stillgelegt wurde', async () => {
    await einAnlagegut();
    klick('Löschen');
    const dialog = within(screen.getByRole('dialog', { name: 'Anlagegut löschen' }));
    fireEvent.change(dialog.getByLabelText('Begründung'), {
      target: { value: 'Doppelt erfasst.' },
    });
    h.loeschen.mockResolvedValueOnce({ ok: true, outcome: 'RETIRED' });
    fireEvent.click(dialog.getByRole('button', { name: 'Anlagegut löschen' }));
    await waitFor(() => expect(h.push).toHaveBeenCalledWith(pfad('?stillgelegt=1')));
    cleanup();
    await verzeichnis({ stillgelegt: '1' });
    expect(screen.getByText(/Das Anlagegut ist stillgelegt/)).toBeTruthy();
    expect(screen.queryByText('Das Anlagegut ist entfernt.')).toBeNull();
  });

  it('zeigt je Monat, ob die AfA festgeschrieben ist, mit dem Weg zum Stapel', async () => {
    antworten['anlageLesen'] = anlagegut({
      lines: [zeile(2026, 11, 'a', 'POSTED'), zeile(2026, 12, 'b', 'DRAFT')],
    });
    await einAnlagegut();
    const plan = within(screen.getByRole('region', { name: 'AfA-Plan' }));
    expect(plan.getByRole('link', { name: 'gebucht (festgeschrieben)' }).getAttribute('href')).toBe(
      `/staff/clients/${MANDANT}/fibu/buchungen/${AFA_STAPEL}`,
    );
    expect(plan.getByRole('link', { name: 'gebucht (im Entwurf)' })).toBeTruthy();
  });

  it('nennt Anlagekonten älterer Buchungen, die abweichen', async () => {
    antworten['anlageLesen'] = anlagegut({
      assetAccountCode: '0410',
      deviatingAccountCodes: ['0420'],
    });
    await einAnlagegut();
    const hinweis = screen.getByText(/auf mehreren Anlagekonten gebucht/).textContent!;
    expect(hinweis).toContain('Maßgeblich ist 0410, abweichend gebucht ist auf 0420.');
    expect(hinweis).toContain('Storno und Neubuchung');
  });

  it('nennt mit Ursache des Dienstes nur diese, beim Löschen mit dem Weg zum Abgang', () => {
    const abgelehnt = (ursache: string) => ({
      ok: false,
      error: `Text ${ursache}.`,
      konflikt: 'STATUS_UNPASSEND',
      ursache,
    });
    expect(anlageFehlerText('aendern', true)(abgelehnt('BELEG_ALS_AUFWAND_GEBUCHT'))).toBe(
      'Text BELEG_ALS_AUFWAND_GEBUCHT.',
    );
    expect(anlageFehlerText('loeschen', true)(abgelehnt('ANLAGE_GEBUCHT'))).toMatch(
      /^Text ANLAGE_GEBUCHT\. .*erfassen Sie stattdessen den Abgang/,
    );
  });

  it('sagt beim Ändern, dass Buchungen nur den Wechsel in den oder aus dem Sammelposten sperren', () => {
    const text = anlageFehlerText(
      'aendern',
      true,
    )({
      ok: false,
      error: TEXT_JE_URSACHE.ANLAGE_GEBUCHT,
      konflikt: 'STATUS_UNPASSEND',
      ursache: 'ANLAGE_GEBUCHT',
    } as never);
    expect(text).toMatch(/^Buchungen nennen das Anlagegut\./);
    expect(text).toContain('nur den Wechsel in den oder aus dem Sammelposten');
    expect(text).toContain('Abschreibungsmethode');
  });

  it('nennt die Jahre einer nötigen Berichtigung', () => {
    const text = anlageFehlerText(
      'aendern',
      true,
    )({
      ok: false,
      error: 'x',
      konflikt: 'BERICHTIGUNG_NOETIG',
      conflictKeys: ['EUER:2025'],
    } as never);
    expect(text).toMatch(/Betroffen: .*2025\.$/);
  });

  it('beantwortet eine ungültige Kennung mit „nicht gefunden“', async () => {
    await expect(
      FibuAssetPage({ params: Promise.resolve({ id: MANDANT, anlageId: 'x' }) }),
    ).rejects.toMatchObject({ digest: expect.stringContaining('404') });
    await expect(
      FibuEditAssetPage({ params: Promise.resolve({ id: MANDANT, anlageId: 'x' }) }),
    ).rejects.toMatchObject({ digest: expect.stringContaining('404') });
  });
});
