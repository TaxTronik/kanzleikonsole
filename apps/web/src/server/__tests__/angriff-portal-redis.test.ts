// Wer den Portalprozess übernimmt, hat dessen Redis-Zugang (ADR 0019, ADR 0027). Jeder Fall
// hier sagt, was damit am Redis der Kanzlei nicht gehen darf: Es kennt diesen Zugang nicht.
//
// Läuft wie redis-zugang.redis.test.ts nur mit QUEUE_TEST_REDIS_URL: lokales Redis,
// leere Datenbank mit Nummer ab 1.
import { randomUUID } from 'node:crypto';
import IORedis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { redisZugaengeEinrichten } from '../../../../../scripts/ci/redis-zugaenge.mjs';

const redisUrl = process.env['QUEUE_TEST_REDIS_URL'];
const PASSWOERTER = {
  REDIS_PASSWORD: 'probe-betrieb',
  REDIS_PASSWORD_WEB: 'probe-web',
  REDIS_PASSWORD_WORKER: 'probe-worker',
};

describe.skipIf(!redisUrl)('Redis-Zugang eines übernommenen Portals', () => {
  let betreiber: IORedis;
  let portal: IORedis;
  let anmeldung: Promise<string>;
  let limits: typeof import('@/server/rate-limit');

  beforeAll(async () => {
    await redisZugaengeEinrichten(redisUrl!, PASSWOERTER);
    betreiber = new IORedis(redisUrl!, { maxRetriesPerRequest: 0 });
    if ((await betreiber.dbsize()) > 0) throw new Error('Die Testdatenbank ist nicht leer');
    const adresse = (nutzer: string, passwort: string) => {
      const url = new URL(redisUrl!);
      url.username = nutzer;
      url.password = passwort;
      return url.href;
    };
    portal = new IORedis(adresse('portal', 'probe-portal'), { maxRetriesPerRequest: 0 });
    portal.on('error', () => {});
    anmeldung = new Promise((erfuellt) => {
      portal.once('error', ({ message }) => erfuellt(message));
      portal.once('ready', () => erfuellt('angemeldet'));
    });
    vi.resetModules();
    vi.stubEnv('REDIS_URL', adresse('web', PASSWOERTER.REDIS_PASSWORD_WEB));
    limits = await import('@/server/rate-limit');
  });

  afterAll(async () => {
    const { getRedis } = await import('@/server/redis');
    getRedis()?.disconnect();
    Reflect.deleteProperty(globalThis, '__taxtronik_redis');
    portal.disconnect();
    await betreiber.flushdb();
    betreiber.disconnect();
    vi.unstubAllEnvs();
  });

  // Ein Befehl zwischen Ablehnung und Trennung scheiterte mit einer Meldung des Clients.
  it('kennt den Zugang des Portals nicht', async () => {
    expect(await anmeldung).toMatch(/WRONGPASS|NOAUTH/);
  });

  it('setzt das Kontingent für den zweiten Faktor eines Personalkontos nicht zurück', async () => {
    const konto = randomUUID();
    const erlaubt = async () => (await limits.checkStaffSecondFactorAccountLimit(konto)).ok;
    let versuche = 0;
    for (let runde = 0; runde < 20; runde++) {
      while (await erlaubt()) versuche++;
      await portal
        .del(`rl:${limits.staffSecondFactorAccountRateLimitKey(konto)}`)
        .catch(() => undefined);
    }
    // Fünf Codes in fünf Minuten sind vorgesehen.
    expect(versuche).toBe(5);
  });

  it('setzt das Kontingent für das Passwort eines Personalkontos nicht zurück', async () => {
    const konto = randomUUID();
    const erlaubt = async () => (await limits.checkStaffPasswordAccountLimit(konto)).ok;
    let versuche = 0;
    for (let runde = 0; runde < 5; runde++) {
      while (await erlaubt()) versuche++;
      await portal
        .del(`rl:${limits.staffPasswordAccountRateLimitKey(konto)}`)
        .catch(() => undefined);
    }
    expect(versuche).toBe(20);
  });

  it('sperrt die Anmeldung der Kanzlei nicht aus', async () => {
    const konto = randomUUID();
    const jahre = 10 * 365 * 86_400;
    for (const schluessel of [
      limits.staffPasswordAccountRateLimitKey(konto),
      'staff-pw:global',
      'staff-authorize:global',
    ]) {
      await portal.set(`rl:${schluessel}`, '1000000000', 'EX', jahre).catch(() => undefined);
    }
    expect(await limits.checkStaffPasswordAccountLimit(konto)).toMatchObject({ ok: true });
    for (const weg of ['staff-pw', 'staff-authorize']) {
      expect(
        await limits.checkIpOrGlobalLimit(weg, null, { max: 10, windowSec: 600 }),
        weg,
      ).toMatchObject({ ok: true });
    }
  });

  it('erfährt keine Personalkonten, Adressen und Aufträge der Kanzlei aus Schlüsselnamen', async () => {
    const konto = randomUUID();
    const fremde = [
      `revoke:staff:${konto}`,
      `staff-fail-ips:${konto}`,
      'bull:backup-run:manual-backup-probe',
      'bull:risk-analyse-llm:risk-llm-probe',
      'taxtronik:health-alert:state',
    ];
    for (const schluessel of fremde) await betreiber.set(schluessel, 'x');
    const gesehen = new Set<string>();
    let zeiger = '0';
    do {
      const [weiter, namen] = await portal
        .scan(zeiger, 'COUNT', 1000)
        .catch((): [string, string[]] => ['0', []]);
      namen.forEach((name) => gesehen.add(name));
      zeiger = weiter;
    } while (zeiger !== '0');
    expect(fremde.filter((name) => gesehen.has(name))).toEqual([]);
  });
});
