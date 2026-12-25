import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  streamVerifiedObject: vi.fn(),
  withTenant: vi.fn(),
  audit: vi.fn(),
}));

vi.mock('next/server', () => ({
  NextResponse: class NextResponse {
    static json(body: unknown, init?: { status?: number }) {
      return { body, status: init?.status ?? 200 };
    }

    constructor(
      readonly body: unknown,
      readonly init: unknown,
    ) {}
  },
}));
vi.mock('@taxtronik/db', () => ({ withTenantContext: h.withTenant }));
vi.mock('@taxtronik/storage', () => ({
  sanitizeFilenameForHeader: (name: string) => name,
  streamVerifiedObject: h.streamVerifiedObject,
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.audit } }));
vi.mock('@/server/rate-limit', () => ({ getClientIp: () => '192.0.2.10' }));
vi.mock('../access', () => ({
  assertActivePortalInboxIdentityTx: vi.fn(),
  assertStaffInboxClientTx: vi.fn(),
}));

import {
  buildInboxAttachmentDownloadResponse,
  portalInboxAttachmentDownloadResponse,
  staffInboxAttachmentDownloadResponse,
  type InboxAttachmentObject,
} from '../attachment-delivery';

// Fachkatalog: PORTAL-INBOX-SUBMISSION-001, AUDIT-HASH-CHAIN-001, DOC-VERSION-IMMUTABILITY-001.

const source: InboxAttachmentObject = {
  bucket: 'staging',
  key: 'tenants/tenant-1/inbox/object-1',
  sha256: new Uint8Array(32).fill(1),
  sizeBytes: 1n,
  mimeType: 'application/pdf',
  downloadName: 'nicht-im-audit.pdf',
  audit: {
    context: { tenantId: 'tenant-1', actorId: 'contact-1', actorType: 'CLIENT_CONTACT' },
    actorType: 'CLIENT_CONTACT',
    actorId: 'contact-1',
    attachmentId: 'attachment-1',
    acceptedDocument: false,
  },
};

const request = {
  headers: new Headers({ 'user-agent': 'Inbox-Test' }),
} as never;

describe('Portal-Inbox Download-Audit', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    h.withTenant.mockImplementation(async (_context, callback) => callback({}));
  });

  it.each(['portal', 'staff'])(
    'DOC-VERSION-IMMUTABILITY-001: akzeptierte Anlagen verwenden aktuelle Scanfreigabe und S3-Version (%s)',
    async (actor) => {
      const version = {
        storageBucket: 'gobd',
        storageKey: 'bound-key',
        storageVersionId: 'bound-version',
        sha256: new Uint8Array(32).fill(9),
        sizeBytes: 1n,
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
      };
      const attachment = {
        id: 'attachment-1',
        clientId: 'client-1',
        decision: 'ACCEPTED',
        acceptedDocument: {
          title: 'approved.pdf',
          mimeType: 'application/pdf',
          deletedAt: null,
          sharedWithClientAt: new Date(),
          versions: [version],
        },
      };
      const tx = { portalInboxAttachment: { findFirst: vi.fn(async () => attachment) } };
      h.withTenant.mockImplementation(async (_context, callback) => callback(tx));
      h.streamVerifiedObject.mockResolvedValue({ body: new Uint8Array([1]), contentLength: 1 });
      const session = {
        user: {
          tenantId: 'tenant-1',
          clientId: 'client-1',
          contactId: 'contact-1',
          staffId: 'staff-1',
        },
      } as never;
      const download =
        actor === 'portal'
          ? portalInboxAttachmentDownloadResponse
          : staffInboxAttachmentDownloadResponse;
      await download(request, session, 'attachment-1');
      // R-05: geprüft gegen Größe und SHA-256 der übernommenen Fassung.
      expect(h.streamVerifiedObject).toHaveBeenCalledWith(
        { bucket: 'gobd', key: 'bound-key', versionId: 'bound-version' },
        { sizeBytes: 1n, sha256: version.sha256 },
      );
      h.streamVerifiedObject.mockClear();
      h.audit.mockClear();
      version.scanStatus = 'INFECTED';
      const blocked = await download(request, session, 'attachment-1');
      expect(blocked.status).toBe(404);
      expect(h.streamVerifiedObject).not.toHaveBeenCalled();
      expect(h.audit).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['portal', portalInboxAttachmentDownloadResponse],
    ['staff', staffInboxAttachmentDownloadResponse],
  ])('nennt übernommene Anlagen mit der Endung ihrer Fassung (%s)', async (_actor, download) => {
    // Bei der Übernahme vergibt die Kanzlei einen Titel ohne Endung.
    const accepted = (mimeType: string, versionMimeType: string | null) => ({
      id: 'attachment-1',
      clientId: 'client-1',
      decision: 'ACCEPTED',
      originalName: 'scan0001.docx',
      acceptedDocument: {
        title: 'Lohnunterlagen Januar',
        mimeType,
        deletedAt: null,
        sharedWithClientAt: new Date(),
        versions: [
          {
            storageBucket: 'gobd',
            storageKey: 'key',
            storageVersionId: 'v',
            mimeType: versionMimeType,
            sha256: new Uint8Array(32),
            sizeBytes: 1n,
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
          },
        ],
      },
    });
    const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const session = {
      user: { tenantId: 't', clientId: 'client-1', contactId: 'c', staffId: 's' },
    } as never;
    for (const [mimeType, versionMimeType, fileName] of [
      [docx, null, 'Lohnunterlagen Januar.docx'],
      ['text/csv', null, 'Lohnunterlagen Januar.csv'],
      [docx, 'application/pdf', 'Lohnunterlagen Januar.pdf'],
    ] as const) {
      h.withTenant.mockImplementation(async (_context, callback) =>
        callback({
          portalInboxAttachment: { findFirst: async () => accepted(mimeType, versionMimeType) },
        }),
      );
      h.streamVerifiedObject.mockResolvedValue({ body: new Uint8Array([1]), contentLength: 1 });
      const response = (await download(request, session, 'attachment-1')) as unknown as {
        init: { headers: Record<string, string> };
      };
      expect(response.init.headers).toMatchObject({
        'content-type': versionMimeType ?? mimeType,
        'content-disposition': `attachment; filename="${fileName}"`,
      });
    }
  });

  // N123: Portal und Kanzlei wählen die Fassung über dieselbe Funktion; nur die
  // Freigabe an die Mandantschaft gilt allein im Portal.
  const PORTAL_AND_STAFF = [
    ['portal', portalInboxAttachmentDownloadResponse],
    ['staff', staffInboxAttachmentDownloadResponse],
  ] as const;
  const stored = {
    id: 'attachment-1',
    clientId: 'client-1',
    decision: 'ACCEPTED',
    originalName: 'eingereicht.pdf',
    mimeType: 'application/pdf',
    storageBucket: 'staging',
    storageKey: 'eingereicht',
    storageVersionId: 'v0',
    sha256: new Uint8Array(32).fill(3),
    sizeBytes: 7n,
    acceptedDocument: {
      title: 'Bescheid',
      mimeType: 'application/pdf',
      deletedAt: null as Date | null,
      sharedWithClientAt: new Date() as Date | null,
      versions: [
        {
          storageBucket: 'gobd',
          storageKey: 'uebernommen',
          storageVersionId: 'v1',
          mimeType: null,
          sha256: new Uint8Array(32).fill(4),
          sizeBytes: 8n,
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
        },
      ],
    },
  };
  async function deliveredKey(
    download: (typeof PORTAL_AND_STAFF)[number][1],
    attachment: unknown,
  ): Promise<string | number> {
    h.withTenant.mockImplementation(async (_context, callback) =>
      callback({ portalInboxAttachment: { findFirst: async () => attachment } }),
    );
    h.streamVerifiedObject.mockResolvedValue({ body: new Uint8Array([1]), contentLength: 1 });
    const response = await download(
      request,
      { user: { tenantId: 't', clientId: 'client-1', contactId: 'c', staffId: 's' } } as never,
      'attachment-1',
    );
    return h.streamVerifiedObject.mock.calls[0]?.[0].key ?? response.status;
  }

  it.each(PORTAL_AND_STAFF)(
    'liefert vor der Entscheidung die eingereichte Anlage (%s)',
    async (_actor, download) => {
      const pending = { ...stored, decision: 'PENDING_REVIEW', acceptedDocument: null };
      expect(await deliveredKey(download, pending)).toBe('eingereicht');
      expect(h.audit.mock.calls[0]![1]).toMatchObject({ after: { acceptedDocument: false } });
    },
  );

  it.each(PORTAL_AND_STAFF)(
    'liefert nach der Übernahme das Dokument, nach dessen Löschung nichts (%s)',
    async (_actor, download) => {
      expect(await deliveredKey(download, stored)).toBe('uebernommen');
      expect(h.audit.mock.calls[0]![1]).toMatchObject({ after: { acceptedDocument: true } });
      h.streamVerifiedObject.mockReset();
      const deleted = { ...stored.acceptedDocument, deletedAt: new Date() };
      expect(await deliveredKey(download, { ...stored, acceptedDocument: deleted })).toBe(404);
      expect(await deliveredKey(download, { ...stored, acceptedDocument: null })).toBe(404);
    },
  );

  it('DOC-PORTAL-SHARING-001: ohne Freigabe nur für die Kanzlei', async () => {
    const unshared = {
      ...stored,
      acceptedDocument: { ...stored.acceptedDocument, sharedWithClientAt: null },
    };
    expect(await deliveredKey(portalInboxAttachmentDownloadResponse, unshared)).toBe(404);
    expect(await deliveredKey(staffInboxAttachmentDownloadResponse, unshared)).toBe('uebernommen');
  });

  it('schreibt bei fehlendem Object-Open keinen falschen Downloadnachweis', async () => {
    h.streamVerifiedObject.mockRejectedValueOnce(new Error('object missing'));

    await expect(buildInboxAttachmentDownloadResponse(request, source)).resolves.toMatchObject({
      status: 503,
      body: { error: 'storage_unavailable' },
    });
    expect(h.audit).not.toHaveBeenCalled();
  });

  it('liefert ohne Protokoll nichts aus und schließt die geöffnete Datei', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({ cancel });
    h.streamVerifiedObject.mockResolvedValueOnce({ body, contentLength: 1 });
    const fehler = new Error('Protokoll gestört');
    h.audit.mockRejectedValueOnce(fehler);

    const ergebnis = await buildInboxAttachmentDownloadResponse(request, source).catch(
      (error: unknown) => error,
    );
    expect(ergebnis).toBe(fehler);
    expect(cancel).toHaveBeenCalledWith(fehler);
  });

  it('protokolliert erst den erfolgreich geöffneten Stream und keine Inhaltsmetadaten', async () => {
    h.streamVerifiedObject.mockResolvedValueOnce({ body: new Uint8Array([1]), contentLength: 1 });

    await expect(buildInboxAttachmentDownloadResponse(request, source)).resolves.toBeTruthy();
    expect(h.audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'portal_inbox.attachment_download_stream_opened',
        resourceId: 'attachment-1',
        after: { acceptedDocument: false },
      }),
    );
    const serialized = JSON.stringify(h.audit.mock.calls);
    expect(serialized).not.toContain(source.downloadName);
    expect(serialized).not.toContain(source.key);
  });
});
