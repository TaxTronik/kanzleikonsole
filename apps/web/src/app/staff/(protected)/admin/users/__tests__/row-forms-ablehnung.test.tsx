// @vitest-environment jsdom
// Benutzerverwaltung: Lehnt der Server eine Änderung ab, bleibt sie als offen
// erkennbar und der Grund steht daneben. Vorher sah eine abgelehnte Rolle wie
// gespeichert aus; Deaktivieren und Tätigkeitsbereiche verschwiegen den Fehler.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ setActive: vi.fn(), setRoles: vi.fn(), setSkills: vi.fn() }));
vi.mock('../actions', () => ({
  beginHardwareRecoveryStepUpAction: vi.fn(),
  recoverHardwareAccessAction: vi.fn(),
  resetPasswordAction: vi.fn(),
  resetTotpAction: vi.fn(),
  setActiveAction: h.setActive,
  setPermissionsAction: vi.fn(),
  setProfessionalProfileAction: vi.fn(),
  setRolesAction: h.setRoles,
}));
vi.mock('../../skills/actions', () => ({ setStaffSkillsAction: h.setSkills }));

import { SetRolesForm, SetSkillsForm, ToggleActiveForm } from '../row-forms';

const GRUND = 'Mindestens eine Rolle ist erforderlich.';

async function click(name: string, scope: Pick<typeof screen, 'getByRole'> = screen) {
  await act(async () => {
    fireEvent.click(scope.getByRole('button', { name }));
  });
}

beforeEach(() => {
  for (const mock of Object.values(h))
    mock.mockReset().mockResolvedValue({ ok: false, error: GRUND });
});

describe('abgelehnte Änderungen', () => {
  it('Rollen: Meldung erscheint und „Speichern“ bleibt', async () => {
    render(
      <SetRolesForm userId="u" revision="stand-1" currentRoles={['PARTNER']} canAssignAdmin />,
    );
    await click('PARTNER');
    await click('Speichern');
    expect(screen.getByRole('alert').textContent).toBe(GRUND);
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeTruthy();

    h.setRoles.mockResolvedValueOnce({ ok: true });
    await click('PARTNER');
    await click('Speichern');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
    expect(h.setRoles).toHaveBeenLastCalledWith({
      userId: 'u',
      roles: ['PARTNER'],
      expectedRevision: 'stand-1',
    });
  });

  it('Deaktivieren: der Grund steht neben der Schaltfläche', async () => {
    render(<ToggleActiveForm userId="u" active openWork="" taxCms={false} />);
    await click('Deaktivieren');
    expect(screen.getByRole('dialog').textContent).not.toContain('Noch zugewiesen');
    expect(screen.getByRole('dialog').textContent).not.toContain('Tax-CMS');
    await click('Deaktivieren', within(screen.getByRole('dialog')));
    expect(h.setActive).toHaveBeenCalledOnce();
    expect((await screen.findByRole('alert')).textContent).toBe(GRUND);
  });

  // Fachkatalog: REMINDER-TICKET-001
  it('Deaktivieren: die Rückfrage nennt, was noch zugewiesen ist', async () => {
    render(
      <ToggleActiveForm userId="u" active openWork="2 Wiedervorlagen, 1 Termin" taxCms={false} />,
    );
    await click('Deaktivieren');
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Noch zugewiesen: 2 Wiedervorlagen, 1 Termin.');
    await click('Abbrechen', within(dialog));
    expect(h.setActive).not.toHaveBeenCalled();
  });

  // Fachkatalog: TCMS-DIENST-001
  it('Deaktivieren: die Rückfrage sagt, dass das Tax-CMS in der Aufzählung fehlt', async () => {
    render(<ToggleActiveForm userId="u" active openWork="" taxCms />);
    await click('Deaktivieren');
    expect(screen.getByRole('dialog').textContent).toContain(
      'Benutzer wirklich deaktivieren? Zuständigkeiten im Tax-CMS sind hier nicht enthalten; bitte dort je Mandant prüfen.',
    );
  });

  it('Tätigkeitsbereiche: Der Dialog bleibt mit Auswahl und Meldung offen', async () => {
    render(
      <SetSkillsForm
        userId="u"
        currentSkillIds={[]}
        revision="stand"
        allSkills={[{ id: 's1', label: 'Lohn', color: null }]}
      />,
    );
    await click('Tätigkeiten zuordnen');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Lohn' }));
    await click('Speichern');
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('alert').textContent).toBe(GRUND);
    expect(dialog.getByRole<HTMLInputElement>('checkbox', { name: 'Lohn' }).checked).toBe(true);
  });
});
