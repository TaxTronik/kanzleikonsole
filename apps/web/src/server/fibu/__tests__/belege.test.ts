// Fachkatalog: FIBU-NACHWEIS-001
// fibu-Anbindung F6: Die Web-App stellt Belege nur als Auftrag in die Queue
// `fibu-belege` (S-06: nur IDs, Hash und Codes), ohne fibu bleibt alles wie
// bisher (kein Redis), ungültige Angaben werfen ohne Werte in der Meldung.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  add: vi.fn(),
  getWebQueue: vi.fn(),
  konfiguriert: true,
}));

vi.mock('@/server/jobs/bullmq', () => ({
  WEB_QUEUE_TIMEOUT_MS: 20,
  getWebQueue: h.getWebQueue,
}));
vi.mock('../dienst', () => ({ fibuKonfiguriert: () => h.konfiguriert }));

import { fibuBelegJobId } from '@taxtronik/config/job-queues';
import { fibuBelegBindenTx, fibuBelegEinreichenLassen } from '../belege';

const AUFTRAG = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  mandantId: '22222222-2222-4222-8222-222222222222',
  dokumentId: '33333333-3333-4333-8333-333333333333',
  versionId: '44444444-4444-4444-8444-444444444444',
  sha256: 'ab'.repeat(32),
  dateiname: 'Rechnung Anna Muster.pdf',
  mime: 'application/pdf',
  zweck: 'TAXONE_EINGANG',
  vonArt: 'MANDANT',
  vonId: '55555555-5555-4555-8555-555555555555',
} as const;

beforeEach(() => {
  vi.clearAllMocks();
  h.konfiguriert = true;
  h.add.mockResolvedValue({ id: 'job' });
  h.getWebQueue.mockReturnValue({ add: h.add });
});

describe('fibuBelegEinreichenLassen', () => {
  it('reiht genau einen Auftrag je Version und Zweck ein, ohne Dateiname und MIME-Typ', async () => {
    await fibuBelegEinreichenLassen(AUFTRAG);
    expect(h.getWebQueue).toHaveBeenCalledWith('fibu-belege');
    expect(h.add).toHaveBeenCalledWith(
      'einreichen',
      {
        tenantId: AUFTRAG.tenantId,
        mandantId: AUFTRAG.mandantId,
        dokumentId: AUFTRAG.dokumentId,
        versionId: AUFTRAG.versionId,
        sha256: AUFTRAG.sha256,
        zweck: 'TAXONE_EINGANG',
        vonArt: 'MANDANT',
        vonId: AUFTRAG.vonId,
      },
      {
        jobId: `fibu-beleg-${AUFTRAG.versionId}-TAXONE_EINGANG`,
        attempts: 8,
        backoff: { type: 'exponential', delay: 60_000 },
        removeOnComplete: { age: 86_400, count: 1000 },
        removeOnFail: { age: 604_800, count: 1000 },
      },
    );
    // S-06: kein Dateiname (Personenname) und kein MIME-Typ in Redis.
    expect(JSON.stringify(h.add.mock.calls)).not.toMatch(/Anna Muster|application\/pdf/);
    expect(fibuBelegJobId(AUFTRAG.versionId, 'KONTOAUSZUG')).not.toContain(':');
  });

  it('ohne fibu (FIBU_DEPLOYMENT=disabled): nichts eingereiht, kein Redis', async () => {
    h.konfiguriert = false;
    await fibuBelegEinreichenLassen(AUFTRAG);
    expect(h.getWebQueue).not.toHaveBeenCalled();
    expect(h.add).not.toHaveBeenCalled();
  });

  it('FP-A9-10: ohne fibu auch keine Bindung bei der Ablage', async () => {
    h.konfiguriert = false;
    const tx = { fibuDocumentReference: { create: vi.fn() } };
    const wer = { tenantId: AUFTRAG.tenantId, actorId: AUFTRAG.vonId, actorType: 'CLIENT_CONTACT' };
    await fibuBelegBindenTx(tx as never, wer as never, AUFTRAG);
    expect(tx.fibuDocumentReference.create).not.toHaveBeenCalled();
  });

  it('ungültige Angaben: wirft mit Feldnamen, ohne Werte, und reiht nichts ein', async () => {
    for (const [feld, wert] of [
      ['dateiname', 'Ordner/Anna Muster.pdf'],
      ['mime', 'kein mime'],
      ['sha256', 'XYZ'],
      ['zweck', 'SONSTIGES'],
      ['vonId', 'Anna Muster'],
    ] as const) {
      const fehler = await fibuBelegEinreichenLassen({ ...AUFTRAG, [feld]: wert } as never).then(
        () => null,
        (e: unknown) => e as Error,
      );
      expect(fehler?.message, feld).toContain(feld);
      expect(fehler?.message, feld).not.toContain('Anna');
    }
    const zusatz = await fibuBelegEinreichenLassen({ ...AUFTRAG, titel: 'x' } as never).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(zusatz).toBeInstanceOf(Error);
    expect(h.add).not.toHaveBeenCalled();
  });

  it('Redis antwortet nicht rechtzeitig: der Aufruf scheitert', async () => {
    h.add.mockReturnValue(new Promise(() => undefined));
    const fehler = await fibuBelegEinreichenLassen(AUFTRAG).then(
      () => null,
      (e: unknown) => e,
    );
    expect(fehler).toBeInstanceOf(Error);
  });
});
