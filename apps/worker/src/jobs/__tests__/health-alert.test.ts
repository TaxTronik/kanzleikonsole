import { afterEach, describe, it, expect, vi } from 'vitest';

// Modul-Import zieht Queue/Redis/S3/Prisma/Mailer — mocken; getestet wird die
// pure Übergangs-Logik (Flatter-Schutz + Einmal-Alarm + Entwarnung).
vi.mock('bullmq', () => ({
  Worker: class {
    on() {
      return this;
    }
  },
}));
vi.mock('@aws-sdk/client-s3', () => ({ S3Client: class {}, ListBucketsCommand: class {} }));
vi.mock('@taxtronik/config', () => ({
  env: {
    S3_ENDPOINT: 'http://seaweedfs:8333',
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY: 'x',
    S3_SECRET_KEY: 'y',
    OPS_ALERT_EMAIL: 'ops@example.de',
  },
}));
vi.mock('../../queues', () => ({ connection: {} }));
const endpointCount = vi.hoisted(() => vi.fn());
vi.mock('../../prisma-owner', () => ({
  prismaOwner: { n8nWebhookEndpoint: { count: endpointCount } },
}));
vi.mock('../../mailer', () => ({ sendOpsMail: vi.fn() }));
const logWarn = vi.hoisted(() => vi.fn());
const pruefeLesedienst = vi.hoisted(() => vi.fn());
vi.mock('@taxtronik/lesedienst', () => ({ pruefeLesedienst }));
vi.mock('../../logger', () => ({ log: { info: vi.fn(), warn: logWarn, error: vi.fn() } }));

import {
  checkFailed,
  checkLesedienst,
  checkN8nEndToEnd,
  checkWebdienst,
  evaluateTransitions,
  FAIL_THRESHOLD,
  type HealthState,
} from '../health-alert';

const allOk = {
  postgres: true,
  redis: true,
  objectStore: true,
  clamav: true,
  lesedienst: true,
  backup: true,
  app: true,
  portal: true,
  n8n: true,
  n8nEndToEnd: true,
  auditAnchor: true,
};

describe('evaluateTransitions', () => {
  it('alles ok, kein Vorzustand → keine Alarme', () => {
    const { next, alerts } = evaluateTransitions({}, allOk);
    expect(alerts).toEqual([]);
    expect(next.postgres).toEqual({ failures: 0, alerted: false });
  });

  it('erster Fehllauf → noch KEIN Alarm (Flatter-Schutz)', () => {
    const { next, alerts } = evaluateTransitions({}, { ...allOk, clamav: false });
    expect(alerts).toEqual([]);
    expect(next.clamav).toEqual({ failures: 1, alerted: false });
  });

  it(`${FAIL_THRESHOLD}. Fehllauf in Folge → genau EIN Down-Alarm`, () => {
    const prev: HealthState = { clamav: { failures: FAIL_THRESHOLD - 1, alerted: false } };
    const { next, alerts } = evaluateTransitions(prev, { ...allOk, clamav: false });
    expect(alerts).toEqual([{ service: 'clamav', kind: 'down' }]);
    expect(next.clamav).toEqual({ failures: FAIL_THRESHOLD, alerted: true });
  });

  it('weiterer Fehllauf nach Alarm → KEIN erneuter Alarm (kein Mail-Sturm)', () => {
    const prev: HealthState = { clamav: { failures: 5, alerted: true } };
    const { alerts } = evaluateTransitions(prev, { ...allOk, clamav: false });
    expect(alerts).toEqual([]);
  });

  it('Erholung nach Alarm → genau EINE Entwarnung, Zähler zurückgesetzt', () => {
    const prev: HealthState = { redis: { failures: 7, alerted: true } };
    const { next, alerts } = evaluateTransitions(prev, allOk);
    expect(alerts).toEqual([{ service: 'redis', kind: 'up' }]);
    expect(next.redis).toEqual({ failures: 0, alerted: false });
  });

  it('Erholung OHNE vorherigen Alarm (1 Fehllauf) → stille Rücksetzung', () => {
    const prev: HealthState = { postgres: { failures: 1, alerted: false } };
    const { alerts } = evaluateTransitions(prev, allOk);
    expect(alerts).toEqual([]);
  });

  it('mehrere Dienste gleichzeitig down → je ein Alarm', () => {
    const prev: HealthState = {
      postgres: { failures: 1, alerted: false },
      clamav: { failures: 1, alerted: false },
    };
    const { alerts } = evaluateTransitions(prev, { ...allOk, postgres: false, clamav: false });
    expect(alerts).toHaveLength(2);
    expect(alerts.map((a) => a.kind)).toEqual(['down', 'down']);
  });
});

// F-05: Ein gescheiterter Check bleibt „down“, sein Grund steht im Log.
describe('checkFailed', () => {
  it('meldet den Check als ausgefallen und loggt die Ursache', () => {
    expect(checkFailed('postgres', new Error('connect ECONNREFUSED 10.0.0.5:5432'))).toBe(false);
    expect(logWarn).toHaveBeenCalledWith(
      { component: 'health-alert', check: 'postgres', err: 'connect ECONNREFUSED 10.0.0.5:5432' },
      'health-alert: Prüfung fehlgeschlagen',
    );
  });
});

describe('checkWebdienst', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['app', 200, true],
    ['portal', 200, true],
    ['app', 503, false],
    ['portal', 503, false],
  ] as const)('%s antwortet mit %i → %s', async (dienst, status, gesund) => {
    const fetchMock = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(checkWebdienst(dienst)).resolves.toBe(gesund);
    expect(fetchMock).toHaveBeenCalledWith(
      `http://${dienst}:3000/api/health`,
      expect.objectContaining({ redirect: 'manual' }),
    );
  });

  it('nennt den Dienst, der nicht erreichbar ist', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    await expect(checkWebdienst('portal')).resolves.toBe(false);
    expect(logWarn).toHaveBeenCalledWith(
      { component: 'health-alert', check: 'portal', err: 'ECONNREFUSED' },
      'health-alert: Prüfung fehlgeschlagen',
    );
  });
});

// Ende-zu-Ende: Ergebnis von n8n-connection-probe bzw. manuellem Routentest.
describe('checkN8nEndToEnd', () => {
  it('ist gesund, solange keine aktive Verbindungstest-Route zuletzt fehlschlug', async () => {
    endpointCount.mockResolvedValueOnce(0);
    await expect(checkN8nEndToEnd()).resolves.toBe(true);
    expect(endpointCount).toHaveBeenCalledWith({
      where: {
        enabled: true,
        testMode: false,
        verificationOk: false,
        subscriptions: { some: { event: 'taxtronik.ping', enabled: true } },
        connection: { enabled: true, routingMode: { not: 'DISABLED' } },
      },
    });
  });

  it('meldet fehlgeschlagene Routen und nicht feststellbare Zustände als Ausfall', async () => {
    endpointCount.mockResolvedValueOnce(2);
    await expect(checkN8nEndToEnd()).resolves.toBe(false);
    endpointCount.mockRejectedValueOnce(new Error('db weg'));
    await expect(checkN8nEndToEnd()).resolves.toBe(false);
    expect(logWarn).toHaveBeenCalledWith(
      { component: 'health-alert', check: 'n8nEndToEnd', err: 'db weg' },
      'health-alert: Prüfung fehlgeschlagen',
    );
  });
});

describe('checkLesedienst', () => {
  it('meldet den Dienst nur mit Antwort als gesund', async () => {
    pruefeLesedienst.mockResolvedValueOnce(undefined);
    await expect(checkLesedienst()).resolves.toBe(true);
    pruefeLesedienst.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    await expect(checkLesedienst()).resolves.toBe(false);
  });
});
