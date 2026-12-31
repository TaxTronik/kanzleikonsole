// Fachkatalog: POA-SIGNING-SNAPSHOT-001, DOC-VERSION-IMMUTABILITY-001
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { GetObjectCommand } from '@aws-sdk/client-s3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const TOKEN = 'snapshot-token';
const DOCUMENT_BYTES = Buffer.from('%PDF-1.7 Vollmacht Finanzamt');
const DOCUMENT_SHA256 = createHash('sha256').update(DOCUMENT_BYTES).digest();

const m = vi.hoisted(() => ({
  checkIpOrGlobalLimit: vi.fn(),
  getClientIp: vi.fn(),
  document: vi.fn(),
  send: vi.fn(),
}));

vi.mock('@/server/rate-limit', () => ({
  checkIpOrGlobalLimit: m.checkIpOrGlobalLimit,
  getClientIp: m.getClientIp,
}));
// Welche Fassung zum Token gehört, prüft signing-link-db.test.ts gegen PostgreSQL.
vi.mock('@/server/poa/signing-link', () => ({ signingLinkDocument: m.document }));
// R-05: S3 ist am Storage-Client gemockt; der geprüfte Leseweg läuft echt.
vi.mock('@taxtronik/storage/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage/client')>()),
  s3: { send: m.send },
}));

import { GET } from '../route';

beforeEach(() => {
  vi.clearAllMocks();
  m.checkIpOrGlobalLimit.mockResolvedValue({ ok: true });
  m.getClientIp.mockReturnValue('198.51.100.7');
  m.document.mockResolvedValue({
    poaId: 'poa-1',
    title: 'Vollmacht.pdf',
    classification: 'GOBD_CONTRACT',
    documentMimeType: 'application/pdf',
    versionMimeType: null,
    storageBucket: 'docs-gobd',
    storageKey: 'tenant-1/poa/version-1.pdf',
    storageVersionId: 'bound-s3-version',
    sha256: DOCUMENT_SHA256,
    sizeBytes: BigInt(DOCUMENT_BYTES.length),
  });
  m.send.mockImplementation(async () => ({
    Body: Readable.from([Buffer.from(DOCUMENT_BYTES)]),
    ContentLength: DOCUMENT_BYTES.length,
  }));
});

const call = () => GET(new NextRequest(`http://localhost:3000/poa/sign/document?token=${TOKEN}`));

describe('GET /poa/sign/document — Versand-Snapshot', () => {
  it('liefert ausschließlich die beim Versand gebundene Version', async () => {
    const response = await GET(
      new NextRequest(`http://localhost:3000/poa/sign/document?token=${TOKEN}`),
    );

    expect(response.status).toBe(200);
    expect(m.document).toHaveBeenCalledExactlyOnceWith(TOKEN);
    expect((m.send.mock.calls[0]![0] as GetObjectCommand).input).toEqual({
      Bucket: 'docs-gobd',
      Key: 'tenant-1/poa/version-1.pdf',
      VersionId: 'bound-s3-version',
    });
    expect(response.headers.get('content-length')).toBe(String(DOCUMENT_BYTES.length));
    expect(Buffer.from(await response.arrayBuffer())).toEqual(DOCUMENT_BYTES);
  });

  // R-05: Der Unterzeichner erhält nur Bytes, die Größe und SHA-256 der im
  // Signatur-Snapshot gebundenen Version entsprechen.
  it('bricht die Auslieferung bei abweichenden Bytes gleicher Länge ab', async () => {
    const tampered = Buffer.from(DOCUMENT_BYTES);
    tampered[tampered.length - 1] = 0x21;
    m.send.mockImplementation(async () => ({
      Body: Readable.from([tampered]),
      ContentLength: tampered.length,
    }));

    const response = await call();

    await expect(response.arrayBuffer()).rejects.toMatchObject({
      name: 'StoredObjectError',
      reason: 'HASH_MISMATCH',
    });
  });

  it('liefert bei abweichender angekündigter Länge kein Byte aus', async () => {
    m.send.mockImplementation(async () => ({
      Body: Readable.from([Buffer.from(DOCUMENT_BYTES)]),
      ContentLength: DOCUMENT_BYTES.length + 1,
    }));

    const response = await call();
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      error: 'storage_integrity',
      message:
        'Die gespeicherte Datei weicht von der hinterlegten Fassung ab und wird nicht ausgeliefert.',
    });
  });

  it('meldet einen gestörten Speicher mit 503 statt eines ungefangenen Fehlers', async () => {
    m.send.mockRejectedValue(new Error('connect ECONNREFUSED'));

    const response = await call();

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual({
      error: 'storage_unavailable',
      message: 'Die Datei ist derzeit nicht abrufbar. Bitte versuchen Sie es später erneut.',
    });
  });

  it('antwortet ohne freigegebene Fassung zum Token mit 404, ohne den Speicher zu fragen', async () => {
    m.document.mockResolvedValue(null);
    expect((await call()).status).toBe(404);
    expect(m.send).not.toHaveBeenCalled();
  });
});
