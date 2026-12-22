// @vitest-environment jsdom
// Erledigen-Haken in „Mein Tag“: Die Vorwegnahme gilt nur, bis der Server
// antwortet. Eine Ablehnung oder ein Verbindungsabbruch nimmt sie zurück. Ein
// Schritt mit Außenwirkung bekommt erst nach der Ausführung einen Haken
// (WORKFLOW-LIFECYCLE-001).
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';
import type { CompletionAction } from '../my-day-completion';
import { MyDayToggle } from '../my-day-toggle';

const complete = vi.fn<CompletionAction>();

async function toggle() {
  render(<MyDayToggle id="item-1" completable complete={complete} />);
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Als erledigt markieren' });
  await act(async () => {
    fireEvent.click(button);
  });
  return button;
}

beforeEach(() => {
  complete.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('MyDayToggle', () => {
  it('nimmt den Haken nach einer Ablehnung zurück und nennt den Grund', async () => {
    complete.mockResolvedValue({ ok: false, error: 'Keine Berechtigung.' });
    const button = await toggle();
    expect(complete).toHaveBeenCalledWith({ id: 'item-1', done: true });
    const meldung = screen.getByRole('alert');
    expect(meldung.textContent).toBe('Keine Berechtigung.');
    // Sichtbar, nicht nur für Screenreader.
    expect(meldung.className).not.toContain('sr-only');
    expect(button.disabled).toBe(false);
  });

  it('bietet für einen nicht ausgeführten Schritt keinen Haken an', () => {
    render(<MyDayToggle id="item-1" completable={false} complete={complete} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByTitle('Erst im Workflow ausführen')).toBeTruthy();
  });

  it('bleibt nur nach einem gespeicherten Ergebnis erledigt', async () => {
    complete.mockResolvedValue({ ok: true });
    const button = await toggle();
    expect(button.disabled).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('nimmt den Haken auch bei einem Verbindungsabbruch zurück', async () => {
    complete.mockRejectedValue(new TypeError('Failed to fetch'));
    const button = await toggle();
    expect(screen.getByRole('alert').textContent).toBe(ACTION_UNCONFIRMED);
    expect(button.disabled).toBe(false);
  });
});
