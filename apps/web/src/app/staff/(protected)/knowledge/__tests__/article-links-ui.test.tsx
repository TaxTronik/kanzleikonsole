// @vitest-environment jsdom
// Fachkatalog: KNOWLEDGE-CONTEXT-001
//
// Oberfläche zu verknüpften Leitfäden: Die Rückfrage vor dem Löschen nennt die
// Verwendungen, und die Leitfadenseite zeigt nicht mehr verfügbare Artikel zum
// Abwählen. Die Actions prüft article-links-db.test.ts gegen PostgreSQL.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ usage: vi.fn(), remove: vi.fn(), save: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('../actions', () => ({ articleUsageAction: h.usage, deleteArticleAction: h.remove }));
vi.mock('../context/actions', () => ({ saveKnowledgeContextAction: h.save }));

import { DeleteArticleForm } from '../[id]/delete-article-form';
import { ContextEditor } from '../context/editor';

beforeEach(() => {
  vi.clearAllMocks();
  h.remove.mockResolvedValue({ ok: true });
});

describe('Artikel löschen', () => {
  const OHNE = { workflowSteps: [], requestTemplates: [], openItems: 0, openRequests: 0 };
  const klick = async (attachments = 0) => {
    render(<DeleteArticleForm id="artikel-1" title="Alter Leitfaden" attachments={attachments} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Löschen' }));
    });
    return screen.findByRole('dialog');
  };
  const beantworten = (dialog: HTMLElement, name: string) =>
    act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name }));
    });

  it('nennt die Verwendungen und löscht erst nach der Bestätigung', async () => {
    h.usage.mockResolvedValue({
      ok: true,
      usage: {
        workflowSteps: Array.from({ length: 7 }, (_, i) => `Jahresabschluss: Schritt ${i + 1}`),
        requestTemplates: ['Belege anfordern'],
        openItems: 3,
        openRequests: 2,
      },
    });
    const dialog = await klick();
    expect(h.usage).toHaveBeenCalledWith({ id: 'artikel-1' });
    expect(h.remove).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain('„Alter Leitfaden“ wird endgültig gelöscht.');
    expect(dialog.textContent).not.toContain('Dokumente');
    const eintraege = within(dialog).getAllByRole('listitem');
    expect(eintraege.map((eintrag) => eintrag.textContent)).toEqual([
      expect.stringMatching(
        /^Vorlagenschritte: „Jahresabschluss: Schritt 1“.*Schritt 5“ und 2 weitere$/,
      ),
      'Anforderungsvorlagen: „Belege anfordern“',
      'Offene Schritte laufender Workflows: 3',
      'Offene Anforderungen: 2',
    ]);

    await beantworten(dialog, 'Löschen');
    await waitFor(() => expect(h.remove).toHaveBeenCalledOnce());
    expect(Object.fromEntries(h.remove.mock.calls[0]![1] as FormData)).toEqual({
      id: 'artikel-1',
    });
  });

  it('löscht nach „Abbrechen“ nicht und erwähnt keine Leitfäden ohne Verknüpfung', async () => {
    h.usage.mockResolvedValue({ ok: true, usage: OHNE });
    const dialog = await klick(2);
    expect(dialog.textContent).not.toContain('Leitfaden verknüpft');
    expect(dialog.textContent).toContain(
      'Angehängte Dateien bleiben unter Dokumente im Bereich „Kanzlei-intern“ erhalten.',
    );
    await beantworten(dialog, 'Abbrechen');
    expect(h.remove).not.toHaveBeenCalled();
  });

  it('löscht nicht, wenn die Verwendungen nicht geladen werden können', async () => {
    h.usage.mockResolvedValue({ ok: false, error: 'Nur ADMIN/PARTNER.' });
    const dialog = await klick();
    expect(dialog.textContent).toContain('Nur ADMIN/PARTNER.');
    await beantworten(dialog, 'OK');
    expect(h.remove).not.toHaveBeenCalled();
  });
});

describe('Leitfäden verknüpfen', () => {
  const zeige = () => {
    render(
      <ContextEditor
        targets={[
          {
            id: 'schritt',
            type: 'STEP',
            label: 'Schritt',
            articleIds: ['weg', 'entwurf', 'artikel-1'],
          },
          { id: 'vorlage', type: 'TEMPLATE', label: 'Vorlage', articleIds: [] },
        ]}
        articles={[
          { id: 'artikel-1', title: 'Leitfaden 1' },
          { id: 'artikel-2', title: 'Leitfaden 2' },
        ]}
        unpublished={[{ id: 'entwurf', title: 'Zurückgezogen' }]}
      />,
    );
    const waehle = (value: string) =>
      fireEvent.change(screen.getByRole('combobox'), { target: { value } });
    return { waehle };
  };
  const haken = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });
  const speichern = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    });

  it('zeigt gelöschte und zurückgezogene Artikel und lässt sie abwählen', async () => {
    const { waehle } = zeige();
    waehle('STEP:schritt');
    expect(haken('Nicht mehr vorhandener Artikel').checked).toBe(true);
    expect(haken('Zurückgezogen (nicht veröffentlicht)').checked).toBe(true);
    expect(screen.getByText('3 von höchstens 10 Artikeln ausgewählt.')).toBeTruthy();

    fireEvent.click(haken('Zurückgezogen (nicht veröffentlicht)'));
    expect(haken('Zurückgezogen (nicht veröffentlicht)').checked).toBe(false);
    fireEvent.click(haken('Leitfaden 2'));

    // Der Server lässt den gelöschten Artikel aus.
    h.save.mockResolvedValue({ ok: true, articleIds: ['artikel-1', 'artikel-2'] });
    await speichern();
    expect(h.save).toHaveBeenCalledWith({
      type: 'STEP',
      id: 'schritt',
      loadedArticleIds: ['weg', 'entwurf', 'artikel-1'],
      articleIds: ['weg', 'artikel-1', 'artikel-2'],
    });
    expect(screen.queryByRole('checkbox', { name: /Zurückgezogen|Nicht mehr/ })).toBeNull();
    expect(screen.getByText('2 von höchstens 10 Artikeln ausgewählt.')).toBeTruthy();
    expect(screen.queryByText('Nicht gespeicherte Änderungen.')).toBeNull();
  });

  it('bietet fremde nicht verfügbare Artikel an anderen Vorlagen nicht an', () => {
    const { waehle } = zeige();
    waehle('TEMPLATE:vorlage');
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  });
});
