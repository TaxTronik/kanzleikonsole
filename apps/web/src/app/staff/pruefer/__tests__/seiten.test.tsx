// Fachkatalog: FIBU-AKTEUR-001
// F6 (ADR 0016): Prüferansicht /staff/pruefer. Was ein Prüfer sieht, entscheidet
// fibu anhand der Freigabe (Vertragsregel FIBU-AUDITOR-ACCESS-001 von fibu);
// die Seiten entscheiden nur, was die Konsole beiträgt: Einstieg über
// fibuPrueferSeite (ohne gültige Freigabe 404 bzw. fester Hinweis, keine
// Mandantendaten), Namen und Titel nur aus der Konsole und nur für die
// Freigabe, Filter aus der Adresse nur nach dem Schema des Vertrags, Anzeige
// nur über @taxtronik/fibu-contract/anzeige.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { renderServerMarkup } from '@/__tests__/render-helpers';

vi.mock('server-only', () => ({}));
// Nur die Sitzungsmodule (Auth.js) ersetzen; Zustandstexte bleiben echt.
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));

const FREIGABE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MANDANT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ANDERER_MANDANT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TENANT = '11111111-1111-4111-8111-111111111111';
const PRUEFER = '22222222-2222-4222-8222-222222222222';
const KONTO = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const DOK = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const DOK_FREMD = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const VERSION = '99999999-9999-4999-8999-999999999999';
const SHA = 'a'.repeat(64);
const bindung = (id: string, title: string, fibuAbholungId: string | null = null) => ({
  documentId: id,
  documentVersionId: VERSION,
  fibuAbholungId,
  document: { id, title },
});

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  freigaben: vi.fn(),
  lesen: vi.fn(),
  lesenOptional: vi.fn(),
  clientFindFirst: vi.fn(),
  clientFindMany: vi.fn(),
  bindungFindMany: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (ziel: string) => {
    throw new Error(`redirect:${ziel}`);
  },
}));
vi.mock('@/server/fibu/seite', () => ({
  fibuPrueferSeite: h.seite,
  fibuPrueferFreigaben: h.freigaben,
  fibuLesen: h.lesen,
  fibuLesenOptional: h.lesenOptional,
  fibuTenantLesen: (_seite: unknown, lesen: (tx: unknown) => Promise<unknown>) =>
    lesen({
      client: { findFirst: h.clientFindFirst, findMany: h.clientFindMany },
      fibuDocumentReference: { findMany: h.bindungFindMany },
    }),
}));

import FreigabenPage from '../page';
import UebersichtPage from '../[grantId]/page';
import JournalPage from '../[grantId]/journal/page';
import KontenPage from '../[grantId]/konten/page';
import KontoblattPage from '../[grantId]/konten/[kontoId]/page';
import BelegePage from '../[grantId]/belege/page';
import ExportePage from '../[grantId]/exporte/page';

const session = { user: { tenantId: TENANT, staffId: PRUEFER, fullName: 'Erika Beispiel' } };

function seiteMitFreigabe() {
  return {
    ok: true,
    art: 'PRUEFER',
    session,
    akteur: { tnt: TENANT, sub: PRUEFER, knd: 'PRUEFER', nam: 'Erika Beispiel', pfg: FREIGABE },
    freigabe: { id: FREIGABE, mandantId: MANDANT },
  };
}

const params = () => Promise.resolve({ grantId: FREIGABE });
const kontoParams = (kontoId: string) => Promise.resolve({ grantId: FREIGABE, kontoId });
const suche = (werte: Record<string, string | string[]> = {}) => Promise.resolve(werte);

const UMFANG = {
  scopeKind: 'PERIOD' as const,
  periodFrom: '2026-01-01',
  periodTo: '2026-12-31',
  businessUnits: ['Handel'],
  fiscalYears: [],
  taxScopes: ['VAT_ADVANCE'],
  validFrom: '2026-12-01',
  validUntil: '2027-03-31',
};

async function fehlerVon(aufruf: Promise<unknown>): Promise<string> {
  try {
    await aufruf;
    return 'kein Fehler';
  } catch (fehler) {
    return (fehler as Error).message;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  h.seite.mockResolvedValue(seiteMitFreigabe());
  h.clientFindFirst.mockResolvedValue({ name: 'Beispiel GmbH' });
  h.clientFindMany.mockResolvedValue([]);
  h.bindungFindMany.mockResolvedValue([]);
});

describe('Liste der eigenen Freigaben', () => {
  it('zeigt nur Freigaben mit Mandant aus der Konsole, Namen nie aus fibu', async () => {
    h.seite.mockResolvedValue({ ...seiteMitFreigabe(), akteur: {}, freigabe: null });
    h.freigaben.mockResolvedValue({
      ok: true,
      requestId: null,
      daten: [
        { id: FREIGABE, mandantId: MANDANT.toUpperCase(), ...UMFANG },
        { id: DOK, mandantId: ANDERER_MANDANT, ...UMFANG },
      ],
    });
    h.clientFindMany.mockResolvedValue([{ id: MANDANT, name: 'Beispiel GmbH' }]);
    const html = await renderServerMarkup(FreigabenPage());
    expect(h.seite).toHaveBeenCalledWith();
    expect(h.clientFindMany).toHaveBeenCalledWith({
      where: { tenantId: TENANT, id: { in: [MANDANT, ANDERER_MANDANT] }, anonymizedAt: null },
      select: { id: true, name: true },
    });
    expect(html).toContain('Beispiel GmbH');
    expect(html).toContain(`/staff/pruefer/${FREIGABE}`);
    expect(html).not.toContain(`/staff/pruefer/${DOK}`);
    // Anzeige aus dem Vertrag: Steuerbereich und Berliner Kalendertage.
    expect(html).toContain('Umsatzsteuer-Voranmeldung · gültig 01.12.2026 bis 31.03.2027');
  });

  it('ohne nutzbare Freigabe (z. B. nach Widerruf) nur der Hinweis', async () => {
    h.seite.mockResolvedValue({ ...seiteMitFreigabe(), freigabe: null });
    h.freigaben.mockResolvedValue({ ok: true, requestId: null, daten: [] });
    const html = await renderServerMarkup(FreigabenPage());
    expect(html).toContain('Zurzeit gilt keine Freigabe für Ihr Konto.');
    expect(h.clientFindMany).not.toHaveBeenCalled();
  });

  it('Einstieg gescheitert: fester Hinweis, kein Abruf', async () => {
    h.seite.mockResolvedValue({ ok: false, zustand: { art: 'NICHT_KONFIGURIERT' } });
    const html = await renderServerMarkup(FreigabenPage());
    expect(html).toContain('data-fibu-zustand="NICHT_KONFIGURIERT"');
    expect(h.freigaben).not.toHaveBeenCalled();
  });
});

describe('Seiten einer Freigabe', () => {
  it('fremde oder widerrufene Freigabe: 404 vor jedem Abruf und ohne Mandantendaten', async () => {
    h.seite.mockRejectedValue(new Error('NEXT_NOT_FOUND'));
    for (const seite of [
      UebersichtPage({ params: params() }),
      JournalPage({ params: params(), searchParams: suche() }),
      KontenPage({ params: params(), searchParams: suche() }),
      KontoblattPage({ params: kontoParams(KONTO), searchParams: suche() }),
      BelegePage({ params: params(), searchParams: suche() }),
      ExportePage({ params: params(), searchParams: suche() }),
    ]) {
      expect(await fehlerVon(seite)).toBe('NEXT_NOT_FOUND');
    }
    expect(h.seite).toHaveBeenCalledWith(FREIGABE);
    expect(h.lesen).not.toHaveBeenCalled();
    expect(h.lesenOptional).not.toHaveBeenCalled();
    expect(h.clientFindFirst).not.toHaveBeenCalled();
  });

  it('Verweigerung des Dienstes beim Lesen: fester Hinweis statt Daten', async () => {
    h.lesen.mockResolvedValue({ ok: false, zustand: { art: 'KEIN_ZUGRIFF', neuAnmelden: false } });
    const html = await renderServerMarkup(JournalPage({ params: params(), searchParams: suche() }));
    expect(html).toContain('data-fibu-zustand="KEIN_ZUGRIFF"');
    expect(html).toContain('Beispiel GmbH: Journal');
  });

  it('Übersicht: Umfang aus fibu, Name aus der Konsole; fremde Antwort → 404', async () => {
    const daten = {
      grant: { id: FREIGABE, mandantId: MANDANT, ...UMFANG },
      entries: 3,
      documents: 2,
      exports: 1,
      firstPostingDate: '2026-02-01',
      lastPostingDate: '2026-11-30',
    };
    h.lesen.mockResolvedValue({ ok: true, requestId: null, daten });
    const html = await renderServerMarkup(UebersichtPage({ params: params() }));
    expect(h.lesen).toHaveBeenCalledWith(expect.anything(), ENDPUNKTE.prueferUebersichtLesen);
    expect(h.clientFindFirst).toHaveBeenCalledWith({
      where: { id: MANDANT, tenantId: TENANT, anonymizedAt: null },
      select: { name: true },
    });
    expect(html).toContain('Beispiel GmbH: Übersicht');
    expect(html).toContain('01.01.2026 bis 31.12.2026, Handel');
    expect(html).toContain('01.02.2026 bis 30.11.2026');

    h.lesen.mockResolvedValue({
      ok: true,
      requestId: null,
      daten: { ...daten, grant: { ...daten.grant, mandantId: ANDERER_MANDANT } },
    });
    expect(await fehlerVon(UebersichtPage({ params: params() }))).toBe('NEXT_NOT_FOUND');
  });

  it('Journal: Filter nur nach Schema des Vertrags, Seiten mit Filter verlinkt', async () => {
    h.lesen.mockResolvedValue({
      ok: true,
      requestId: null,
      daten: {
        total: 150,
        page: 1,
        pages: 2,
        entries: [
          {
            id: DOK,
            journalNumber: 7,
            fiscalYear: 'Handel 2026',
            postingDate: '2026-03-31',
            documentDate: '2026-03-30',
            reference: 'RE-2026-031',
            description: 'Wareneinkauf',
            reversal: false,
            correction: false,
            lines: [
              {
                position: 0,
                accountCode: '3400',
                accountName: 'Wareneingang',
                description: null,
                debit: '1234.50',
                credit: '0.00',
                taxCode: '9',
              },
            ],
          },
        ],
      },
    });
    const html = await renderServerMarkup(
      JournalPage({
        params: params(),
        searchParams: suche({ von: '2026-01-01', bis: '31.12.2026', seite: '0', x: 'y' }),
      }),
    );
    expect(h.lesen).toHaveBeenCalledWith(expect.anything(), ENDPUNKTE.prueferJournalLesen, {
      query: { von: '2026-01-01' },
    });
    expect(html).toContain('1.234,50 €');
    expect(html).toContain('31.03.2026');
    expect(html).toContain(`/staff/pruefer/${FREIGABE}/journal?von=2026-01-01&amp;seite=2`);
    expect(html).toContain('value="2026-01-01"');
  });

  it('Konten und Kontoblatt: ungültige Konto-ID → 404, Konto außerhalb → Hinweis', async () => {
    expect(
      await fehlerVon(KontoblattPage({ params: kontoParams('kein-konto'), searchParams: suche() })),
    ).toBe('NEXT_NOT_FOUND');
    expect(h.lesenOptional).not.toHaveBeenCalled();

    h.lesenOptional.mockResolvedValue({ ok: true, requestId: null, daten: null });
    const html = await renderServerMarkup(
      KontoblattPage({
        params: kontoParams(KONTO.toUpperCase()),
        searchParams: suche({ bis: '2026-06-30' }),
      }),
    );
    expect(h.lesenOptional).toHaveBeenCalledWith(
      expect.anything(),
      ENDPUNKTE.prueferKontoblattLesen,
      { params: { kontoId: KONTO }, query: { bis: '2026-06-30' } },
    );
    expect(html).toContain('Konto nicht im Umfang.');

    h.lesen.mockResolvedValue({
      ok: true,
      requestId: null,
      daten: {
        accounts: [
          { id: KONTO, code: '1200', name: 'Bank', debit: '10', credit: '0', balance: '10' },
        ],
      },
    });
    const konten = await renderServerMarkup(
      KontenPage({ params: params(), searchParams: suche({ von: '2026-01-01' }) }),
    );
    expect(konten).toContain(`/staff/pruefer/${FREIGABE}/konten/${KONTO}?von=2026-01-01`);
    expect(konten).toContain('10,00 €');
  });

  it('Belege: Titel und Download nur für Dokumente des Mandanten, die die Konsole kennt', async () => {
    h.lesen.mockResolvedValue({
      ok: true,
      requestId: null,
      daten: {
        total: 2,
        page: 1,
        pages: 1,
        documents: [
          {
            beleg: { dokumentId: DOK, versionId: VERSION, sha256: SHA },
            documentType: 'INVOICE',
            logicalReference: 'RE-2026-031',
            allocations: [],
          },
          {
            beleg: { dokumentId: DOK_FREMD, versionId: VERSION, sha256: SHA },
            documentType: 'INVOICE',
            logicalReference: null,
            allocations: [],
          },
        ],
      },
    });
    h.bindungFindMany.mockResolvedValue([bindung(DOK, 'Rechnung Muster')]);
    const html = await renderServerMarkup(BelegePage({ params: params(), searchParams: suche() }));
    expect(h.bindungFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        tenantId: TENANT,
        clientId: MANDANT,
        releasedAt: null,
        document: { deletedAt: null },
        OR: [{ documentId: { in: [DOK, DOK_FREMD] } }, { fibuAbholungId: { in: [VERSION] } }],
      },
    });
    expect(html).toContain('Rechnung Muster');
    expect(html).toContain(`/staff/pruefer/${FREIGABE}/belege/${DOK}`);
    expect(html).not.toContain(`/belege/${DOK_FREMD}`);
    expect(html).toContain('Datei in der Konsole nicht abrufbar.');
  });

  it('Belege: eine Ausgangsrechnung findet die Konsole über die Abhol-ID', async () => {
    // fibu nennt eine eigene Dokument-ID und als Version die Abhol-ID.
    h.lesen.mockResolvedValue({
      ok: true,
      requestId: null,
      daten: {
        total: 1,
        page: 1,
        pages: 1,
        documents: [
          {
            beleg: { dokumentId: DOK_FREMD, versionId: KONTO, sha256: SHA },
            documentType: 'INVOICE',
            logicalReference: 'RE-2026-0001',
            allocations: [],
          },
        ],
      },
    });
    h.bindungFindMany.mockResolvedValue([bindung(DOK, 'Ausgangsrechnung RE-2026-0001', KONTO)]);
    const html = await renderServerMarkup(BelegePage({ params: params(), searchParams: suche() }));
    expect(html).toContain('Ausgangsrechnung RE-2026-0001');
    // Der Link behält die Dokument-ID von fibu: Danach fragt der Download den Dienst.
    expect(html).toContain(`/staff/pruefer/${FREIGABE}/belege/${DOK_FREMD}`);
    expect(html).not.toContain(DOK);
    expect(html).not.toContain('nicht abrufbar');
  });

  it('Exporte: Art aus dem Vertrag, Download über den Export nur mit Dokument der Konsole', async () => {
    h.lesen.mockResolvedValue({
      ok: true,
      requestId: null,
      daten: {
        total: 2,
        page: 1,
        pages: 1,
        exports: [
          {
            id: VERSION,
            exportType: 'GOBD_Z3',
            periodFrom: '2026-01-01',
            periodTo: '2026-12-31',
            completedAt: '2026-12-31T23:30:00.000Z',
            archiveSha256: SHA,
            manifestHash: null,
            dokument: { dokumentId: DOK, versionId: VERSION, sha256: SHA },
          },
          {
            id: KONTO,
            exportType: 'GOBD_Z3',
            periodFrom: '2025-01-01',
            periodTo: '2025-12-31',
            completedAt: '2026-01-15T10:00:00.000Z',
            archiveSha256: SHA,
            manifestHash: null,
            dokument: { dokumentId: DOK_FREMD, versionId: VERSION, sha256: SHA },
          },
        ],
      },
    });
    h.bindungFindMany.mockResolvedValue([bindung(DOK, 'Z3-Archiv')]);
    const html = await renderServerMarkup(ExportePage({ params: params(), searchParams: suche() }));
    expect(html).toContain('Datenträgerüberlassung (Z3)');
    // Abschluss in Berliner Ortszeit: 31.12. 23:30 UTC ist in Berlin der 01.01.
    expect(html).toContain('01.01.2027');
    // Die Adresse nennt den Export: fibu gibt genau diesen frei (FP-A3-08).
    expect(html).toContain(`/staff/pruefer/${FREIGABE}/exporte/${VERSION}`);
    expect(html).not.toContain(`/exporte/${DOK}`);
    expect(html).not.toContain(`/exporte/${KONTO}`);
    expect(html).toContain('Archiv in der Konsole nicht abrufbar.');
  });

  it('Exporte: ein noch nicht abgelegtes Archiv ist kein fehlendes', async () => {
    h.lesen.mockResolvedValue({
      ok: true,
      daten: {
        total: 1,
        page: 1,
        pages: 1,
        exports: [
          {
            id: VERSION,
            exportType: 'GOBD_Z3',
            periodFrom: '2026-01-01',
            periodTo: '2026-12-31',
            completedAt: '2026-12-31T23:30:00.000Z',
            archiveSha256: SHA,
            manifestHash: null,
            dokument: null,
          },
        ],
      },
    });
    const html = await renderServerMarkup(ExportePage({ params: params(), searchParams: suche() }));
    expect(html).toContain('Das Archiv liegt noch nicht in der Ablage der Kanzlei.');
    expect(html).not.toContain('nicht abrufbar');
    expect(html).toContain('1 Export · Seite 1 von 1');
  });

  // FP-A9-08: fibu liefert höchstens 500 Belege, 2000 Zeilen und 100 Exporte je
  // Seite. Ohne Blättern sähe der Prüfer den Rest nicht, und ohne Hinweis darauf
  // hielte er die erste Seite für den ganzen Bestand.
  describe('FP-A9-08: lange Listen seitenweise', () => {
    const SEITE = { total: 1203, page: 2, pages: 3 };
    const adresse = { von: '2026-01-01', bis: '2026-12-31', seite: '2', x: 'y' };
    const antwort = (daten: object) => ({
      ok: true,
      requestId: null,
      daten: { ...SEITE, ...daten },
    });

    function erwarteBlaettern(html: string, pfad: string, filter: string) {
      expect(html).toContain('Seite 2 von 3');
      expect(html).toContain('1.203');
      const basis = `/staff/pruefer/${FREIGABE}/${pfad}?${filter}`;
      expect(html).toContain(`href="${basis}seite=1"`);
      expect(html).toContain(`href="${basis}seite=3"`);
    }

    it('Belege', async () => {
      h.lesen.mockResolvedValue(antwort({ documents: [] }));
      const html = await renderServerMarkup(
        BelegePage({ params: params(), searchParams: suche(adresse) }),
      );
      expect(h.lesen).toHaveBeenCalledWith(expect.anything(), ENDPUNKTE.prueferBelegeLesen, {
        query: { von: '2026-01-01', bis: '2026-12-31', seite: '2' },
      });
      erwarteBlaettern(html, 'belege', 'von=2026-01-01&amp;bis=2026-12-31&amp;');
    });

    it('Kontoblatt: Summe über alle Seiten, so auch beschriftet', async () => {
      h.lesenOptional.mockResolvedValue(
        antwort({
          code: '1200',
          name: 'Bank',
          lines: [],
          totalDebit: '5000.00',
          totalCredit: '1000.00',
          balance: '4000.00',
        }),
      );
      const html = await renderServerMarkup(
        KontoblattPage({ params: kontoParams(KONTO), searchParams: suche(adresse) }),
      );
      expect(h.lesenOptional).toHaveBeenCalledWith(
        expect.anything(),
        ENDPUNKTE.prueferKontoblattLesen,
        {
          params: { kontoId: KONTO },
          query: { von: '2026-01-01', bis: '2026-12-31', seite: '2' },
        },
      );
      erwarteBlaettern(html, `konten/${KONTO}`, 'von=2026-01-01&amp;bis=2026-12-31&amp;');
      expect(html).toContain('Summe aller Seiten');
    });

    it('Exporte', async () => {
      h.lesen.mockResolvedValue(antwort({ exports: [] }));
      const html = await renderServerMarkup(
        ExportePage({ params: params(), searchParams: suche({ seite: '2', von: '2026-01-01' }) }),
      );
      // Exporte kennen keinen Zeitraumfilter; der Vertrag weist ihn ab.
      expect(h.lesen).toHaveBeenCalledWith(expect.anything(), ENDPUNKTE.prueferExporteLesen, {
        query: { seite: '2' },
      });
      erwarteBlaettern(html, 'exporte', '');
    });

    it('eine einzige Seite: Zahl ohne Blättern', async () => {
      h.lesen.mockResolvedValue(antwort({ total: 1, page: 1, pages: 1, exports: [] }));
      const html = await renderServerMarkup(
        ExportePage({ params: params(), searchParams: suche() }),
      );
      expect(html).not.toContain('seite=');
    });
  });
});
