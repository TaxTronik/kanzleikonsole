// Die Redis-Zugänge von Kanzlei und Portal (infra/scripts/redis-*.template.acl), jeder an
// seinem eigenen Server, reichen für jeden Redis-Zugriff ihres Prozesses und für nichts
// darüber hinaus.
//
// Läuft nur mit QUEUE_TEST_REDIS_URL und QUEUE_TEST_PORTAL_REDIS_URL (CI-Job e2e-paranoid):
// lokales Redis, leere Datenbank mit Nummer ab 1. Fehlende Rechte verschlucken die meisten
// Aufrufer als Redis-Ausfall; deshalb entscheidet das ACL-Protokoll des Servers.
import { randomUUID } from 'node:crypto';
import IORedis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ANSTOESSE, anstossSchluessel, type Anstoss } from '@taxtronik/config/job-queues';
import { redisZugaengeEinrichten } from '../../../../../scripts/ci/redis-zugaenge.mjs';

const adressen = {
  kanzlei: process.env['QUEUE_TEST_REDIS_URL'],
  portal: process.env['QUEUE_TEST_PORTAL_REDIS_URL'],
};
const PASSWOERTER = {
  REDIS_PASSWORD: 'probe-betrieb',
  REDIS_PASSWORD_WEB: 'probe-web',
  REDIS_PASSWORD_WORKER: 'probe-worker',
  REDIS_PASSWORD_PORTAL: 'probe-portal',
  REDIS_PASSWORD_PORTAL_WORKER: 'probe-portal-worker',
};
const konto = { id: randomUUID(), tenantId: randomUUID(), authRevision: 1, passwordHash: 'x' };
const ref = { tenantId: konto.tenantId, staffUserId: konto.id };
// Hier zählt nur Redis; das Konto selbst liegt in PostgreSQL (anmeldung-personal-db.test.ts).
vi.mock('@/server/auth/staff-context', () => ({
  withStaffAccount: (_konto: unknown, fn: (tx: unknown) => unknown) =>
    fn({ staffUser: { update: async () => ({ failedLoginCount: 1 }) } }),
}));

/** Meldet den Prozess dieses Tests mit einem Zugang an; dazu ein Blick ins ACL-Protokoll. */
function angemeldet(instanz: 'kanzlei' | 'portal', nutzer: string, passwort: string) {
  const redisUrl = adressen[instanz];
  let betreiber: IORedis;
  let direkt: IORedis;
  const verweigert = async () =>
    ((await betreiber.call('ACL', 'LOG')) as string[][])
      .filter((eintrag) => eintrag.includes(nutzer))
      .map((eintrag) => eintrag.slice(0, 8).join(' '));

  beforeAll(async () => {
    await redisZugaengeEinrichten(redisUrl!, PASSWOERTER, instanz);
    betreiber = new IORedis(redisUrl!, { maxRetriesPerRequest: 0 });
    if ((await betreiber.dbsize()) > 0) throw new Error('Die Testdatenbank ist nicht leer');
    await betreiber.call('ACL', 'LOG', 'RESET');
    const adresse = new URL(redisUrl!);
    adresse.username = nutzer;
    adresse.password = passwort;
    vi.resetModules();
    vi.stubEnv('REDIS_URL', adresse.href);
    direkt = new IORedis(adresse.href, { maxRetriesPerRequest: 0 });
  });

  afterAll(async () => {
    const { getRedis } = await import('@/server/redis');
    const { getWebRedis } = await import('@/server/jobs/bullmq');
    getRedis()?.disconnect();
    getWebRedis().disconnect();
    // Beide Verbindungen überdauern sonst als globale Einzelstücke bis zum nächsten Zugang.
    Reflect.deleteProperty(globalThis, '__taxtronik_web_bullmq');
    Reflect.deleteProperty(globalThis, '__taxtronik_redis');
    direkt.disconnect();
    await betreiber.flushdb();
    betreiber.disconnect();
    vi.unstubAllEnvs();
  });

  return { betreiber: () => betreiber, direkt: () => direkt, verweigert };
}

describe.skipIf(!adressen.kanzlei)('Redis-Zugang der Kanzlei', () => {
  const { betreiber, direkt, verweigert } = angemeldet(
    'kanzlei',
    'web',
    PASSWOERTER.REDIS_PASSWORD_WEB,
  );

  it('Anmeldung, Sitzungen, Limits und n8n-Rückrufe', async () => {
    const { checkRateLimit, resetRateLimit } = await import('@/server/rate-limit');
    expect((await checkRateLimit('probe', { max: 5, windowSec: 60 })).remaining).toBe(4);
    await resetRateLimit('probe');

    const ticket = await import('@/server/auth/staff-login-ticket');
    const nummer = await ticket.issueStaffLoginTicket('second-factor', konto);
    expect(await ticket.consumeStaffLoginTicket(nummer, 'second-factor')).toMatchObject({
      staffId: konto.id,
    });
    const { consumeTotpCode } = await import('@/server/auth/totp-replay');
    expect(await consumeTotpCode(konto.id, '123456')).toBe(true);
    const lockout = await import('@/server/auth/lockout');
    await lockout.recordFailedLogin(ref, '192.0.2.1');
    await lockout.resetFailedLogin(ref);

    const sitzungen = await import('@/server/auth/revocation');
    await sitzungen.revokeAllSessions(konto.id);
    expect(await sitzungen.getRevocationTimestamp(konto.id)).toBeGreaterThan(0);
    await sitzungen.isTokenRevokedOrThrow(konto.id, 1);
    const { newSessionIssueTime } = await import('@/server/auth/session-issued-at');
    await newSessionIssueTime();

    const { releaseNonce, reserveNonce } = await import('@/server/n8n/nonce-store');
    expect(await releaseNonce((await reserveNonce('probe')) || { key: '', owner: '' })).toBe(true);
    const { runReservedN8nCallback } = await import('@/server/n8n/callback-auth');
    const { NextResponse } = await import('next/server');
    const auftrag = { ok: true as const, connectionId: 'k', tenantId: 't', requestId: 'r' };
    for (const status of [500, 200]) {
      await runReservedN8nCallback({ ...auftrag, scopes: [] }, async () =>
        NextResponse.json({}, { status }),
      );
    }
    expect(await verweigert()).toEqual([]);
  });

  it('Aufträge einreihen und ihren Stand lesen', async () => {
    const id = randomUUID();
    const { enqueueManualBackup, getManualBackupJobState } =
      await import('@/server/jobs/backup-run-queue');
    expect(await enqueueManualBackup(id, id)).toBe(true);
    expect(await getManualBackupJobState(id)).toBe('waiting');
    const { scheduleReminderDoneNotification, cancelReminderDoneNotification } =
      await import('@/server/jobs/reminder-done-queue');
    await scheduleReminderDoneNotification({ reminderId: id } as never);
    await cancelReminderDoneNotification(id);
    const { enqueueTaxDeadlineMaterialize } =
      await import('@/server/jobs/tax-deadline-materialize-queue');
    await enqueueTaxDeadlineMaterialize(id);
    const risiko = await import('@/server/jobs/risk-analyse-queue');
    await risiko.enqueueRiskAnalyseLlm({
      tenantId: id,
      analysisId: id,
      sourceText: 'Probe',
      staffId: id,
    } as never);
    expect(await risiko.getRiskAnalyseJobState(id)).toMatchObject({ state: 'waiting', workers: 0 });

    const { getQueuesStatus } = await import('@/server/jobs/queue-status');
    const stand = await getQueuesStatus();
    expect(stand.filter((q) => q.lastFailedReason === 'Status nicht lesbar')).toEqual([]);
    const { konsoleWorkerLebenszeichen } = await import('@/server/health/worker-lebenszeichen');
    await betreiber().set('taxtronik:worker:lebenszeichen:probe', '{}');
    await konsoleWorkerLebenszeichen();
    const { workerIsActive } = await import('@/server/jobs/worker-aktiv');
    expect(await workerIsActive()).toBe(false);
    await betreiber().set('taxtronik:worker:aktiv', '1');
    expect(await workerIsActive()).toBe(true);
    const { checkRedis } = await import('@/server/health/checks');
    expect(await checkRedis()).toMatchObject({ ok: true });
    expect(await verweigert()).toEqual([]);
  });

  it.each([
    ['KEYS', '*'],
    ['CONFIG', 'GET', '*'],
    ['ACL', 'LIST'],
    ['FLUSHALL'],
    ['SHUTDOWN', 'NOSAVE'],
    ['CLIENT', 'KILL', 'TYPE', 'normal'],
    ['SET', 'taxtronik:health-alert:state', '{}'],
    ['SET', 'taxtronik:worker:lebenszeichen:probe', '{}'],
    ['GET', 'fremder-schluessel'],
    ['PUBLISH', 'kanal', 'x'],
  ])('abgelehnt: %s %s', async (befehl, ...argumente) => {
    await expect(direkt().call(befehl, ...argumente)).rejects.toThrow(/NOPERM/);
  });
});

describe.skipIf(!adressen.portal)('Redis-Zugang des Mandantenportals', () => {
  const { betreiber, direkt, verweigert } = angemeldet(
    'portal',
    'portal',
    PASSWOERTER.REDIS_PASSWORD_PORTAL,
  );

  it('Limits und Bereitschaft', async () => {
    const { checkRateLimit, resetRateLimit } = await import('@/server/rate-limit');
    expect((await checkRateLimit('probe', { max: 5, windowSec: 60 })).remaining).toBe(4);
    await resetRateLimit('probe');
    const { checkRedis } = await import('@/server/health/bereitschaft');
    expect(await checkRedis()).toMatchObject({ ok: true });
    expect(await verweigert()).toEqual([]);
  });

  it('stößt Jobs an und sieht, ob ein Worker läuft', async () => {
    const { setzeAnstoss } = await import('@/server/mail/kick');
    for (const anstoss of Object.keys(ANSTOESSE) as Anstoss[]) await setzeAnstoss(anstoss);
    expect((await betreiber().keys('*')).sort()).toEqual(
      (Object.keys(ANSTOESSE) as Anstoss[]).map(anstossSchluessel).sort(),
    );
    const { workerIsActive } = await import('@/server/jobs/worker-aktiv');
    expect(await workerIsActive()).toBe(false);
    await betreiber().set('taxtronik:worker:aktiv', '1');
    expect(await workerIsActive()).toBe(true);
    expect(await verweigert()).toEqual([]);
  });

  it.each([
    ['KEYS', '*'],
    ['CONFIG', 'GET', '*'],
    ['ACL', 'LIST'],
    ['FLUSHALL'],
    // Anmeldung und Sitzungen der Kanzlei
    ['GET', 'staff-login-ticket:probe'],
    ['DEL', 'staff-fail-ips:probe'],
    ['SET', 'totp-used:probe', '1'],
    ['GET', 'staff-webauthn:ceremony:probe'],
    ['SET', 'revoke:staff:probe', '1'],
    ['SET', 'revoke:all', '0'],
    // Warteschlangen gibt es hier nicht, auch keine selbst angelegten.
    ['LPUSH', 'bull:mail-outbox-deliver:wait', 'probe'],
    ['HGETALL', 'bull:risk-analyse-llm:probe'],
    ['SHUTDOWN', 'NOSAVE'],
    ['GET', 'n8n-nonce:probe'],
    ['GET', 'taxtronik:worker:lebenszeichen:probe'],
    ['SET', 'taxtronik:worker:aktiv', '1'],
  ])('abgelehnt: %s %s', async (befehl, ...argumente) => {
    await expect(direkt().call(befehl, ...argumente)).rejects.toThrow(/NOPERM/);
  });
});
