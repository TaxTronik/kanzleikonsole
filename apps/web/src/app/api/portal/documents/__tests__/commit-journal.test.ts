// Fachkatalog: DOC-UPLOAD-JOURNAL-001
// Upload aus dem Portal: Freigabe vor der Ablage und erneut in der Transaktion, die das
// Dokument ungeprüft einträgt. Ein Journal führt das Portal nicht; den Abschluss belegt
// apps/worker/src/jobs/__tests__/upload-abschluss-db.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const m = vi.hoisted(() => ({
  portalAuth: vi.fn(),
  withTenantContext: vi.fn(),
  readPortalFeaturesTx: vi.fn(),
  documentCreate: vi.fn(),
  versionCreate: vi.fn(),
  evidenceRecord: vi.fn(),
  kickJob: vi.fn(),
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('@taxtronik/config', () => ({ portalBaseUrl: 'http://localhost:3000' }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: m.portalAuth }));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => '127.0.0.1',
  checkPortalWriteLimit: async () => ({ ok: true }),
}));
vi.mock('@taxtronik/storage', async () => {
  const { storageJournal } = await import('@/server/documents/__tests__/storage-journal-fake');
  return {
    prepareBytesCommitWithTier: storageJournal.prepare,
    legeInEingang: storageJournal.legeInEingang,
  };
});
vi.mock('@taxtronik/db/tenant-context', () => ({ withTenantContext: m.withTenantContext }));
vi.mock('@/server/db/prisma-bytes', () => ({ prismaBytes: (value: Uint8Array) => value }));
vi.mock('@/server/documents/upload-helpers', () => ({
  parseMultipartUpload: async (req: NextRequest) => {
    const form = await req.formData();
    return { ok: true, form, file: form.get('file') };
  },
  storageCommitErrorResponse: (error: unknown) =>
    NextResponse.json({ error: (error as Error).message }, { status: 422 }),
}));
vi.mock('@/server/settings/portal-features', () => ({
  readPortalFeaturesTx: m.readPortalFeaturesTx,
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: m.evidenceRecord } }));
vi.mock('@/server/mail/kick', () => ({ kickJob: m.kickJob }));
vi.mock('@/server/logger', () => ({ log: m.log }));

import { POST } from '../commit/route';
import { storageJournal } from '@/server/documents/__tests__/storage-journal-fake';

const contexts: unknown[] = [];
const tx = { document: { create: m.documentCreate }, documentVersion: { create: m.versionCreate } };

function request(content = 'Beleg vom Mandanten', shownClientId: string | null = 'client-1') {
  const form = new FormData();
  if (shownClientId !== null) form.set('shownClientId', shownClientId);
  form.set('file', new Blob([content], { type: 'application/pdf' }), 'beleg.pdf');
  form.set('title', 'Beleg');
  form.set('mimeType', 'application/pdf');
  return new NextRequest('http://localhost:3000/api/portal/documents/commit', {
    method: 'POST',
    headers: { origin: 'http://localhost:3000' },
    body: form,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  storageJournal.reset();
  contexts.length = 0;
  m.portalAuth.mockResolvedValue({
    user: { tenantId: 'tenant-1', contactId: 'contact-1', clientId: 'client-1' },
  });
  m.readPortalFeaturesTx.mockResolvedValue({ documentUpload: true });
  m.withTenantContext.mockImplementation(async (ctx: unknown, fn: (value: unknown) => unknown) => {
    contexts.push(ctx);
    return fn(tx);
  });
  m.documentCreate.mockResolvedValue({ id: 'doc-1' });
  m.versionCreate.mockResolvedValue({ id: 'version-1' });
});

describe('POST /api/portal/documents/commit', () => {
  it('lehnt ein deaktiviertes Portal-Feature vor der Ablage ab', async () => {
    m.readPortalFeaturesTx.mockResolvedValue({ documentUpload: false });

    const response = await POST(request());

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: 'feature_disabled' });
    expect(storageJournal.events).toEqual([]);
  });

  // Profilwechsel in einem zweiten Tab: Die Seite zeigt noch den früheren Mandanten.
  it.each(['client-2', null])(
    'lehnt den Upload einer Seite mit anderem Mandanten ab (%s)',
    async (shownClientId) => {
      const response = await POST(request('Beleg', shownClientId));

      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toMatchObject({
        message: expect.stringContaining('Das Mandantenprofil wurde inzwischen gewechselt.'),
      });
      expect(storageJournal.events).toEqual([]);
      expect(m.documentCreate).not.toHaveBeenCalled();
    },
  );

  it('legt die Datei in den Eingang und trägt das Dokument ungeprüft ein', async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, documentId: 'doc-1' });
    expect(contexts).toEqual([
      { tenantId: 'tenant-1', actorId: 'contact-1', actorType: 'CLIENT_CONTACT' },
      { tenantId: 'tenant-1', actorId: 'contact-1', actorType: 'CLIENT_CONTACT' },
    ]);
    // Nachprüfung der Freigabe in der Transaktion, die das Dokument anlegt.
    expect(m.readPortalFeaturesTx).toHaveBeenCalledTimes(2);
    const { key } = storageJournal.eingang[0]!;
    expect(storageJournal.events).toEqual(['prepare', `eingang:${key}`]);
    const { data } = m.versionCreate.mock.calls[0]![0] as { data: Record<string, unknown> };
    expect(data).toMatchObject({ documentId: 'doc-1', versionNo: 1, storageKey: key });
    // Ergebnis, Fassung im Speicher und Sperre trägt erst der Worker ein.
    for (const spalte of ['scanStatus', 'scanCompletedAt', 'storageVersionId', 'immutable']) {
      expect(data).not.toHaveProperty(spalte);
    }
    expect(m.kickJob.mock.calls).toEqual([['uploadAbschluss']]);
  });

  it('fragt ClamAV nicht: Auch eine befallene Datei geht ungeprüft an den Worker', async () => {
    expect((await POST(request('EICAR-Probe'))).status).toBe(200);
    expect(storageJournal.eingang).toHaveLength(1);
    expect(m.kickJob.mock.calls).toEqual([['uploadAbschluss']]);
  });

  it('trägt nichts ein, wenn die Freigabe während des Uploads entzogen wird', async () => {
    m.readPortalFeaturesTx
      .mockResolvedValueOnce({ documentUpload: true })
      .mockResolvedValueOnce({ documentUpload: false });

    const response = await POST(request());

    expect(response.status).toBe(403);
    expect(m.documentCreate).not.toHaveBeenCalled();
    expect(m.kickJob).not.toHaveBeenCalled();
  });

  it('meldet einen gescheiterten DB-Commit ohne Rohtext', async () => {
    m.documentCreate.mockRejectedValue(new Error('connection reset by 10.0.0.5'));

    const response = await POST(request());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'database_commit_failed' });
    expect(m.kickJob).not.toHaveBeenCalled();
  });
});
