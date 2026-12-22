// @vitest-environment jsdom
// Fachkatalog: RISK-ARCHIVE-SNAPSHOT-001
// „Ergebnis einreichen“ steht nur an Rechercheaufträgen, zu denen die Person
// etwas einreichen darf (Entscheidung des Servers).
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('../actions', () => ({ submitResearchResultAction: vi.fn() }));

import { RemindersBlock } from '../reminders-block';

const auftrag = (ticketNumber: number, canSubmitResearch: boolean) => ({
  id: `reminder-${ticketNumber}`,
  ticketNumber,
  archivedAt: null,
  canArchive: false,
  dueDate: '2027-01-15T00:00:00.000Z',
  subject: 'Risiko-Recherche',
  notes: null,
  doneAt: null,
  assigneeNames: ['Anna Muster'],
  canSubmitResearch,
  researchMarkingId: `marking-${ticketNumber}`,
  researchAnalysisId: 'analysis-1',
  createdByStaff: 'staff-1',
  createdByName: 'Anna Muster',
  assigneeStaffIds: ['staff-1'],
  priority: 'NORMAL' as const,
});

it('bietet das Einreichen nur an, wo der Server es zulässt', () => {
  render(
    <RemindersBlock
      clientId="client-1"
      initial={[auftrag(1, true), auftrag(2, false)]}
      staffOptions={[{ id: 'staff-1', fullName: 'Anna Muster' }]}
      currentStaffId="staff-2"
    />,
  );
  const knopf = screen.getByRole('button', { name: 'Ergebnis einreichen' });
  expect(knopf.closest('li')?.textContent).toContain('#1');
  // Der Weg zur Markierung bleibt an beiden Aufträgen.
  expect(screen.getAllByRole('link', { name: /Markierung im Subsumtions-Space/ })).toHaveLength(2);
});
