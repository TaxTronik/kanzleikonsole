// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001 (Seitenzahl), MAIL-INBOX-001 (Anhang, Nachricht)
//
// Die echten Parser im Leserprozess: gewöhnliche, beschädigte und bösartige Dateien.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import {
  fuegeBelegZusammen,
  leseDocxHtml,
  leseNachricht,
  lesePdfText,
  leseTabelle,
  pruefePdf,
  zaehlePdfSeiten,
} from '../index';
import { MAX_ZEILEN } from '../protokoll';
import { mitLesedienst } from '../testing';

mitLesedienst();

const UNLESBAR = { grund: 'unlesbar', urteil: true };
const ZU_UMFANGREICH = { grund: 'zu-umfangreich', urteil: true };

async function pdfMitSeiten(seiten: number, useObjectStreams = true): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < seiten; i += 1) pdf.addPage([200, 200]).drawText(`Seite ${i}`);
  return Buffer.from(await pdf.save({ useObjectStreams, addDefaultPage: false }));
}

async function verschluesselt(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.context.trailerInfo.Encrypt = pdf.context.register(
    pdf.context.obj({ Filter: PDFName.of('Standard'), V: 1, R: 2, Length: 40 }),
  );
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

const zeile = (zellen: string) => `<row>${zellen}</row>`;
const text = (wert: string) => `<c t="inlineStr"><is><t>${wert}</t></is></c>`;
function mappe(zeilen: string, weitere: Zippable = {}, prolog = ''): Uint8Array {
  return zipSync({
    'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="BWA"/></sheets></workbook>'),
    'xl/worksheets/sheet1.xml': strToU8(
      `${prolog}<worksheet><sheetData>${zeilen}</sheetData></worksheet>`,
    ),
    ...weitere,
  });
}

function docx(rumpf: string, prolog = ''): Uint8Array {
  return zipSync({
    '[Content_Types].xml': strToU8(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/document.xml': strToU8(
      `${prolog}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${rumpf}</w:body></w:document>`,
    ),
  });
}
const absatz = (inhalt: string) => `<w:p><w:r><w:t>${inhalt}</w:t></w:r></w:p>`;

describe('Tabelle', () => {
  it('liefert Zeilen mit Inhalt in der ersten Spalte samt Zeilennummer und Typ', async () => {
    const datei = mappe(
      zeile(text('Zeile') + text('Konto') + text('Jan/2026')) +
        zeile('<c r="B2"><v>8400</v></c>') +
        zeile(text('1020') + '<c t="b"><v>1</v></c><c s="1"><v>46023</v></c><c><v>12.5</v></c>'),
      {
        'xl/styles.xml': strToU8(
          '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
        ),
      },
    );
    expect(await leseTabelle(datei)).toEqual([
      { nr: 0, zellen: ['Zeile', 'Konto', 'Jan/2026', null] },
      { nr: 2, zellen: ['1020', true, new Date('2026-01-01T00:00:00.000Z'), 12.5] },
    ]);
  });

  it('nennt den Grund, wenn die Mappe nicht lesbar ist', async () => {
    await expect(leseTabelle(Buffer.from('kein zip'))).rejects.toMatchObject({
      ...UNLESBAR,
      message: 'XLSX-Container nicht lesbar: invalid zip data',
    });
    const styles = {
      'xl/styles.xml': strToU8('<styleSheet><cellXfs><xf numFmtId="14"/></cellXfs></styleSheet>'),
    };
    // Jenseits von Date, nach dem Jahr 9999 und vor dem Jahr 0
    for (const tage of ['1e12', '2958466', '-800000']) {
      const datei = mappe(zeile(text('1020') + `<c s="0"><v>${tage}</v></c>`), styles);
      await expect(leseTabelle(datei), tage).rejects.toMatchObject({
        ...UNLESBAR,
        message: 'Eine Zelle enthält kein gültiges Datum.',
      });
    }
  });

  it('weist Zip-Bombe und überlange Tabelle ab', async () => {
    const bombe = mappe(' '.repeat(65 * 1024 * 1024));
    expect(bombe.length).toBeLessThan(200_000);
    await expect(leseTabelle(bombe)).rejects.toThrow(/zu gross/);
    await expect(leseTabelle(mappe(zeile(text('1')).repeat(MAX_ZEILEN + 1)))).rejects.toMatchObject(
      {
        ...ZU_UMFANGREICH,
        message: 'Die Tabelle hat zu viele Zeilen oder Spalten.',
      },
    );
  });
});

describe('Text', () => {
  it('liest PDF und DOCX', async () => {
    const pdf = await PDFDocument.create();
    const schrift = await pdf.embedFont(StandardFonts.Helvetica);
    pdf.addPage().drawText('Mandat Beispiel GmbH', { x: 50, y: 700, font: schrift });
    expect(await lesePdfText(await pdf.save())).toContain('Mandat Beispiel GmbH');
    expect(await leseDocxHtml(docx(absatz('Sachverhalt') + absatz('Umlaut ä')))).toBe(
      '<p>Sachverhalt</p><p>Umlaut ä</p>',
    );
  });

  it('meldet beschädigte Dateien ohne Angaben des Parsers', async () => {
    const meldung =
      'Die Datei ist nicht lesbar (beschädigt, verschlüsselt oder in einem anderen Format).';
    for (const lies of [
      () => lesePdfText(Buffer.from('%PDF-1.7 kaputt')),
      () => leseDocxHtml(Buffer.from('PK')),
    ]) {
      await expect(lies()).rejects.toMatchObject({ ...UNLESBAR, message: meldung });
    }
  });

  it('beendet eine Zip-Bombe an der Speichergrenze und arbeitet danach weiter', async () => {
    const bombe = docx(absatz('x'.repeat(200 * 1024 * 1024)));
    expect(bombe.length).toBeLessThan(1024 * 1024);
    await expect(leseDocxHtml(bombe)).rejects.toMatchObject(ZU_UMFANGREICH);
    expect(await leseDocxHtml(docx(absatz('danach')))).toBe('<p>danach</p>');
  });
});

describe('XML mit externen und verschachtelten Entitäten', () => {
  it('ruft nichts ab, liest keine Datei und vervielfacht nichts', async () => {
    const abrufe = vi.fn();
    const horcher = createServer((req, res) => {
      abrufe(req.url);
      res.end('abgerufen');
    });
    await new Promise<void>((bereit) => horcher.listen(0, '127.0.0.1', bereit));
    const { port } = horcher.address() as AddressInfo;
    const prolog =
      `<!DOCTYPE d SYSTEM "http://127.0.0.1:${port}/dtd" [` +
      `<!ENTITY datei SYSTEM "file:///etc/passwd"><!ENTITY netz SYSTEM "http://127.0.0.1:${port}/e">` +
      `<!ENTITY a "${'lol'.repeat(1000)}"><!ENTITY b "${'&a;'.repeat(1000)}"><!ENTITY c "${'&b;'.repeat(1000)}">]>`;
    try {
      const inhalt = '&datei;&netz;&c;';
      const gelesen = await Promise.all([
        leseTabelle(mappe(zeile(text(inhalt)), {}, prolog)).then(JSON.stringify, String),
        leseDocxHtml(docx(absatz(inhalt), prolog)).catch(String),
      ]);
      for (const ergebnis of gelesen) {
        expect(ergebnis).not.toMatch(/root:|abgerufen|lollol/);
        expect(ergebnis.length).toBeLessThan(1_000);
      }
      expect(abrufe).not.toHaveBeenCalled();
    } finally {
      await new Promise((fertig) => horcher.close(fertig));
    }
  });
});

describe('PDF', () => {
  it('zählt wie pdf-lib im eigenen Prozess', async () => {
    const klassisch = await pdfMitSeiten(120, false);
    const dreiSeiten = await pdfMitSeiten(3);
    const korpus: Array<[string, Buffer]> = [
      ['ohne Seiten', await pdfMitSeiten(0)],
      ['drei Seiten', dreiSeiten],
      ['klassische Xref', klassisch],
      ['verschlüsselt', await verschluesselt()],
      ['abgeschnitten', dreiSeiten.subarray(0, Math.floor(dreiSeiten.length / 2))],
      ['nur Kopfzeile', Buffer.from('%PDF-1.7\n%%EOF\n')],
      ['kein PDF', Buffer.from('kein PDF')],
    ];
    const ergebnisse: Record<string, number | null> = {};
    for (const [name, datei] of korpus) {
      const direkt = await PDFDocument.load(datei, { updateMetadata: false })
        .then((pdf) => pdf.getPageCount())
        .catch(() => null);
      ergebnisse[name] = await zaehlePdfSeiten(datei).catch(({ grund }) =>
        grund === 'unlesbar' ? null : Number.NaN,
      );
      expect(ergebnisse[name], name).toBe(direkt);
    }
    expect(ergebnisse).toMatchObject({ 'drei Seiten': 3, 'ohne Seiten': 0, verschlüsselt: null });
  });

  it('lehnt in der Prüfung auch eine getarnte Verschlüsselung und leere PDF ab', async () => {
    await expect(pruefePdf(await pdfMitSeiten(1))).resolves.toBeUndefined();
    const offen = await verschluesselt();
    const getarnt = Buffer.from(
      offen.toString('latin1').replace('/Encrypt', '/En#63rypt'),
      'latin1',
    );
    for (const datei of [offen, getarnt, await pdfMitSeiten(0), Buffer.from('%PDF-1.7 kaputt')]) {
      await expect(pruefePdf(datei)).rejects.toMatchObject(UNLESBAR);
    }
  });

  it('hängt die Ergänzung an den Originalbeleg, bei gleichen Eingaben bytegleich', async () => {
    const ergaenzung = await pdfMitSeiten(1);
    const beleg = { ergaenzung, zeitpunkt: '2026-03-04T10:00:00.000Z' };
    const pdf = { ...beleg, original: await pdfMitSeiten(2), mime: 'application/pdf' } as const;
    const zusammen = await fuegeBelegZusammen(pdf);
    expect((await PDFDocument.load(zusammen)).getPageCount()).toBe(3);
    expect(await fuegeBelegZusammen(pdf)).toEqual(zusammen);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const bild = await fuegeBelegZusammen({ ...beleg, original: png, mime: 'image/png' });
    expect((await PDFDocument.load(bild)).getPageCount()).toBe(2);
    await expect(
      fuegeBelegZusammen({ ...pdf, original: await pdfMitSeiten(201) }),
    ).rejects.toMatchObject({
      ...ZU_UMFANGREICH,
      message: 'Originalbeleg umfasst mehr als 200 Seiten.',
    });
    await expect(
      fuegeBelegZusammen({ ...pdf, original: Buffer.from('%PDF kaputt') }),
    ).rejects.toMatchObject(UNLESBAR);
  });
});

describe('Nachricht', () => {
  const mail = (...zeilen: string[]) => Buffer.from(zeilen.join('\r\n'));
  const anhang = (name: string, inhalt: string) => [
    '--g',
    `Content-Type: application/octet-stream; name="${name}"`,
    `Content-Disposition: attachment; filename="${name}"`,
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(inhalt).toString('base64'),
  ];
  const kopf = [
    'From: Probe Muster <probe@example.test>',
    'To: kanzlei@example.test',
    'Subject: Belege',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary=g',
    '',
  ];

  it('trennt Felder, Text und Anhänge', async () => {
    const gelesen = await leseNachricht(
      mail(
        ...kopf,
        '--g',
        'Content-Type: text/plain',
        '',
        'Guten Tag',
        ...anhang('a.pdf', '%PDF'),
        ...anhang('b.txt', ''),
        '--g--',
      ),
    );
    expect(gelesen).toMatchObject({
      absender: '"Probe Muster" <probe@example.test>',
      empfaenger: 'kanzlei@example.test',
      vollstaendig: true,
      anhaenge: [
        { name: 'a.pdf', inhalt: Buffer.from('%PDF') },
        { name: 'b.txt', inhalt: Buffer.alloc(0) },
      ],
    });
    expect(gelesen.text.trim()).toBe('Guten Tag');
  });

  it('liefert Text aus reinem HTML und meldet zu viele Anhänge ohne deren Inhalt', async () => {
    const html = await leseNachricht(
      mail(...kopf.slice(0, 4), 'Content-Type: text/html', '', '<p>Nur <b>HTML</b></p>'),
    );
    expect(html).toMatchObject({ text: 'Nur HTML', vollstaendig: true, anhaenge: [] });
    const viele = Array.from({ length: 51 }, (_, i) => anhang(`${i}.txt`, 'x')).flat();
    expect((await leseNachricht(mail(...kopf, ...viele, '--g--'))).anhaenge).toBeNull();
  });
});
