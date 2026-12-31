// Der echte Worker-Einstieg (start.ts) ohne Redis: SIGTERM beendet ihn geordnet.
// Port 1 auf dem eigenen Rechner nimmt nichts an. Windows kennt kein SIGTERM.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REDIS_GRACE_MS } from '../worker-shutdown';

const PLATZHALTER = {
  DATABASE_URL: 'postgresql://worker:worker@127.0.0.1:1/worker',
  DATABASE_APP_URL: 'postgresql://worker:worker@127.0.0.1:1/worker',
  AUTH_SECRET: 'worker-beenden-test-secret-with-32-chars',
  SECRET_BOX_KEY: 'worker-beenden-test-box-key-with-32-chars',
  NEXTAUTH_URL: 'http://localhost:3000',
  S3_ENDPOINT: 'http://127.0.0.1:1',
  S3_ACCESS_KEY: 'ci',
  S3_SECRET_KEY: 'ci-secret',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1',
  SMTP_FROM: 'ci@example.test',
};

describe.skipIf(process.platform === 'win32')('Worker-Einstieg ohne Redis', () => {
  let worker: ChildProcess | undefined;
  afterEach(() => worker?.kill('SIGKILL'));

  it('endet nach SIGTERM mit Code 0, nicht erst durch SIGKILL', async () => {
    let ausgabe = '';
    worker = spawn(process.execPath, ['--import', 'tsx', 'src/start.ts'], {
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
      env: { ...PLATZHALTER, ...process.env, LOG_LEVEL: 'info', REDIS_URL: 'redis://127.0.0.1:1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const strom of [worker.stdout!, worker.stderr!]) {
      strom.setEncoding('utf8').on('data', (teil: string) => (ausgabe += teil));
    }
    const ende = once(worker, 'exit');
    await vi.waitFor(() => expect(ausgabe).toContain('worker: starting'), 60_000);

    const gesendet = performance.now();
    worker.kill('SIGTERM');
    expect(await ende, ausgabe).toEqual([0, null]);
    expect(performance.now() - gesendet).toBeGreaterThanOrEqual(REDIS_GRACE_MS - 1_000);
    expect(ausgabe).toContain('worker: Redis nicht erreichbar, beendet ohne Abmeldung');
  }, 120_000);
});
