// Der Redis-Zugang des Webdienstes (infra/scripts/redis-users.template.acl)
// reicht für jeden Redis-Zugriff der Web-App und für nichts darüber hinaus.
//
// Läuft nur mit QUEUE_TEST_REDIS_URL (CI-Job e2e-paranoid): lokales Redis,
// leere Datenbank mit Nummer ab 1. Fehlende Rechte verschlucken die meisten
// Aufrufer als Redis-Ausfall; deshalb entscheidet das ACL-Protokoll des Servers.
import { randomUUID } from 'node:crypto';
import IORedis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { redisZugaengeEinrichten } from '../../../../../scripts/ci/redis-zugaenge.mjs';

const redisUrl = process.env['QUEUE_TEST_REDIS_URL'];
const PASSWOERTER = {
  REDIS_PASSWORD: 'probe-betrieb',
  REDIS_PASSWORD_WEB: 'probe-web',
  REDIS_PASSWORD_WORKER: 'probe-worker',
};
const konto = { id: randomUUID(), tenantId: randomUUID(), authRevision: 1, passwordHash: 'x' };
const owner = {
  staffUser: { update: async () => ({ failedLoginCount: 1 }) },
} as unknown as PrismaClient;

describe.skipIf(!redisUrl)('Redis-Zugang des Webdienstes', () => {
  let betreiber: IORedis;
  let web: IORedis;
  const verweigert = async () =>
    ((await betreiber.call('ACL', 'LOG')) as string[][])
      .filter((eintrag) => eintrag.includes('web'))
      .map((eintrag) => eintrag.slice(0, 8).join(' '));

  beforeAll(async () => {
    await redisZugaengeEinrichten(redisUrl!, PASSWOERTER);
    betreiber = new IORedis(redisUrl!, { maxRetriesPerRequest: 0 });
    if ((await betreiber.dbsize()) > 0) throw new Error('Die Testdatenbank ist nicht leer');
    await betreiber.call('ACL', 'LOG', 'RESET');
    const adresse = new URL(redisUrl!);
    adresse.username = 'web';
    adresse.password = PASSWOERTER.REDIS_PASSWORD_WEB;
    vi.stubEnv('REDIS_URL', adresse.href);
    web = new IORedis(adresse.href, { maxRetriesPerRequest: 0 });
  });

  afterAll(async () => {
    const { getRedis } = await import('@/server/redis');
    const { getWebRedis } = await import('@/server/jobs/bullmq');
    getRedis()?.disconnect();
    getWebRedis().disconnect();
    web.disconnect();
    await betreiber.flushdb();
    betreiber.disconnect();
    vi.unstubAllEnvs();
  });

  it('Anmeldung, Sitzungen, Limits und n8n-Rückrufe', async () => {
    const { checkRateLimit, releaseRateLimit, resetRateLimit } =
      await import('@/server/rate-limit');
    expect((await checkRateLimit('probe', { max: 5, windowSec: 60 })).remaining).toBe(4);
    await releaseRateLimit('probe');
    await resetRateLimit('probe');

    const ticket = await import('@/server/auth/staff-login-ticket');
    const nummer = await ticket.issueStaffLoginTicket('second-factor', konto);
    expect(await ticket.consumeStaffLoginTicket(nummer, 'second-factor')).toMatchObject({
      staffId: konto.id,
    });
    const { consumeTotpCode } = await import('@/server/auth/totp-replay');
    expect(await consumeTotpCode(konto.id, '123456')).toBe(true);
    const lockout = await import('@/server/auth/lockout');
    await lockout.recordFailedLogin(owner, konto.id, '192.0.2.1');
    await lockout.resetFailedLogin(owner, konto.id);

    const sitzungen = await import('@/server/auth/revocation');
    await sitzungen.revokeAllSessions('staff', konto.id);
    expect(await sitzungen.getRevocationTimestamp('staff', konto.id)).toBeGreaterThan(0);
    await sitzungen.isTokenRevokedOrThrow('staff', konto.id, 1);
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
    await betreiber.set('taxtronik:worker:lebenszeichen:probe', '{}');
    await konsoleWorkerLebenszeichen();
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
    await expect(web.call(befehl, ...argumente)).rejects.toThrow(/NOPERM/);
  });
});
