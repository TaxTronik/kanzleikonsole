// Verhalten der echten BullMQ-Klassen ohne Redis: Port 1 auf dem eigenen Rechner
// nimmt nichts an.
import { afterEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock('../logger', () => ({ log }));
vi.mock('../env', () => ({ env: { REDIS_URL: 'redis://127.0.0.1:1' } }));

import { JOB_QUEUE_KEYS } from '@taxtronik/config/job-queues';
import { connection, queues } from '../queues';
import { createWorker, runningJobCount } from '../worker-factory';
import { closeWorkers } from '../worker-shutdown';

afterEach(() => {
  connection.disconnect();
  vi.restoreAllMocks();
});

describe('Worker ohne Redis', () => {
  it('meldet den Ausfall gedrosselt und lässt sich trotzdem beenden', async () => {
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
    const versuche = vi.fn();
    connection.on('reconnecting', versuche);
    const worker = createWorker('ohne-redis', async () => {}, { connection });
    await vi.waitFor(() => expect(versuche.mock.calls.length).toBeGreaterThanOrEqual(4), 5_000);

    expect(Object.keys(queues)).toEqual([...JOB_QUEUE_KEYS]);
    expect(stderr).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error.mock.calls[0]?.[1]).toBe('worker: redis connection error');

    // BullMQ 6 wartet in close() sonst, bis Redis erreichbar ist.
    expect(await closeWorkers([worker], connection, runningJobCount, 500)).toBe(false);
  });
});
