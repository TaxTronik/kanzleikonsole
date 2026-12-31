// Fachkatalog: AUDIT-ARCHIVE-001, DSGVO-OPERATIONAL-RETENTION-001, FIBU-DIENST-001,
// TCMS-DIENST-001
// B14 (P-17): GET /api/health/detail — die admin-gegatete Health-Ausgabe meldet
// den Rückstand der Wartungsjobs (`maintenance`). Ohne Sitzung 401, ohne
// ADMIN/PARTNER 403, beides ohne Statuslesen. Ein Rückstand ist kein
// Dienstausfall: HTTP-Code und `status` folgen weiter nur den Diensten.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  session: null as null | { user: { tenantId: string; staffId: string; roles: string[] } },
  maintenance: vi.fn(),
  postgresOk: true,
  fibu: null as null | { ok: boolean; latencyMs?: number; error?: string },
  tcms: null as null | { ok: boolean; latencyMs?: number; error?: string },
}));

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/health/checks', () => ({
  checkPostgres: async () => ({ ok: h.postgresOk, latencyMs: 1 }),
  checkRedis: async () => ({ ok: true, latencyMs: 1 }),
  checkObjectStore: async () => ({ ok: true, latencyMs: 1 }),
  checkClamAV: async () => ({ ok: true, latencyMs: 1 }),
  checkLesedienst: async () => ({ ok: true, latencyMs: 1 }),
  checkSignalEngine: async () => null,
  checkFibu: async () => h.fibu,
  checkTcms: async () => h.tcms,
}));
vi.mock('@/server/settings/modules', () => ({
  readModules: async () => ({ signalEngine: false }),
}));
vi.mock('@/server/jobs/maintenance-backlog', () => ({
  getMaintenanceBacklogHealth: h.maintenance,
}));

import { GET } from '../route';

const MAINTENANCE = {
  status: 'alarm',
  jobs: [
    {
      queue: 'audit-rotate',
      readable: true,
      lastRunAt: '2026-10-04T03:12:00.000Z',
      backlog: 1_200,
      oldestPendingDueAt: '2026-09-28T03:00:00.000Z',
      oldestPendingAgeMs: 795_600_000,
      consecutiveRuns: 2,
      alarm: true,
      threshold: { consecutiveRuns: 3, maxOverdueMs: 604_800_000 },
    },
  ],
};

function session(roles: string[]) {
  return { user: { tenantId: 'tenant-1', staffId: 'staff-1', roles } };
}

beforeEach(() => {
  h.session = null;
  h.postgresOk = true;
  h.fibu = null;
  h.tcms = null;
  h.maintenance.mockReset();
  h.maintenance.mockResolvedValue(MAINTENANCE);
});

describe('GET /api/health/detail', () => {
  it('ohne Sitzung 401, ohne ADMIN/PARTNER 403 — der Rückstand wird dann nicht gelesen', async () => {
    expect((await GET()).status).toBe(401);
    h.session = session(['STAFF']);
    expect((await GET()).status).toBe(403);
    expect(h.maintenance).not.toHaveBeenCalled();
  });

  it.each([['ADMIN'], ['PARTNER']])(
    '%s erhält den Rückstand der Wartungsjobs; ein Alarm ändert den HTTP-Status nicht',
    async (role) => {
      h.session = session([role]);

      const res = await GET();

      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({ status: 'ok', maintenance: MAINTENANCE });
    },
  );

  it('ein Dienstausfall bleibt 503, der Rückstand steht trotzdem in der Antwort', async () => {
    h.session = session(['ADMIN']);
    h.postgresOk = false;

    const res = await GET();

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: 'degraded', maintenance: MAINTENANCE });
  });

  // fibu (F6): nur mit konfiguriertem Dienst ein Eintrag, mit festen Texten.
  it('fibu: ohne Dienst kein Eintrag; konfiguriert mit Status, gestört 503', async () => {
    h.session = session(['ADMIN']);
    let body = (await (await GET()).json()) as { services: Record<string, unknown> };
    expect(Object.keys(body.services).sort()).toEqual([
      'clamav',
      'lesedienst',
      'objectStore',
      'postgres',
      'redis',
    ]);

    h.fibu = { ok: true, latencyMs: 4 };
    body = (await (await GET()).json()) as { services: Record<string, unknown> };
    expect(body.services['fibu']).toEqual({ ok: true, latencyMs: 4 });

    h.fibu = { ok: false, error: 'fibu hat das Dienst-Token abgewiesen.' };
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      status: 'degraded',
      services: { fibu: { ok: false, error: 'fibu hat das Dienst-Token abgewiesen.' } },
    });
  });

  // Tax-CMS (Vollprüfung 2026-12-21, N114): wie fibu, vorher nirgends sichtbar.
  it('Tax-CMS: ohne Dienst kein Eintrag; konfiguriert mit Status, gestört 503', async () => {
    h.session = session(['ADMIN']);
    let body = (await (await GET()).json()) as { services: Record<string, unknown> };
    expect(body.services).not.toHaveProperty('tcms');

    h.tcms = { ok: true, latencyMs: 7 };
    body = (await (await GET()).json()) as { services: Record<string, unknown> };
    expect(body.services['tcms']).toEqual({ ok: true, latencyMs: 7 });

    h.tcms = { ok: false, error: 'TCMS hat das Dienst-Token abgewiesen.' };
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      status: 'degraded',
      services: { tcms: { ok: false, error: 'TCMS hat das Dienst-Token abgewiesen.' } },
    });
  });
});
