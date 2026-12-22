// @vitest-environment jsdom
// Vollprüfung 2026-12-21 (M84): Der Vorlagen-Editor zeigt und speichert immer die
// Vorlage, deren Überschrift er trägt, auch beim Wechsel mit offenem Formular.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ speichern: vi.fn() }));
vi.mock('../actions', () => ({
  saveRequestTemplateAction: m.speichern,
  deleteRequestTemplateAction: vi.fn(),
}));

import { RequestTemplateEditor } from '../editor';

const vorlage = (id: string, name: string, title: string) => ({
  id,
  name,
  category: null,
  title,
  description: `Beschreibung ${name}`,
  priority: 'NORMAL' as const,
  dueAfterDays: null,
  formTemplateId: null,
  formTemplateName: null,
  active: true,
});
const VORLAGEN = [
  vorlage('a', 'Vorlage A', 'Belege Quartal'),
  vorlage('b', 'Vorlage B', 'Jahresabschluss'),
];
const bearbeiten = (index: number) =>
  fireEvent.click(screen.getAllByRole('button', { name: 'Bearbeiten' })[index]!);
const wert = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;

beforeEach(() => {
  vi.clearAllMocks();
  // Eine Ablehnung hält das Formular offen; das Neuladen der Seite kennt jsdom nicht.
  m.speichern.mockResolvedValue({ ok: false, error: 'Abgelehnt.' });
});

describe('Anforderungsvorlagen: Wechsel bei offenem Formular', () => {
  it.each<[string, () => void]>([
    ['einer neuen Vorlage', () => fireEvent.click(screen.getByText('Neue Vorlage'))],
    ['einer anderen Vorlage', () => bearbeiten(0)],
  ])('lädt nach %s die angeklickte Vorlage und sendet ihre ID', async (_vorher, oeffnen) => {
    render(<RequestTemplateEditor initial={VORLAGEN} formTemplates={[]} />);
    oeffnen();
    bearbeiten(1);
    expect(screen.getByRole('heading', { name: 'Bearbeiten: Vorlage B' })).toBeTruthy();
    expect(wert('Vorlagen-Name (intern)')).toBe('Vorlage B');
    expect(wert('Titel der Anforderung (für den Mandant)')).toBe('Jahresabschluss');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(m.speichern).toHaveBeenCalledTimes(1));
    expect(m.speichern.mock.calls[0]![0]).toMatchObject({
      id: 'b',
      name: 'Vorlage B',
      title: 'Jahresabschluss',
      description: 'Beschreibung Vorlage B',
    });
  });
});
