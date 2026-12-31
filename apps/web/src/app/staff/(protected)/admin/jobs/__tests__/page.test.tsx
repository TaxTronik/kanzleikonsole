// @vitest-environment jsdom
// Fachkatalog: FIBU-NACHWEIS-001
// O4: Die Jobübersicht erklärt jeden Rückstand, den ein fibu-Job meldet.
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ queues: vi.fn() }));

vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => ({}) }));
vi.mock('@/server/jobs/maintenance-backlog', () => ({ describeBacklogThreshold: () => '' }));
vi.mock('@/server/jobs/queue-status', () => ({ getQueuesStatus: h.queues }));
vi.mock('@/server/health/worker-lebenszeichen', () => ({
  fibuWorkerLebenszeichen: async () => null,
  konsoleWorkerLebenszeichen: async () => null,
}));

import AdminJobsPage from '../page';

afterEach(cleanup);

describe('Jobübersicht', () => {
  it('nennt zu jedem fibu-Job mit Rückstand, was offen ist', async () => {
    h.queues.mockResolvedValue([
      {
        name: JOB_QUEUES.fibuBelegeNachreichen.name,
        waiting: 0,
        active: 0,
        failed: 0,
        lastCompletedAt: null,
        lastFailedAt: null,
        lastFailedReason: null,
        stale: false,
        backlog: 3,
        backlogStatus: null,
      },
    ]);
    render(await AdminJobsPage());
    const erklaerung = screen.getByText(/Jobs der Finanzbuchführung melden einen Rückstand/);
    for (const { name } of [
      JOB_QUEUES.fibuBelegeNachreichen,
      JOB_QUEUES.fibuAbholung,
      JOB_QUEUES.fibuStammdaten,
      JOB_QUEUES.fibuZeitstempel,
    ]) {
      expect(erklaerung.textContent).toContain(name);
    }
    expect(erklaerung.textContent).toContain('Belege, die ihr noch fehlen');
    expect(screen.getByText(/Job\(s\) mit Rückstand/).textContent).toMatch(/^1 /);
  });
});
