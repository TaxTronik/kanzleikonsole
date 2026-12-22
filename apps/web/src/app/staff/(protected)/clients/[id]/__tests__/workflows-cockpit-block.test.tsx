// @vitest-environment jsdom
// Fachkatalog: WORKFLOW-LIFECYCLE-001
// Cockpit der Mandantenakte: überfällig erst nach dem Berliner Fälligkeitstag.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('../reminders/reminders-block', () => ({ RemindersBlock: () => null }));

import { WorkflowsCockpitBlock } from '../cockpit-blocks';

type Vorgang = NonNullable<Awaited<Parameters<typeof WorkflowsCockpitBlock>[0]['data']>>[number];

async function zeige(faellig: string, jetzt: string) {
  const vorgang = {
    id: 'instance-1',
    name: 'Jahresabschluss',
    startedAt: new Date('2026-12-01T09:00:00.000Z'),
    items: [{ doneAt: null, dueDate: new Date(`${faellig}T00:00:00.000Z`) }],
  } as unknown as Vorgang;
  render(
    await WorkflowsCockpitBlock({
      data: Promise.resolve([vorgang]),
      clientId: 'client-1',
      now: new Date(jetzt),
    }),
  );
  return screen.queryByText('überfällig') !== null;
}

describe('Fälligkeit im Workflow-Cockpit', () => {
  // Um 23:30 Uhr UTC am 20.12. ist in Berlin bereits der 21.12.
  it.each([
    ['gestern', '2026-12-20', '2026-12-20T23:30:00.000Z', true],
    ['heute', '2026-12-21', '2026-12-20T23:30:00.000Z', false],
    ['heute', '2026-12-21', '2026-12-21T12:00:00.000Z', false],
    ['morgen', '2026-12-22', '2026-12-21T22:30:00.000Z', false],
  ])('%s (%s) um %s: überfällig %s', async (_tag, faellig, jetzt, erwartet) => {
    expect(await zeige(faellig, jetzt)).toBe(erwartet);
  });
});
