// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentPreviewModal } from '../document-preview';
import { DocumentActions } from '../document-actions';
import { canPreviewInline } from '../document-preview-kind';
import { previewContentType } from '@/server/storage/preview-mime';

vi.mock('../office-viewer', () => ({ OfficeViewer: () => <p>Tabellenansicht</p> }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Antwort wie documentPreviewResponse: Transporttyp nach der Whitelist, dazu der gespeicherte Typ. */
function open(title: string, documentMimeType: string, bytes: Uint8Array = new Uint8Array()) {
  vi.stubGlobal('fetch', async (url: string) =>
    url.endsWith('/preview-url')
      ? Response.json({
          url: '/inhalt',
          mimeType: previewContentType(documentMimeType, title),
          documentMimeType,
        })
      : new Response(bytes as Uint8Array<ArrayBuffer>),
  );
  return render(<DocumentPreviewModal documentId="d1" documentTitle={title} onClose={vi.fn()} />);
}

describe('Vorschau einer Textdatei', () => {
  it.each([
    ['UTF-8', new TextEncoder().encode('Müller\n  <b>12,50</b>')],
    ['Windows-1252', Uint8Array.from('Müller\n  <b>12,50</b>', (c) => c.charCodeAt(0))],
  ])('zeigt den Inhalt in %s als reinen Text mit Umbrüchen', async (_name, bytes) => {
    const { baseElement } = open('notiz.txt', 'text/plain', bytes);

    const text = await screen.findByText(/Müller/);
    expect(text.tagName).toBe('PRE');
    expect(text.textContent).toBe('Müller\n  <b>12,50</b>');
    // Der Inhalt bleibt Text; nichts daraus wird zu Markup.
    expect(baseElement.querySelector('pre b')).toBeNull();
    expect(screen.queryByText(/Keine Inline-Vorschau|Vorschau gekürzt/)).toBeNull();
  });

  // Ein Upload darf 25 MiB groß sein; so viel Text in einem Stück blockiert den Browser.
  it.each([
    ['protokoll.log', 'text/plain'],
    ['protokoll.md', 'text/markdown'],
  ])('zeigt von %s nur den Anfang und nennt die Kürzung', async (title, mimeType) => {
    open(title, mimeType, new TextEncoder().encode(`Anfang\n${'x'.repeat(600_000)}ENDE`));

    const text = await screen.findByText(/Anfang/);
    expect(text.textContent!.length).toBeLessThanOrEqual(500_000);
    expect(screen.queryByText(/ENDE/)).toBeNull();
    expect(screen.getByText(/Vorschau gekürzt/)).toBeTruthy();
  });

  it('meldet eine nicht lesbare Datei', async () => {
    vi.stubGlobal('fetch', async (url: string) =>
      url.endsWith('/preview-url')
        ? Response.json({ url: '/inhalt', mimeType: 'text/plain' })
        : new Response(null, { status: 502 }),
    );
    render(<DocumentPreviewModal documentId="d1" documentTitle="notiz.txt" onClose={vi.fn()} />);
    expect(await screen.findByText(/Vorschau konnte nicht geladen werden/)).toBeTruthy();
  });
});

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// Ein Auge, das nur „Keine Inline-Vorschau“ öffnet, ist schlechter als keins:
// Auge und Dialog müssen für jeden Typ dieselbe Antwort geben.
describe('Auge und Dialog', () => {
  it.each([
    ['bescheid.pdf', 'application/pdf', true],
    ['bescheid.pdf', 'application/octet-stream', true],
    ['scan.png', 'image/png', true],
    ['scan.jpg', 'image/jpeg', true],
    ['scan.webp', 'image/webp', true],
    ['scan.gif', 'image/gif', true],
    ['fax.tif', 'image/tiff', false],
    ['foto.heic', 'image/heic', false],
    ['zeichnung.svg', 'image/svg+xml', false],
    ['notiz.txt', 'text/plain', true],
    ['recherche.md', 'text/markdown', true],
    ['recherche.md', 'application/octet-stream', true],
    ['auswertung.xlsx', XLSX, true],
    ['Auswertung', XLSX, true],
    ['brief.docx', DOCX, false],
    ['rechnung.xml', 'application/xml', false],
    ['seite.html', 'text/html', false],
    ['archiv.zip', 'application/zip', false],
    // Neue Fassung eines anderen Typs: Der Titel trägt noch die Endung der ersten.
    ['recherche.md', 'application/pdf', true],
    ['recherche.md', DOCX, false],
    ['auswertung.xlsx', DOCX, false],
    ['auswertung.xlsx', 'text/csv', false],
    ['auswertung.xlsx', 'application/zip', true],
  ])('%s (%s): darstellbar %s', async (title, mimeType, shown) => {
    expect(canPreviewInline(mimeType, title)).toBe(shown);

    open(title, mimeType, new TextEncoder().encode('Inhalt'));
    const fallback = screen.queryByText(/Keine Inline-Vorschau/);
    if (shown) {
      await vi.waitFor(() =>
        expect(
          document.querySelector('[role="dialog"] :is(img, iframe, pre)') ??
            screen.queryByText(/Tabellenansicht|Inhalt/),
        ).not.toBeNull(),
      );
      expect(fallback).toBeNull();
    } else {
      expect(await screen.findByText(/Keine Inline-Vorschau/)).toBeTruthy();
    }
    cleanup();

    render(<DocumentActions documentId="d1" documentTitle={title} mimeType={mimeType} />);
    expect(screen.queryByTitle('Vorschau') !== null).toBe(shown);
    expect(screen.getByTitle('Herunterladen')).toBeTruthy();
  });

  it('zeigt eine PDF-Fassung hinter einem Markdown-Titel als PDF, nicht als Text', async () => {
    open('recherche.md', 'application/pdf', new TextEncoder().encode('%PDF-1.7'));
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"] iframe')).not.toBeNull());
    expect(screen.queryByText(/%PDF/)).toBeNull();
  });
});
