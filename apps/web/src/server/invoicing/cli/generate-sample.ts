// =============================================================================
// Beispielsatz der E-Rechnung — Input der KoSIT-Validierung im CI-Job
// `e-rechnung` (.forgejo/workflows/ci.yml) und der PDF/A-Prüfung mit veraPDF
// (Prüfbericht docs/reviews/2026-12-16-konsole-erechnung-elster-namen.md).
//
//   pnpm --filter @taxtronik/web exec tsx src/server/invoicing/cli/generate-sample.ts <ausgabe-ordner>
//
// Je Fall: XRechnung (`*-xrechnung.xml`), ZUGFeRD-PDF und deren eingebettete
// `factur-x.xml` als eigene Datei. Seit dem 16.12.2026 schreibt der Generator
// aus @taxone/core (vendorte Kopie von taxone) die XML der In-App-Rechnungen
// (xrechnung.ts, zugferd.ts):
//   konsole-*  Regel- und ermäßigter Satz mit Z, Kleinunternehmer (E),
//              Reverse-Charge (AE), Storno (384), Leitweg-ID mit Briefkopf und Logo
// Alle Angaben sind erfunden.
// =============================================================================

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { generateXRechnungCii, type XRechnungBuyer, type XRechnungInvoice } from '../xrechnung';
import { extractFacturXXml, generateZugferdPdf, type InvoicePdfPresentation } from '../zugferd';
import {
  SAMPLE_BUYER,
  SAMPLE_INVOICE,
  SAMPLE_LEITWEG_BUYER,
  SAMPLE_RC_BUYER,
  SAMPLE_RC_INVOICE,
  SAMPLE_SELLER,
  SAMPLE_SMALL_BUSINESS_INVOICE,
  SAMPLE_STORNO_INVOICE,
} from '../sample-fixture';

const out = process.argv[2];
if (!out) {
  process.stderr.write('Aufruf: tsx generate-sample.ts <ausgabe-ordner>\n');
  process.exit(1);
}
mkdirSync(out, { recursive: true });

/** 1 × 1 Pixel RGBA (PNG mit Alphakanal), damit die PDF/A-Prüfung ein Logo sieht. */
const LOGO_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const KONSOLE_CASES: Array<{
  name: string;
  invoice: XRechnungInvoice;
  buyer: XRechnungBuyer;
  presentation?: InvoicePdfPresentation;
}> = [
  { name: '01-regel-ermaessigt-z', invoice: SAMPLE_INVOICE, buyer: SAMPLE_BUYER },
  { name: '02-kleinunternehmer-e', invoice: SAMPLE_SMALL_BUSINESS_INVOICE, buyer: SAMPLE_BUYER },
  { name: '03-reverse-charge-ae', invoice: SAMPLE_RC_INVOICE, buyer: SAMPLE_RC_BUYER },
  { name: '04-storno', invoice: SAMPLE_STORNO_INVOICE, buyer: SAMPLE_BUYER },
  {
    name: '05-leitweg-id',
    invoice: {
      ...SAMPLE_INVOICE,
      number: '2026-0046',
      servicePeriodStart: new Date('2026-05-01T00:00:00Z'),
      servicePeriodEnd: new Date('2026-05-31T00:00:00Z'),
    },
    buyer: SAMPLE_LEITWEG_BUYER,
    presentation: {
      logoDataUrl: LOGO_PNG,
      letterhead: {
        organisationName: 'Musterkanzlei GmbH',
        addressLines: 'Kanzleistraße 1\n10115 Berlin',
        contactLine: 'Telefon +49 30 1234567 · rechnung@musterkanzlei.example',
        footnote: 'Beispielhafte Fußnote mit Registerangaben (Testwert)',
      },
    },
  },
];

const written: string[] = [];
for (const { name, invoice, buyer, presentation } of KONSOLE_CASES) {
  const base = path.join(out, `konsole-${name}`);
  const xml = generateXRechnungCii(invoice, SAMPLE_SELLER, buyer);
  writeFileSync(`${base}-xrechnung.xml`, xml, 'utf8');
  // Wie im Archiv (archive.ts): die PDF bettet genau diese XML ein.
  const pdf = await generateZugferdPdf(invoice, SAMPLE_SELLER, buyer, xml, presentation);
  writeFileSync(`${base}.pdf`, pdf);
  const embedded = await extractFacturXXml(pdf);
  if (!embedded.equals(Buffer.from(xml, 'utf8'))) {
    throw new Error(`konsole-${name}: eingebettete XML weicht von der XRechnung ab`);
  }
  writeFileSync(`${base}-factur-x.xml`, embedded);
  written.push(`konsole-${name}`);
}

process.stdout.write(`${written.length} Fälle in ${out}: ${written.join(', ')}\n`);
