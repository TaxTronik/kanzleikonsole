// Dateiname eines Dokuments: Was der Upload am Titel kürzt, muss der Download aus
// dem gespeicherten Typ wieder ergänzen.
import { describe, expect, it } from 'vitest';
import {
  filenameWithExtension,
  titleForNewVersion,
  titleFromFileName,
  titleKeepingFileType,
} from '../document-file-name';

const OOXML = 'application/vnd.openxmlformats-officedocument';
const DOCX = `${OOXML}.wordprocessingml.document`;
const XLSX = `${OOXML}.spreadsheetml.sheet`;

describe('filenameWithExtension', () => {
  it.each([
    [DOCX, 'Brief.docx'],
    [XLSX, 'Brief.xlsx'],
    [`${OOXML}.presentationml.presentation`, 'Brief.pptx'],
    ['application/msword', 'Brief.doc'],
    ['application/vnd.ms-excel', 'Brief.xls'],
    ['text/csv', 'Brief.csv'],
    ['TEXT/CSV; charset=utf-8', 'Brief.csv'],
    ['application/zip', 'Brief.zip'],
    ['application/x-zip-compressed', 'Brief.zip'],
    ['image/tiff', 'Brief.tiff'],
    ['image/jpeg', 'Brief.jpg'],
    ['application/xml', 'Brief.xml'],
    ['text/xml', 'Brief.xml'],
    ['application/pdf', 'Brief.pdf'],
    ['application/octet-stream', 'Brief'],
    ['', 'Brief'],
    [null, 'Brief'],
  ])('%s -> %s', (mime, expected) => {
    expect(filenameWithExtension('Brief', mime)).toBe(expected);
  });

  it.each([
    ['Scan.tif', 'image/tiff'],
    ['Foto.JPEG', 'image/jpeg'],
    ['Journal.csv', 'application/vnd.ms-excel'],
    ['Entwurf.odt', 'application/zip'],
    ['Makro.xlsm', XLSX],
    ['Export.csv', 'text/plain'],
  ])('lässt die passende Endung von %s stehen', (name, mime) => {
    expect(filenameWithExtension(name, mime)).toBe(name);
  });

  it('verwechselt Punkte im Titel nicht mit einer Endung', () => {
    expect(filenameWithExtension('Vertrag v1.2', 'application/pdf')).toBe('Vertrag v1.2.pdf');
    expect(filenameWithExtension('Entwurf.docx', 'application/pdf')).toBe('Entwurf.docx.pdf');
  });
});

describe('Titel beim Upload', () => {
  it.each([
    ['Summenliste Q3.xlsx', XLSX, 'Summenliste Q3'],
    ['Brief.docx', DOCX, 'Brief'],
    ['Foto.jpeg', 'image/jpeg', 'Foto'],
    ['Scan.tif', 'image/tiff', 'Scan'],
    ['Vertrag v1.2.pdf', 'application/pdf', 'Vertrag v1.2'],
    // Aus dem Typ nicht wiederherstellbar: Die Endung bleibt.
    ['Mail.msg', '', 'Mail.msg'],
    ['Mail.msg', 'application/octet-stream', 'Mail.msg'],
    ['Journal.csv', 'application/vnd.ms-excel', 'Journal.csv'],
    ['Makro.xlsm', XLSX, 'Makro.xlsm'],
    ['LIESMICH', 'text/plain', 'LIESMICH'],
  ])('%s (%s) -> %s', (name, type, expected) => {
    expect(titleFromFileName({ name, type })).toBe(expected);
  });

  it('hängt die Endung an einen eigenen Titel nur an, wenn der Download sie nicht kennt', () => {
    const mail = { name: 'Mail.msg', type: '' };
    expect(titleKeepingFileType('Anfrage Januar', mail)).toBe('Anfrage Januar.msg');
    expect(titleKeepingFileType('Anfrage.msg', mail)).toBe('Anfrage.msg');
    expect(titleKeepingFileType('Bescheid', { name: 'a.pdf', type: 'application/pdf' })).toBe(
      'Bescheid',
    );
    expect(titleKeepingFileType('Hinweise', { name: 'LIESMICH', type: '' })).toBe('Hinweise');
  });

  it('kürzt einen sehr langen Titel vor der Endung', () => {
    const title = titleKeepingFileType('x'.repeat(500), { name: 'Mail.msg', type: '' });
    expect(title).toHaveLength(500);
    expect(title.endsWith('x.msg')).toBe(true);
  });
});

describe('Titel nach einer neuen Fassung', () => {
  it.each([
    // Der Download ergänzt die Endung selbst: Der Titel bleibt.
    ['Vertrag', 'Vertrag.pdf', 'application/pdf', 'Vertrag'],
    ['Foto', 'Foto.jpeg', 'image/jpeg', 'Foto'],
    ['Scan.tif', 'Scan 2.tiff', 'image/tiff', 'Scan.tif'],
    ['Entwurf.odt', 'Entwurf 2.odt', 'application/zip', 'Entwurf.odt'],
    // Aus dem Typ nicht ableitbar: Die Endung der neuen Datei kommt an den Titel.
    ['Vertrag v1.2', 'Mail.msg', 'application/octet-stream', 'Vertrag v1.2.msg'],
    ['Vertrag', 'Vertrag.docm', DOCX, 'Vertrag.docm'],
    ['Export.csv', 'Export.txt', 'text/plain', 'Export'],
    ['Export', 'Export.csv', 'text/plain', 'Export.csv'],
    // Ohne Endung oder im Widerspruch zum erkannten Inhalt zählt der Dateiname nicht.
    ['Vertrag', 'Vertrag', 'application/octet-stream', 'Vertrag'],
    ['Vertrag', 'Vertrag.docx', 'application/pdf', 'Vertrag'],
  ])('%s + %s (%s) -> %s', (title, name, type, expected) => {
    expect(titleForNewVersion(title, { name, type })).toBe(expected);
  });
});
