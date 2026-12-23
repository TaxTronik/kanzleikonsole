// Betriebsanzeige der n8n-Integration gegen PostgreSQL (App-Rolle, RLS): Die
// Zahl nicht zugeordneter Ereignisse stimmt auch bei großem Rückstand.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  workflowDbFixture,
  type WorkflowDbFixture,
} from '@/server/workflows/__tests__/workflow-db-fixture';

vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import { readN8nSetupStatus } from '../status';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('n8n-Status gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;
  beforeAll(async () => {
    f = await workflowDbFixture();
  });
  afterAll(async () => f?.close());

  it('zählt nicht zugeordnete Ereignisse vollständig und zeigt die jüngsten 20', async () => {
    const zeilen = (event: string, anzahl: number, ab: number) =>
      Array.from({ length: anzahl }, (_, i) => ({
        tenantId: f.tenantId,
        event,
        payload: {},
        status: 'UNROUTED' as const,
        createdAt: new Date(Date.UTC(2026, 10, 1) + (ab + i) * 1_000),
      }));
    // Die älteren Ereignisse lagen vorher außerhalb der gelesenen 500.
    await f.owner.n8nOutbox.createMany({
      data: [...zeilen('client.created', 30, 0), ...zeilen('request.opened', 510, 1_000)],
    });

    const status = await readN8nSetupStatus({
      tenantId: f.tenantId,
      actorType: 'STAFF',
      actorId: f.staffId,
    });

    expect(status.deliveryCounts.unrouted).toBe(540);
    expect(status.unroutedEvents).toEqual([
      { event: 'request.opened', count: 510 },
      { event: 'client.created', count: 30 },
    ]);
    expect(status.recentUnroutedEvents).toHaveLength(20);
    expect(new Set(status.recentUnroutedEvents.map(({ event }) => event))).toEqual(
      new Set(['request.opened']),
    );
  });
});
