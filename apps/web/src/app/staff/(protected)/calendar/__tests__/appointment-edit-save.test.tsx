// @vitest-environment jsdom
// „Termin bearbeiten“: Speichern über updateAppointmentAction mit echtem DOM.
// Der Dialog schließt erst nach Erfolg; nach einer Ablehnung oder einem
// Verbindungsabbruch bleiben Eingaben und Auswahl stehen.

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';

const h = vi.hoisted(() => ({ update: vi.fn(), cancel: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: h.refresh }),
}));
vi.mock('../actions', () => ({
  updateAppointmentAction: h.update,
  cancelAppointmentAction: h.cancel,
}));

import { AppointmentEditModal, type EditableAppointment } from '../edit-appointment-dialog';

const OWNER = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

const APPOINTMENT: EditableAppointment = {
  id: 'appointment-1',
  updatedAt: '2026-10-01T07:00:00.123Z',
  title: 'Jahresgespräch',
  kind: 'CLIENT_MEETING',
  status: 'CONFIRMED',
  ownerStaffId: OWNER,
  ownerName: 'Anna Muster',
  client: { id: 'client-1', name: 'Max Beispiel GmbH' },
  startsAt: '2026-10-20T10:00',
  endsAt: '2026-10-20T11:30',
  location: null,
  notes: null,
  fromRequest: false,
  clientMail: { recipients: [], unavailableReason: 'Kein Kontakt hinterlegt.' },
};

function open() {
  const onClose = vi.fn();
  render(
    <AppointmentEditModal
      appointment={APPOINTMENT}
      staffOptions={[
        { id: OWNER, fullName: 'Anna Muster' },
        { id: OTHER, fullName: 'Max Beispiel' },
      ]}
      onClose={onClose}
    />,
  );
  fireEvent.change(screen.getByLabelText(/^Titel/), { target: { value: 'Neuer Titel' } });
  fireEvent.change(screen.getByLabelText(/^Für/), { target: { value: OTHER } });
  return onClose;
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function shown() {
  return [
    screen.getByLabelText<HTMLInputElement>(/^Titel/).value,
    screen.getByLabelText<HTMLSelectElement>(/^Für/).value,
  ];
}

describe('Termin bearbeiten', () => {
  it('schickt die Eingaben und schließt nach Erfolg', async () => {
    h.update.mockResolvedValue({ ok: true });
    const onClose = open();
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(h.refresh).toHaveBeenCalledTimes(1);
    const sent = h.update.mock.calls[0]![1] as FormData;
    expect(
      ['id', 'expectedUpdatedAt', 'title', 'ownerStaffId'].map((name) => sent.get(name)),
    ).toEqual(['appointment-1', '2026-10-01T07:00:00.123Z', 'Neuer Titel', OTHER]);
  });

  it('behält Titel und Auswahl nach einer Ablehnung', async () => {
    h.update.mockResolvedValue({ ok: false, error: 'Der Termin überschneidet sich.' });
    const onClose = open();
    save();
    await screen.findByText('Der Termin überschneidet sich.');
    expect(shown()).toEqual(['Neuer Titel', OTHER]);
    expect(onClose).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it('meldet einen Verbindungsabbruch im Dialog', async () => {
    h.update.mockRejectedValue(new TypeError('Failed to fetch'));
    const onClose = open();
    save();
    await screen.findByText(ACTION_UNCONFIRMED);
    expect(shown()).toEqual(['Neuer Titel', OTHER]);
    expect(onClose).not.toHaveBeenCalled();
  });
});
