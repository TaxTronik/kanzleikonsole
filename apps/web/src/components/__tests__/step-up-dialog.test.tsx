// @vitest-environment jsdom
// Fachkatalog: FIBU-POST-STEPUP-001
//
// Bestätigungsdialog als Verhaltenstest: Er zeigt genau den Weg der Sitzung
// (TOTP, Sicherheitsschlüssel, Entwicklungsmodus), hält Fehler im Dialog,
// holt nach einem Fehlschlag eine frische Zeremonie und bricht über Button
// und Escape ab. withStepUp wiederholt eine Action nach erfolgreicher
// Bestätigung genau einmal.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  begin: vi.fn(),
  confirm: vi.fn(),
  startAuthentication: vi.fn(),
}));

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: m.startAuthentication,
}));
vi.mock('@/server/auth/step-up-actions', () => ({
  beginStepUpAction: m.begin,
  confirmStepUpAction: m.confirm,
}));

import { StepUpDialog, STEP_UP_CANCELLED_MESSAGE, withStepUp } from '../step-up-dialog';

const keyChallenge = (id: string) => ({
  ok: true,
  challenge: { method: 'security_key', ceremonyId: id, options: { challenge: id } },
});

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
});

function renderDialog() {
  const onConfirmed = vi.fn();
  const onCancel = vi.fn();
  render(<StepUpDialog action="FIBU_BATCH_POST" onConfirmed={onConfirmed} onCancel={onCancel} />);
  return { onConfirmed, onCancel };
}

describe('StepUpDialog — TOTP', () => {
  beforeEach(() => {
    m.begin.mockResolvedValue({ ok: true, challenge: { method: 'totp' } });
  });

  it('nennt die Aktion und bestätigt mit dem Code', async () => {
    m.confirm.mockResolvedValue({ ok: true, confirmed: {} });
    const { onConfirmed } = renderDialog();
    expect(screen.getByRole('dialog').textContent).toContain('„Buchungsstapel festschreiben“');
    expect(m.begin).toHaveBeenCalledWith({ action: 'FIBU_BATCH_POST' });

    const input = await screen.findByLabelText('Code aus der Authenticator-App');
    const submit = screen.getByRole('button', { name: 'Bestätigen' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: '12 34-56' } });
    expect((input as HTMLInputElement).value).toBe('123456');
    await act(async () => {
      fireEvent.click(submit);
    });

    expect(m.confirm).toHaveBeenCalledWith({
      action: 'FIBU_BATCH_POST',
      proof: { method: 'totp', code: '123456' },
    });
    expect(onConfirmed).toHaveBeenCalledTimes(1);
  });

  it('zeigt eine Ablehnung im Dialog, leert das Feld und bleibt offen', async () => {
    m.confirm.mockResolvedValue({ ok: false, error: 'Der Code ist ungültig oder abgelaufen.' });
    const { onConfirmed, onCancel } = renderDialog();
    const input = await screen.findByLabelText('Code aus der Authenticator-App');
    fireEvent.change(input, { target: { value: '654321' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }));
    });

    expect(screen.getByRole('alert').textContent).toBe('Der Code ist ungültig oder abgelaufen.');
    expect((input as HTMLInputElement).value).toBe('');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeTruthy();
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('bricht über den Button und über Escape ab', async () => {
    const { onCancel } = renderDialog();
    await screen.findByLabelText('Code aus der Authenticator-App');
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(m.confirm).not.toHaveBeenCalled();
  });
});

describe('StepUpDialog — Sicherheitsschlüssel', () => {
  it('reicht die Assertion mit der Zeremonie ein', async () => {
    m.begin.mockResolvedValue(keyChallenge('ceremony-1'));
    m.startAuthentication.mockResolvedValue({ id: 'cred', type: 'public-key' });
    m.confirm.mockResolvedValue({ ok: true, confirmed: {} });
    const { onConfirmed } = renderDialog();
    const button = await screen.findByRole('button', { name: 'Schlüssel verwenden' });
    await act(async () => {
      fireEvent.click(button);
    });

    expect(m.startAuthentication).toHaveBeenCalledWith({
      optionsJSON: { challenge: 'ceremony-1' },
    });
    expect(m.confirm).toHaveBeenCalledWith({
      action: 'FIBU_BATCH_POST',
      proof: {
        method: 'security_key',
        ceremonyId: 'ceremony-1',
        response: { id: 'cred', type: 'public-key' },
      },
    });
    expect(onConfirmed).toHaveBeenCalledTimes(1);
  });

  it('meldet einen Abbruch im Browser und holt eine frische Zeremonie', async () => {
    m.begin
      .mockResolvedValueOnce(keyChallenge('ceremony-1'))
      .mockResolvedValueOnce(keyChallenge('ceremony-2'));
    m.startAuthentication.mockRejectedValueOnce(
      Object.assign(new Error('abgebrochen'), { name: 'NotAllowedError' }),
    );
    const { onConfirmed } = renderDialog();
    const keyButton = await screen.findByRole('button', { name: 'Schlüssel verwenden' });
    await act(async () => {
      fireEvent.click(keyButton);
    });

    expect(screen.getByRole('alert').textContent).toBe(
      'Die Bestätigung mit dem Schlüssel wurde abgebrochen oder ist abgelaufen.',
    );
    await waitFor(() => expect(m.begin).toHaveBeenCalledTimes(2));
    m.startAuthentication.mockResolvedValueOnce({ id: 'cred', type: 'public-key' });
    m.confirm.mockResolvedValueOnce({ ok: true, confirmed: {} });
    const retryButton = await screen.findByRole('button', { name: 'Schlüssel verwenden' });
    await act(async () => {
      fireEvent.click(retryButton);
    });
    expect(m.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ proof: expect.objectContaining({ ceremonyId: 'ceremony-2' }) }),
    );
    expect(onConfirmed).toHaveBeenCalledTimes(1);
  });

  it('zeigt eine Ablehnung des Servers und startet neu', async () => {
    m.begin
      .mockResolvedValueOnce(keyChallenge('ceremony-1'))
      .mockResolvedValueOnce(keyChallenge('ceremony-2'));
    m.startAuthentication.mockResolvedValue({ id: 'cred', type: 'public-key' });
    m.confirm.mockResolvedValue({
      ok: false,
      error: 'Der Sicherheitsschlüssel konnte nicht verifiziert werden.',
    });
    const { onConfirmed } = renderDialog();
    const keyButton = await screen.findByRole('button', { name: 'Schlüssel verwenden' });
    await act(async () => {
      fireEvent.click(keyButton);
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'Der Sicherheitsschlüssel konnte nicht verifiziert werden.',
    );
    await waitFor(() => expect(m.begin).toHaveBeenCalledTimes(2));
    expect(onConfirmed).not.toHaveBeenCalled();
  });
});

describe('StepUpDialog — Start und Entwicklungsmodus', () => {
  it('zeigt einen Fehler beim Start und lässt es erneut versuchen', async () => {
    m.begin
      .mockResolvedValueOnce({
        ok: false,
        error: 'Die Bestätigung passt nicht zu Ihrer Anmeldeart. Bitte melden Sie sich neu an.',
      })
      .mockResolvedValueOnce({ ok: true, challenge: { method: 'totp' } });
    renderDialog();
    expect((await screen.findByRole('alert')).textContent).toContain('Anmeldeart');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    });
    expect(await screen.findByLabelText('Code aus der Authenticator-App')).toBeTruthy();
  });

  it('bestätigt im Entwicklungsmodus ohne Faktor', async () => {
    m.begin.mockResolvedValue({ ok: true, challenge: { method: 'dev_skip_totp' } });
    m.confirm.mockResolvedValue({ ok: true, confirmed: {} });
    const { onConfirmed } = renderDialog();
    expect((await screen.findByText(/Entwicklungsmodus/)).textContent).toContain('Audit');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }));
    });
    expect(m.confirm).toHaveBeenCalledWith({
      action: 'FIBU_BATCH_POST',
      proof: { method: 'dev_skip_totp' },
    });
    expect(onConfirmed).toHaveBeenCalledTimes(1);
  });
});

describe('withStepUp', () => {
  const required = {
    ok: false,
    error: 'Bitte bestätigen.',
    errorCode: 'STEP_UP_REQUIRED',
  } as const;

  it('fragt nicht, wenn die Action keine Bestätigung verlangt', async () => {
    const ask = vi.fn();
    const run = vi.fn().mockResolvedValue({ ok: false, error: 'Fachfehler' });
    await expect(withStepUp('FIBU_EXPORT', run, ask)).resolves.toEqual({
      ok: false,
      error: 'Fachfehler',
    });
    expect(ask).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('wiederholt die Action nach erfolgreicher Bestätigung genau einmal', async () => {
    const ask = vi.fn().mockResolvedValue(true);
    const run = vi
      .fn()
      .mockResolvedValueOnce(required)
      .mockResolvedValueOnce({ ok: true, posted: 3 });
    await expect(withStepUp('FIBU_BATCH_POST', run, ask)).resolves.toEqual({
      ok: true,
      posted: 3,
    });
    expect(ask).toHaveBeenCalledWith('FIBU_BATCH_POST');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('meldet den Abbruch und wiederholt nichts', async () => {
    const run = vi.fn().mockResolvedValue(required);
    await expect(withStepUp('FIBU_BATCH_POST', run, async () => false)).resolves.toEqual({
      ok: false,
      error: STEP_UP_CANCELLED_MESSAGE,
      errorCode: 'STEP_UP_REQUIRED',
      cancelled: true,
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('fragt auch nach der Wiederholung nicht erneut (keine Schleife)', async () => {
    const ask = vi.fn().mockResolvedValue(true);
    const run = vi.fn().mockResolvedValue(required);
    await expect(withStepUp('FIBU_BATCH_POST', run, ask)).resolves.toEqual(required);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
