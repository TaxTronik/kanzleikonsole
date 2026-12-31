// @vitest-environment jsdom
// Integrationsseite: Signal-Embedding-Status nur bei aktivem Modul und
// erreichbarer Engine laden (B-08, Welle 15, ersetzt die Quelltextprüfung aus
// signal-embedding-card-structure.test.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderServer } from '@/__tests__/render-helpers';

const h = vi.hoisted(() => ({
  modules: { signalEngine: true } as Record<string, boolean>,
  signalEngine: { ok: true } as { ok: boolean } | null,
  tcms: null as { ok: boolean; latencyMs?: number; error?: string; hinweis?: string } | null,
  fibu: null as {
    status: { ok: boolean; latencyMs?: number; error?: string };
    worker: { status: string; zuletzt: string | null } | null;
    stoerungen: Array<Record<string, unknown>>;
  } | null,
  config: {
    riskLayerConfig: { url: 'http://signal:8000', operatorToken: 'op' } as null | {
      url: string;
      operatorToken?: string;
    },
  },
  embeddingStatus: vi.fn(),
  warn: vi.fn(),
  cards: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: vi.fn(async () => ({
    user: { tenantId: 'tenant-1', staffId: 'staff-1', roles: ['ADMIN'] },
  })),
}));
vi.mock('@taxtronik/config', () => ({
  env: {
    S3_ENDPOINT: 'http://minio:9000',
    REDIS_URL: 'redis://redis:6379',
    CLAMAV_HOST: 'clamav',
    CLAMAV_PORT: 3310,
    NEXTAUTH_URL: 'https://kanzlei.example',
    AUTH_SECRET: 'Synthetisches-Sitzungsgeheimnis-9Z',
  },
  get riskLayerConfig() {
    return h.config.riskLayerConfig;
  },
}));
vi.mock('@taxtronik/risk-layer', () => ({
  RiskLayerClient: class {
    embeddingStatus = h.embeddingStatus;
  },
}));
vi.mock('@/server/settings/smtp', () => ({
  getSmtpStatus: vi.fn(async () => ({ fromDb: false })),
}));
vi.mock('@/server/health/checks', () => ({
  checkPostgres: vi.fn(async () => ({ ok: true })),
  checkRedis: vi.fn(async () => ({ ok: true })),
  checkObjectStore: vi.fn(async () => ({ ok: true })),
  checkClamAV: vi.fn(async () => ({ ok: true })),
  checkLesedienst: vi.fn(async () => ({ ok: true })),
  checkN8nForTenant: vi.fn(async () => ({ ok: false, url: null, source: 'none' })),
  checkTsaForTenant: vi.fn(async () => ({ ok: true, url: null, source: 'none' })),
  checkSignalEngine: vi.fn(async () => h.signalEngine),
  checkTcms: vi.fn(async () => h.tcms),
  fibuDienstStand: vi.fn(async () => h.fibu),
}));
vi.mock('@/server/settings/modules', () => ({ readModules: vi.fn(async () => h.modules) }));
vi.mock('@/server/logger', () => ({ log: { warn: h.warn } }));
vi.mock('../signal-embedding-card', () => ({
  SignalEmbeddingCard: (props: Record<string, unknown>) => {
    h.cards.push(props);
    return null;
  },
}));

import IntegrationsSettingsPage from '../page';

const STATUS = { ok: true, engineVersion: '0.1.0' };

async function renderPage() {
  return renderServer(IntegrationsSettingsPage());
}

beforeEach(() => {
  vi.clearAllMocks();
  h.cards.length = 0;
  h.modules = { signalEngine: true };
  h.signalEngine = { ok: true };
  h.tcms = null;
  h.fibu = null;
  h.config.riskLayerConfig = { url: 'http://signal:8000', operatorToken: 'op' };
  h.embeddingStatus.mockResolvedValue(STATUS);
});

describe('Integrationsseite: Geheimnisse der Server-Umgebung', () => {
  it('zeigt von AUTH_SECRET nur, dass es gesetzt ist', async () => {
    await renderPage();
    const eintrag = [...document.querySelectorAll('dt')].find(
      (element) => element.textContent === 'AUTH_SECRET',
    );
    expect(eintrag?.nextElementSibling?.textContent).toBe('gesetzt');
    expect(document.body.textContent).not.toContain('Synt');
  });
});

// Fachkatalog: TCMS-DIENST-001 (Vollprüfung 2026-12-21, N114)
describe('Integrationsseite: Tax-CMS', () => {
  const zeile = () =>
    [...document.querySelectorAll('li')].find((li) => li.textContent?.includes('Tax-CMS'))
      ?.textContent;

  it('ohne Dienst und ohne Modul keine Zeile', async () => {
    await renderPage();
    expect(zeile()).toBeUndefined();
  });

  it('Modul an, Dienst nicht konfiguriert: Hinweis statt Fehler', async () => {
    h.modules = { signalEngine: false, tcms: true };
    await renderPage();
    expect(zeile()).toContain('Nicht konfiguriert');
    expect(zeile()).toContain('TCMS_DEPLOYMENT');
  });

  it('konfiguriert: erreichbar mit Dauer bzw. fester Fehlertext', async () => {
    h.tcms = { ok: true, latencyMs: 7 };
    await renderPage();
    expect(zeile()).toContain('Erreichbar(7 ms)');
    document.body.innerHTML = '';
    h.tcms = { ok: false, error: 'TCMS hat das Dienst-Token abgewiesen.' };
    await renderPage();
    expect(zeile()).toContain('Fehler');
    expect(zeile()).toContain('TCMS hat das Dienst-Token abgewiesen.');
  });

  it('anderer Vertragsstand: Hinweis mit der älteren Seite statt „Erreichbar“', async () => {
    const hinweis = 'Die Konsole hat einen älteren Vertragsstand als TCMS.';
    h.tcms = { ok: true, latencyMs: 7, hinweis };
    await renderPage();
    expect(zeile()).toContain('Vertragsstand abweichend');
    expect(zeile()).toContain(hinweis);
    expect(zeile()).not.toContain('Erreichbar(');
  });
});

// Fachkatalog: FIBU-DIENST-001 (P18)
describe('Integrationsseite: Finanzbuchführung', () => {
  const zeile = () =>
    [...document.querySelectorAll('li')].find((li) => li.textContent?.includes('fibu'));
  const AKTIV = { status: 'AKTIV', zuletzt: '2026-12-21T23:30:00.000Z' };

  it('P18: ohne Dienst und ohne Modul keine Zeile, mit Modul ein Hinweis', async () => {
    await renderPage();
    expect(zeile()).toBeUndefined();
    document.body.innerHTML = '';
    h.modules = { signalEngine: false, fibu: true };
    await renderPage();
    expect(zeile()?.textContent).toContain('Nicht konfiguriert');
    expect(zeile()?.textContent).toContain('FIBU_DEPLOYMENT');
  });

  it('P18: erreichbar mit Dauer bzw. fester Fehlertext', async () => {
    h.fibu = { status: { ok: true, latencyMs: 9 }, worker: AKTIV, stoerungen: [] };
    await renderPage();
    expect(zeile()?.textContent).toContain('Erreichbar(9 ms)');
    expect(zeile()?.querySelector('a')?.getAttribute('href')).toBe('/staff/admin/jobs');
    document.body.innerHTML = '';
    h.fibu = {
      status: { ok: false, error: 'fibu nicht erreichbar.' },
      worker: null,
      stoerungen: [],
    };
    await renderPage();
    expect(zeile()?.textContent).toContain('Fehler');
    expect(zeile()?.textContent).toContain('fibu nicht erreichbar.');
  });

  it('P18: gestörter Worker trotz erreichbarem Dienst nicht als „Erreichbar“', async () => {
    h.fibu = {
      status: { ok: true, latencyMs: 9 },
      worker: AKTIV,
      stoerungen: [
        {
          bereich: 'PLANER',
          code: 'ZEITLIMIT',
          seit: '2026-12-21T23:30:00.000Z',
          versuche: 12,
          kanzleien: 2,
        },
      ],
    };
    await renderPage();
    const text = zeile()?.textContent;
    expect(text).toContain('Worker gestört');
    expect(text).not.toContain('Erreichbar(');
    expect(text).toContain('Planung von Aufträgen');
    expect(text).toContain('22.12.26');
    expect(text).toContain('12 Fehlversuche');
    expect(text).toContain('2 Kanzleien');
    expect(text).toContain('ZEITLIMIT');
  });

  it('P18: stehender Worker trotz erreichbarem Dienst nicht als „Erreichbar“', async () => {
    h.fibu = {
      status: { ok: true, latencyMs: 9 },
      worker: { ...AKTIV, status: 'UEBERFAELLIG' },
      stoerungen: [],
    };
    await renderPage();
    const text = zeile()?.textContent;
    expect(text).toContain('Worker meldet sich nicht');
    expect(text).toContain('zuletzt am 22.12.26');
    expect(text).not.toContain('Erreichbar(');
  });
});

describe('Integrationsseite: Signal-Embedding', () => {
  it('lädt und zeigt den Status bei aktivem Modul und erreichbarer Engine', async () => {
    await renderPage();
    expect(h.embeddingStatus).toHaveBeenCalledOnce();
    expect(h.cards).toEqual([
      { status: STATUS, statusUnavailable: false, operatorConfigured: true },
    ]);
  });

  it('zeigt die Karte ohne Signal-Modul gar nicht und fragt die Engine nicht', async () => {
    h.modules = { signalEngine: false };
    await renderPage();
    expect(h.embeddingStatus).not.toHaveBeenCalled();
    expect(h.cards).toEqual([]);
  });

  it.each([
    ['nicht erreichbarer Engine', () => (h.signalEngine = { ok: false })],
    ['fehlendem Health-Ergebnis', () => (h.signalEngine = null)],
    ['fehlender Konfiguration', () => (h.config.riskLayerConfig = null)],
  ])('meldet den Status bei %s als nicht verfügbar, ohne ihn zu laden', async (_case, arrange) => {
    arrange();
    await renderPage();
    expect(h.embeddingStatus).not.toHaveBeenCalled();
    expect(h.cards).toEqual([expect.objectContaining({ status: null, statusUnavailable: true })]);
  });

  it('bleibt bei einem Fehler der Engine erreichbar und protokolliert nur serverseitig', async () => {
    h.embeddingStatus.mockRejectedValueOnce(new Error('ECONNRESET signal:8000'));
    await renderPage();
    expect(h.cards).toEqual([expect.objectContaining({ status: null, statusUnavailable: true })]);
    expect(h.warn).toHaveBeenCalledOnce();
    expect(document.body.textContent).not.toContain('ECONNRESET');
  });
});
