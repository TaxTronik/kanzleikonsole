// Fachkatalog: FIBU-NACHWEIS-001, FIBU-DIENST-001
// =============================================================================
// FP-A5-02, FP-A9-02: Die fibu-Jobs melden ihren Rückstand im Job-Ergebnis als
// `backlog` (Zahl). Die Seite /staff/admin/jobs liest genau dieses Feld
// (readBacklog in apps/web/src/server/jobs/queue-status.ts). Die Abläufe selbst
// belegen die DB-Tests der Kerne.
// =============================================================================
import { describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ abholen: vi.fn(), stammdaten: vi.fn(), melde: vi.fn() }));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../prisma-owner', () => ({ prismaOwner: {} }));
vi.mock('../../module-gate', () => ({ isWorkerFibuActive: vi.fn() }));
vi.mock('../../tenant-context', () => ({ withWorkerTenantContext: vi.fn() }));
vi.mock('../../fibu/dienst', () => ({
  fibuAbholdienst: () => null,
  fibuStammdatendienst: () => null,
}));
vi.mock('../../fibu/ablage', () => ({ konsolenSpeicher: () => ({}) }));
vi.mock('../fibu-abholung', () => ({ holeFibuAbholungenAb: m.abholen }));
vi.mock('../fibu-stammdaten', () => ({
  gleicheFibuStammdatenAb: m.stammdaten,
  meldeZustaende: m.melde,
}));

import { processors } from './mocks/bullmq';
import { fibuAbholDeps } from '../fibu-abholung-holen';
import '../fibu-stammdaten-abgleichen';
import { fibuStammdatenDeps } from '../fibu-stammdaten-deps';

describe('Rückstand der fibu-Jobs im Job-Ergebnis', () => {
  it.each([
    ['fibu-abholung', m.abholen],
    ['fibu-stammdaten', m.stammdaten],
  ])('%s: `backlog` ist der Rückstand des Laufs', async (queue, kern) => {
    kern.mockResolvedValue({ fehler: 0, rueckstand: 7 });
    await expect(processors.get(queue)!({ data: {} })).resolves.toMatchObject({ backlog: 7 });
  });

  it('Abholung meldet den Zustand über denselben Merker wie der Abgleich', async () => {
    const lauf = { tenantId: 't' } as never;
    m.melde.mockResolvedValue({ gesendet: 0, fehler: 0 });
    await fibuAbholDeps().meldeZustand(lauf);
    expect(m.melde).toHaveBeenCalledWith(expect.anything(), lauf);
    expect(m.melde.mock.calls[0]![0].gesendet).toBe(fibuStammdatenDeps().gesendet);
  });
});
