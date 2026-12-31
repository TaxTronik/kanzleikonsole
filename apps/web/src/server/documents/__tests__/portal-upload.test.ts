// Fachkatalog: DOC-UPLOAD-JOURNAL-001, DOC-OBJECT-LOCK-001
// Reihenfolge eines Uploads aus dem Portal: Prüfung, Scan, Eingang, Prüfung, Zeile, Anstoß. Was
// die Datenbank dem Kontakt dabei erlaubt, belegt portal/__tests__/portal-uploads-db.test.ts.
import { beforeEach, expect, it, vi } from 'vitest';
import { UploadRejectedError } from '@taxtronik/storage/errors';

const m = vi.hoisted(() => ({ kickJob: vi.fn(), prepare: vi.fn(), eingang: vi.fn() }));
vi.mock('@/server/mail/kick', () => ({ kickJob: m.kickJob }));
vi.mock('@taxtronik/storage', () => ({
  prepareBytesCommitWithTier: m.prepare,
  legeInEingang: m.eingang,
}));

import type { TxClient } from '@taxtronik/db';
import { JournaledUploadError } from '@taxtronik/db/journaled-upload';
import {
  createUncheckedDocumentTx,
  runPortalUpload,
  type PortalUploadOptions,
} from '../portal-upload';

const PREPARED = {
  tier: 'GOBD' as const,
  tenantId: 'kanzlei',
  targetBucket: 'gobd',
  targetKey: 'tenants/kanzlei/gobd/2026/01/datei.bin',
  sha256: Buffer.alloc(32, 7),
  sizeBytes: 5n,
  immutable: true,
  retentionUntil: new Date('2037-01-01T00:00:00Z'),
  detectedMime: 'application/pdf',
};
const documentCreate = vi.fn();
const versionCreate = vi.fn();
const tx = {
  document: { create: documentCreate },
  documentVersion: { create: versionCreate },
} as unknown as TxClient;

let schritte: string[] = [];
const schritt = <T>(name: string, ergebnis: T) => {
  schritte.push(name);
  return ergebnis;
};
const upload = (extra: Partial<PortalUploadOptions<string, string>> = {}) =>
  runPortalUpload<string, string>({
    tenantId: 'kanzlei',
    runTx: async (fn) => {
      schritte.push('tx');
      return fn(tx);
    },
    check: async (_tx, phase, pre) => schritt(`check:${phase}:${pre ?? '-'}`, 'geprüft'),
    readBytes: async () => schritt('bytes', Buffer.from('Datei')),
    storage: { tier: 'GOBD' },
    eintragen: async (_tx, { checked }) => schritt(`eintragen:${checked}`, 'zeile'),
    ...extra,
  });

beforeEach(() => {
  vi.resetAllMocks();
  schritte = [];
  m.prepare.mockImplementation(async () => schritt('scan', PREPARED));
  m.eingang.mockImplementation(async () => schritt('eingang', undefined));
  m.kickJob.mockImplementation(() => schritt('anstoß', undefined));
  documentCreate.mockResolvedValue({ id: 'dokument' });
  versionCreate.mockResolvedValue({ id: 'fassung' });
});

it('prüft vor der Ablage und erneut beim Eintragen, danach stößt er den Worker an', async () => {
  await expect(upload()).resolves.toBe('zeile');
  expect(schritte).toEqual([
    'tx',
    'check:pre:-',
    'bytes',
    'scan',
    'eingang',
    'tx',
    'check:post:geprüft',
    'eintragen:geprüft',
    'anstoß',
  ]);
  expect(m.eingang).toHaveBeenCalledExactlyOnceWith({
    fileData: Buffer.from('Datei'),
    prepared: PREPARED,
  });
});

const abgelehnt = (phase: string) => async () => {
  schritte.push(`abgelehnt:${phase}`);
  throw new Error('abgelehnt');
};

it.each([
  ['check', { check: abgelehnt('check') }, ['tx', 'abgelehnt:check']],
  ['prepare', { afterPrepare: abgelehnt('typ') }, ['tx', 'check:pre:-', 'bytes', 'scan']],
  ['commit', { eintragen: abgelehnt('zeile') }, ['eingang', 'tx', 'check:post:geprüft']],
])('bricht in der Phase %s ab, ohne den Worker anzustoßen', async (phase, extra, davor) => {
  await expect(upload(extra)).rejects.toMatchObject({ name: 'JournaledUploadError', phase });
  expect(schritte.join()).toContain(davor.join());
  expect(schritte).not.toContain('anstoß');
  if (phase !== 'commit') expect(m.eingang).not.toHaveBeenCalled();
});

it('legt eine befallene Datei gar nicht erst in den Eingang', async () => {
  const befund = new UploadRejectedError('INFECTED', 'Probe');
  m.prepare.mockRejectedValue(befund);
  const fehler = await upload().catch((error: unknown) => error);
  expect(fehler).toBeInstanceOf(JournaledUploadError);
  expect(fehler).toMatchObject({ phase: 'prepare', cause: befund });
  expect(m.eingang).not.toHaveBeenCalled();
});

it('trägt nur ein, was das Portal weiß: weder Ergebnis noch Fassung, Sperre oder Frist', async () => {
  await expect(
    createUncheckedDocumentTx(tx, {
      prepared: PREPARED,
      mimeType: 'application/pdf',
      createdById: 'kontakt',
      documentData: {
        tenantId: 'kanzlei',
        clientId: 'mandant',
        title: 'Beleg',
        classification: 'GOBD_INVOICE',
      },
    }),
  ).resolves.toEqual({ documentId: 'dokument', versionId: 'fassung' });
  expect(documentCreate.mock.calls[0]![0].data).not.toHaveProperty('retentionUntil');
  expect(Object.keys(versionCreate.mock.calls[0]![0].data).sort()).toEqual([
    'createdById',
    'documentId',
    'mimeType',
    'sha256',
    'sizeBytes',
    'storageBucket',
    'storageKey',
    'versionNo',
  ]);
});
