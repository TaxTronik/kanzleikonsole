// @vitest-environment jsdom
// Fachkatalog: WORKFLOW-LIFECYCLE-001
// Cockpit der Mandantenakte: überfällig erst nach dem Berliner Fälligkeitstag.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('../reminders/reminders-block', () => ({ RemindersBlock: () => null }));

import { loadWorkflowsBlockTx } from '../_data';
import { WorkflowsCockpitBlock } from '../cockpit-blocks';

const vorgang = (faellig: string) => ({
  id: `instance-${faellig}`,
  name: 'Jahresabschluss',
  startedAt: new Date('2026-12-01T09:00:00.000Z'),
  items: [{ doneAt: null, dueDate: new Date(`${faellig}T00:00:00.000Z`) }],
});

async function zeige(vorgaenge: object[], jetzt: string) {
  const tx = {
    workflowInstance: { findMany: vi.fn(async ({ take }) => vorgaenge.slice(0, take)) },
  };
  render(
    await WorkflowsCockpitBlock({
      data: loadWorkflowsBlockTx(tx as never, 'client-1'),
      clientId: 'client-1',
      now: new Date(jetzt),
    }),
  );
}

describe('Fälligkeit im Workflow-Cockpit', () => {
  // Um 23:30 Uhr UTC am 20.12. ist in Berlin bereits der 21.12.
  it.each([
    ['gestern', '2026-12-20', '2026-12-20T23:30:00.000Z', true],
    ['heute', '2026-12-21', '2026-12-20T23:30:00.000Z', false],
    ['heute', '2026-12-21', '2026-12-21T12:00:00.000Z', false],
    ['morgen', '2026-12-22', '2026-12-21T22:30:00.000Z', false],
  ])('%s (%s) um %s: überfällig %s', async (_tag, faellig, jetzt, erwartet) => {
    await zeige([vorgang(faellig)], jetzt);
    expect(screen.queryByText('überfällig') !== null).toBe(erwartet);
  });
});

describe('Umfang des Workflow-Cockpits', () => {
  it.each([
    [6, 6, false],
    [7, 6, true],
  ])('%i aktive Workflows: %i Zeilen, Verweis auf weitere %s', async (vorhanden, zeilen, mehr) => {
    const tage = Array.from({ length: vorhanden }, (_, i) => `2027-01-0${i + 1}`);
    await zeige(tage.map(vorgang), '2026-12-21T12:00:00.000Z');
    expect(screen.getAllByRole('listitem')).toHaveLength(zeilen);
    expect(screen.queryByRole('link', { name: 'Weitere aktive Workflows' }) !== null).toBe(mehr);
  });
});
