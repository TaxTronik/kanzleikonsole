// @vitest-environment jsdom
// Fachkatalog: REMINDER-TICKET-001
// Umverteilen und verknüpftes Ticket, wenn eine zuständige Person nicht mehr
// zugewiesen werden kann: Gesendet wird nur, was auch angehakt ist.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ clone: vi.fn(), assign: vi.fn() }));
vi.mock('../../../clients/[id]/reminders/actions', () => ({
  cloneReminderAction: h.clone,
  setReminderAssigneesAction: h.assign,
}));

import { AssigneeForm, LinkedTicketForm } from '../ticket-forms';

const props = {
  reminderId: 'reminder-1',
  staffOptions: [
    { id: 'aktiv', fullName: 'Anna Muster' },
    { id: 'neu', fullName: 'Erika Beispiel' },
  ],
  assignees: [
    { staffId: 'inaktiv', fullName: 'Max Beispiel' },
    { staffId: 'aktiv', fullName: 'Anna Muster' },
  ],
  onSaved: vi.fn(),
  onError: vi.fn(),
};

async function sende(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

beforeEach(() => {
  h.clone.mockReset().mockResolvedValue({ ok: true, id: 'reminder-2' });
  h.assign.mockReset().mockResolvedValue({ ok: true });
});

describe('Zuständige eines Tickets mit deaktivierter Person', () => {
  it('sendet beim Umverteilen nur wählbare Personen und nennt die andere', async () => {
    render(<AssigneeForm {...props} />);
    expect(screen.getByText(/Max Beispiel/).textContent).toContain('nicht mehr wählbar');
    fireEvent.click(screen.getByLabelText('Erika Beispiel'));
    await sende('Übernehmen');
    expect(h.assign).toHaveBeenCalledWith({
      id: 'reminder-1',
      loadedStaffIds: ['inaktiv', 'aktiv'],
      staffIds: ['aktiv', 'neu'],
    });
  });

  it('verlangt eine Auswahl, wenn keine der bisherigen Personen wählbar ist', () => {
    render(<AssigneeForm {...props} assignees={[props.assignees[0]!]} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Übernehmen' }).disabled).toBe(
      true,
    );
  });

  it('legt das verknüpfte Ticket nur mit wählbaren Personen an', async () => {
    render(<LinkedTicketForm {...props} />);
    expect(screen.getByText(/Max Beispiel/).textContent).toContain('nicht mehr wählbar');
    fireEvent.change(screen.getByLabelText('Titel'), { target: { value: 'Belege nachfordern' } });
    await sende('Verknüpftes Ticket anlegen');
    expect(h.clone).toHaveBeenCalledWith(
      expect.objectContaining({ alsVerknuepftesTicket: true, assigneeStaffIds: ['aktiv'] }),
    );
  });

  it('zeigt ohne deaktivierte Person keinen Hinweis', () => {
    render(<AssigneeForm {...props} assignees={[props.assignees[1]!]} />);
    expect(screen.queryByText(/nicht mehr wählbar/)).toBeNull();
  });
});
