// Fachkatalog: WORKFLOW-LIFECYCLE-001.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  candidates: vi.fn(),
  moduleEnabled: vi.fn(),
  resume: vi.fn(),
  record: vi.fn(),
  contexts: [] as string[],
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({ log: h.log }));
vi.mock('../../prisma-owner', () => ({
  prismaOwner: { workflowInstance: { findMany: h.candidates } },
}));
vi.mock('../../module-gate', () => ({ isWorkerTenantModuleEnabled: h.moduleEnabled }));
// S-01: jede Instanz wird über die App-Rolle (withSystemContext) fortgesetzt.
vi.mock('@taxtronik/db', () => ({
  withSystemContext: async (tenantId: string, fn: (tx: unknown) => Promise<unknown>) => {
    h.contexts.push(tenantId);
    return fn({ tenantId });
  },
}));
vi.mock('@taxtronik/db/workflow-lifecycle', () => ({
  resumeElapsedPausedWorkflowTx: h.resume,
}));
vi.mock('@taxtronik/evidence', () => ({
  EvidenceService: class {
    record = h.record;
  },
  LocalTimestampAdapter: class {},
}));

import { processors } from './mocks/bullmq';
import { runWorkflowAutoResume } from '../workflow-auto-resume';

const NOW = new Date('2026-10-05T08:00:00.000Z');

beforeEach(() => {
  vi.clearAllMocks();
  h.contexts.length = 0;
  h.moduleEnabled.mockResolvedValue(true);
  h.resume.mockImplementation(async (_tx: unknown, input: { instanceId: string }) =>
    input.instanceId === 'changed' ? null : { status: 'ACTIVE', completedAt: null },
  );
});

describe('F-13 workflow-auto-resume job', () => {
  it('selects only elapsed pauses across tenants', async () => {
    h.candidates.mockResolvedValue([]);
    await runWorkflowAutoResume(NOW);
    expect(h.candidates).toHaveBeenCalledWith({
      where: { status: 'PAUSED', pausedUntil: { not: null, lte: NOW } },
      select: { id: true, tenantId: true },
      orderBy: [{ tenantId: 'asc' }, { pausedUntil: 'asc' }, { id: 'asc' }],
    });
    expect(h.log.info).not.toHaveBeenCalled();
  });

  it('resumes each instance in its own tenant transaction and audits the actual end state', async () => {
    h.candidates.mockResolvedValue([
      { id: 'a', tenantId: 'tenant-1' },
      { id: 'b', tenantId: 'tenant-2' },
    ]);
    h.resume.mockResolvedValueOnce({ status: 'COMPLETED', completedAt: NOW });

    const result = await runWorkflowAutoResume(NOW);

    expect(h.contexts).toEqual(['tenant-1', 'tenant-2']);
    expect(h.resume).toHaveBeenNthCalledWith(
      1,
      { tenantId: 'tenant-1' },
      {
        tenantId: 'tenant-1',
        instanceId: 'a',
        now: NOW,
      },
    );
    expect(h.record).toHaveBeenNthCalledWith(
      1,
      { tenantId: 'tenant-1' },
      {
        tenantId: 'tenant-1',
        actorType: 'SYSTEM',
        actorId: null,
        action: 'workflow.instance.auto_resume',
        resourceType: 'workflow_instance',
        resourceId: 'a',
        after: { status: 'COMPLETED', completedAt: NOW },
      },
    );
    expect(result).toEqual({ due: 2, resumed: 2, unchanged: 0, moduleDisabled: 0, failed: 0 });
  });

  it('neither overwrites nor audits a concurrent extension or cancellation', async () => {
    h.candidates.mockResolvedValue([{ id: 'changed', tenantId: 'tenant-1' }]);
    const result = await runWorkflowAutoResume(NOW);
    expect(h.record).not.toHaveBeenCalled();
    expect(result).toMatchObject({ resumed: 0, unchanged: 1 });
  });

  it('leaves pauses of tenants with a disabled workflow module untouched', async () => {
    h.candidates.mockResolvedValue([
      { id: 'a', tenantId: 'off' },
      { id: 'b', tenantId: 'off' },
    ]);
    h.moduleEnabled.mockResolvedValue(false);
    const result = await runWorkflowAutoResume(NOW);
    expect(h.moduleEnabled).toHaveBeenCalledTimes(1);
    expect(h.moduleEnabled).toHaveBeenCalledWith('off', 'workflows');
    expect(h.resume).not.toHaveBeenCalled();
    expect(result).toMatchObject({ moduleDisabled: 2, resumed: 0 });
  });

  describe('rows that cannot be processed do not block the selection', () => {
    type Row = { id: string; tenantId: string };

    /** Behaves like the table: resumed rows are no longer PAUSED. */
    function useTable(rows: Row[]): void {
      const resumed = new Set<string>();
      h.candidates.mockImplementation(async () => rows.filter((row) => !resumed.has(row.id)));
      h.resume.mockImplementation(async (_tx: unknown, input: { instanceId: string }) => {
        if (input.instanceId.startsWith('broken')) throw new Error('could not serialize access');
        resumed.add(input.instanceId);
        return { status: 'ACTIVE', completedAt: null };
      });
      h.moduleEnabled.mockImplementation(async (tenantId: string) => !tenantId.endsWith('-off'));
    }

    const offRows = (count: number): Row[] =>
      Array.from({ length: count }, (_, index) => ({ id: `off-${index}`, tenantId: 'a-off' }));

    it('a full batch of a tenant with a disabled module does not starve later tenants', async () => {
      useTable([...offRows(500), { id: 'due', tenantId: 'b-on' }]);

      const result = await runWorkflowAutoResume(NOW);

      expect(h.resume).toHaveBeenCalledTimes(1);
      expect(h.resume).toHaveBeenCalledWith(
        { tenantId: 'b-on' },
        { tenantId: 'b-on', instanceId: 'due', now: NOW },
      );
      expect(h.moduleEnabled).toHaveBeenCalledTimes(2);
      expect(result).toEqual({
        due: 501,
        resumed: 1,
        unchanged: 0,
        moduleDisabled: 500,
        failed: 0,
      });
    });

    it('does not retry a failed instance within the run', async () => {
      useTable([
        ...offRows(498),
        { id: 'broken', tenantId: 'b-on' },
        { id: 'next', tenantId: 'b-on' },
      ]);

      await expect(runWorkflowAutoResume(NOW)).rejects.toThrow(
        'workflow-auto-resume: 1 Eintrag fehlgeschlagen (b-on: ',
      );

      expect(h.resume.mock.calls.map((call) => call[1].instanceId)).toEqual(['broken', 'next']);
      expect(h.log.info).toHaveBeenCalledWith(
        { due: 500, resumed: 1, unchanged: 0, moduleDisabled: 498, failed: 1 },
        'workflow-auto-resume: done',
      );
    });

    it('reaches other instances although 500 older ones fail in every run', async () => {
      useTable([
        ...Array.from({ length: 500 }, (_, index) => ({ id: `broken-${index}`, tenantId: 'a-on' })),
        { id: 'due', tenantId: 'b-on' },
      ]);
      const resumed = () => h.resume.mock.calls.some((call) => call[1].instanceId === 'due');

      // Je Lauf fehlt sie nur mit Wahrscheinlichkeit 1/501.
      for (let runs = 0; runs < 8 && !resumed(); runs += 1) {
        await expect(runWorkflowAutoResume(NOW)).rejects.toThrow(
          /(499|500) Einträge fehlgeschlagen/,
        );
      }

      expect(resumed()).toBe(true);
    });

    it('still processes at most 500 instances per run', async () => {
      useTable(
        Array.from({ length: 600 }, (_, index) => ({ id: `on-${index}`, tenantId: 'b-on' })),
      );

      const result = await runWorkflowAutoResume(NOW);

      expect(result).toEqual({
        due: 600,
        resumed: 500,
        unchanged: 0,
        moduleDisabled: 0,
        failed: 0,
      });
    });
  });

  it('logs a failing instance, still resumes the others and fails the run', async () => {
    h.candidates.mockResolvedValue([
      { id: 'broken', tenantId: 'tenant-1' },
      { id: 'b', tenantId: 'tenant-1' },
    ]);
    h.resume.mockRejectedValueOnce(new Error('could not serialize access'));

    await expect(runWorkflowAutoResume(NOW)).rejects.toThrow(
      'workflow-auto-resume: 1 Eintrag fehlgeschlagen (tenant-1: could not serialize access)',
    );

    expect(h.log.info).toHaveBeenCalledWith(
      expect.objectContaining({ resumed: 1, failed: 1 }),
      'workflow-auto-resume: done',
    );
    expect(h.log.error).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-1',
        workflowId: 'broken',
        err: 'could not serialize access',
      },
      'workflow-auto-resume: Fortsetzen fehlgeschlagen',
    );
  });

  it('is registered as the processor of the workflow-auto-resume queue', async () => {
    h.candidates.mockResolvedValue([]);
    await processors.get('workflow-auto-resume')!({ data: {} });
    expect(h.candidates).toHaveBeenCalledOnce();
  });
});
