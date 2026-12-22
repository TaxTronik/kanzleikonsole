import { createWorker } from '../worker-factory';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { withSystemContext } from '@taxtronik/db';
import { readBooleanTenantModules } from '@taxtronik/db/tenant-modules';
import { MAILBOX_POLL_BUDGET_MS, pollMailbox } from '@taxtronik/mail/imap';
import { connection, type ChecksJob } from '../queues';
import { prismaOwner } from '../prisma-owner';
import { TenantRun } from '../tenant-run';
import { runSanctionsRefresh } from './sanctions-refresh';

export const mailboxPollWorker = createWorker<ChecksJob>(
  JOB_QUEUES.mailboxPoll.name,
  async (job) => {
    // S-01: Die mandantenübergreifende Tenant-Liste (nur IDs) liest der Owner-Client.
    const tenants = job.data.tenantId
      ? [{ id: job.data.tenantId }]
      : await prismaOwner.tenant.findMany({ select: { id: true } });
    const deadline = Date.now() + MAILBOX_POLL_BUDGET_MS;
    const run = new TenantRun('mailbox-poll');
    const due: Array<{ tenantId: string; mailboxId: string }> = [];
    await run.forEachTenant(
      tenants.map(({ id }) => id),
      async (tenantId) => {
        const accounts = await withSystemContext(tenantId, async (tx) =>
          (await readBooleanTenantModules(tx, tenantId)).smartMailbox
            ? tx.inboundMailbox.findMany({
                where: { tenantId, enabled: true },
                select: { id: true },
              })
            : [],
        );
        due.push(...accounts.map(({ id }) => ({ tenantId, mailboxId: id })));
      },
    );
    // MAIL-INBOX-001: Der Rückstand eines Postfachs hält die übrigen nicht auf;
    // jedes erhält seinen Anteil an der verbleibenden Laufzeit.
    for (const [index, account] of due.entries()) {
      const budgetMs = Math.max(0, deadline - Date.now()) / (due.length - index);
      await run.step(account, () => pollMailbox(account.tenantId, account.mailboxId, { budgetMs }));
    }
    run.throwIfFailed();
  },
  { connection, concurrency: 1 },
);
export const sanctionsRefreshWorker = createWorker<ChecksJob>(
  JOB_QUEUES.sanctionsRefresh.name,
  async (job) => {
    await runSanctionsRefresh(job.data.tenantId);
  },
  { connection, concurrency: 1 },
);
