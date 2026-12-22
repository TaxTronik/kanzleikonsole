// Fachkatalog: MAIL-OUTBOX-001.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  zustellen: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('@taxtronik/config', () => ({ portalBaseUrl: 'https://portal.example.com' }));
vi.mock('../../queues', () => ({ connection: {}, queues: {} }));
vi.mock('../../logger', () => ({ log: h.log }));
vi.mock('../../module-gate', () => ({ isWorkerTcmsActive: vi.fn() }));
vi.mock('../../notify', () => ({ notify: vi.fn() }));
vi.mock('../../prisma-owner', () => ({ prismaOwner: {} }));
vi.mock('../../tcms/dienst', () => ({ tcmsPostausgang: vi.fn() }));
vi.mock('../../tenant-context', () => ({ withWorkerTenantContext: vi.fn() }));
vi.mock('../tcms-nachrichten', () => ({ stelleTcmsNachrichtenZu: h.zustellen }));

import { processors } from './mocks/bullmq';
import '../tcms-nachrichten-zustellen';

const lauf = () => processors.get('tcms-nachrichten-zustellen')!({ data: {} });
const ergebnis = (fehler: number) => ({
  abgerufen: 2,
  fehler,
  bereinigt: 0,
  meldungenBereinigt: 0,
});

describe('tcms-nachrichten-zustellen: Ausgang des Laufs', () => {
  beforeEach(() => vi.clearAllMocks());

  it('gibt ohne Fehler die Zähler zurück', async () => {
    h.zustellen.mockResolvedValue(ergebnis(0));
    await expect(lauf()).resolves.toEqual(ergebnis(0));
  });

  // Der Kern stellt je Tenant und Mitteilung getrennt zu und zählt die Fehler.
  it('scheitert nach dem Lauf, wenn Tenants oder Mitteilungen gescheitert sind', async () => {
    h.zustellen.mockResolvedValue(ergebnis(2));
    await expect(lauf()).rejects.toThrow('tcms-nachrichten-zustellen: 2 Fehler');
    expect(h.log.info).toHaveBeenCalledWith(ergebnis(2), 'tcms-nachrichten-zustellen: done');
  });
});
