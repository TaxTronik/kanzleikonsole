// @vitest-environment jsdom
// Fachkatalog: PORTAL-INBOX-SUBMISSION-001
// Das Feld „Zuweisung“ zeigt den gespeicherten Stand, auch wenn die Person den
// Mandanten inzwischen nicht mehr bearbeiten darf. Zuvor stand dort „Teamkorb“.
import { render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('../actions', () => ({}));

import { InboxStaffControls } from '../controls';

const staff = [
  { id: 'anna', name: 'Anna Muster' },
  { id: 'max', name: 'Max Beispiel' },
];

const controls = (assignedStaffId: string | null, assignedStaffName: string | null) => (
  <InboxStaffControls
    threadId="thread"
    status="OPEN"
    assignedStaffId={assignedStaffId}
    assignedStaffName={assignedStaffName}
    currentStaffId="anna"
    staff={staff}
  />
);

function selected(assignedStaffId: string | null, assignedStaffName: string | null) {
  const html = renderToStaticMarkup(controls(assignedStaffId, assignedStaffName));
  return {
    option: /<option[^>]*selected=""[^>]*>(.*?)<\/option>/.exec(html)?.[1],
    claimable: html.includes('Übernehmen'),
  };
}

describe('Zuweisung eines Verlaufs', () => {
  it.each([
    ['ohne Zuweisung', null, null, 'Teamkorb', true],
    ['an die eigene Person', 'anna', 'Anna Muster', 'Anna Muster (ich)', false],
    [
      'an eine Person ohne Zugriff',
      'alt',
      'Erika Beispiel',
      'Erika Beispiel (ohne Zugriff)',
      false,
    ],
  ])('%s: zeigt den gespeicherten Stand', (_name, id, name, option, claimable) => {
    expect(selected(id, name)).toEqual({ option, claimable });
  });

  it('folgt dem Stand nach „Übernehmen“ ohne neuen Seitenaufbau', () => {
    const { rerender } = render(controls(null, null));
    const feld = () =>
      (screen.getByRole('combobox', { name: 'Zuweisung' }) as HTMLSelectElement).value;
    expect(feld()).toBe('');
    // Der Router-Refresh nach „Übernehmen“ liefert neue Props an dieselbe Komponente.
    rerender(controls('anna', 'Anna Muster'));
    expect(feld()).toBe('anna');
    rerender(controls(null, null));
    expect(feld()).toBe('');
  });
});
