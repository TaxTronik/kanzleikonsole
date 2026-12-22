// Fachkatalog: INV-VAT-TOTALS-001, INV-STORNO-REFERENCE-001
// Fachkatalog: INV-ARCHIVE-EINVOICE-001
//
// Die lesbare PDF und die eingebettete XML sind derselbe Beleg. Beide werden hier
// aus demselben gespeicherten Datensatz erzeugt; geprüft wird der ausgelesene
// PDF-Text gegen die Angaben der XML.
import { extractText, getDocumentProxy } from 'unpdf';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import {
  SAMPLE_BUYER,
  SAMPLE_INVOICE,
  SAMPLE_RC_BUYER,
  SAMPLE_RC_INVOICE,
  SAMPLE_SELLER,
  SAMPLE_SMALL_BUSINESS_INVOICE,
} from '../sample-fixture';
import { toStornoPosition } from '../storno';
import {
  generateXRechnungCii,
  toXRechnungInvoice,
  type StoredInvoiceForXRechnung,
  type XRechnungBuyer,
  type XRechnungInvoice,
} from '../xrechnung';
import { extractFacturXXml, generateZugferdPdf } from '../zugferd';

const NEUTRAL = 'Beratung Juni 2026';

async function beleg(invoice: XRechnungInvoice, buyer: XRechnungBuyer = SAMPLE_BUYER) {
  const cii = generateXRechnungCii(invoice, SAMPLE_SELLER, buyer);
  const bytes = await generateZugferdPdf(invoice, SAMPLE_SELLER, buyer, cii);
  const xml = (await extractFacturXXml(bytes)).toString('utf8');
  const title = (await PDFDocument.load(bytes, { updateMetadata: false })).getTitle();
  const { text } = await extractText(await getDocumentProxy(bytes), { mergePages: true });
  return { text: text.replace(/\s+/g, ' '), xml, title };
}

/** Gespeicherte Rechnung zum Beispielsatz, wie die Datenbank sie liefert. */
function stored(change: Partial<StoredInvoiceForXRechnung> = {}): StoredInvoiceForXRechnung {
  const { number, issueDate, dueDate, notes, netAmount, vatAmount, totalAmount } = SAMPLE_INVOICE;
  return {
    number,
    issueDate,
    dueDate,
    notes,
    netAmount,
    vatAmount,
    totalAmount,
    subject: NEUTRAL,
    servicePeriodStart: null,
    servicePeriodEnd: null,
    vatExemptionReason: null,
    reverseCharge: false,
    stornoOfId: null,
    stornoOf: null,
    positions: SAMPLE_INVOICE.positions,
    ...change,
  };
}

/** Korrekturbeleg zum Beispielsatz, so wie der Storno ihn anlegt. */
function korrekturbeleg(change: Partial<StoredInvoiceForXRechnung> = {}) {
  return stored({
    number: '2026-0044',
    issueDate: new Date('2026-06-20T00:00:00Z'),
    dueDate: new Date('2026-06-20T00:00:00Z'),
    subject: `Storno zu ${SAMPLE_INVOICE.number}: ${NEUTRAL}`,
    netAmount: -SAMPLE_INVOICE.netAmount,
    vatAmount: -SAMPLE_INVOICE.vatAmount,
    totalAmount: -SAMPLE_INVOICE.totalAmount,
    stornoOfId: '00000000-0000-4000-8000-000000000001',
    stornoOf: { number: SAMPLE_INVOICE.number },
    positions: SAMPLE_INVOICE.positions.map(toStornoPosition),
    ...change,
  });
}

describe('INV-VAT-TOTALS-001: 0 % USt ist in der PDF so begründet wie in der XML', () => {
  it('nennt bei Reverse Charge Steuerschuldnerschaft und USt-IdNr. des Empfängers', async () => {
    const { text, xml } = await beleg({ ...SAMPLE_RC_INVOICE, subject: NEUTRAL }, SAMPLE_RC_BUYER);
    const grund = 'Steuerschuldnerschaft des Leistungsempfängers';
    expect(xml).toContain(`<ram:ExemptionReason>${grund}</ram:ExemptionReason>`);
    expect(text).toContain(grund);
    expect(xml).toContain(SAMPLE_RC_BUYER.vatId!);
    expect(text).toContain(SAMPLE_RC_BUYER.vatId!);
  });

  it('nennt den gespeicherten Befreiungsgrund', async () => {
    const { text, xml } = await beleg({ ...SAMPLE_SMALL_BUSINESS_INVOICE, subject: NEUTRAL });
    const grund = SAMPLE_SMALL_BUSINESS_INVOICE.vatExemptionReason!;
    expect(xml).toContain(`<ram:ExemptionReason>${grund}</ram:ExemptionReason>`);
    expect(text).toContain(grund);
  });

  it('druckt ohne 0 %-Umsatz keinen Grund und den Satz ohne Dezimalpunkt', async () => {
    const [regelsatz] = SAMPLE_INVOICE.positions;
    const { text, xml } = await beleg({
      ...SAMPLE_INVOICE,
      subject: NEUTRAL,
      netAmount: 100,
      vatAmount: 19,
      totalAmount: 119,
      positions: [regelsatz!],
    });
    expect(xml).not.toContain('ExemptionReason');
    expect(text).not.toContain('Steuerschuldnerschaft');
    expect(text).toContain('USt (19 %) 19,00 €');
  });
});

describe('INV-ARCHIVE-EINVOICE-001: PDF und XML nennen dieselbe Leistungszeit', () => {
  it('druckt den erfassten Leistungszeitraum', async () => {
    const { text, xml } = await beleg(
      toXRechnungInvoice(
        stored({
          servicePeriodStart: new Date('2026-05-01T00:00:00Z'),
          servicePeriodEnd: new Date('2026-05-31T00:00:00Z'),
        }),
      ),
    );
    expect(xml).toContain('20260501');
    expect(xml).toContain('20260531');
    expect(text).toContain('Leistungszeitraum 1.5.2026 – 31.5.2026');
  });

  it('nennt ohne Zeitraum das Rechnungsdatum als Leistungsdatum wie die XML', async () => {
    const { text, xml } = await beleg(toXRechnungInvoice(stored()));
    expect(xml).toMatch(/OccurrenceDateTime>\s*<udt:DateTimeString[^>]*>20260610</);
    expect(text).toContain('Leistungsdatum 10.6.2026');
  });
});

describe('INV-STORNO-REFERENCE-001: Korrekturbeleg in der lesbaren PDF', () => {
  it('heißt Korrekturbeleg mit Originalnummer und fordert keine Zahlung', async () => {
    const { text, xml, title } = await beleg(toXRechnungInvoice(korrekturbeleg()));
    expect(xml).toContain('<ram:TypeCode>384</ram:TypeCode>');
    expect(xml).toContain(`<ram:IssuerAssignedID>${SAMPLE_INVOICE.number}</ram:IssuerAssignedID>`);
    expect(xml).not.toContain('SpecifiedTradePaymentTerms');

    expect(text).toContain('Korrekturbeleg 2026-0044');
    expect(text).toContain('zur Rechnung 2026-0042');
    expect(title).toBe('Korrekturbeleg 2026-0044 zur Rechnung 2026-0042');
    expect(text).not.toContain('Rechnung 2026-0044');
    expect(text).toContain('-276,00 €');
    expect(text).not.toMatch(/Fällig|Zahlung|Verwendungszweck|IBAN/);
  });

  it('lässt Titel, Fälligkeit und Zahlungsblock der Rechnung unverändert', async () => {
    const { text, title } = await beleg(toXRechnungInvoice(stored()));
    expect(title).toBe('Rechnung 2026-0042');
    expect(text).toContain('Rechnung 2026-0042');
    expect(text).toContain('Fällig am 10.7.2026');
    expect(text).toContain('Zahlung bitte auf folgendes Konto:');
    expect(text).toContain('Verwendungszweck: 2026-0042');
  });
});

describe('INV-ARCHIVE-EINVOICE-001: Satzspiegel der Rechnungs-PDF', () => {
  // Ohne Briefkopf-Fußnote: Fußzeilenlinie bei 43, Inhalt endet bei 58.
  const INHALT_UNTEN = 58;
  const FUSSZEILE_OBEN = 32;
  const RAND_RECHTS = 545;

  async function textlagen(invoice: XRechnungInvoice, buyer: XRechnungBuyer = SAMPLE_BUYER) {
    const bytes = await generateZugferdPdf(invoice, SAMPLE_SELLER, buyer, '<cii/>');
    const pdf = await getDocumentProxy(bytes);
    const lagen: Array<{ seite: number; text: string; x: number; y: number; ende: number }> = [];
    for (let seite = 1; seite <= pdf.numPages; seite++) {
      const { items } = await (await pdf.getPage(seite)).getTextContent();
      for (const item of items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const [x, y] = [item.transform[4] as number, item.transform[5] as number];
        lagen.push({ seite, text: item.str, x, y, ende: x + item.width });
      }
    }
    return lagen;
  }

  function mitPositionen(anzahl: number): XRechnungInvoice {
    const positions = Array.from({ length: anzahl }, (_, index) => ({
      ...SAMPLE_INVOICE.positions[index % 3]!,
      position: index + 1,
    }));
    return { ...SAMPLE_INVOICE, positions, vatExemptionReason: 'steuerfrei (Testwert)' };
  }

  it('hält Summen, Begründung und Zahlungsblock bei 10 bis 45 Positionen über der Fußzeile', async () => {
    const verletzt: string[] = [];
    for (let anzahl = 10; anzahl <= 45; anzahl++) {
      const lagen = await textlagen(mitPositionen(anzahl));
      for (const { text, y } of lagen)
        if (y < INHALT_UNTEN && y > FUSSZEILE_OBEN) verletzt.push(`n=${anzahl} „${text}“ y=${y}`);
      const summen = lagen.filter(({ text, x }) => /^(Netto|Brutto|USt \()/.test(text) && x < 400);
      expect(new Set(summen.map(({ seite }) => seite)).size, `n=${anzahl}`).toBe(1);
    }
    expect(verletzt).toEqual([]);
  }, 60_000);

  it.each([
    ['Betreff', { subject: 'Laufende Beratung und Abschlussarbeiten '.repeat(5).trim() }, {}],
    ['Betreff ohne Leerzeichen', { subject: 'W'.repeat(200) }, {}],
    ['Hinweise', { notes: 'WWWWWWWWW '.repeat(30).trim() }, {}],
    [
      'Mandantenname',
      {},
      { name: 'Beispielgesellschaft für Verwaltung und Vermietung '.repeat(4) },
    ],
    ['hohe Beträge', { netAmount: 8403361000, vatAmount: 0, totalAmount: 8403361000 }, {}],
  ])('bricht %s im Satzspiegel um', async (_fall, invoice, buyer) => {
    const lagen = await textlagen({ ...SAMPLE_INVOICE, ...invoice }, { ...SAMPLE_BUYER, ...buyer });
    // pdf.js und pdf-lib messen Unterschneidungen geringfügig verschieden.
    expect(lagen.filter(({ ende }) => ende > RAND_RECHTS + 1)).toEqual([]);
    const { subject, notes } = { ...SAMPLE_INVOICE, ...invoice };
    const gedruckt = lagen
      .map(({ text }) => text)
      .join('')
      .replace(/\s/g, '');
    expect(gedruckt).toContain(subject.replace(/\s/g, ''));
    if (notes) expect(gedruckt).toContain(notes.replace(/\s/g, ''));
  });

  it('setzt einen langen Mandantennamen nicht über die Rechnungsangaben', async () => {
    const lagen = await textlagen(SAMPLE_INVOICE, {
      ...SAMPLE_BUYER,
      name: 'Beispielgesellschaft für Verwaltung und Vermietung '.repeat(4).trim(),
    });
    const name = lagen.filter(({ text }) => text.includes('Beispielgesellschaft'));
    expect(name.length).toBeGreaterThan(0);
    // Rechte Spalte (Rechnungsnummer, Datum) beginnt bei x = 345.
    for (const zeile of name) expect(zeile.ende).toBeLessThanOrEqual(345);
  });
});
