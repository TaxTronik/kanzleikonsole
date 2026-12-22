// Fachkatalog: MAIL-INBOX-001
//
// Abruflauf über alle Kanzleien und Postfächer: Das Zeitbudget des Laufs wird
// auf die noch ausstehenden Postfächer verteilt, und ein gescheitertes Postfach
// hält die übrigen nicht auf.

import { beforeEach, describe, expect, it, vi } from 'vitest';

type Verarbeitung = (job: { data: { tenantId?: string } }) => Promise<unknown>;

const h = vi.hoisted(() => ({
  worker: new Map<string, unknown>(),
  poll: vi.fn(),
  tenants: vi.fn(),
  mailboxes: {} as Record<string, string[]>,
}));

vi.mock('../../worker-factory', () => ({
  createWorker: (name: string, processor: unknown) => {
    h.worker.set(name, processor);
    return { name };
  },
}));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../../prisma-owner', () => ({ prismaOwner: { tenant: { findMany: h.tenants } } }));
vi.mock('../sanctions-refresh', () => ({ runSanctionsRefresh: vi.fn() }));
vi.mock('@taxtronik/mail/imap', () => ({ MAILBOX_POLL_BUDGET_MS: 240_000, pollMailbox: h.poll }));
vi.mock('@taxtronik/db/tenant-modules', () => ({
  readBooleanTenantModules: async (_tx: unknown, tenantId: string) => ({
    smartMailbox: tenantId !== 'ohne-modul',
  }),
}));
vi.mock('@taxtronik/db', () => ({
  withSystemContext: async (tenantId: string, fn: (tx: unknown) => Promise<unknown>) => {
    if (tenantId === 'defekt') throw new Error('Datenbank nicht erreichbar');
    return fn({
      inboundMailbox: { findMany: async () => (h.mailboxes[tenantId] ?? []).map((id) => ({ id })) },
    });
  },
}));

import '../expansion';

const lauf = (data: { tenantId?: string } = {}) =>
  (h.worker.get('mailbox-poll') as Verarbeitung)({ data });
const budgets = () => h.poll.mock.calls.map(([, id, opts]) => [id, opts?.budgetMs]);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-22T10:00:00Z') });
  h.poll.mockReset().mockResolvedValue(undefined);
  h.tenants.mockReset().mockResolvedValue([{ id: 'a' }, { id: 'ohne-modul' }, { id: 'b' }]);
  h.mailboxes = { a: ['a1', 'a2'], 'ohne-modul': ['x'], b: ['b1'] };
});

describe('mailbox-poll', () => {
  it('verteilt die verbleibende Laufzeit auf die noch ausstehenden Postfächer', async () => {
    // a1 schöpft seinen Anteil aus, a2 ist sofort fertig: b1 erhält den ganzen Rest.
    h.poll.mockImplementationOnce(
      async (_tenant: string, _id: string, opts: { budgetMs: number }) =>
        vi.advanceTimersByTime(opts.budgetMs),
    );
    await lauf();
    expect(budgets()).toEqual([
      ['a1', 80_000],
      ['a2', 80_000],
      ['b1', 160_000],
    ]);
  });

  it('ruft nach überzogenem Budget jedes weitere Postfach noch mit einem Stapel ab', async () => {
    h.poll.mockImplementationOnce(async () => vi.advanceTimersByTime(300_000));
    await lauf();
    expect(budgets()).toEqual([
      ['a1', 80_000],
      ['a2', 0],
      ['b1', 0],
    ]);
  });

  it('bearbeitet nach einem Fehler die übrigen Postfächer und Kanzleien und scheitert danach', async () => {
    h.tenants.mockResolvedValue([{ id: 'defekt' }, { id: 'a' }, { id: 'b' }]);
    h.poll.mockRejectedValueOnce(new Error('Verbindung getrennt'));
    await expect(lauf()).rejects.toThrow('2 von 3 Tenants fehlgeschlagen');
    expect(h.poll.mock.calls.map(([, id]) => id)).toEqual(['a1', 'a2', 'b1']);
  });

  it('beschränkt einen angestoßenen Lauf auf die angegebene Kanzlei', async () => {
    await lauf({ tenantId: 'b' });
    expect(h.tenants).not.toHaveBeenCalled();
    expect(budgets()).toEqual([['b1', 240_000]]);
  });
});
