import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { readZipLikeStreamReader } from '@/server/export/__tests__/zip-format';

const h = vi.hoisted(() => ({
  staffAuth: vi.fn(),
  canAccessClientTx: vi.fn(),
  withTenantContext: vi.fn(),
  evidenceRecord: vi.fn(),
  streamVerifiedObject: vi.fn(),
  checkStaffExportLimit: vi.fn(),
  tx: {
    client: { findFirst: vi.fn() },
    document: { findMany: vi.fn() },
    $queryRaw: async () => [{ bytes: 0 }],
  },
}));

vi.mock('@/server/auth/staff', () => ({ staffAuth: h.staffAuth }));
vi.mock('@/server/auth/rbac', () => ({ canAccessClientTx: h.canAccessClientTx }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: h.withTenantContext,
  // Die Person sieht hier jeden Beleg; verborgene prüft route-db.test.ts.
  withSystemContext: async (_tenantId: string, run: (tx: unknown) => unknown) =>
    run({ $queryRaw: async () => [{ hidden: 0 }] }),
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.evidenceRecord } }));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => '127.0.0.1',
  checkStaffExportLimit: h.checkStaffExportLimit,
}));
vi.mock('@taxtronik/storage', () => ({
  MAX_UPLOAD_BYTES: 25 * 1024 * 1024,
  streamVerifiedObject: h.streamVerifiedObject,
}));
// Echter ZIP-Writer; nur der Build-Slot ist für den 429-Pfad steuerbar.
vi.mock('@/server/export/zip', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/server/export/zip')>();
  return { ...actual, acquireZipStreamSlot: vi.fn(actual.acquireZipStreamSlot) };
});

import { GET } from '../route';
import { acquireZipStreamSlot, ZipBusyError, ZIP_MAX_TOTAL_BYTES } from '@/server/export/zip';

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
/** Frischer S3-Body je Abruf (streamVerifiedObject liefert einen Web-ReadableStream). */
const objectStream = (bytes: Uint8Array | string) => ({
  body: new Response(typeof bytes === 'string' ? bytes : new Uint8Array(bytes)).body!,
  contentLength: null,
  contentType: null,
});
/** So kommt ein Fehler an, mit dem der Object Store antwortet; ohne `$metadata` kam keine Antwort. */
const storeAnswer = (name: string, httpStatusCode: number) =>
  Object.assign(new Error(name), { name, $metadata: { httpStatusCode } });
const call = (query = '') =>
  GET(
    new NextRequest(
      `https://local.test/api/staff/clients/${CLIENT_ID}/datev-belege-export${query}`,
    ),
    { params: Promise.resolve({ id: CLIENT_ID }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.staffAuth.mockResolvedValue({
    user: { tenantId: 'tenant-1', staffId: 'staff-1', fullName: 'Synthetischer Test' },
  });
  h.canAccessClientTx.mockResolvedValue(true);
  h.checkStaffExportLimit.mockResolvedValue({ ok: true });
  h.withTenantContext.mockImplementation(async (_context: unknown, run: (tx: unknown) => unknown) =>
    run(h.tx),
  );
  h.tx.client.findFirst.mockResolvedValue({ id: CLIENT_ID, name: 'Testmandant', datevNo: '12345' });
  h.tx.document.findMany.mockResolvedValue([]);
});

describe('DATEV-Belege-Export: Dateityp und Originalinhalt', () => {
  // Transportregression: ACCESS-CLIENT-MODE-001 und DOC-VERSION-IMMUTABILITY-001.
  it.each([
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
    ['APPLICATION/VND.OPENXMLFORMATS-OFFICEDOCUMENT.SPREADSHEETML.SHEET', 'xlsx'],
    ['application/xml', 'xml'],
    ['application/pdf', 'pdf'],
    ['application/vnd.ms-excel', 'xls'],
  ])('exportiert %s mit der Endung %s und unveränderten Bytes', async (mimeType, extension) => {
    const original =
      extension === 'xlsx' || extension === 'docx'
        ? Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>') }))
        : Buffer.from('synthetic original bytes');
    h.tx.document.findMany.mockResolvedValue([
      {
        id: 'document-1',
        title: 'Beleg',
        mimeType,
        classification: 'GOBD_TAX',
        createdAt: new Date('2026-09-07T09:00:00Z'),
        invoiceAttachments: [],
        versions: [
          {
            storageBucket: 'synthetic',
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
            storageKey: 'original',
            sizeBytes: BigInt(original.length),
            sha256: new Uint8Array(32),
          },
        ],
      },
    ]);
    h.streamVerifiedObject.mockImplementation(async () => objectStream(original));

    const response = await call();
    expect(response.status).toBe(200);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const name = `belege/0001_Beleg.${extension}`;
    // P-03: index.csv/manifest.txt am Ende — sie weisen erst nach dem Streamen
    // aus, welche Belege tatsächlich geliefert wurden.
    expect(Object.keys(files)).toEqual([name, 'index.csv', 'manifest.txt']);
    expect(Buffer.from(files[name]!)).toEqual(original);
    expect(Buffer.from(files['index.csv']!).toString('utf8')).toContain(name);
  });

  it('liest ohne aktuellen Mandantenzugriff keine Dokumente oder Bytes', async () => {
    h.canAccessClientTx.mockResolvedValue(false);
    expect((await call()).status).toBe(404);
    expect(h.tx.document.findMany).not.toHaveBeenCalled();
    expect(h.streamVerifiedObject).not.toHaveBeenCalled();
    expect(h.evidenceRecord).not.toHaveBeenCalled();
  });
});

describe('DOC-UPLOAD-JOURNAL-001 / DOC-VERSION-IMMUTABILITY-001: only completed versions are exported', () => {
  it.each(['PENDING', 'INFECTED', 'ERROR', 'MISSING_COMPLETION'])(
    'omits the newest %s version without falling back to older bytes',
    async (state) => {
      const version = {
        storageBucket: 'synthetic',
        storageKey: 'ready',
        sizeBytes: 5n,
        sha256: new Uint8Array(32),
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
      };
      const ready = {
        id: 'ready-document',
        title: 'Freigegeben',
        mimeType: 'application/pdf',
        classification: 'GOBD_TAX',
        createdAt: new Date(),
        invoiceAttachments: [],
        versions: [version],
      };
      h.tx.document.findMany.mockResolvedValue([
        ready,
        {
          ...ready,
          id: 'pending-document',
          title: 'Unvollstaendig',
          versions: [
            {
              ...version,
              storageKey: 'blocked',
              scanStatus: state === 'MISSING_COMPLETION' ? 'CLEAN' : state,
              scanCompletedAt: state === 'MISSING_COMPLETION' ? null : version.scanCompletedAt,
            },
            { ...version, storageKey: 'old-clean' },
          ],
        },
      ]);
      h.streamVerifiedObject.mockImplementation(async () => objectStream('ready'));
      const response = await call();
      expect(response.status).toBe(200);
      const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
      expect(Object.keys(files)).toEqual([
        'belege/0001_Freigegeben.pdf',
        'index.csv',
        'manifest.txt',
      ]);
      expect(Buffer.from(files['index.csv']!).toString()).not.toContain('Unvollstaendig');
      expect(Buffer.from(files['manifest.txt']!).toString()).toContain(
        'Nicht exportiert: Belege ohne bestandene Virenprüfung (1)\r\n- Unvollstaendig\r\n',
      );
      expect(h.streamVerifiedObject).toHaveBeenCalledExactlyOnceWith(
        { bucket: 'synthetic', key: 'ready', versionId: undefined },
        { sizeBytes: 5n, sha256: version.sha256 },
        { geduldig: true },
      );
      expect(h.evidenceRecord.mock.calls[0]![1].after).toMatchObject({
        documents: 1,
        documentIds: ['ready-document'],
      });
    },
  );
});

describe('DATEV-Belege-Export: echte Datumsgrenzen', () => {
  const KEIN_DATUM = 'Das Start- oder Enddatum ist kein gültiges Datum.';
  it.each([
    ['?from=2026-02-30', KEIN_DATUM],
    ['?to=2026-13-01', KEIN_DATUM],
    ['?from=2025-02-29', KEIN_DATUM],
    ['?from=2026-09-08&to=2026-09-07', 'Das Startdatum liegt nach dem Enddatum.'],
  ])('weist %s vor DB/Audit zurück und nennt den Grund', async (query, message) => {
    const response = await call(query);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_query', message });
    expect(h.withTenantContext).not.toHaveBeenCalled();
    expect(h.streamVerifiedObject).not.toHaveBeenCalled();
  });

  it('filtert nach Kalendertagen der Kanzlei, auch am Schalttag', async () => {
    const response = await call('?from=2024-02-29&to=2024-02-29');
    expect(response.status).toBe(200);
    // Body abnehmen: der gestreamte Export hält seinen Slot bis zum Ende.
    await response.arrayBuffer();
    expect(h.tx.document.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 'tenant-1',
          clientId: CLIENT_ID,
          createdAt: {
            gte: new Date('2024-02-28T23:00:00.000Z'),
            lte: new Date('2024-02-29T22:59:59.999Z'),
          },
        }),
      }),
    );
  });
});

describe('DATEV-Belege-Export: Aufruf aus dem Formular der Akte', () => {
  it('liest leere Datumsfelder als offene Grenzen', async () => {
    const response = await call('?from=&to=');
    expect(response.status).toBe(200);
    await response.arrayBuffer();
    expect(h.tx.document.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ createdAt: {} }) }),
    );
  });

  it('zeigt eine Ablehnung im neuen Tab als lesbare Seite', async () => {
    h.tx.document.findMany.mockResolvedValue(Array.from({ length: 40_001 }, () => ({ id: 'x' })));
    const response = await GET(
      new NextRequest(`https://local.test/api/staff/clients/${CLIENT_ID}/datev-belege-export`, {
        headers: { 'sec-fetch-mode': 'navigate' },
      }),
      { params: Promise.resolve({ id: CLIENT_ID }) },
    );
    expect(response.status).toBe(413);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(await response.text()).toContain(
      'Es sind mehr als 40.000 Belege. Bitte einen kürzeren Zeitraum wählen und die Belege in mehreren Exporten abrufen.',
    );
  });
});

describe('F-18: Audit erst nach Größen-, Eintrags- und Slot-Prüfung', () => {
  // Fachkatalog: DOC-UPLOAD-JOURNAL-001 (Abrufnachweis nur für ausgelieferte Sammelausgaben).
  const readyDocument = (index: number, sizeBytes: bigint) => ({
    id: `document-${index}`,
    title: `Beleg ${index}`,
    mimeType: 'application/pdf',
    classification: 'GOBD_TAX',
    createdAt: new Date('2026-09-07T09:00:00Z'),
    invoiceAttachments: [],
    versions: [
      {
        storageBucket: 'synthetic',
        storageKey: `beleg-${index}`,
        sizeBytes,
        sha256: new Uint8Array(32),
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
      },
    ],
  });

  it('413 zip_too_large aus der DB-Größe: kein Audit, Slot wieder frei, keine Bytes', async () => {
    const release = vi.fn();
    vi.mocked(acquireZipStreamSlot).mockResolvedValueOnce(release);
    h.tx.document.findMany.mockResolvedValue([
      readyDocument(1, BigInt(ZIP_MAX_TOTAL_BYTES)),
      readyDocument(2, 1n),
    ]);
    const response = await call();
    expect(response.status).toBe(413);
    expect((await response.json()).error).toBe('zip_too_large');
    expect(release).toHaveBeenCalledTimes(1);
    expect(h.evidenceRecord).not.toHaveBeenCalled();
    expect(h.streamVerifiedObject).not.toHaveBeenCalled();
  });

  it('413 export_too_large vorab statt nach dem Laden, dem Audit und Objekt-Loads', async () => {
    const release = vi.fn();
    vi.mocked(acquireZipStreamSlot).mockResolvedValueOnce(release);
    h.tx.document.findMany.mockResolvedValue(
      Array.from({ length: 40_001 }, (_, index) => ({ id: `document-${index}` })),
    );
    const response = await call();
    expect(response.status).toBe(413);
    expect((await response.json()).error).toBe('export_too_large');
    // Gelesen sind nur die Kennungen.
    expect(h.tx.document.findMany).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(h.evidenceRecord).not.toHaveBeenCalled();
    expect(h.streamVerifiedObject).not.toHaveBeenCalled();
  });

  it('429 zip_busy: nichts geladen, kein Audit und keine Bytes', async () => {
    vi.mocked(acquireZipStreamSlot).mockRejectedValueOnce(new ZipBusyError());
    h.tx.document.findMany.mockResolvedValue([readyDocument(1, 5n)]);
    const response = await call();
    expect(response.status).toBe(429);
    expect((await response.json()).error).toBe('zip_busy');
    expect(h.tx.document.findMany).not.toHaveBeenCalled();
    expect(h.evidenceRecord).not.toHaveBeenCalled();
    expect(h.streamVerifiedObject).not.toHaveBeenCalled();
  });

  it('auditiert genau einmal nach Slot und erstem Beleg, vor dem zweiten und vor jedem Byte', async () => {
    h.tx.document.findMany.mockResolvedValue([readyDocument(1, 5n), readyDocument(2, 5n)]);
    h.streamVerifiedObject.mockImplementation(async () => objectStream('bytes'));
    const response = await call('?from=2026-09-01&to=2026-09-30');
    expect(response.status).toBe(200);
    // Der Nachweis steht, bevor der Client ein Byte abnimmt.
    expect(h.evidenceRecord).toHaveBeenCalledTimes(1);
    await response.arrayBuffer();
    expect(h.evidenceRecord).toHaveBeenCalledTimes(1);
    expect(h.evidenceRecord.mock.calls[0]![1]).toMatchObject({
      action: 'client.belege.export',
      resourceType: 'client',
      resourceId: CLIENT_ID,
    });
    expect(h.evidenceRecord.mock.calls[0]![1].after).toEqual({
      documents: 2,
      documentIds: ['document-1', 'document-2'],
      omittedInTrash: 0,
      omittedNotReady: 0,
      omittedHidden: 0,
      from: '2026-09-01',
      to: '2026-09-30',
    });
    const [slotOrder] = vi.mocked(acquireZipStreamSlot).mock.invocationCallOrder;
    const [auditOrder] = h.evidenceRecord.mock.invocationCallOrder;
    const [firstLoad, secondLoad] = h.streamVerifiedObject.mock.invocationCallOrder;
    expect(slotOrder).toBeLessThan(firstLoad!);
    expect(firstLoad).toBeLessThan(auditOrder!);
    expect(auditOrder).toBeLessThan(secondLoad!);
    // Lesen (mit Zugriffsprüfung) und Audit laufen in getrennten Transaktionen.
    expect(h.withTenantContext).toHaveBeenCalledTimes(2);
  });
});

describe('P-03: DATEV-Belegexport als Stream', () => {
  // Fachkatalog: DOC-VERSION-IMMUTABILITY-001 (gebundene Version, unveränderte Originalbytes).
  const beleg = (index: number) => ({
    id: `document-${index}`,
    title: `Beleg ${index}`,
    mimeType: 'application/pdf',
    classification: 'GOBD_INVOICE',
    createdAt: new Date('2026-09-07T09:00:00Z'),
    invoiceAttachments: [],
    versions: [
      {
        storageBucket: 'synthetic',
        storageKey: `beleg-${index}`,
        storageVersionId: `version-${index}`,
        sizeBytes: 16n,
        sha256: new Uint8Array(32).fill(index),
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
      },
    ],
  });

  it('streamt die Belege, markiert fehlende im Index und gibt den Slot erst am Ende frei', async () => {
    const release = vi.fn();
    vi.mocked(acquireZipStreamSlot).mockResolvedValueOnce(release);
    h.tx.document.findMany.mockResolvedValue([beleg(1), beleg(2), beleg(3)]);
    h.streamVerifiedObject.mockImplementation(async ({ key }: { key: string }) => {
      if (key === 'beleg-2') throw storeAnswer('NoSuchKey', 404);
      return objectStream(`bytes of ${key}`);
    });

    const response = await call();

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Length')).toBeNull();
    expect(release).not.toHaveBeenCalled();
    const zip = new Uint8Array(await response.arrayBuffer());
    expect(release).toHaveBeenCalledExactlyOnceWith('completed', undefined);
    // Wie ein Stream-Leser (z. B. Javas ZipInputStream in Importwerkzeugen):
    // exakte Local Header mit CRC-32 und Größen, kein Data Descriptor.
    expect(readZipLikeStreamReader(zip).map((entry) => entry.name)).toEqual([
      'belege/0001_Beleg 1.pdf',
      'belege/0003_Beleg 3.pdf',
      'index.csv',
      'manifest.txt',
    ]);
    const files = unzipSync(zip);
    expect(Buffer.from(files['belege/0003_Beleg 3.pdf']!).toString()).toBe('bytes of beleg-3');
    const indexRows = Buffer.from(files['index.csv']!).toString('utf8').split('\r\n');
    expect(indexRows).toHaveLength(4);
    expect(indexRows[2]).toMatch(/^0002;.*;FEHLT;$/);
    expect(indexRows[3]).toContain(`belege/0003_Beleg 3.pdf;${'03'.repeat(32)}`);
    expect(Buffer.from(files['manifest.txt']!).toString()).toContain(
      'Anzahl Belege: 2 (von 3 insgesamt)',
    );
    // R-05: gebundene Version, geprüft gegen Größe und SHA-256 der Fassung.
    expect(h.streamVerifiedObject.mock.calls).toEqual(
      [1, 2, 3].map((index) => [
        { bucket: 'synthetic', key: `beleg-${index}`, versionId: `version-${index}` },
        { sizeBytes: 16n, sha256: new Uint8Array(32).fill(index) },
        { geduldig: true },
      ]),
    );
  });

  it('Client-Disconnect gibt den Slot frei und schließt das gerade gelesene Objekt', async () => {
    const release = vi.fn();
    vi.mocked(acquireZipStreamSlot).mockResolvedValueOnce(release);
    h.tx.document.findMany.mockResolvedValue([beleg(1), beleg(2)]);
    let cancelled = 0;
    // Langsames S3: Vom zweiten Beleg kommt ein Chunk, dann hängt das Objekt.
    h.streamVerifiedObject.mockImplementation(async ({ key }: { key: string }) => {
      if (key === 'beleg-1') return objectStream('bytes');
      let sent = false;
      return {
        body: new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              if (sent) return new Promise<void>(() => undefined);
              sent = true;
              controller.enqueue(new Uint8Array(64 * 1024));
            },
            cancel() {
              cancelled += 1;
            },
          },
          { highWaterMark: 0 },
        ),
        contentLength: null,
        contentType: null,
      };
    });
    const disconnect = new AbortController();

    const response = await GET(
      new NextRequest(`https://local.test/api/staff/clients/${CLIENT_ID}/datev-belege-export`, {
        signal: disconnect.signal,
      }),
      { params: Promise.resolve({ id: CLIENT_ID }) },
    );
    const pendingRead = response.arrayBuffer();
    await vi.waitFor(() => expect(h.streamVerifiedObject).toHaveBeenCalledTimes(2));
    disconnect.abort();

    expect(release).toHaveBeenCalledExactlyOnceWith('cancelled', expect.anything());
    await expect(pendingRead).rejects.toBeDefined();
    await vi.waitFor(() => expect(cancelled).toBe(1));
    expect(h.streamVerifiedObject).toHaveBeenCalledTimes(2);
  });
});

// Fachkatalog: DOC-VERSION-IMMUTABILITY-001. FEHLT heißt: Der Object Store hat geantwortet, und der
// Beleg ist nicht da oder beschädigt. Bis zum 31.12.2026 wurde jeder Fehler zu FEHLT; ein
// Neustart des Speichers ergab so ein gültiges Archiv, in dem vorhandene Belege fehlten.
describe('DATEV-Belegexport bei gestörtem Object Store', () => {
  const beleg = (index: number) => ({
    id: `document-${index}`,
    title: `Beleg ${index}`,
    mimeType: 'application/pdf',
    classification: 'GOBD_INVOICE',
    createdAt: new Date('2026-09-07T09:00:00Z'),
    invoiceAttachments: [],
    versions: [
      {
        storageBucket: 'synthetic',
        storageKey: `beleg-${index}`,
        storageVersionId: null,
        sizeBytes: 16n,
        sha256: new Uint8Array(32),
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
      },
    ],
  });
  const refused = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
  /** Der Object Store liefert ein Stück, dann reißt die Verbindung ab. */
  const torn = () => {
    let sent = false;
    return {
      ...objectStream(''),
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent) return controller.error(new Error('S3-Verbindung zurückgesetzt'));
          sent = true;
          controller.enqueue(new Uint8Array(10));
        },
      }),
    };
  };
  const release = vi.fn();
  const actions = () => h.evidenceRecord.mock.calls.map(([, entry]) => entry.action);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(acquireZipStreamSlot).mockResolvedValueOnce(release);
    h.tx.document.findMany.mockResolvedValue([beleg(1), beleg(2), beleg(3)]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Führt den Export aus und stellt die Uhr weiter, solange er wartet. */
  async function settle<T>(work: Promise<T>): Promise<PromiseSettledResult<T>> {
    let done = false;
    const result = Promise.allSettled([work]).finally(() => (done = true));
    while (!done) await vi.advanceTimersByTimeAsync(1_000);
    return (await result)[0]!;
  }

  /** Beleg 2 scheitert der Reihe nach mit diesen Fehlern, danach liest er sich wie die übrigen. */
  const failSecond = (...failures: Array<() => Error | ReturnType<typeof torn>>) =>
    h.streamVerifiedObject.mockImplementation(async ({ key }: { key: string }) => {
      const failure = key === 'beleg-2' ? failures.shift()?.() : undefined;
      if (failure instanceof Error) throw failure;
      return failure ?? objectStream(`bytes of ${key}`);
    });
  const internalError = () => storeAnswer('InternalError', 500);

  it.each([
    ['startet neu', [refused, refused, refused]],
    ['fährt eben herunter und antwortet noch', [internalError, refused, internalError]],
    ['bricht beim Herunterfahren die Übertragung ab', [torn, refused, torn]],
    ['weist den Zugang ab', [() => storeAnswer('AccessDenied', 403), refused, refused]],
  ])('liest erneut und liefert alle Belege: Der Speicher %s', async (_name, failures) => {
    failSecond(...failures);

    const response = await call();
    const zip = await settle(response.arrayBuffer());

    expect(zip.status).toBe('fulfilled');
    const files = unzipSync(new Uint8Array((zip as PromiseFulfilledResult<ArrayBuffer>).value));
    expect(Buffer.from(files['belege/0002_Beleg 2.pdf']!).toString()).toBe('bytes of beleg-2');
    expect(Buffer.from(files['index.csv']!).toString()).not.toContain('FEHLT');
    expect(h.streamVerifiedObject).toHaveBeenCalledTimes(6);
    expect(actions()).toEqual(['client.belege.export']);
  });

  it('bricht das Archiv ab, wenn der Speicher nicht zurückkommt, und weist den Abbruch nach', async () => {
    h.streamVerifiedObject.mockImplementation(async ({ key }: { key: string }) => {
      if (key === 'beleg-1') return objectStream('bytes');
      throw refused();
    });

    const response = await call();
    expect(response.status).toBe(200);
    const beginn = Date.now();
    const zip = await settle(response.arrayBuffer());

    expect(zip.status).toBe('rejected');
    // Länger als ein Neustart des Speichers, kürzer als das Zeitlimit des Reverse Proxys (300 s).
    expect(Date.now() - beginn).toBeGreaterThan(110_000);
    expect(Date.now() - beginn).toBeLessThan(130_000);
    expect(release).toHaveBeenCalledOnce();
    expect(actions()).toEqual(['client.belege.export', 'client.belege.export.aborted']);
    expect(h.evidenceRecord.mock.calls[1]![1]).toMatchObject({
      resourceId: CLIENT_ID,
      after: { documents: 3, delivered: 1, outcome: 'failed' },
    });
  });

  it('steht der Speicher schon zu Beginn: 503 ohne Archiv und ohne Nachweis', async () => {
    h.streamVerifiedObject.mockRejectedValue(refused());

    const result = await settle(call());

    const response = (result as PromiseFulfilledResult<Response>).value;
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe('storage_unavailable');
    expect(release).toHaveBeenCalledOnce();
    expect(h.evidenceRecord).not.toHaveBeenCalled();
  });

  it.each([
    ['antwortet mit 500', internalError],
    ['bricht jede Übertragung ab', torn],
  ])('verlorenes Volume, der Speicher %s: FEHLT, die übrigen kommen an', async (_name, lost) => {
    failSecond(lost, lost);

    const response = await call();
    const zip = await settle(response.arrayBuffer());
    const files = unzipSync(new Uint8Array((zip as PromiseFulfilledResult<ArrayBuffer>).value));

    const indexRows = Buffer.from(files['index.csv']!).toString('utf8').split('\r\n');
    expect(indexRows[2]).toMatch(/^0002;.*;FEHLT;$/);
    expect(Buffer.from(files['manifest.txt']!).toString()).toContain(
      'Anzahl Belege: 2 (von 3 insgesamt)',
    );
    expect(h.streamVerifiedObject).toHaveBeenCalledTimes(4);
    expect(actions()).toEqual(['client.belege.export']);
  });

  it('wartet insgesamt höchstens zwei Minuten auf Belege eines verlorenen Volumes', async () => {
    h.tx.document.findMany.mockResolvedValue(Array.from({ length: 500 }, (_, i) => beleg(i + 1)));
    h.streamVerifiedObject.mockImplementation(async () => {
      throw internalError();
    });
    const beginn = Date.now();
    const response = (await settle(call())) as PromiseFulfilledResult<Response>;
    const files = unzipSync(new Uint8Array(await response.value.arrayBuffer()));
    expect(Date.now() - beginn).toBeLessThan(130_000);
    expect(Buffer.from(files['manifest.txt']!).toString()).toContain('0 (von 500 insgesamt)');
  });

  it('bleibt die Übertragung stehen, bricht das Archiv ab, statt den Beleg als FEHLT zu führen', async () => {
    h.streamVerifiedObject.mockImplementation(async ({ key }: { key: string }) => {
      if (key === 'beleg-1') return objectStream('bytes');
      return {
        ...objectStream(''),
        body: new ReadableStream<Uint8Array>({
          async pull(controller) {
            await new Promise((resolve) => setTimeout(resolve, 30_000));
            controller.error(new Error('aborted'));
          },
        }),
      };
    });
    const response = await call();
    expect((await settle(response.arrayBuffer())).status).toBe('rejected');
    expect(actions()).toEqual(['client.belege.export', 'client.belege.export.aborted']);
  });

  it('hört auf zu warten, sobald der Client die Verbindung trennt', async () => {
    h.streamVerifiedObject.mockImplementation(async ({ key }: { key: string }) => {
      if (key === 'beleg-1') return objectStream('bytes');
      throw refused();
    });
    const disconnect = new AbortController();
    const response = await GET(
      new NextRequest(`https://local.test/api/staff/clients/${CLIENT_ID}/datev-belege-export`, {
        signal: disconnect.signal,
      }),
      { params: Promise.resolve({ id: CLIENT_ID }) },
    );
    const body = Promise.allSettled([response.arrayBuffer()]);
    await vi.advanceTimersByTimeAsync(7_000);
    const loads = h.streamVerifiedObject.mock.calls.length;
    disconnect.abort();
    await vi.advanceTimersByTimeAsync(60_000);

    expect((await body)[0]!.status).toBe('rejected');
    expect(h.streamVerifiedObject).toHaveBeenCalledTimes(loads);
    expect(release).toHaveBeenCalledOnce();
    expect(h.evidenceRecord.mock.calls[1]![1].after).toEqual({
      documents: 3,
      delivered: 1,
      outcome: 'cancelled',
    });
  });
});

// Fachkatalog: DOC-VERSION-IMMUTABILITY-001, DOC-UPLOAD-JOURNAL-001 — Produktentscheidung
// A10 (2026-10-07): Der DATEV-Belegexport weist wie `document.download.bulk` alle
// exportierten Dokument-IDs in einem Abrufnachweis aus (Archivreihenfolge, keine
// Kürzung; die Eintragsprüfung vor dem Nachweis begrenzt die Liste).
describe('A10: Abrufnachweis des DATEV-Belegexports mit Dokument-IDs', () => {
  const beleg = (index: number) => ({
    id: `document-${index}`,
    title: `Beleg ${index}`,
    mimeType: 'application/pdf',
    classification: 'GOBD_TAX',
    createdAt: new Date('2026-09-07T09:00:00Z'),
    invoiceAttachments: [],
    versions: [
      {
        storageBucket: 'synthetic',
        storageKey: `beleg-${index}`,
        storageVersionId: null,
        sizeBytes: 4n,
        sha256: new Uint8Array(32),
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
      },
    ],
  });

  it('listet alle Belege in Archivreihenfolge, auch einen erst beim Streamen fehlenden', async () => {
    h.tx.document.findMany.mockResolvedValue([beleg(3), beleg(1), beleg(2)]);
    h.streamVerifiedObject.mockImplementation(async ({ key }: { key: string }) => {
      if (key === 'beleg-1') throw storeAnswer('NoSuchKey', 404);
      return objectStream(key);
    });

    const response = await call();
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));

    expect(h.evidenceRecord).toHaveBeenCalledTimes(1);
    expect(h.evidenceRecord.mock.calls[0]![1].after).toEqual({
      documents: 3,
      documentIds: ['document-3', 'document-1', 'document-2'],
      omittedInTrash: 0,
      omittedNotReady: 0,
      omittedHidden: 0,
      from: null,
      to: null,
    });
    // Die laufende Nummer in index.csv folgt derselben Reihenfolge.
    const indexRows = Buffer.from(files['index.csv']!).toString('utf8').split('\r\n');
    expect(indexRows[1]).toMatch(/^0001;.*;belege\/0001_Beleg 3\.pdf;/);
    expect(indexRows[2]).toMatch(/^0002;.*;FEHLT;$/);
    expect(indexRows[3]).toMatch(/^0003;.*;belege\/0003_Beleg 2\.pdf;/);
  });

  it('kürzt die Liste nicht: 2.000 Belege in genau einem Ereignis', async () => {
    const documents = Array.from({ length: 2000 }, (_, index) => beleg(index + 1));
    h.tx.document.findMany.mockResolvedValue(documents);
    h.streamVerifiedObject.mockImplementation(async ({ key }: { key: string }) =>
      objectStream(key),
    );

    const response = await call();
    await response.arrayBuffer();

    expect(h.evidenceRecord).toHaveBeenCalledTimes(1);
    const { after } = h.evidenceRecord.mock.calls[0]![1];
    expect(after.documents).toBe(2000);
    expect(after.documentIds).toEqual(documents.map((document) => document.id));
  });
});
