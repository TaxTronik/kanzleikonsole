// N3 / B14: Die öffentliche Health-Route (Reverse-Proxy, Docker-HEALTHCHECK,
// externer Uptime-Check) liefert nur den binären Dienststatus. Der Rückstand
// der Wartungsjobs steht ausschließlich in der admin-gegateten
// /api/health/detail und beeinflusst den Status hier nicht.
// fibu (F6, FIBU-DIENST-001): Mit konfiguriertem Dienst zählt checkFibu zur
// Bereitschaft, ohne fibu (checkFibu → null) bleibt alles wie bisher; nach
// außen nie ein Hinweis auf fibu. Der Portalprozess fragt fibu nicht: Sein Zugang
// (nur Akteursart MANDANT) bekommt auf /v1/health 403.
// Fachkatalog: FIBU-DIENST-001
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Status = { ok: boolean; latencyMs?: number; error?: string; hinweis?: string } | null;

const h = vi.hoisted(() => ({
  maintenance: vi.fn(),
  fibu: vi.fn<() => Promise<Status>>(),
  clamav: vi.fn<() => Promise<Status>>(),
}));

vi.mock('@/server/health/bereitschaft', () => ({
  checkPostgres: async () => ({ ok: true, latencyMs: 1 }),
  checkRedis: async () => ({ ok: true, latencyMs: 1 }),
  checkObjectStore: async () => ({ ok: true, latencyMs: 1 }),
  checkClamAV: h.clamav,
  checkFibu: h.fibu,
}));
vi.mock('@/server/jobs/maintenance-backlog', () => ({
  getMaintenanceBacklogHealth: h.maintenance,
}));

/** Die Route hält ein 5-s-Memo im Modul: je Fall frisch laden. */
async function get() {
  vi.resetModules();
  const { GET } = await import('../route');
  return GET();
}

beforeEach(() => {
  h.fibu.mockReset();
  h.fibu.mockResolvedValue(null);
  h.clamav.mockReset().mockResolvedValue({ ok: true, latencyMs: 1 });
});
afterEach(() => vi.unstubAllEnvs());

describe('GET /api/health', () => {
  it('liefert nur Status und Zeitstempel, ohne Wartungsrückstand', async () => {
    const res = await get();

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['status', 'timestamp']);
    expect(body['status']).toBe('ok');
    expect(h.maintenance).not.toHaveBeenCalled();
    expect(h.fibu).toHaveBeenCalledTimes(1);
  });

  it('fibu konfiguriert und gesund: ok; gestört: 503 degraded, ohne Einzelheiten nach außen', async () => {
    h.fibu.mockResolvedValue({ ok: true, latencyMs: 2 });
    let res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok' });

    // Ein lesbarer Dienst mit anderem Vertragsstand ist bereit; der Hinweis steht nur im Detail.
    h.fibu.mockResolvedValue({ ok: true, latencyMs: 2, hinweis: 'fibu hat …' });
    res = await get();
    expect(res.status).toBe(200);
    expect(Object.keys((await res.json()) as object).sort()).toEqual(['status', 'timestamp']);

    h.fibu.mockResolvedValue({ ok: false, error: 'fibu nicht erreichbar.' });
    res = await get();
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['status', 'timestamp']);
    expect(body['status']).toBe('degraded');
    expect(JSON.stringify(body)).not.toMatch(/fibu/i);
  });

  it.each([
    { rolle: 'kanzlei', aufrufe: 1, status: 503 },
    { rolle: 'portal', aufrufe: 0, status: 200 },
  ])('gestörtes fibu im Prozess $rolle: $aufrufe Abfragen, $status', async (fall) => {
    vi.stubEnv('TAXTRONIK_PROZESS', fall.rolle);
    h.fibu.mockResolvedValue({ ok: false, error: 'fibu lässt diesen Zugang nicht zu.' });
    const res = await get();
    expect(res.status).toBe(fall.status);
    expect(h.fibu).toHaveBeenCalledTimes(fall.aufrufe);
  });

  it.each([
    { rolle: 'kanzlei', aufrufe: 1, status: 503 },
    { rolle: 'portal', aufrufe: 0, status: 200 },
  ])('gestörter Virenscanner im Prozess $rolle: $aufrufe Abfragen, $status', async (fall) => {
    vi.stubEnv('TAXTRONIK_PROZESS', fall.rolle);
    h.clamav.mockResolvedValue({ ok: false, error: 'connect ECONNREFUSED' });
    const res = await get();
    expect(res.status).toBe(fall.status);
    expect(h.clamav).toHaveBeenCalledTimes(fall.aufrufe);
  });

  it('ohne fibu (checkFibu → null) bleibt der Status wie bisher', async () => {
    h.fibu.mockResolvedValue(null);
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok' });
  });
});
