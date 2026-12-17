// Fachkatalog: FIBU-NACHWEIS-001
// =============================================================================
// fibu-Anbindung F6: Verdrahtung des Jobs fibu-belege. Endgültige Ablehnungen
// enden als UnrecoverableError (BullMQ wiederholt nicht), Ausfälle bleiben
// wiederholbar; der letzte Versuch folgt aus attemptsMade und attempts. Den
// Ablauf selbst belegt fibu-belege-db.test.ts gegen PostgreSQL.
// =============================================================================
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ reiche: vi.fn() }));

vi.mock('bullmq', async () => ({
  ...(await import('./mocks/bullmq')),
  UnrecoverableError: class UnrecoverableError extends Error {
    constructor(message?: string) {
      super(message);
      this.name = 'UnrecoverableError';
    }
  },
}));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../prisma-owner', () => ({ prismaOwner: {} }));
vi.mock('../../module-gate', () => ({ isWorkerFibuActive: vi.fn() }));
vi.mock('../../fibu/dienst', () => ({ fibuBelegdienst: () => null }));
vi.mock('@taxtronik/db', () => ({ withSystemContext: vi.fn() }));
vi.mock('@taxtronik/storage', () => ({
  MAX_UPLOAD_BYTES: 25 * 1024 * 1024,
  StoredObjectError: class StoredObjectError extends Error {},
  fetchVerifiedObjectBytes: vi.fn(),
}));
vi.mock('../fibu-belege', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  reicheBelegEin: m.reiche,
}));

import { UnrecoverableError } from 'bullmq';
import { processors } from './mocks/bullmq';
import { BelegEndgueltig, BelegWiederholbar } from '../fibu-belege';
import '../fibu-belege-einreichen';

const verarbeite = (attemptsMade: number) =>
  processors.get('fibu-belege')!({ data: { tenantId: 't' }, attemptsMade, opts: { attempts: 8 } });

beforeEach(() => {
  m.reiche.mockReset();
});

describe('fibu-belege: Verdrahtung', () => {
  it('endgültig → UnrecoverableError mit fester Meldung, kein Retry', async () => {
    m.reiche.mockRejectedValue(new BelegEndgueltig('IDEMPOTENZ_ABWEICHUNG'));
    const fehler = await verarbeite(0).catch((e: unknown) => e);
    expect(fehler).toBeInstanceOf(UnrecoverableError);
    expect((fehler as Error).message).toBe(
      'fibu-belege: endgültig nicht übergeben (IDEMPOTENZ_ABWEICHUNG)',
    );
  });

  it('wiederholbar bleibt wiederholbar; letzter Versuch nach sieben gescheiterten', async () => {
    m.reiche.mockRejectedValue(new BelegWiederholbar('DIENST'));
    const fehler = await verarbeite(3).catch((e: unknown) => e);
    expect(fehler).toBeInstanceOf(BelegWiederholbar);
    expect(fehler).not.toBeInstanceOf(UnrecoverableError);
    expect(m.reiche).toHaveBeenLastCalledWith(
      expect.anything(),
      { tenantId: 't' },
      {
        letzterVersuch: false,
      },
    );
    await verarbeite(7).catch(() => undefined);
    expect(m.reiche).toHaveBeenLastCalledWith(
      expect.anything(),
      { tenantId: 't' },
      {
        letzterVersuch: true,
      },
    );
  });

  it('Erfolg: das Ergebnis (nur Codes und Zähler) wird zum Job-Ergebnis', async () => {
    m.reiche.mockResolvedValue({ ergebnis: 'BEREITS_ANGENOMMEN' });
    await expect(verarbeite(0)).resolves.toEqual({ ergebnis: 'BEREITS_ANGENOMMEN' });
  });
});
