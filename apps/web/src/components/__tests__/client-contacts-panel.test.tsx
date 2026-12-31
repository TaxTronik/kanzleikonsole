// @vitest-environment jsdom
// Fachkatalog: ACCESS-TENANT-RLS-001
// Ansprechpartner in der Mandantenakte: Ausgang des Login-Links, Rückfrage bei
// vorhandener E-Mail und Versand aus der Zeile (Vollprüfung 2026-12-21, M92 und N79).
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { ClientContactsPanel, type ContactActions } from '../client-contacts-panel';

const KONTAKT = {
  id: '33333333-3333-4333-8333-333333333333',
  fullName: 'Anna Muster',
  email: 'anna.muster@example.test',
  phone: null,
  role: null,
  lastLoginAt: null,
};
const GRUND = 'Erst nach abgeschlossener GwG-Verifikation möglich.';

type Aktionen = { [K in keyof ContactActions]?: Mock<ContactActions[K]> };

function zeigen({ blocked = null as string | null, actions = {} as Aktionen } = {}) {
  const alle = {
    invite: vi.fn<ContactActions['invite']>(),
    deactivate: vi.fn<ContactActions['deactivate']>(),
    update: vi.fn<ContactActions['update']>(),
    rotateIcalToken: vi.fn<ContactActions['rotateIcalToken']>(),
    sendLoginLink: vi.fn<ContactActions['sendLoginLink']>(),
    ...actions,
  };
  render(
    <ClientContactsPanel
      clientId="client-1"
      contacts={[KONTAKT]}
      loginLinkBlocked={blocked}
      actions={alle}
    />,
  );
  return alle;
}

async function anlegen() {
  fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
  const form = screen.getByLabelText<HTMLInputElement>('Name').form!;
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Anna Beispiel' } });
  fireEvent.change(screen.getByLabelText('E-Mail'), { target: { value: KONTAKT.email } });
  const absenden = () => act(async () => void fireEvent.submit(form));
  await absenden();
  return absenden;
}

const checkbox = (name: RegExp | string) => screen.getByLabelText<HTMLInputElement>(name);

it('sendet beim Bearbeiten den Stand mit, aus dem die Zeile vorbelegt wurde', async () => {
  const { update } = zeigen({ actions: { update: vi.fn().mockResolvedValue({ ok: true }) } });
  fireEvent.click(screen.getByRole('button', { name: /bearbeiten/i }));
  fireEvent.change(screen.getByLabelText('Rolle'), { target: { value: 'Prokura' } });
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Speichern' })));
  const { fullName, email, phone, role } = KONTAKT;
  expect(update).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ role: 'Prokura', loaded: { fullName, email, phone, role } }),
  );
});

describe('Login-Link beim Anlegen', () => {
  it('ist ohne Freigabe gesperrt, nennt den Grund und wird nicht angefordert', async () => {
    const { invite } = zeigen({
      blocked: GRUND,
      actions: { invite: vi.fn().mockResolvedValue({ ok: true }) },
    });
    const absenden = anlegen();
    expect(checkbox('Login-Link per E-Mail senden')).toMatchObject({
      checked: false,
      disabled: true,
    });
    expect(screen.getByText(GRUND)).toBeTruthy();
    await absenden;
    expect(invite.mock.calls[0]![1].has('sendInvite')).toBe(false);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: /^Login-Link senden/ }).disabled,
    ).toBe(true);
  });

  it.each([
    ['not_eligible', 'alert', /nicht freigegeben/],
    ['rate_limited', 'alert', /Minute/],
    ['failed', 'alert', /Mailversand ist fehlgeschlagen/],
    ['pending', 'alert', /beauftragt, aber noch nicht versendet/],
    ['sent', 'status', /^Login-Link versendet/],
  ])('nennt nach dem Schließen des Formulars den Ausgang %s', async (loginLink, rolle, text) => {
    zeigen({ actions: { invite: vi.fn().mockResolvedValue({ ok: true, loginLink }) } });
    await anlegen();
    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(screen.getByRole(rolle).textContent).toMatch(text);

    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    expect(screen.queryByText(text)).toBeNull();
  });
});

describe('vorhandene E-Mail', () => {
  it('ändert den Ansprechpartner erst nach der Bestätigung für genau diesen Kontakt', async () => {
    const { invite } = zeigen({
      actions: {
        invite: vi
          .fn()
          .mockResolvedValueOnce({
            ok: false,
            errorCode: 'CONFLICT',
            error: 'Mit dieser E-Mail ist bereits Anna Muster als Ansprechpartner hinterlegt.',
            existingContact: { id: KONTAKT.id, active: false },
          })
          .mockResolvedValue({ ok: true }),
      },
    });
    const absenden = await anlegen();
    expect(screen.getByRole('alert').textContent).toContain('bereits Anna Muster');
    const bestaetigung = checkbox(/wieder aktivieren/);
    expect(bestaetigung.checked).toBe(false);
    expect(invite.mock.calls[0]![1].has('confirmedContactId')).toBe(false);

    fireEvent.click(bestaetigung);
    await absenden();
    const gesendet = invite.mock.calls[1]![1];
    expect(gesendet.get('confirmedContactId')).toBe(KONTAKT.id);
    expect(gesendet.get('fullName')).toBe('Anna Beispiel');
  });
});

describe('Login-Link aus der Zeile', () => {
  const oeffnen = () => fireEvent.click(screen.getByRole('button', { name: 'Login-Link senden' }));
  const senden = () =>
    act(
      async () =>
        void fireEvent.click(
          within(screen.getByRole('dialog')).getByRole('button', { name: 'Senden' }),
        ),
    );

  it('fragt nach und bestätigt den Versand', async () => {
    const { sendLoginLink } = zeigen({
      actions: { sendLoginLink: vi.fn().mockResolvedValue({ ok: true, loginLink: 'sent' }) },
    });
    oeffnen();
    expect(screen.getByRole('dialog').textContent).toContain(KONTAKT.email);
    expect(sendLoginLink).not.toHaveBeenCalled();
    await senden();
    expect(sendLoginLink).toHaveBeenCalledWith({ contactId: KONTAKT.id, clientId: 'client-1' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Login-Link versendet.');
  });

  it('meldet einen beauftragten Link nicht als versendet', async () => {
    zeigen({
      actions: { sendLoginLink: vi.fn().mockResolvedValue({ ok: true, loginLink: 'pending' }) },
    });
    oeffnen();
    await senden();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/noch nicht versendet/);
  });

  it('zeigt den Grund, wenn kein Link versendet wurde', async () => {
    zeigen({
      actions: {
        sendLoginLink: vi.fn().mockResolvedValue({ ok: false, error: 'Kein Login-Link versendet' }),
      },
    });
    oeffnen();
    await senden();
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe(
      'Kein Login-Link versendet',
    );
  });
});
