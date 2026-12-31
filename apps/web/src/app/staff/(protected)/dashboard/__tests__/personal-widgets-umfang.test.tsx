// Fachkatalog: WORKFLOW-LIFECYCLE-001, REMINDER-TICKET-001
// „Mein Tag“ und „Meine Workflows“ zeigen zwanzig Zeilen und sagen, wenn es mehr gibt.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOOLEAN_TENANT_MODULES } from '@taxtronik/db/tenant-modules';
import { MyDay, MyWorkflows } from '../widgets/personal';
import type { RenderCtx } from '../widgets/_shared';

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/app/staff/(protected)/clients/[id]/workflows/actions', () => ({
  toggleItemDoneAction: vi.fn(),
}));

const MANDANT = { id: 'client-a', name: 'Muster GmbH' };

function kontext(vorhanden: number): RenderCtx {
  const zeilen = Array.from({ length: vorhanden }, (_, i) => ({
    id: `zeile-${i}`,
    subject: `Wiedervorlage ${i}`,
    dueDate: new Date('2027-01-04T00:00:00.000Z'),
    createdAt: new Date('2026-12-01T09:00:00.000Z'),
    name: `Workflow ${i}`,
    startedAt: new Date('2026-12-01T09:00:00.000Z'),
    startedByStaff: 'staff-a',
    client: MANDANT,
  }));
  // Alle Zeilen sind zugewiesen, keine ist ohne Zuweisung selbst angelegt.
  const findMany = vi.fn(async ({ take, where }: { take: number; where: object }) =>
    'createdByStaff' in where ? [] : zeilen.slice(0, take),
  );
  return {
    tx: {
      clientReminder: { findMany },
      workflowInstance: { findMany },
      workflowItem: { groupBy: vi.fn(async () => []) },
    } as unknown as RenderCtx['tx'],
    staffId: 'staff-a',
    modules: {
      ...DEFAULT_BOOLEAN_TENANT_MODULES,
      workflows: false,
      reminders: true,
      appointments: false,
      phoneNotes: false,
    },
  };
}

describe('Umfang der persönlichen Widgets', () => {
  it.each([
    ['Mein Tag', MyDay, 'Weitere Einträge im Arbeitskorb.'],
    ['Meine Workflows', MyWorkflows, 'Weitere Workflows in der Übersicht.'],
  ])('%s: Hinweis erst ab dem 21. Eintrag', async (_titel, Widget, hinweis) => {
    const genau = renderToStaticMarkup(await Widget(kontext(20)));
    expect(genau.match(/<li/g)).toHaveLength(20);
    expect(genau).not.toContain(hinweis);

    const mehr = renderToStaticMarkup(await Widget(kontext(21)));
    expect(mehr.match(/<li/g)).toHaveLength(20);
    expect(mehr).toContain(hinweis);
  });
});
