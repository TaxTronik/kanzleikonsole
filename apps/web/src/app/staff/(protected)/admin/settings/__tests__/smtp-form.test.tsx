// @vitest-environment jsdom
// SMTP-Formular: Das gespeicherte Passwort gehört zum gespeicherten Server und
// Benutzernamen. Ein anderer Zugang (auch über die Schnellwahl) verlangt eine
// Neueingabe; ein nicht lesbares Passwort wird benannt.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SmtpFormConfig } from '@/server/settings/smtp';

const h = vi.hoisted(() => ({ save: vi.fn(), test: vi.fn(), reset: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/staff/admin/settings/mail',
}));
vi.mock('../actions', () => ({
  saveSmtpAction: h.save,
  sendTestMailAction: h.test,
  resetSmtpAction: h.reset,
}));

import { SmtpForm } from '../smtp-form';

const gespeichert: SmtpFormConfig = {
  host: 'smtp.alt.example',
  port: 587,
  secure: false,
  user: 'kanzlei@example.test',
  from: 'kanzlei@example.test',
  replyTo: '',
  passwordState: 'STORED',
};

function zeige(initial: SmtpFormConfig | null = gespeichert) {
  render(
    <SmtpForm
      initial={initial}
      revision="stand-1"
      envFallback={{ host: 'mail.example.test', port: 25, from: 'kanzlei@example.test' }}
      defaultTestTo="anna@example.test"
    />,
  );
}
const beibehalten = () =>
  screen.getByRole<HTMLInputElement>('checkbox', { name: /Gespeichertes Passwort beibehalten/ });
const passwort = () => screen.getByLabelText<HTMLInputElement>('Passwort');
/** Felder, die der Testversand an die Server Action schickt. */
async function testversand(): Promise<FormData> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Test senden' }));
  });
  return h.test.mock.calls.at(-1)![1] as FormData;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.test.mockResolvedValue({ ok: true });
});

describe('SMTP-Formular: gespeichertes Passwort', () => {
  it('behält das Passwort für den gespeicherten Zugang', async () => {
    zeige();
    expect(beibehalten().checked).toBe(true);
    expect(passwort().required).toBe(false);
    expect((await testversand()).get('keepPassword')).toBe('on');
  });

  it('verlangt nach der Schnellwahl eines anderen Anbieters ein neues Passwort', async () => {
    zeige();
    fireEvent.click(screen.getByRole('button', { name: 'mailbox.org' }));
    expect(beibehalten().checked).toBe(false);
    expect(beibehalten().disabled).toBe(true);
    expect(passwort().required).toBe(true);
    expect(screen.getByText(/gilt nur für smtp\.alt\.example/)).toBeTruthy();
    expect((await testversand()).get('keepPassword')).toBeNull();

    // Zurück zum gespeicherten Server: Das Passwort gilt wieder.
    fireEvent.change(screen.getByLabelText('SMTP-Server'), {
      target: { value: 'SMTP.alt.example' },
    });
    expect(beibehalten().checked).toBe(true);
  });

  it('verlangt auch bei anderem Benutzernamen ein neues Passwort', () => {
    zeige();
    fireEvent.change(screen.getByLabelText('Benutzername'), {
      target: { value: 'max@example.test' },
    });
    expect(beibehalten().checked).toBe(false);
    expect(passwort().required).toBe(true);
  });

  it('benennt ein nicht lesbares Passwort und behält es bis zur Neueingabe', () => {
    zeige({ ...gespeichert, passwordState: 'UNREADABLE' });
    expect(screen.getByRole('alert').textContent).toContain('nicht lesbar');
    expect(beibehalten().checked).toBe(true);
  });

  it('bietet ohne gespeichertes Passwort kein Beibehalten an', () => {
    zeige({ ...gespeichert, passwordState: 'NONE' });
    expect(screen.queryByRole('checkbox', { name: /beibehalten/ })).toBeNull();
    expect(passwort().required).toBe(false);
  });
});
