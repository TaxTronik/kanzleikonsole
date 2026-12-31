// Fachkatalog: FIBU-NACHWEIS-001
// fibu-Anbindung F6: Neue Belege übergibt der Worker nach seiner Virenprüfung
// (apps/worker/src/jobs/upload-abschluss.ts); die Kanzlei stellt in die Queue
// `fibu-belege` nur die erneute Übergabe (S-06: nur IDs, Hash und Codes).
// FP-A7-16: „Erneut übergeben“ ersetzt den alten Auftrag derselben Job-ID, lässt einen
// laufenden stehen und scheitert nie.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  add: vi.fn(),
  remove: vi.fn(),
  warn: vi.fn(),
  getWebQueue: vi.fn(),
  konfiguriert: true,
}));

vi.mock('@/server/jobs/bullmq', () => ({
  WEB_QUEUE_TIMEOUT_MS: 20,
  getWebQueue: h.getWebQueue,
}));
vi.mock('@/server/logger', () => ({ log: { warn: h.warn } }));
vi.mock('../dienst', () => ({ fibuKonfiguriert: () => h.konfiguriert }));

import { fibuBelegJobId, type FibuBelegJob } from '@taxtronik/config/job-queues';
import { fibuBelegBindenTx, fibuBelegErneutEinreichenLassen } from '../belege';

const AUFTRAG = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  mandantId: '22222222-2222-4222-8222-222222222222',
  dokumentId: '33333333-3333-4333-8333-333333333333',
  versionId: '44444444-4444-4444-8444-444444444444',
  sha256: 'ab'.repeat(32),
  zweck: 'TAXONE_EINGANG',
  vonArt: 'MANDANT',
  vonId: '55555555-5555-4555-8555-555555555555',
} as const;

beforeEach(() => {
  vi.clearAllMocks();
  h.konfiguriert = true;
  h.add.mockResolvedValue({ id: 'job' });
  h.getWebQueue.mockReturnValue({ add: h.add, remove: h.remove });
});

describe('fibuBelegBindenTx', () => {
  it('FP-A9-10: ohne fibu keine Bindung bei der Ablage', async () => {
    h.konfiguriert = false;
    const tx = { fibuDocumentReference: { create: vi.fn() } };
    const wer = { tenantId: AUFTRAG.tenantId, actorId: AUFTRAG.vonId, actorType: 'CLIENT_CONTACT' };
    await fibuBelegBindenTx(tx as never, wer as never, AUFTRAG);
    expect(tx.fibuDocumentReference.create).not.toHaveBeenCalled();
  });
});

describe('fibuBelegErneutEinreichenLassen (FP-A7-16)', () => {
  const id = fibuBelegJobId(AUFTRAG.versionId, AUFTRAG.zweck);
  const erneut = () => fibuBelegErneutEinreichenLassen(AUFTRAG satisfies FibuBelegJob);
  /** Aufträge der Queue nach ID; wie BullMQ nimmt `add` eine vorhandene ID nicht an. */
  let auftraege: Map<string, 'wartet' | 'gescheitert' | 'läuft'>;

  beforeEach(() => {
    auftraege = new Map();
    h.add.mockImplementation(async (_name: string, _job: unknown, o: { jobId: string }) => {
      if (!auftraege.has(o.jobId)) auftraege.set(o.jobId, 'wartet');
    });
    h.remove.mockImplementation(async (jobId: string) =>
      auftraege.get(jobId) !== 'läuft' && auftraege.delete(jobId) ? 1 : 0,
    );
  });

  it.each([
    ['gescheitert', 'wartet'],
    [null, 'wartet'],
    // Ein laufender bleibt; die Anforderung an der Bindung holt der nächste Lauf nach.
    ['läuft', 'läuft'],
  ] as const)('früherer Auftrag %s: danach %s', async (vorher, danach) => {
    if (vorher) auftraege.set(id, vorher);
    await erneut();
    expect([...auftraege]).toEqual([[id, danach]]);
    expect(h.getWebQueue).toHaveBeenCalledWith('fibu-belege');
    expect(h.add).toHaveBeenCalledWith(
      'einreichen',
      AUFTRAG,
      expect.objectContaining({ jobId: id }),
    );
    expect(h.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['Redis nicht erreichbar', () => Promise.reject(new Error('ECONNREFUSED'))],
    ['Redis antwortet nicht rechtzeitig', () => new Promise(() => undefined)],
  ])('%s: wirft nicht, sondern protokolliert ohne Beleg und Person', async (_fall, antwort) => {
    h.remove.mockImplementation(antwort);
    await erneut();
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.warn.mock.calls[0]![0]).toEqual({
      component: 'fibu-belege',
      tenantId: AUFTRAG.tenantId,
      errName: expect.any(String),
    });
  });
});
