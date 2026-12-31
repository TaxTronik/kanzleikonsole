import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { connection } from '../queues';
import { TenantRun } from '../tenant-run';
import { createWorker } from '../worker-factory';
import { processLoginLinkRequests } from './login-link';

/**
 * Versendet angeforderte Anmeldelinks (./login-link.ts). Vier Läufe nebeneinander: Ein
 * langsamer Mailserver soll andere Anmeldungen nicht aufhalten.
 */
export const loginLinkDeliverWorker = createWorker(
  JOB_QUEUES.loginLinkDeliver.name,
  async () => {
    const run = new TenantRun('login-link-deliver');
    const counts = await processLoginLinkRequests(run);
    run.throwIfFailed();
    return counts;
  },
  { connection, concurrency: 4 },
);
