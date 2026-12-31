// Wer den Portalprozess übernimmt, beherrscht dessen Redis (ADR 0019). Der Worker holt dort
// Anstöße ab: Mehr als einen Lauf, der auch nach Zeitplan käme, erreicht ein Angreifer nicht,
// und ein volles oder hängendes Redis des Portals hält die Kanzlei nicht auf.
//
// Läuft nur mit QUEUE_TEST_REDIS_URL und QUEUE_TEST_PORTAL_REDIS_URL (CI-Job e2e-paranoid):
// zwei lokale Redis, leere Datenbanken mit Nummer ab 1.
import IORedis from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANSTOESSE,
  anstossSchluessel,
  JOB_QUEUE_KEYS,
  type Anstoss,
} from '@taxtronik/config/job-queues';

vi.mock('../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const kanzleiUrl = process.env['QUEUE_TEST_REDIS_URL'];
const portalUrl = process.env['QUEUE_TEST_PORTAL_REDIS_URL'];
const PASSWOERTER = {
  REDIS_PASSWORD: 'probe-betrieb',
  REDIS_PASSWORD_WEB: 'probe-web',
  REDIS_PASSWORD_WORKER: 'probe-worker',
  REDIS_PASSWORD_PORTAL: 'probe-portal',
  REDIS_PASSWORD_PORTAL_WORKER: 'probe-portal-worker',
};
const NAMEN = Object.keys(ANSTOESSE) as Anstoss[];

function adresse(basis: string, nutzer: string, passwort: string): string {
  const url = new URL(basis);
  url.username = nutzer;
  url.password = passwort;
  return url.href;
}

describe.skipIf(!kanzleiUrl || !portalUrl)('Anstöße aus dem Redis des Portals', () => {
  let kanzlei: IORedis;
  let betreiber: IORedis;
  let portal: IORedis;
  let queues: typeof import('../queues').queues;
  let connection: typeof import('../queues').connection;
  let portalRedis: IORedis;
  let anstoesse: typeof import('../anstoesse');
  const holen = () => anstoesse.holeAnstoesse(portalRedis, (anstoss) => queues[anstoss]);
  const wartend = async () =>
    Object.fromEntries(
      await Promise.all(NAMEN.map(async (n) => [n, await queues[n].getWaitingCount()] as const)),
    );

  beforeAll(async () => {
    const { redisZugaengeEinrichten } = await import(
      new URL('../../../../scripts/ci/redis-zugaenge.mjs', import.meta.url).href
    );
    await redisZugaengeEinrichten(kanzleiUrl!, PASSWOERTER);
    await redisZugaengeEinrichten(portalUrl!, PASSWOERTER, 'portal');
    kanzlei = new IORedis(kanzleiUrl!, { maxRetriesPerRequest: 0 });
    betreiber = new IORedis(portalUrl!, { maxRetriesPerRequest: 0 });
    for (const r of [kanzlei, betreiber]) {
      if ((await r.dbsize()) > 0) throw new Error('Die Testdatenbank ist nicht leer');
    }
    portal = new IORedis(adresse(portalUrl!, 'portal', PASSWOERTER.REDIS_PASSWORD_PORTAL), {
      maxRetriesPerRequest: 0,
    });
    vi.stubEnv('REDIS_URL', adresse(kanzleiUrl!, 'worker', PASSWOERTER.REDIS_PASSWORD_WORKER));
    ({ queues, connection } = await import('../queues'));
    const { verbindePortalRedis } = await import('../portal-redis');
    portalRedis = verbindePortalRedis(
      adresse(portalUrl!, 'worker', PASSWOERTER.REDIS_PASSWORD_PORTAL_WORKER),
    );
    anstoesse = await import('../anstoesse');
    await vi.waitFor(() => expect(portalRedis.status).toBe('ready'));
  });

  beforeEach(async () => {
    await Promise.all([kanzlei.flushdb(), betreiber.flushdb()]);
  });

  afterAll(async () => {
    await Promise.all([kanzlei.flushdb(), betreiber.flushdb()]);
    for (const key of JOB_QUEUE_KEYS) await queues[key].close().catch(() => undefined);
    for (const r of [connection, portalRedis, portal, betreiber, kanzlei]) r.disconnect();
    vi.unstubAllEnvs();
  });

  it('jeder Schalter startet einen Lauf, auch im Dauerfeuer nur einen wartenden', async () => {
    for (let runde = 0; runde < 5; runde += 1) {
      for (const n of NAMEN) await portal.set(anstossSchluessel(n), '1');
      await holen();
    }
    expect(await wartend()).toEqual(Object.fromEntries(NAMEN.map((n) => [n, 1])));
    expect(await betreiber.dbsize()).toBe(0);
  });

  it('was das Portal in den Schalter schreibt, kommt nicht an', async () => {
    const schalter = anstossSchluessel('mailOutboxDeliver');
    for (const fuelle of [
      () => portal.set(schalter, 'x'.repeat(5_000_000)),
      () => portal.hset(schalter, { data: '{"tenantId":"fremd"}', opts: '{"parent":{}}' }),
      () => portal.rpush(schalter, 'bull:audit-anchor:repeat'),
    ]) {
      await fuelle();
      await holen();
      const [job, ...weitere] = await queues.mailOutboxDeliver.getWaiting();
      expect(weitere).toEqual([]);
      expect(job).toMatchObject({ name: 'kick', data: {} });
      expect(job!.parent).toBeUndefined();
      await kanzlei.flushdb();
    }
  });

  it('der Worker liest dort nichts und das Portal fälscht kein Lebenszeichen', async () => {
    await portal.set('rl:probe', '1');
    await expect(portalRedis.get('taxtronik:worker:aktiv')).rejects.toThrow(/NOPERM/);
    await expect(portalRedis.del('rl:probe')).rejects.toThrow(/NOPERM/);
    await expect(portal.set('taxtronik:worker:aktiv', '1')).rejects.toThrow(/NOPERM/);
    for (const name of ['mail-outbox-deliver', 'fibu-belege']) {
      await expect(portal.hset(`bull:${name}:meta`, { paused: '1' })).rejects.toThrow(/NOPERM/);
    }
  });

  it('ein volles Redis des Portals hält den Abruf nicht auf', async () => {
    const [, vorher] = (await betreiber.config('GET', 'maxmemory')) as [string, string];
    await portal.set(anstossSchluessel('loginLinkDeliver'), '1');
    await betreiber.config('SET', 'maxmemory-policy', 'noeviction');
    await betreiber.config('SET', 'maxmemory', '1mb');
    try {
      await expect(portal.set('rl:probe', '1')).rejects.toThrow(/OOM/);
      expect(await holen()).toEqual(['loginLinkDeliver']);
    } finally {
      await betreiber.config('SET', 'maxmemory', vorher);
    }
  });

  it('ein hängendes Redis des Portals verzögert die Kanzlei nicht', async () => {
    const skript = portal.eval('while true do end', 0).catch((fehler: Error) => fehler.message);
    const beenden = [
      anstoesse.starteAnstoesse(
        'portal',
        portalRedis,
        (n) => queues[n],
        () => true,
      ),
      anstoesse.starteAnstoesse(
        'kanzlei',
        connection,
        (n) => queues[n],
        () => true,
      ),
    ];
    try {
      for (const n of NAMEN) await kanzlei.set(anstossSchluessel(n), '1');
      const start = performance.now();
      await vi.waitFor(
        async () => expect(await wartend()).toEqual(Object.fromEntries(NAMEN.map((n) => [n, 1]))),
        { timeout: 3_000, interval: 50 },
      );
      expect(performance.now() - start).toBeLessThan(2_000);
      expect(await kanzlei.exists('taxtronik:worker:aktiv')).toBe(1);
    } finally {
      beenden.forEach((beende) => beende());
      // Erst nach fünf Sekunden nimmt Redis neben dem Skript Befehle an.
      await vi.waitFor(() => betreiber.script('KILL'), { timeout: 10_000, interval: 250 });
    }
    expect(await skript).toMatch(/killed/i);
    await vi.waitFor(() => expect(portalRedis.status).toBe('ready'), { timeout: 10_000 });
    await portal.set(anstossSchluessel('n8nOutboxReconcile'), '1');
    expect(await holen()).toEqual(['n8nOutboxReconcile']);
  }, 30_000);
});
