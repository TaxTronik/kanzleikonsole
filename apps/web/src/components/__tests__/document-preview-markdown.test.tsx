// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DocumentPreviewModal } from '../document-preview';

afterEach(() => vi.unstubAllGlobals());

// Gleiche Ursache wie beim BWA-Import (Vollprüfung 2026-12-21, M18): Die Vorschau
// las jede Markdown-Datei als UTF-8.
it.each([
  ['UTF-8', new TextEncoder().encode('Vergütung für Geschäftsführer')],
  [
    'Windows-1252',
    Uint8Array.from('Vergütung für Geschäftsführer', (zeichen) => zeichen.charCodeAt(0)),
  ],
])('zeigt eine Markdown-Datei in %s mit Umlauten', async (_name, bytes) => {
  vi.stubGlobal('fetch', async (url: string) =>
    url.endsWith('/preview-url')
      ? Response.json({ url: 'https://speicher.example/notiz', mimeType: 'text/markdown' })
      : new Response(bytes as Uint8Array<ArrayBuffer>),
  );
  render(<DocumentPreviewModal documentId="dokument" documentTitle="Notiz.md" onClose={vi.fn()} />);
  expect(await screen.findByText('Vergütung für Geschäftsführer')).toBeTruthy();
});
