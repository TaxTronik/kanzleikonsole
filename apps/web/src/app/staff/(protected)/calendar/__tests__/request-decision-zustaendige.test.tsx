// @vitest-environment jsdom
// Terminanfrage mit gewünschter Person, die nicht mehr wählbar ist: Angezeigte
// und gesendete Person müssen übereinstimmen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const m = vi.hoisted(() => ({ accept: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('../actions', () => ({
  acceptAppointmentRequestAction: m.accept,
  rejectAppointmentRequestAction: vi.fn(),
}));

import { RequestDecision } from '../request-decision';

function zeige(preferredStaffId: string | null) {
  render(
    <RequestDecision
      currentStaffId="erika"
      staffOptions={[
        { id: 'anna', fullName: 'Anna Muster' },
        { id: 'erika', fullName: 'Erika Beispiel' },
      ]}
      request={{
        id: 'anfrage',
        subject: 'Jahresgespräch',
        notes: null,
        createdAt: '2026-12-20T08:00:00.000Z',
        clientName: 'Max Beispiel GmbH',
        contactName: null,
        preferredStaffId,
        slots: [{ startsAt: '2027-01-11T09:00:00.000Z', endsAt: '2027-01-11T10:00:00.000Z' }],
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Annehmen' }));
  return screen.getByRole<HTMLSelectElement>('combobox', { name: /Owner/ });
}

beforeEach(() => {
  vi.clearAllMocks();
  m.accept.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe('Gewünschte Person einer Terminanfrage', () => {
  it.each([
    ['nicht mehr wählbar', 'ehemals', 'erika', true],
    ['wählbar', 'anna', 'anna', false],
    ['keine angegeben', null, 'erika', false],
  ])('%s', async (_fall, gewuenscht, erwartet, hinweis) => {
    const auswahl = zeige(gewuenscht);
    expect(auswahl.value).toBe(erwartet);
    expect(screen.queryByText(/nicht mehr wählbar/) !== null).toBe(hinweis);
    const knoepfe = screen.getAllByRole('button', { name: /annehmen|bestätigen/i });
    fireEvent.click(knoepfe.at(-1)!);
    await waitFor(() =>
      expect(m.accept).toHaveBeenCalledWith(expect.objectContaining({ ownerStaffId: erwartet })),
    );
  });
});
