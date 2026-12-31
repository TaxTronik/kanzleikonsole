// Was BullMQ in einer Warteschlange liest, führt der Worker mit seinem eigenen Zugang aus. Wer
// den Portalprozess übernimmt, darf deshalb in keine schreiben (ADR 0019): weder fremde
// Aufträge löschen noch den Versand der Kanzlei anhalten.
//
// Läuft wie queue-bestand.redis.test.ts nur mit QUEUE_TEST_REDIS_URL: lokales Redis,
// leere Datenbank mit Nummer ab 1.
import { randomUUID } from 'node:crypto';
import IORedis from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { JOB_QUEUES, JOB_QUEUE_KEYS, fibuBelegJobId } from '@taxtronik/config/job-queues';

vi.mock('../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const redisUrl = process.env['QUEUE_TEST_REDIS_URL'];

describe.skipIf(!redisUrl)('Warteschlangen eines übernommenen Portals', () => {
  let betreiber: IORedis;
  let portal: IORedis;
  let queues: typeof import('../queues').queues;
  let connection: typeof import('../queues').connection;
  let setupSchedules: typeof import('../scheduler').setupSchedules;
  let createWorker: typeof import('../worker-factory').createWorker;

  beforeAll(async () => {
    betreiber = new IORedis(redisUrl!, { maxRetriesPerRequest: 0 });
    if ((await betreiber.dbsize()) > 0) throw new Error('Die Testdatenbank ist nicht leer');
    const { redisZugaengeEinrichten } = await import(
      new URL('../../../../scripts/ci/redis-zugaenge.mjs', import.meta.url).href
    );
    await redisZugaengeEinrichten(redisUrl!, {
      REDIS_PASSWORD: 'probe-betrieb',
      REDIS_PASSWORD_WEB: 'probe-web',
      REDIS_PASSWORD_WORKER: 'probe-worker',
    });
    const url = new URL(redisUrl!);
    url.username = 'portal';
    url.password = 'probe-portal';
    portal = new IORedis(url.href, { maxRetriesPerRequest: 0 });
    portal.on('error', () => {});
    url.username = 'worker';
    url.password = 'probe-worker';
    vi.stubEnv('REDIS_URL', url.href);
    ({ queues, connection } = await import('../queues'));
    ({ setupSchedules } = await import('../scheduler'));
    ({ createWorker } = await import('../worker-factory'));
  });

  beforeEach(async () => {
    await betreiber.flushdb();
    await setupSchedules();
  });

  afterEach(async () => {
    await betreiber.flushdb();
  });

  afterAll(async () => {
    for (const key of JOB_QUEUE_KEYS) await queues[key].close().catch(() => undefined);
    connection.disconnect();
    portal.disconnect();
    betreiber.disconnect();
    vi.unstubAllEnvs();
  });

  /** So oft läuft die Verankerung der Audit-Kette (alle zwei Sekunden) in neun Sekunden. */
  async function verankerungen(): Promise<number> {
    let laeufe = 0;
    const worker = createWorker(JOB_QUEUES.auditAnchor.name, async () => void laeufe++, {
      connection: connection.duplicate(),
    });
    await new Promise((fertig) => setTimeout(fertig, 9_000));
    await worker.close(true);
    return laeufe;
  }

  it('die Verankerung der Audit-Kette läuft von sich aus (Gegenprobe)', async () => {
    expect(await verankerungen()).toBeGreaterThanOrEqual(4);
  }, 20_000);

  it('löscht über einen eigenen Auftrag keine Aufträge fremder Warteschlangen', async () => {
    // Der Worker entfernt den gescheiterten Auftrag eines nachgereichten Belegs
    // (fibu-belege-nachreichen); dessen Kennung folgt aus Version und Zweck.
    const kennung = fibuBelegJobId(randomUUID(), 'FIBU_BELEG');
    const fremd = (await betreiber.keys('bull:*:repeat:*')).filter(
      (name) => !/^bull:(mail-outbox-deliver|login-link-deliver):/u.test(name),
    );
    expect(fremd.length).toBeGreaterThan(40);

    await portal
      .hset(`bull:fibu-belege:${kennung}`, { name: 'x', data: '{}', opts: '{}' })
      .catch(() => undefined);
    await portal.sadd(`bull:fibu-belege:${kennung}:dependencies`, ...fremd).catch(() => undefined);
    await queues.fibuBelege.remove(kennung).catch(() => undefined);

    const geloescht = [];
    for (const name of fremd) if (!(await betreiber.exists(name))) geloescht.push(name);
    const laeufe = await verankerungen();
    expect({ geloescht: geloescht.length, laeuft: laeufe >= 4, laeufe }).toMatchObject({
      geloescht: 0,
      laeuft: true,
    });
  }, 20_000);

  it('hält Mailversand und Anmeldelinks nicht an', async () => {
    // Beide Zeitpläne laufen jede Minute; hier zählt nur, ob es sie danach noch gibt.
    for (const name of ['mail-outbox-deliver', 'login-link-deliver']) {
      await portal.hset(`bull:${name}:meta`, { paused: '1' }).catch(() => undefined);
      await portal
        .del(`bull:${name}:repeat`, `bull:${name}:delayed`, `bull:${name}:wait`)
        .catch(() => undefined);
    }
    for (const key of ['mailOutboxDeliver', 'loginLinkDeliver'] as const) {
      expect(await queues[key].isPaused(), key).toBe(false);
      expect(await queues[key].getJobSchedulersCount(), key).toBe(1);
      // Der erste Lauf nach dem Anlegen wartet schon, jeder weitere ist vorgemerkt.
      expect(await queues[key].getJobCountByTypes('waiting', 'delayed'), key).toBe(1);
    }
  });
});
