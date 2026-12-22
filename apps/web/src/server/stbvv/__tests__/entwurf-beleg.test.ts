// Fachkatalog: STBVV-CALCULATION-001
//
// Was aus einer Kalkulation auf den Beleg gelangt: Die Übernahme wird mit dem
// echten Rechner erzeugt, danach laufen die echten PDF- und XML-Generatoren.
// Interne Angaben (Prüfvermerk, Kennungen, Begründungen) bleiben im Nachweis.
import { extractText, getDocumentProxy } from 'unpdf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import { STBVV_VERSION } from '@taxtronik/tax';

vi.mock('@/server/actions/staff-action', () => ({ ActionError: class extends Error {} }));
vi.mock('@/server/invoicing/number', () => ({
  allocateInvoiceNumber: vi.fn(async () => '2026-0001'),
}));
vi.mock('@/server/container', () => ({
  evidenceService: { record: vi.fn(async () => undefined) },
}));

import { SAMPLE_BUYER, SAMPLE_SELLER } from '@/server/invoicing/sample-fixture';
import {
  generateXRechnungCii,
  toXRechnungInvoice,
  type StoredInvoiceForXRechnung,
} from '@/server/invoicing/xrechnung';
import { extractFacturXXml, generateZugferdPdf } from '@/server/invoicing/zugferd';
import { createFeeInvoice, validateFeeCalculation } from '../service';

const QUOTE_ID = '11111111-2222-4333-8444-555555555555';
const BERATUNG_ID = '66666666-7777-4888-8999-aaaaaaaaaaaa';
const MATTER = 'Einkommensteuer 2025';

function kalkulation() {
  return validateFeeCalculation({
    lawVersion: STBVV_VERSION,
    currentLawConfirmed: true,
    matterReviewConfirmed: true,
    lines: [
      {
        id: BERATUNG_ID,
        feeId: '21-1',
        matter: MATTER,
        rate: 7.5,
        rawValue: 10000.5,
        justification: 'Interne Rahmenwahl zur Beratung.',
      },
      {
        id: 'erklaerung',
        feeId: '24-1-1',
        matter: MATTER,
        rate: 2.5,
        rawValue: 10000.5,
        justification: 'Interne Rahmenwahl zur Erklärung.',
        creditFromLineId: BERATUNG_ID,
      },
    ],
    expenses: [
      {
        id: 'post',
        matter: MATTER,
        kind: 'POST_PERCENT',
        justification: 'Interner Beleg zur Pauschale.',
      },
      {
        id: 'fahrt',
        matter: MATTER,
        kind: 'TRAVEL_KM',
        km: 12.5,
        justification: 'Interner Beleg zur Fahrt.',
      },
    ],
    vatRate: 19,
  });
}

type StoredWithNotes = StoredInvoiceForXRechnung & { notes: string | null };

/** Übernimmt die Kalkulation und liefert die gespeicherte Rechnung samt Belegen. */
async function uebernehmen(leistungszeitraum: { start: string; end: string } | null) {
  const { input, result } = kalkulation();
  let saved: StoredWithNotes | undefined;
  const tx = {
    $executeRaw: vi.fn(async () => 1),
    stbvvQuote: {
      findFirst: vi.fn(async () => ({
        id: QUOTE_ID,
        title: 'Honorar 2025',
        lawVersion: STBVV_VERSION,
        inputs: input,
        result,
        invoiceExport: null,
      })),
    },
    client: { findFirst: vi.fn(async () => ({ id: 'client' })) },
    invoice: {
      create: vi.fn(
        async ({
          data,
        }: {
          data: StoredWithNotes & { positions: { create: StoredWithNotes['positions'] } };
        }) => {
          saved = { ...data, stornoOfId: null, positions: data.positions.create };
          return { id: 'invoice' };
        },
      ),
    },
    stbvvQuoteExport: { create: vi.fn(async () => ({})) },
  };
  await createFeeInvoice(
    tx as unknown as TxClient,
    'tenant',
    'staff',
    'client',
    QUOTE_ID,
    '2026-09-06',
    '2026-09-20',
    leistungszeitraum,
  );
  const invoice = toXRechnungInvoice(saved!);
  const cii = generateXRechnungCii(invoice, SAMPLE_SELLER, SAMPLE_BUYER);
  const bytes = await generateZugferdPdf(invoice, SAMPLE_SELLER, SAMPLE_BUYER, cii);
  const xml = (await extractFacturXXml(bytes)).toString('utf8');
  const { text } = await extractText(await getDocumentProxy(bytes), { mergePages: true });
  return { saved: saved!, result, xml, pdf: text.replace(/\s+/g, ' ') };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-06T10:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('STBVV-CALCULATION-001: Beleg aus einer Kalkulation', () => {
  it('trägt weder Prüfvermerk noch Kennungen oder interne Begründungen', async () => {
    const { saved, pdf, xml } = await uebernehmen(null);
    expect(saved.notes).toBeNull();
    for (const beleg of [pdf, xml]) {
      expect(beleg).not.toMatch(/Fachlicher Entwurf|vor Versand|Kalkulation/);
      expect(beleg).not.toContain(QUOTE_ID);
      expect(beleg.replace(/\s/g, '')).not.toContain(BERATUNG_ID);
      expect(beleg).not.toMatch(/Interne[r]? (Rahmenwahl|Beleg)/);
      expect(beleg).not.toMatch(/POST_PERCENT|TRAVEL_KM/);
    }
  });

  it('nennt Auslagen mit deutscher Bezeichnung', async () => {
    const { saved, pdf, xml } = await uebernehmen(null);
    expect(saved.positions.slice(2).map(({ description }) => description)).toEqual([
      `Auslagen · ${MATTER} · Postpauschale (§ 16 StBVV)`,
      `Auslagen · ${MATTER} · Fahrtkosten (§ 18 StBVV)`,
    ]);
    for (const beleg of [pdf, xml]) {
      expect(beleg).toContain('Postpauschale (§ 16 StBVV)');
      expect(beleg).toContain('Fahrtkosten (§ 18 StBVV)');
    }
  });

  it('schreibt Zahlen in den Positionstexten mit Dezimalkomma', async () => {
    const { saved, result } = await uebernehmen(null);
    const [beratung, erklaerung] = saved.positions.map(({ description }) => description);
    expect(beratung).toContain('Gegenstandswert: 10000,5 EUR; 7,5/10; Anzahl 1;');
    expect(erklaerung).toContain('2,5/10; Anzahl 1;');
    expect(erklaerung).toMatch(/Anrechnung \d+,\d\d EUR/);
    expect(erklaerung).toContain('Beratung (Position 1) nach § 21 Abs. 1 angerechnet');
    for (const [index, text] of [beratung, erklaerung].entries()) {
      // Quelle (letzte Zeile, Internetadresse) unverändert, davor kein Dezimalpunkt.
      const zeilen = text!.split('\n');
      expect(zeilen.at(-1)).toBe(result.lines[index]!.source);
      expect(zeilen.slice(0, -1).join('\n')).not.toMatch(/\d\.\d/);
    }
    // Der gespeicherte Nachweis bleibt, wie der Rechner ihn erzeugt hat.
    expect(result.lines[0]!.trace.join(' ')).toContain('7.5/10');
  });

  it('übernimmt den Leistungszeitraum in Rechnung, PDF und XML', async () => {
    const { saved, pdf, xml } = await uebernehmen({ start: '2026-07-01', end: '2026-08-31' });
    expect(saved.servicePeriodStart).toEqual(new Date('2026-07-01'));
    expect(saved.servicePeriodEnd).toEqual(new Date('2026-08-31'));
    expect(pdf).toContain('Leistungszeitraum 1.7.2026 – 31.8.2026');
    expect(xml).toContain('20260701');
    expect(xml).toContain('20260831');
  });
});
