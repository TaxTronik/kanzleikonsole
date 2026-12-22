// @vitest-environment jsdom
// Fachkatalog: WORKFLOW-LIFECYCLE-001
// Schritt zu einem laufenden Workflow hinzufügen: „ich (Standard)“ überlässt
// die Zuordnung dem Server, das Datumsfeld nennt dieselben Grenzen wie er.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ add: vi.fn(), refresh: vi.fn() }));
vi.mock('../actions', () => ({ addItemToInstanceAction: h.add }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: h.refresh }),
}));

import { AddStepForm } from '../add-step-form';

function oeffnen() {
  render(
    <AddStepForm
      instanceId="instance-1"
      staffOptions={[{ id: 'staff-2', fullName: 'Max Beispiel' }]}
      formTemplates={[]}
      requestTemplates={[]}
      emailTemplates={[]}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Schritt hinzufügen' }));
  fireEvent.change(screen.getByLabelText('Titel des neuen Schritts'), {
    target: { value: 'Belege prüfen' },
  });
}

async function anlegen() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Schritt anlegen' }));
  });
}

beforeEach(() => {
  h.add.mockReset().mockResolvedValue({ ok: true });
  h.refresh.mockReset();
});

describe('Schritt hinzufügen', () => {
  it('lässt bei „ich (Standard)“ den Server die anlegende Person eintragen', async () => {
    oeffnen();
    const auswahl = screen.getByLabelText<HTMLSelectElement>('Bearbeiter');
    expect(auswahl.selectedOptions[0]!.textContent).toBe('— ich (Standard) —');
    await anlegen();
    expect(h.add).toHaveBeenCalledTimes(1);
    // null hieße „niemand“.
    expect(h.add.mock.calls[0]![0].assigneeStaffId).toBeUndefined();
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it('nennt je Schrittart, wann das n8n-Event hinausgeht', () => {
    oeffnen();
    expect(screen.getByText(/Gesendet wird beim Abhaken, höchstens einmal/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Schritt-Typ'), { target: { value: 'N8N_TRIGGER' } });
    expect(screen.getByText(/Gesendet wird beim Anstoßen, höchstens einmal/)).toBeTruthy();
  });

  it('übergibt eine gewählte Person', async () => {
    oeffnen();
    fireEvent.change(screen.getByLabelText('Bearbeiter'), { target: { value: 'staff-2' } });
    await anlegen();
    expect(h.add.mock.calls[0]![0].assigneeStaffId).toBe('staff-2');
  });

  it('begrenzt die Fälligkeit wie der Server', () => {
    oeffnen();
    const feld = screen.getByLabelText<HTMLInputElement>('Fälligkeit (optional)');
    expect([feld.min, feld.max]).toEqual(['2000-01-01', '2099-12-31']);
  });
});
