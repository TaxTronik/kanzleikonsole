// @vitest-environment jsdom
// Fachkatalog: WORKFLOW-LIFECYCLE-001, MAIL-OUTBOX-001
// Schrittzeile: Abhaken je Schrittart und Stand, Ausnahmen mit Begründung,
// Fälligkeit per Tastatur und Anzeige nach neuen Serverdaten.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  toggle: vi.fn(),
  execute: vi.fn(),
  assign: vi.fn(),
  due: vi.fn(),
  without: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: h.refresh }),
}));
vi.mock('../actions', () => ({
  toggleItemDoneAction: h.toggle,
  executeItemAction: h.execute,
  setItemAssigneeAction: h.assign,
  setItemDueDateAction: h.due,
  completeItemWithoutExecutionAction: h.without,
}));
vi.mock('../workflow-upload-button', () => ({
  WorkflowUploadButton: () => <button type="button">Hochladen</button>,
}));
vi.mock('../comments', () => ({ WorkflowItemComments: () => null }));
vi.mock('../handover-button', () => ({ HandoverButton: () => null }));
vi.mock('../../../../knowledge/context/actions', () => ({ loadKnowledgeContextAction: vi.fn() }));

import { WorkflowItemRow } from '../item-row';

const EXTERNE_ARTEN = [
  'DOCUMENT_UPLOAD',
  'CLIENT_REQUEST',
  'CLIENT_FORM',
  'CLIENT_EMAIL',
  'N8N_TRIGGER',
] as const;

const schritt: Parameters<typeof WorkflowItemRow>[0] = {
  id: 'item-1',
  clientId: 'client-1',
  title: 'Unterlagen anfordern',
  description: null,
  kind: 'TASK',
  config: {},
  n8nEvent: null,
  dueDate: null,
  doneAt: null,
  state: 'NOT_EXECUTED',
  unsentRecipients: [],
  notes: null,
  assigneeStaffId: 'staff-1',
  skill: null,
  staffOptions: [
    { id: 'staff-1', fullName: 'Anna Muster' },
    { id: 'staff-2', fullName: 'Max Beispiel' },
  ],
  triggeredRequestId: null,
  comments: [],
  documents: [],
};

const haken = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Als erledigt markieren' });
async function klick(name: string | RegExp, scope: Pick<typeof screen, 'getByRole'> = screen) {
  await act(async () => {
    fireEvent.click(scope.getByRole('button', { name }));
  });
}
const datumsfeld = () => screen.queryByLabelText<HTMLInputElement>(/Fälligkeit für/);

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of [h.toggle, h.execute, h.assign, h.due, h.without]) {
    action.mockResolvedValue({ ok: true });
  }
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Abhaken je Schrittart', () => {
  it.each(EXTERNE_ARTEN)('%s: angestoßen, nicht erledigt lässt sich abhaken', async (kind) => {
    render(<WorkflowItemRow {...schritt} kind={kind} state="EXECUTED" />);
    expect(haken().disabled).toBe(false);
    await klick('Als erledigt markieren');
    expect(h.toggle).toHaveBeenCalledWith({ id: 'item-1', done: true });
    expect(screen.queryByRole('button', { name: 'Anstoßen' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Ohne Ausführung/ })).toBeNull();
  });

  it.each(EXTERNE_ARTEN)(
    '%s: nicht angestoßen nur ausführen oder mit Begründung erledigen',
    async (kind) => {
      render(<WorkflowItemRow {...schritt} kind={kind} />);
      expect(haken().disabled).toBe(true);
      expect(
        screen.getByRole('button', { name: kind === 'DOCUMENT_UPLOAD' ? 'Hochladen' : 'Anstoßen' }),
      ).toBeTruthy();

      await klick('Ohne Ausführung erledigen');
      const dialog = within(screen.getByRole('dialog'));
      const absenden = dialog.getByRole<HTMLButtonElement>('button', { name: 'Erledigen' });
      expect(absenden.disabled).toBe(true);
      fireEvent.change(dialog.getByLabelText(/Begründung/), {
        target: { value: 'Lag bereits vor.' },
      });
      await klick('Erledigen', dialog);
      expect(h.without).toHaveBeenCalledWith({ id: 'item-1', reason: 'Lag bereits vor.' });
      expect(h.toggle).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it('eine Aufgabe bleibt direkt abhakbar', () => {
    render(<WorkflowItemRow {...schritt} />);
    expect(haken().disabled).toBe(false);
    expect(screen.queryByRole('button', { name: /Ohne Ausführung/ })).toBeNull();
  });

  it('nennt das n8n-Event, das Aufgabe und Dokument beim Abhaken auslösen', () => {
    const { rerender } = render(<WorkflowItemRow {...schritt} n8nEvent="ablage" />);
    expect(haken().title).toBe(
      'Manuelle Aufgabe — direkt abhaken; löst das n8n-Event „ablage“ aus',
    );
    rerender(
      <WorkflowItemRow {...schritt} kind="DOCUMENT_UPLOAD" state="EXECUTED" n8nEvent="ablage" />,
    );
    expect(haken().title).toBe('Bereits ausgeführt — abhaken; löst das n8n-Event „ablage“ aus');
    // Diese Arten haben ihr Ereignis schon beim Anstoßen gesendet.
    rerender(
      <WorkflowItemRow {...schritt} kind="CLIENT_REQUEST" state="EXECUTED" n8nEvent="ablage" />,
    );
    expect(haken().title).toBe('Bereits ausgeführt — abhaken');
  });

  it('während der Ausführung ist nichts davon möglich', () => {
    render(<WorkflowItemRow {...schritt} kind="CLIENT_EMAIL" state="RUNNING" />);
    expect(haken().disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Anstoßen' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Ohne Ausführung/ })).toBeNull();
    expect(screen.getByText(/wird gerade ausgeführt/)).toBeTruthy();
    expect(haken().title).toBe('Erst nach der Ausführung abhaken');
  });
});

describe('Unklarer Versand', () => {
  const unklar = {
    ...schritt,
    kind: 'CLIENT_EMAIL',
    state: 'UNCERTAIN',
    unsentRecipients: [{ email: 'erika@example.test', uncertain: true }],
  } as const;

  it('nennt die Adressen und sendet erst nach Bestätigung erneut', async () => {
    render(<WorkflowItemRow {...unklar} />);
    expect(screen.getByText(/erika@example\.test/).textContent).toMatch(/möglicherweise/);
    expect(haken().disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Anstoßen' })).toBeNull();

    await klick('Erneut senden');
    expect(h.execute).not.toHaveBeenCalled();
    await klick('Trotzdem erneut senden', within(screen.getByRole('dialog')));
    expect(h.execute).toHaveBeenCalledWith({ id: 'item-1', resendUncertain: true });
    expect(h.refresh).toHaveBeenCalled();
  });

  it('lässt abgelehnte Adressen ohne die unklaren wiederholen', async () => {
    render(
      <WorkflowItemRow
        {...unklar}
        unsentRecipients={[
          ...unklar.unsentRecipients,
          { email: 'max@example.test', uncertain: false },
        ]}
      />,
    );
    expect(screen.queryByText(/max@example\.test/)).toBeNull();
    await klick('Anstoßen');
    expect(h.execute).toHaveBeenCalledWith({ id: 'item-1' });
  });
});

describe('Fälligkeit', () => {
  const gespeichert = { ...schritt, dueDate: '2026-12-20T00:00:00.000Z' };
  /** Wie der Browser: jede Ziffer ergibt ein gültiges Zwischendatum. */
  function tippe(...werte: string[]) {
    for (const value of werte) fireEvent.change(datumsfeld()!, { target: { value } });
  }

  it.each([
    ['Enter', () => fireEvent.keyDown(datumsfeld()!, { key: 'Enter' })],
    ['Verlassen des Felds', () => fireEvent.blur(datumsfeld()!)],
  ])('speichert erst mit %s und nur das fertige Datum', async (_weg, abschliessen) => {
    render(<WorkflowItemRow {...gespeichert} />);
    await klick(/fällig 20\.12\.2026/);
    tippe('2026-12-02', '2026-12-24', '2026-01-24', '0002-01-24', '2027-01-24');
    expect(h.due).not.toHaveBeenCalled();
    expect(datumsfeld()!.value).toBe('2027-01-24');

    await act(async () => {
      abschliessen();
    });
    expect(h.due).toHaveBeenCalledExactlyOnceWith({ id: 'item-1', dueDate: '2027-01-24' });
    expect(datumsfeld()).toBeNull();
  });

  it('Escape verwirft die Eingabe, unverändert wird nicht gespeichert', async () => {
    render(<WorkflowItemRow {...gespeichert} />);
    await klick(/fällig 20\.12\.2026/);
    tippe('2026-02-20');
    await act(async () => {
      fireEvent.keyDown(datumsfeld()!, { key: 'Escape' });
    });
    expect(datumsfeld()).toBeNull();
    await klick(/fällig 20\.12\.2026/);
    await act(async () => {
      fireEvent.blur(datumsfeld()!);
    });
    expect(h.due).not.toHaveBeenCalled();
  });

  it('löscht die Fälligkeit bei leerem Feld, nicht bei unvollständiger Eingabe', async () => {
    render(<WorkflowItemRow {...gespeichert} />);
    await klick(/fällig/);
    tippe('');
    Object.defineProperty(datumsfeld()!, 'validity', { value: { badInput: true } });
    await act(async () => {
      fireEvent.blur(datumsfeld()!);
    });
    expect(h.due).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Bitte ein vollständiges Datum eingeben.');

    await klick(/fällig/);
    tippe('');
    await act(async () => {
      fireEvent.blur(datumsfeld()!);
    });
    expect(h.due).toHaveBeenCalledExactlyOnceWith({ id: 'item-1', dueDate: null });
  });

  it.each(['Enter', 'Escape'])('gibt den Tastaturfokus nach %s zurück', async (key) => {
    render(<WorkflowItemRow {...gespeichert} />);
    const knopf = () => screen.getByRole('button', { name: /fällig 20\.12\.2026/ });
    expect(document.activeElement).not.toBe(knopf());
    await klick(/fällig/);
    expect(document.activeElement).toBe(datumsfeld());
    await act(async () => {
      fireEvent.keyDown(datumsfeld()!, { key });
    });
    expect(document.activeElement).toBe(knopf());
  });

  it('holt den Fokus nach dem Verlassen des Felds nicht zurück', async () => {
    render(<WorkflowItemRow {...gespeichert} />);
    await klick(/fällig/);
    await act(async () => {
      screen.getByRole('combobox').focus();
    });
    expect(datumsfeld()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
  });

  it('zeigt die Ablehnung des Servers und den gespeicherten Tag', async () => {
    h.due.mockResolvedValue({ ok: false, error: 'Bitte ein Datum zwischen …' });
    render(<WorkflowItemRow {...gespeichert} />);
    await klick(/fällig/);
    tippe('0002-01-24');
    await act(async () => {
      fireEvent.keyDown(datumsfeld()!, { key: 'Enter' });
    });
    expect(screen.getByRole('alert').textContent).toBe('Bitte ein Datum zwischen …');
    expect(screen.getByRole('button', { name: /fällig 20\.12\.2026/ })).toBeTruthy();
  });

  // Um 23:30 Uhr UTC am 20.12. ist in Berlin bereits der 21.12.
  it.each([
    ['gestern', '2026-12-20', '2026-12-20T23:30:00.000Z', true],
    ['heute', '2026-12-21', '2026-12-20T23:30:00.000Z', false],
    ['heute', '2026-12-21', '2026-12-21T12:00:00.000Z', false],
    ['morgen', '2026-12-22', '2026-12-21T22:30:00.000Z', false],
  ])('%s (%s) fällig um %s: überfällig %s', (_tag, tag, jetzt, ueberfaellig) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(jetzt) });
    render(<WorkflowItemRow {...schritt} dueDate={`${tag}T00:00:00.000Z`} />);
    const knopf = screen.getByRole('button', { name: /fällig/ });
    expect(knopf.className.includes('text-red-700')).toBe(ueberfaellig);
  });
});

describe('Zuständigkeit', () => {
  // Deaktivierte Personen stehen nicht in der Auswahl; „niemand“ wäre falsch.
  it('zeigt eine nicht mehr wählbare Person und lässt sich ändern', async () => {
    render(<WorkflowItemRow {...schritt} assigneeStaffId="staff-ausgeschieden" />);
    const auswahl = screen.getByRole<HTMLSelectElement>('combobox');
    expect(auswahl.selectedOptions[0]?.textContent).toBe('Nicht mehr wählbare Person');
    expect(auswahl.selectedOptions[0]?.disabled).toBe(true);

    await act(async () => {
      fireEvent.change(auswahl, { target: { value: '' } });
    });
    expect(h.assign).toHaveBeenCalledWith({ id: 'item-1', staffId: null });
  });

  it('bietet sonst nur wählbare Personen an', () => {
    render(<WorkflowItemRow {...schritt} />);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      '— niemand —',
      'Anna Muster',
      'Max Beispiel',
    ]);
  });
});

describe('Neue Serverdaten', () => {
  it('zeigt nach einer Übergabe Zuständigkeit, Frist und Stand aus den Props', () => {
    const { rerender } = render(<WorkflowItemRow {...schritt} kind="CLIENT_REQUEST" />);
    const auswahl = () => screen.getByRole<HTMLSelectElement>('combobox');
    expect(auswahl().value).toBe('staff-1');

    rerender(
      <WorkflowItemRow
        {...schritt}
        kind="CLIENT_REQUEST"
        assigneeStaffId="staff-2"
        dueDate="2027-01-15T00:00:00.000Z"
        state="EXECUTED"
        triggeredRequestId="request-1"
      />,
    );
    expect(auswahl().value).toBe('staff-2');
    expect(screen.getByRole('button', { name: /fällig 15\.1\.2027/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Anstoßen' })).toBeNull();
    expect(screen.getByRole('link', { name: /Anforderung öffnen/ })).toBeTruthy();

    rerender(<WorkflowItemRow {...schritt} doneAt="2026-12-21T10:00:00.000Z" />);
    expect(screen.getByRole('button', { name: /^Erledigt/ })).toBeTruthy();
  });
});
