import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redis: vi.fn(),
  s3Send: vi.fn(),
  health: vi.fn(),
  riskLayerClient: vi.fn(),
  safeFetch: vi.fn(),
  tsaTimestamp: vi.fn(),
  tsaVerify: vi.fn(),
  withTenantContext: vi.fn(),
  tx: {
    n8nConnection: { findUnique: vi.fn() },
    tenantSetting: { findUnique: vi.fn() },
  },
  env: {
    REDIS_URL: 'redis://localhost:6379',
    S3_ENDPOINT: 'http://localhost:8333',
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY: 'test',
    S3_SECRET_KEY: 'test',
    CLAMAV_HOST: 'localhost',
    CLAMAV_PORT: 3310,
    N8N_WEBHOOK_BASE_URL: '',
    TIMESTAMP_AUTHORITY_URL: '',
  },
  riskLayerConfig: {
    url: 'http://127.0.0.1:8000',
    token: 'test-token',
  },
  tcmsClient: vi.fn(),
  fibuClient: vi.fn(),
}));

vi.mock('@/server/redis', () => ({ getRedis: mocks.redis }));
vi.mock('@taxtronik/storage/client', () => ({ getS3Client: () => ({ send: mocks.s3Send }) }));
vi.mock('@taxtronik/config', () => ({
  env: mocks.env,
  riskLayerConfig: mocks.riskLayerConfig,
}));

vi.mock('@taxtronik/db', () => ({
  prisma: {},
  withTenantContext: mocks.withTenantContext,
}));

vi.mock('@taxtronik/evidence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/evidence')>()),
  createRfc3161Adapter: vi.fn(() => ({
    timestamp: mocks.tsaTimestamp,
    verify: mocks.tsaVerify,
  })),
}));

vi.mock('@taxtronik/risk-layer', () => ({
  RiskLayerClient: mocks.riskLayerClient,
}));

vi.mock('@/server/http/ssrf-guard', () => ({
  safeFetchN8n: mocks.safeFetch,
}));

vi.mock('@/server/tcms/dienst', () => ({ tcmsClient: mocks.tcmsClient }));
vi.mock('@/server/fibu/dienst', () => ({ fibuClient: mocks.fibuClient }));

import {
  TcmsNichtAuthentifiziert,
  TcmsNichtVerfuegbar,
  TcmsNichtZugelassen,
  TcmsProtokollFehler,
} from '@taxtronik/tcms-client';
import { mitLesedienst } from '@taxtronik/lesedienst/testing';
import {
  FibuNichtAuthentifiziert,
  FibuNichtVerfuegbar,
  FibuNichtZugelassen,
  FibuProtokollFehler,
} from '@taxtronik/fibu-client';
import {
  checkFibu,
  checkLesedienst,
  fibuDienstStand,
  checkN8nForTenant,
  checkObjectStore,
  checkRedis,
  checkSignalEngine,
  checkTcms,
  checkTsaForTenant,
} from '../checks';

describe('readiness', () => {
  it('requires an authenticated Redis PONG', async () => {
    const ping = vi.fn().mockResolvedValueOnce('PONG').mockRejectedValueOnce(new Error('NOAUTH'));
    mocks.redis.mockReturnValue({ ping });
    await expect(checkRedis()).resolves.toMatchObject({ ok: true });
    await expect(checkRedis()).resolves.toMatchObject({ ok: false, error: 'NOAUTH' });
    mocks.redis.mockReturnValue(null);
    await expect(checkRedis()).resolves.toMatchObject({ ok: false });
  });

  it('uses the shared object-store connection with a probe deadline', async () => {
    mocks.s3Send.mockResolvedValue({});
    await expect(checkObjectStore()).resolves.toMatchObject({ ok: true });
    expect(mocks.s3Send).toHaveBeenCalledWith(expect.anything(), {
      abortSignal: expect.any(AbortSignal),
    });
  });
});

describe('checkLesedienst', () => {
  mitLesedienst();

  it('meldet Bereitschaft und Ausfall des Dienstes', async () => {
    await expect(checkLesedienst()).resolves.toMatchObject({ ok: true });
    const dienst = process.env.LESEDIENST_URL;
    process.env.LESEDIENST_URL = 'http://127.0.0.1:1';
    const ausfall = await checkLesedienst();
    process.env.LESEDIENST_URL = dienst;
    expect(ausfall).toMatchObject({ ok: false, error: expect.any(String) });
  });
});

describe('checkTsaForTenant', () => {
  beforeEach(() => {
    mocks.env.TIMESTAMP_AUTHORITY_URL = '';
    mocks.tsaTimestamp.mockReset().mockResolvedValue({
      timestampedAt: new Date().toISOString(),
      tsaResponseBlob: Buffer.from('trusted-token'),
    });
    mocks.tsaVerify.mockReset().mockResolvedValue(true);
    mocks.tx.tenantSetting.findUnique.mockReset().mockResolvedValue(null);
    mocks.withTenantContext
      .mockReset()
      .mockImplementation(async (_ctx: unknown, callback: (tx: typeof mocks.tx) => unknown) =>
        callback(mocks.tx),
      );
  });

  it('prüft ohne Override denselben GlobalSign-Default wie der Worker', async () => {
    await expect(checkTsaForTenant('tenant-1')).resolves.toMatchObject({
      ok: true,
      source: 'default',
      url: 'http://timestamp.globalsign.com/tsa/r6advanced1',
    });
    expect(mocks.tsaTimestamp).toHaveBeenCalledTimes(1);
    const payload = mocks.tsaTimestamp.mock.calls[0]![0] as Buffer;
    expect(mocks.tsaVerify).toHaveBeenCalledWith(payload, Buffer.from('trusted-token'));
  });

  it('bevorzugt die kanzleispezifische TSA', async () => {
    mocks.tx.tenantSetting.findUnique.mockResolvedValue({
      value: { providerId: 'custom', customUrl: 'https://custom-tsa.example.test/tsr' },
    });

    await expect(checkTsaForTenant('tenant-1')).resolves.toMatchObject({
      ok: true,
      source: 'tenant',
      url: 'https://custom-tsa.example.test/tsr',
    });
  });

  it('meldet einen granted, aber nicht trust-verankerten Token als ungesund', async () => {
    mocks.tsaVerify.mockResolvedValue(false);

    await expect(checkTsaForTenant('tenant-1')).resolves.toMatchObject({
      ok: false,
      source: 'default',
      error: expect.stringContaining('Trust-Anchor'),
    });
    expect(mocks.tsaTimestamp).toHaveBeenCalledTimes(1);
    expect(mocks.tsaVerify).toHaveBeenCalledTimes(1);
  });
});

describe('checkN8nForTenant', () => {
  beforeEach(() => {
    mocks.env.N8N_WEBHOOK_BASE_URL = '';
    mocks.safeFetch.mockReset();
    mocks.tx.n8nConnection.findUnique.mockReset().mockResolvedValue(null);
    mocks.tx.tenantSetting.findUnique.mockReset().mockResolvedValue(null);
    mocks.withTenantContext
      .mockReset()
      .mockImplementation(async (_ctx: unknown, callback: (tx: typeof mocks.tx) => unknown) =>
        callback(mocks.tx),
      );
  });

  it.each(['http://localhost:5678/webhook', 'http://[::1]:5678/webhook'])(
    'ordnet die alte Loopback-ENV-Vorgabe %s als Migrationszustand ein',
    async (url) => {
      mocks.env.N8N_WEBHOOK_BASE_URL = url;

      await expect(checkN8nForTenant('tenant-1')).resolves.toEqual({
        ok: false,
        url,
        source: 'env',
        legacyMigrationRequired: true,
      });
      expect(mocks.safeFetch).not.toHaveBeenCalled();
    },
  );

  it('erkennt auch eine alte Kanzlei-Einstellung als Migrationsquelle', async () => {
    mocks.tx.tenantSetting.findUnique.mockResolvedValue({
      value: { webhookBaseUrl: 'http://localhost:5678/webhook' },
    });

    await expect(checkN8nForTenant('tenant-1')).resolves.toMatchObject({
      source: 'legacy-setting',
      legacyMigrationRequired: true,
    });
    expect(mocks.safeFetch).not.toHaveBeenCalled();
  });

  it('prüft eine öffentliche Legacy-Vorgabe weiterhin per safeFetch', async () => {
    mocks.env.N8N_WEBHOOK_BASE_URL = 'https://n8n.example.test/webhook/workflow';
    mocks.safeFetch.mockResolvedValue({
      ok: true,
      text: vi.fn().mockResolvedValue('ok'),
    });

    await expect(checkN8nForTenant('tenant-1')).resolves.toMatchObject({
      ok: true,
      source: 'env',
    });
    expect(mocks.safeFetch).toHaveBeenCalledWith(
      'https://n8n.example.test/healthz',
      'health',
      expect.objectContaining({ redirect: 'error' }),
    );
  });

  it('lässt normalisierte Loopback-Verbindungen weiterhin am SSRF-Guard scheitern', async () => {
    mocks.tx.n8nConnection.findUnique.mockResolvedValue({
      enabled: true,
      routingMode: 'EXPLICIT',
      uiBaseUrl: null,
      apiBaseUrl: 'http://localhost:5678/api/v1',
      webhookBaseUrl: null,
      endpoints: [],
    });
    mocks.safeFetch.mockRejectedValue(
      new Error('Hostname löst auf eine private/reservierte Adresse auf: ::1'),
    );

    const result = await checkN8nForTenant('tenant-1');

    expect(result).toMatchObject({
      ok: false,
      source: 'tenant',
      error: expect.stringContaining('private/reservierte Adresse'),
    });
    expect(result).not.toHaveProperty('legacyMigrationRequired');
    expect(mocks.safeFetch).toHaveBeenCalledTimes(1);
  });
});

describe('checkSignalEngine', () => {
  beforeEach(() => {
    mocks.riskLayerConfig.url = 'http://127.0.0.1:8000';
    mocks.health.mockReset().mockResolvedValue({ ok: true });
    mocks.riskLayerClient.mockReset().mockImplementation(function RiskLayerClientMock() {
      return { health: mocks.health };
    });
    mocks.safeFetch.mockReset();
  });

  it('nutzt den trusted RiskLayerClient statt safeFetch, damit interne IPs erlaubt sind', async () => {
    await expect(checkSignalEngine()).resolves.toMatchObject({ ok: true });

    expect(mocks.riskLayerClient).toHaveBeenCalledWith({ config: mocks.riskLayerConfig });
    expect(mocks.health).toHaveBeenCalledTimes(1);
    expect(mocks.safeFetch).not.toHaveBeenCalled();
  });

  it('meldet Engine ok=false als Fehler', async () => {
    mocks.health.mockResolvedValueOnce({ ok: false });

    await expect(checkSignalEngine()).resolves.toMatchObject({
      ok: false,
      error: 'Engine meldet ok=false',
    });
  });

  it('erklaert fetch failed bei Loopback-URL aus Container-Sicht', async () => {
    const err = new TypeError('fetch failed') as Error & { cause?: { code: string } };
    err.cause = { code: 'ECONNREFUSED' };
    mocks.health.mockRejectedValueOnce(err);

    const result = await checkSignalEngine();

    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining('RISK_LAYER_URL zeigt auf 127.0.0.1:8000'),
    });
    expect(result?.error).toContain('Docker-Container');
    expect(result?.error).toContain('http://risk-layer:8000');
  });

  it('meldet Transportfehler bei Service-DNS ohne Loopback-Hinweis', async () => {
    mocks.riskLayerConfig.url = 'http://risk-layer:8000';
    mocks.health.mockRejectedValueOnce(new TypeError('fetch failed'));

    await expect(checkSignalEngine()).resolves.toEqual({
      ok: false,
      error: 'Signal-Engine nicht erreichbar. Pruefe Container, RISK_LAYER_URL und Bearer-Token.',
    });
  });
});

// TCMS Stufe 2: Health-Check ohne Details nach außen.
describe('checkTcms', () => {
  const health = vi.fn();
  beforeEach(() => {
    health.mockReset();
    mocks.tcmsClient.mockReset().mockReturnValue({ health });
  });

  it('liefert null, wenn das TCMS nicht konfiguriert ist', async () => {
    mocks.tcmsClient.mockReturnValue(null);
    await expect(checkTcms()).resolves.toBeNull();
  });

  it('meldet ok mit Latenz, ohne Version oder Details', async () => {
    health.mockResolvedValue({
      daten: { version: '0.1.0', datenbank: 'ok' },
      vertrag: 'GLEICH',
      status: 200,
    });
    const status = await checkTcms();
    expect(status).toEqual({ ok: true, latencyMs: expect.any(Number) });
    expect(health).toHaveBeenCalledWith({ zeitlimitMs: 3000 });
  });

  it('meldet Fehler nur mit festen Texten', async () => {
    const faelle: Array<[unknown, string]> = [
      [{ daten: { version: '0.1.0', datenbank: 'fehler' } }, 'TCMS meldet einen Datenbankfehler.'],
      [new TcmsNichtAuthentifiziert({ status: 401 }), 'TCMS hat das Dienst-Token abgewiesen.'],
      [
        new TcmsNichtZugelassen({ status: 403 }),
        'TCMS lässt diesen Zugang nicht zu. Bitte Dienst-Token und Schlüssel prüfen.',
      ],
      [new TcmsNichtVerfuegbar('ZEITLIMIT'), 'TCMS hat nicht rechtzeitig geantwortet.'],
      [
        new TcmsNichtVerfuegbar('TRANSPORT', { systemCode: 'ECONNREFUSED' }),
        'TCMS nicht erreichbar.',
      ],
      [
        new TcmsProtokollFehler('SCHEMA', { pfade: ['daten.host'] }),
        'TCMS-Healthcheck fehlgeschlagen.',
      ],
      [
        new Error('Verbindung zu http://geheim.intern:3200 fehlgeschlagen'),
        'TCMS-Healthcheck fehlgeschlagen.',
      ],
    ];
    for (const [ergebnis, text] of faelle) {
      if (ergebnis instanceof Error) health.mockRejectedValue(ergebnis);
      else health.mockResolvedValue(ergebnis);
      expect(await checkTcms()).toEqual({ ok: false, error: text });
    }
    mocks.tcmsClient.mockImplementation(() => {
      throw new Error('[config] TCMS_URL: geheimer-wert');
    });
    expect(await checkTcms()).toEqual({ ok: false, error: 'TCMS-Healthcheck fehlgeschlagen.' });
  });
});

// F5 (ADR 0016): Health-Check von fibu ohne Details nach außen.
// Fachkatalog: FIBU-DIENST-001
describe('checkFibu', () => {
  const health = vi.fn();
  const WORKER = {
    status: 'AKTIV',
    zuletzt: '2026-12-22T09:00:00.000Z',
    letzterDurchlauf: '2026-12-22T09:00:00.000Z',
    aktiv: 1,
  };
  beforeEach(() => {
    health.mockReset();
    mocks.fibuClient.mockReset().mockReturnValue({ health });
  });

  it('liefert null, wenn fibu nicht konfiguriert ist', async () => {
    mocks.fibuClient.mockReturnValue(null);
    await expect(checkFibu()).resolves.toBeNull();
  });

  it('meldet ok mit Latenz, ohne Version oder Details', async () => {
    health.mockResolvedValue({
      daten: { version: '0.1.0', datenbank: 'ok', worker: WORKER },
      vertrag: 'GLEICH',
      status: 200,
    });
    expect(await checkFibu()).toEqual({ ok: true, latencyMs: expect.any(Number) });
    expect(health).toHaveBeenCalledWith({ zeitlimitMs: 3000 });
  });

  it('P18: reicht anhaltende Störungen des Workers weiter, ohne die Bereitschaft zu ändern', async () => {
    const stoerung = {
      bereich: 'PLANER',
      code: 'ZEITLIMIT',
      seit: '2026-12-22T09:05:00.000Z',
      versuche: 12,
      kanzleien: 2,
    };
    health.mockResolvedValue({
      daten: {
        version: '0.1.0',
        datenbank: 'ok',
        worker: { ...WORKER, stoerungen: [stoerung] },
      },
      vertrag: 'GLEICH',
    });
    expect(await fibuDienstStand()).toEqual({
      status: { ok: true, latencyMs: expect.any(Number) },
      worker: { status: 'AKTIV', zuletzt: '2026-12-22T09:00:00.000Z' },
      stoerungen: [stoerung],
    });
    expect(await checkFibu()).toEqual({ ok: true, latencyMs: expect.any(Number) });
    mocks.fibuClient.mockReturnValue(null);
    expect(await fibuDienstStand()).toBeNull();
  });

  it('P18: reicht einen stehenden Worker weiter, ohne die Bereitschaft zu ändern', async () => {
    const worker = { ...WORKER, status: 'UEBERFAELLIG', aktiv: 0 };
    health.mockResolvedValue({
      daten: { version: '0.1.0', datenbank: 'ok', worker },
      vertrag: 'GLEICH',
    });
    expect(await fibuDienstStand()).toMatchObject({
      status: { ok: true },
      worker: { status: 'UEBERFAELLIG', zuletzt: '2026-12-22T09:00:00.000Z' },
      stoerungen: [],
    });
    expect(await checkFibu()).toEqual({ ok: true, latencyMs: expect.any(Number) });
  });

  it('meldet Fehler nur mit festen Texten', async () => {
    const faelle: Array<[unknown, string]> = [
      [
        { daten: { version: '0.1.0', datenbank: 'fehler', worker: WORKER } },
        'fibu meldet einen Datenbankfehler.',
      ],
      [new FibuNichtAuthentifiziert({ status: 401 }), 'fibu hat das Dienst-Token abgewiesen.'],
      [
        new FibuNichtZugelassen({ status: 403 }),
        'fibu lässt diesen Zugang nicht zu. Bitte Dienst-Token und Schlüssel prüfen.',
      ],
      [new FibuNichtVerfuegbar('ZEITLIMIT'), 'fibu hat nicht rechtzeitig geantwortet.'],
      [
        new FibuNichtVerfuegbar('TRANSPORT', { systemCode: 'ECONNREFUSED' }),
        'fibu nicht erreichbar.',
      ],
      [
        new FibuProtokollFehler('SCHEMA', { pfade: ['daten.host'] }),
        'fibu-Healthcheck fehlgeschlagen.',
      ],
      [
        new Error('Verbindung zu http://geheim.intern:3300 fehlgeschlagen'),
        'fibu-Healthcheck fehlgeschlagen.',
      ],
    ];
    for (const [ergebnis, text] of faelle) {
      if (ergebnis instanceof Error) health.mockRejectedValue(ergebnis);
      else health.mockResolvedValue(ergebnis);
      expect(await checkFibu()).toEqual({ ok: false, error: text });
    }
    mocks.fibuClient.mockImplementation(() => {
      throw new Error('[config] FIBU_URL: geheimer-wert');
    });
    expect(await checkFibu()).toEqual({ ok: false, error: 'fibu-Healthcheck fehlgeschlagen.' });
  });
});

// Konsole und Dienst werden getrennt ausgeliefert; der Hinweis nennt die ältere Seite.
describe('Vertragsstand', () => {
  const daten = {
    datenbank: 'ok',
    worker: { status: 'AKTIV', zuletzt: '2026-12-22T09:00:00.000Z' },
  };
  const dienste = [
    ['TCMS', mocks.tcmsClient, TcmsProtokollFehler, checkTcms],
    ['fibu', mocks.fibuClient, FibuProtokollFehler, checkFibu],
  ] as const;
  const texte = (dienst: string) =>
    [
      ['DIENST_AELTER', `${dienst} hat einen älteren Vertragsstand als die Konsole.`],
      ['KONSOLE_AELTER', `Die Konsole hat einen älteren Vertragsstand als ${dienst}.`],
    ] as const;

  it.each(dienste)(
    '%s: lesbare Antwort bleibt erreichbar, mit Hinweis',
    async (name, client, _, pruefe) => {
      for (const [vertrag, text] of texte(name)) {
        client.mockReset().mockReturnValue({ health: async () => ({ daten, vertrag }) });
        expect(await pruefe()).toEqual({
          ok: true,
          latencyMs: expect.any(Number),
          hinweis: expect.stringContaining(text),
        });
      }
    },
  );

  it.each(dienste)(
    '%s: unlesbare Antwort nennt die ältere Seite als Ursache',
    async (name, client, Fehler, pruefe) => {
      for (const [grund, text] of texte(name)) {
        const health = vi.fn().mockRejectedValue(new Fehler(grund, { pfade: ['daten.neu'] }));
        client.mockReset().mockReturnValue({ health });
        expect(await pruefe()).toEqual({ ok: false, error: expect.stringContaining(text) });
      }
    },
  );
});
