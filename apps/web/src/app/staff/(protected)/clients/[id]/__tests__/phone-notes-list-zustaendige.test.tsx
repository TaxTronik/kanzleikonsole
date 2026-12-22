// @vitest-environment jsdom
// Fachkatalog: REMINDER-TICKET-001
//
// Wiedervorlage aus einem Telefonzettel, dessen zuständige Person nicht mehr
// wählbar ist: Die Auswahl darf weder leer wirken noch stillschweigend auf die
// erste Person der Liste fallen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const m = vi.hoisted(() => ({ toReminder: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: m.refresh }),
}));
vi.mock('@/app/staff/(protected)/phone-notes/actions', () => ({
  markNoteReadAction: vi.fn(),
  markPhoneNoteDoneAction: vi.fn(),
  undoPhoneNoteDoneAction: vi.fn(),
  forwardPhoneNoteAction: vi.fn(),
  phoneNoteToReminderAction: m.toReminder,
}));

import { PhoneNotesList, type PhoneNoteItem } from '../phone-notes-list';

const STAFF = [
  { id: 'anna', fullName: 'Anna Muster' },
  { id: 'erika', fullName: 'Erika Beispiel' },
];

function zeige(overrides: Partial<PhoneNoteItem>) {
  render(
    <PhoneNotesList
      currentStaffId="erika"
      staffOptions={STAFF}
      todayYmd="2026-12-21"
      notes={[
        {
          id: 'zettel',
          subject: 'Rückruf',
          callerName: 'Max Beispiel GmbH',
          callerPhone: null,
          body: 'Bitte zurückrufen.',
          forwardToStaff: null,
          forwardToStaffName: null,
          doneAt: null,
          readAt: '2026-12-20T08:00:00.000Z',
          createdAt: '2026-12-20T08:00:00.000Z',
          takenByStaff: 'erika',
          clientId: 'mandant',
          client: null,
          reminders: [],
          ...overrides,
        },
      ]}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Wiedervorlage' }));
  return screen.getByRole<HTMLSelectElement>('combobox', { name: 'Zuständig' });
}

beforeEach(() => {
  vi.clearAllMocks();
  m.toReminder.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe('Zuständige Person einer Wiedervorlage aus einem Telefonzettel', () => {
  it('verlangt eine Auswahl, wenn die bisherige Person nicht mehr wählbar ist', async () => {
    const auswahl = zeige({ forwardToStaff: 'ehemals', forwardToStaffName: 'Max Beispiel' });
    expect(screen.getByText(/· an Max Beispiel \(nicht mehr wählbar\)/)).toBeTruthy();
    expect(screen.getByText('Bisher zuständig, nicht mehr wählbar: Max Beispiel')).toBeTruthy();
    expect(auswahl.value).toBe('');
    expect(auswahl.selectedOptions[0]?.textContent).toBe('— Person wählen —');
    expect(auswahl.required).toBe(true);
    // Ohne Auswahl sendet der Browser nicht; das Formular gilt als ungültig.
    expect(auswahl.form!.checkValidity()).toBe(false);

    fireEvent.change(auswahl, { target: { value: 'anna' } });
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    await waitFor(() =>
      expect(m.toReminder).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'zettel', assigneeStaffId: 'anna' }),
      ),
    );
  });

  it('belegt eine wählbare Person vor und zeigt keinen Hinweis', () => {
    const auswahl = zeige({ forwardToStaff: 'anna', forwardToStaffName: 'Anna Muster' });
    expect(auswahl.value).toBe('anna');
    expect(screen.queryByText(/nicht mehr wählbar/)).toBeNull();
    expect(screen.queryByText('— Person wählen —')).toBeNull();
  });

  it('belegt ohne Zuständige die eigene Person vor', () => {
    expect(zeige({}).value).toBe('erika');
  });
});
