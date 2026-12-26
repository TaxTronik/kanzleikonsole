// Fachkatalog: FIBU-AKTEUR-001
// Prüferansicht mit Antworten des echten fibu-Dienstes (FP-A9-14). Die Antworten hat
// packages/fibu-client/src/__tests__/vertrag-pruefer.test.ts aufgezeichnet und
// vergleicht sie bei jedem Vertragstest mit dem Dienst. Der Prüfer hat darin zwei
// Freigaben desselben Mandanten:
//
//   umsatzsteuer  nur Voranmeldung, 01.07. bis 31.12.2026
//   euer          Einnahmenüberschussrechnung, ganzes Jahr 2026
//
// Außerhalb der ersten liegen eine Versicherungsprämie ohne Umsatzsteuer, eine Buchung
// aus dem März und der Export; die nicht festgeschriebene Buchung liegt in keiner.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ENDPUNKTE, type Endpunkt } from '@taxtronik/fibu-contract';
import { renderServerMarkup } from '@/__tests__/render-helpers';
import aufzeichnung from '../../../../../../../packages/fibu-client/src/testing/pruefer-antworten.json';

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const h = vi.hoisted(() => ({ seite: vi.fn(), lesen: vi.fn(), titel: vi.fn() }));
vi.mock('@/server/fibu/seite', () => ({
  fibuPrueferSeite: h.seite,
  fibuPrueferFreigaben: vi.fn(),
  fibuLesen: h.lesen,
  fibuLesenOptional: h.lesen,
  fibuTenantLesen: (_seite: unknown, lesen: (tx: unknown) => Promise<unknown>) =>
    lesen({
      client: { findFirst: async () => ({ name: 'Mustermann GmbH' }) },
      fibuDocumentReference: { findMany: h.titel },
    }),
}));

import UebersichtPage from '../[grantId]/page';
import JournalPage from '../[grantId]/journal/page';
import KontenPage from '../[grantId]/konten/page';
import KontoblattPage from '../[grantId]/konten/[kontoId]/page';
import BelegePage from '../[grantId]/belege/page';
import ExportePage from '../[grantId]/exporte/page';

const { umsatzsteuer, euer } = aufzeichnung.antworten;

type Bindungsfrage = { where: { OR: [{ documentId: { in: string[] } }, unknown] } };
const gefragteDokumente = ({ where }: Bindungsfrage) => where.OR[0].documentId.in;
const VERSION_ZU = new Map(
  [umsatzsteuer, euer]
    .flatMap(({ belege, exporte }) => [
      ...belege.documents.map((d) => d.beleg),
      ...exporte.exports.map((e) => e.dokument),
    ])
    .flatMap((r) => (r ? [[r.dokumentId.toLowerCase(), r.versionId.toLowerCase()] as const] : [])),
);
const KONTO = euer.konten.accounts.find((k) => k.code === '4360')!;

/** Antworten einer Freigabe, wie sie der Client nach der Prüfung am Vertrag liefert. */
function freigabe(antworten: typeof umsatzsteuer | typeof euer, blatt: unknown): void {
  const { id, mandantId } = antworten.freigabe.grant;
  h.seite.mockResolvedValue({
    ok: true,
    art: 'PRUEFER',
    session: { user: { tenantId: 'tenant', staffId: 'pruefer', fullName: 'Max Mustermann' } },
    freigabe: { id, mandantId },
  });
  const je: Partial<Record<string, unknown>> = {
    prueferUebersichtLesen: antworten.uebersicht,
    prueferJournalLesen: antworten.journal,
    prueferKontenLesen: antworten.konten,
    prueferKontoblattLesen: blatt,
    prueferBelegeLesen: antworten.belege,
    prueferExporteLesen: antworten.exporte,
  };
  h.lesen.mockImplementation(async (_seite: unknown, endpunkt: Endpunkt) => {
    const daten = je[endpunkt.name];
    return {
      ok: true,
      requestId: null,
      daten: daten === null ? null : endpunkt.antwortSchema.parse(daten),
    };
  });
}

const params = Promise.resolve({ grantId: umsatzsteuer.freigabe.grant.id });
const ohneSuche = { params, searchParams: Promise.resolve({}) };
const kontoblatt = (kontoId: string, suche: Record<string, string> = {}) =>
  renderServerMarkup(
    KontoblattPage({
      params: Promise.resolve({ grantId: umsatzsteuer.freigabe.grant.id, kontoId }),
      searchParams: Promise.resolve(suche),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  // Die Konsole kennt jedes Dokument, nach dem die Seite fragt.
  h.titel.mockImplementation(async (frage: Bindungsfrage) =>
    gefragteDokumente(frage).map((id) => ({
      documentId: id,
      documentVersionId: VERSION_ZU.get(id),
      fibuAbholungId: null,
      document: { id, title: `Dokument ${id.slice(-2)}` },
    })),
  );
});

describe('Prüferansicht mit Antworten des echten Dienstes', () => {
  it('jede aufgezeichnete Antwort entspricht dem vendorten Vertrag', () => {
    for (const antworten of [umsatzsteuer, euer]) {
      for (const [endpunkt, antwort] of [
        [ENDPUNKTE.prueferFreigabeLesen, antworten.freigabe],
        [ENDPUNKTE.prueferUebersichtLesen, antworten.uebersicht],
        [ENDPUNKTE.prueferJournalLesen, antworten.journal],
        [ENDPUNKTE.prueferKontenLesen, antworten.konten],
        [ENDPUNKTE.prueferKontoblattLesen, antworten.kontoblatt],
        [ENDPUNKTE.prueferBelegeLesen, antworten.belege],
        [ENDPUNKTE.prueferExporteLesen, antworten.exporte],
        [ENDPUNKTE.prueferKontoblattLesen, umsatzsteuer.blattOhneTreffer],
      ] as const) {
        expect(endpunkt.antwortSchema.safeParse(antwort).success, endpunkt.name).toBe(true);
      }
    }
  });

  it('Umsatzsteuer-Freigabe: keine Seite nennt etwas außerhalb des Umfangs', async () => {
    freigabe(umsatzsteuer, umsatzsteuer.blattAusserhalb);
    const seiten = [
      await renderServerMarkup(UebersichtPage({ params })),
      await renderServerMarkup(JournalPage(ohneSuche)),
      await renderServerMarkup(KontenPage(ohneSuche)),
      await renderServerMarkup(BelegePage(ohneSuche)),
      await renderServerMarkup(ExportePage(ohneSuche)),
      await kontoblatt(KONTO.id),
    ].join('\n');
    for (const fremd of [
      'Nicht im Umfang', // Text der Buchungen außerhalb
      'VS-300',
      'RE-050',
      'RE-400',
      KONTO.code,
      KONTO.name,
      '03.2026',
      'Datenträgerüberlassung',
    ]) {
      expect(seiten).not.toContain(fremd);
    }
    // Nach Titeln fragt die Konsole nur für gelieferte Dokumente.
    const geliefert = umsatzsteuer.belege.documents.map((d) => d.beleg.dokumentId);
    const gefragt = h.titel.mock.calls.flatMap(([frage]) =>
      gefragteDokumente(frage as Bindungsfrage),
    );
    expect(new Set(gefragt)).toEqual(new Set(geliefert));
  });

  it('Kontoblatt: ein Konto ohne Buchung im Umfang sieht aus wie ein unbekanntes', async () => {
    // Der Dienst antwortet auf beide mit 404, auch mit Zeitraumfilter.
    expect(umsatzsteuer.blattAusserhalb).toBeNull();
    freigabe(umsatzsteuer, umsatzsteuer.blattAusserhalb);
    expect(await kontoblatt(KONTO.id)).toContain('Konto nicht im Umfang.');
    // Am Filter liegt es nie: Der Umfang gilt ohne ihn.
    const gefiltert = await kontoblatt(KONTO.id, { von: '2026-10-01' });
    expect(gefiltert).toContain('Konto nicht im Umfang.');
    expect(gefiltert).not.toContain('Zeitraum seine Buchungen');

    freigabe(umsatzsteuer, umsatzsteuer.kontoblatt);
    const bank = await kontoblatt(umsatzsteuer.konten.accounts[0]!.id);
    expect(bank).toContain('1200 Hauptgeschäftskonto bei der Bank');
    expect(bank).toContain('-357,00 €');
    expect(bank).not.toContain('Konto nicht im Umfang.');
  });

  it('Kontoblatt: Trifft nur der Zeitraum nichts, bleibt das Konto mit Nummer und Namen stehen', async () => {
    freigabe(umsatzsteuer, umsatzsteuer.blattOhneTreffer);
    const html = await kontoblatt(umsatzsteuer.konten.accounts[0]!.id, { von: '2026-10-01' });
    expect(html).toContain('1200 Hauptgeschäftskonto bei der Bank');
    expect(html).toContain('Im gewählten Zeitraum keine Buchungen.');
    expect(html).not.toContain('nicht im Umfang');
  });

  it('Belege: Betrag, Sammelzahlung und Zeile ohne Steuerregel sind zu unterscheiden', async () => {
    freigabe(euer, euer.kontoblatt);
    const html = await renderServerMarkup(BelegePage(ohneSuche));
    const zeilen = [...html.matchAll(/<li>(.*?)<\/li>/g)].map((t) =>
      t[1]!.replaceAll(/<!-- -->|<[^>]+>/g, ''),
    );
    const zu = (referenz: string) => zeilen.filter((z) => z.includes(referenz));
    expect(zu('RE-100')).toEqual([
      '14.08.2026 · RE-100 · Zeile 1 · brutto 119,00 €, Steuer 19,00 € · Steuer: 9 (Vorsteuer 19 %)',
    ]);
    const sammel =
      '10.09.2026 · RE-200 · Zeile 1 · Sammelzahlung für mehrere Belege, Betrag je Beleg nicht erfasst · Steuer: 9 (Vorsteuer 19 %)';
    expect(zu('RE-200')).toEqual([sammel, sammel]);
    // Ein einzelner Beleg ohne Steuerregel ist keine Sammelzahlung: Es gilt der Betrag der Zeile.
    expect(zu('VS-300')).toEqual([
      '15.09.2026 · VS-300 · Zeile 1 · Betrag der Zeile 300,00 €, Steuer nicht erfasst',
    ]);
    // Belegart in Worten statt als Code des Dienstes.
    expect(html).not.toContain('PDF_OR_ZUGFERD');
    expect(html).toContain('>PDF<');
  });

  it('Export der EÜR-Freigabe mit Download über die ID des Exports', async () => {
    freigabe(euer, euer.kontoblatt);
    const html = await renderServerMarkup(ExportePage(ohneSuche));
    expect(html).toContain('Datenträgerüberlassung (Z3)');
    expect(html).toContain(`/exporte/${euer.exporte.exports[0]!.id}"`);
  });
});
