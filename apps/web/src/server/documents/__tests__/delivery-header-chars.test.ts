import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// Regression (Code-Sweep 2026-12-01, „DEL-Zeichen im Dokumenttitel"): Download-
// und Vorschau-Antwort eines Dokuments mit U+007F im Titel müssen einen
// Content-Disposition-Wert tragen, den Node als Header annimmt. Anders als
// delivery.test.ts läuft hier der echte Sanitizer aus @taxtronik/storage.
import { NextRequest } from 'next/server';
import { fetchObjectHead, streamVerifiedObject } from '@taxtronik/storage';

vi.mock('@taxtronik/db', () => ({ withTenantContext: vi.fn() }));
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({ getClientIp: vi.fn(() => '127.0.0.1') }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn() } }));
vi.mock('@taxtronik/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage')>()),
  streamVerifiedObject: vi.fn(),
  fetchObjectHead: vi.fn(),
}));

import {
  documentDownloadResponse,
  documentPreviewResponse,
  type DocumentDeliverySource,
} from '../delivery';

/** Zeichen, die Node in Header-Werten ablehnt (checkInvalidHeaderChar). */
const INVALID_HEADER_CHAR = /[^\t\x20-\x7e\x80-\xff]/;

function emptyObject() {
  return {
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    }),
    contentLength: 9,
    contentType: 'application/pdf',
  };
}

/** Schreibt die Antwort-Header so, wie der Node-Server sie setzt. */
function writeHeadersLikeNode(headers: Headers): void {
  const response = new ServerResponse(new IncomingMessage(new Socket()));
  headers.forEach((value, name) => response.setHeader(name, value));
}

function documentWithTitle(title: string): DocumentDeliverySource {
  return {
    title,
    mimeType: 'application/pdf',
    classification: 'GOBD_CONTRACT',
    clientId: 'client-1',
    bucket: 'documents',
    key: 'tenant/document-1',
    storageVersionId: 'bound-s3-version',
    sha256: new Uint8Array(32).fill(7),
    sizeBytes: 9n,
    isPoaDocument: false,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(streamVerifiedObject).mockImplementation(async () => emptyObject());
  vi.mocked(fetchObjectHead).mockResolvedValue(Buffer.from('%PDF-1.7 test'));
});

describe('Dokumenttitel mit DEL (0x7F) bleibt auslieferbar', () => {
  const document = documentWithTitle('Bescheid\x7F 2025');

  it('Download: Node nimmt den Content-Disposition-Header an', async () => {
    const response = await documentDownloadResponse(document, {
      mimeSource: 'validated-document',
    });
    const disposition = response.headers.get('content-disposition');
    expect(disposition).toBe('attachment; filename="Bescheid 2025.pdf"');
    expect(disposition).not.toMatch(INVALID_HEADER_CHAR);
    expect(() => writeHeadersLikeNode(response.headers)).not.toThrow();
  });

  it('Vorschau: Node nimmt den Content-Disposition-Header an', async () => {
    const response = await documentPreviewResponse(
      new NextRequest('http://localhost/doc?stream=1'),
      document,
    );
    expect(response.status).toBe(200);
    const disposition = response.headers.get('content-disposition');
    expect(disposition).toBe('inline; filename="Bescheid 2025.pdf"');
    expect(disposition).not.toMatch(INVALID_HEADER_CHAR);
    expect(() => writeHeadersLikeNode(response.headers)).not.toThrow();
  });
});
