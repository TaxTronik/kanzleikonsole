// Fachkatalog: FIBU-NACHWEIS-001
// =============================================================================
// FP-A9-10: Verdrahtung von fibu-belege-nachreichen. Der Lauf reiht Aufträge
// wieder ein, die vor der Bindung an einem Ausfall gescheitert sind (sie
// stehen nur in der Queue), nie endgültig beendete, und meldet die nicht
// übergebenen Belege als `backlog`. Den Ablauf selbst belegt
// fibu-belege-db.test.ts gegen PostgreSQL.
// =============================================================================
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  reiche: vi.fn(),
  getFailed: vi.fn(),
  remove: vi.fn(),
  dienst: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('bullmq', async () => ({
  ...(await import('./mocks/bullmq')),
  UnrecoverableError: class UnrecoverableError extends Error {},
}));
vi.mock('../../queues', () => ({
  connection: {},
  queues: { fibuBelege: { getFailed: m.getFailed, remove: m.remove } },
}));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: m.warn, error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../prisma-owner', () => ({ prismaOwner: {} }));
vi.mock('../../module-gate', () => ({ isWorkerFibuActive: vi.fn() }));
vi.mock('../../fibu/dienst', () => ({ fibuBelegdienst: m.dienst }));
vi.mock('@taxtronik/db', () => ({ withSystemContext: vi.fn() }));
vi.mock('@taxtronik/storage', () => ({
  MAX_UPLOAD_BYTES: 25 * 1024 * 1024,
  StoredObjectError: class StoredObjectError extends Error {},
  UploadRejectedError: class UploadRejectedError extends Error {},
  fetchVerifiedObjectBytes: vi.fn(),
}));
vi.mock('../fibu-belege-nachreichen', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  reicheBelegeNach: m.reiche,
}));

import { processors } from './mocks/bullmq';
import { BelegEndgueltig, BelegWiederholbar } from '../fibu-belege';
import { FIBU_AUFTRAG_HOECHSTALTER_MS } from '../fibu-belege-nachreichen';
import '../fibu-belege-nachreichen-lauf';

const ERGEBNIS = {
  tenants: 1,
  nachgereicht: 0,
  bestaetigt: 0,
  wiederhergestellt: 0,
  nichtUebergeben: 0,
  fehler: 0,
  rueckstand: 0,
};
const lauf = () => processors.get('fibu-belege-nachreichen')!({ data: {} });
const gescheitert = (failedReason: string | undefined, alterMs = 60_000) => ({
  timestamp: Date.now() - alterMs,
  failedReason,
  retry: vi.fn(async () => undefined),
});

beforeEach(() => {
  vi.clearAllMocks();
  m.dienst.mockReturnValue({});
  m.getFailed.mockResolvedValue([]);
  m.reiche.mockResolvedValue(ERGEBNIS);
});

describe('fibu-belege-nachreichen: Verdrahtung (FP-A9-10)', () => {
  it('meldet die nicht übergebenen Belege als Rückstand für /staff/admin/jobs', async () => {
    m.reiche.mockResolvedValue({ ...ERGEBNIS, rueckstand: 3 });
    expect(await lauf()).toEqual({
      ...ERGEBNIS,
      rueckstand: 3,
      neuEingereiht: 0,
      backlog: 3,
    });
  });

  it('entfernt den gescheiterten Auftrag eines nachgereichten Belegs aus der Queue', async () => {
    await lauf();
    const { entferneAuftrag } = m.reiche.mock.calls[0]![0] as {
      entferneAuftrag: (jobId: string) => Promise<unknown>;
    };
    await entferneAuftrag('fibu-beleg-v-TAXONE_EINGANG');
    expect(m.remove).toHaveBeenCalledWith('fibu-beleg-v-TAXONE_EINGANG');
  });

  it('reiht vor der Bindung gescheiterte Aufträge neu ein, nie endgültig beendete oder uralte', async () => {
    const speicher = gescheitert(new BelegWiederholbar('SPEICHER').message);
    const intern = gescheitert(new BelegWiederholbar('INTERN').message);
    const abgebrochen = gescheitert('job stalled more than allowable limit');
    const ruht = [
      gescheitert(new BelegEndgueltig('TAXONE_ABGELEHNT').message),
      // Mit Bindung: übernimmt reicheBelegeNach.
      gescheitert(new BelegWiederholbar('DIENST').message),
      gescheitert(new BelegWiederholbar('SPEICHER').message, FIBU_AUFTRAG_HOECHSTALTER_MS + 1000),
    ];
    m.getFailed.mockResolvedValue([speicher, ...ruht, intern, abgebrochen]);
    expect(await lauf()).toMatchObject({ neuEingereiht: 3 });
    for (const auftrag of [speicher, intern, abgebrochen]) {
      expect(auftrag.retry).toHaveBeenCalledWith('failed', {
        resetAttemptsMade: true,
        resetAttemptsStarted: true,
      });
    }
    for (const auftrag of ruht) expect(auftrag.retry).not.toHaveBeenCalled();
  });

  it('ein Auftrag, der sich nicht einreihen lässt, hält die übrigen nicht auf', async () => {
    const kaputt = gescheitert(new BelegWiederholbar('INTERN').message);
    kaputt.retry.mockRejectedValue(new Error('Missing key for job'));
    const gut = gescheitert(new BelegWiederholbar('INTERN').message);
    m.getFailed.mockResolvedValue([kaputt, gut]);
    expect(await lauf()).toMatchObject({ neuEingereiht: 1 });
    expect(m.warn).toHaveBeenCalledTimes(1);
    expect(m.reiche).toHaveBeenCalledTimes(1);
  });

  it('ohne fibu-Dienst weder Queue noch Datenbank', async () => {
    m.dienst.mockReturnValue(null);
    expect(await lauf()).toEqual({ backlog: 0 });
    expect(m.getFailed).not.toHaveBeenCalled();
    expect(m.reiche).not.toHaveBeenCalled();
  });
});
