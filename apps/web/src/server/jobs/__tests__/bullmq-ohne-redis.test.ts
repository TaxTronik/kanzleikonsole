// Verhalten der echten BullMQ-Klasse ohne Redis: Port 1 auf dem eigenen Rechner
// nimmt nichts an.
import { afterEach, expect, it, vi } from 'vitest';

const warn = vi.hoisted(() => vi.fn());
vi.mock('@taxtronik/config', () => ({ env: { REDIS_URL: 'redis://127.0.0.1:1' } }));
vi.mock('@/server/logger', () => ({ log: { warn } }));

import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { getWebQueue, getWebRedis } from '../bullmq';

afterEach(() => {
  getWebRedis().disconnect();
  globalThis.__taxtronik_web_bullmq = undefined;
  vi.restoreAllMocks();
});

it('meldet einen Redis-Ausfall je Versuch einmal, nicht je Queue', async () => {
  const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
  const versuche = vi.fn();
  getWebRedis().on('reconnecting', versuche);
  for (const { name } of Object.values(JOB_QUEUES)) getWebQueue(name);
  await vi.waitFor(() => expect(versuche.mock.calls.length).toBeGreaterThanOrEqual(3), 5_000);

  expect(stderr).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledTimes(versuche.mock.calls.length);
  expect(warn.mock.calls[0]?.[1]).toBe('redis error');
});
