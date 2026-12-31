// Fachkatalog: BWA-IMPORT-MAPPING-001, MAIL-INBOX-001, GWG-IDENTIFICATION-EVIDENCE-001
//
// Fremde Dateien liest nur der Lesedienst (docs/adr/0024): Web und Worker haben die
// Zugänge zu Datenbank und Speicher und laden deshalb keinen Parser für Uploads oder
// Mails. Eine neue Fundstelle gehört in packages/lesedienst oder mit Grund hierher.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { walkProductSources } from './use-server-sources';

const PARSER =
  /['"](?:unpdf|mammoth|mailparser)['"]|\b(?:PDFDocument\.load|unzipSync|readXlsx|simpleParser|new XMLParser)\(/;

const EIGENE_ODER_IM_BROWSER = {
  'apps/web/src/components/office-viewer.tsx': 'Vorschau im Browser',
  'apps/web/src/server/client-assistance/report.ts': 'eigene, gerade erzeugte DOCX',
  'apps/web/src/server/invoicing/zugferd.ts': 'eigene, gerade erzeugte PDF',
  'packages/tax/src/screening/source.ts': 'Sanktionslisten fester Quellen',
  'packages/taxone-core/src/pdf/embedded.ts': 'vendorter Kern, Web und Worker rufen es nicht auf',
  'packages/taxone-core/src/pdf/foreign.ts': 'vendorter Kern, Web und Worker rufen es nicht auf',
};

it('nur der Lesedienst wertet fremde Dateien aus', () => {
  const root = resolve(process.cwd(), '../..');
  const pakete = readdirSync(join(root, 'packages')).map((name) => join('packages', name));
  const fundstellen = ['apps/web', 'apps/worker', ...pakete]
    .flatMap((ordner) => walkProductSources(join(root, ordner, 'src')))
    .filter((datei) => PARSER.test(readFileSync(datei, 'utf8')))
    .map((datei) => relative(root, datei).replaceAll('\\', '/'))
    .filter((datei) => !datei.startsWith('packages/lesedienst/src/'));
  expect(fundstellen.sort()).toEqual(Object.keys(EIGENE_ODER_IM_BROWSER).sort());
});

it('der vendorte Kern liest in Web und Worker keine fremde PDF', () => {
  const root = resolve(process.cwd(), '../..');
  const aufrufer = ['apps/web', 'apps/worker']
    .flatMap((ordner) => walkProductSources(join(root, ordner, 'src')))
    .filter((datei) =>
      /\b(?:readEmbeddedXml|isolateForeignPdf|serveForeignPdfJob)\b/.test(
        readFileSync(datei, 'utf8'),
      ),
    );
  expect(aufrufer).toEqual([]);
});
