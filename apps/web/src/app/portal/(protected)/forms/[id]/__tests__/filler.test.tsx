// @vitest-environment jsdom
// Fachkatalog: FORM-PRESUBMIT-UPLOAD-001, FORM-SCHEMA-SNAPSHOT-001
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FormFieldType } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tippe } from '@/components/ui/__tests__/tippen';
import { saveSubmissionDraftAction, submitSubmissionAction } from '../actions';
import { PortalFormFiller } from '../filler';
import { confirmDialog } from '@/components/ui/modal';

vi.mock('@/components/ui/modal', () => ({ confirmDialog: vi.fn(async () => false) }));

vi.mock('../actions', () => ({
  discardFormFileAction: vi.fn(),
  saveSubmissionDraftAction: vi.fn(),
  submitSubmissionAction: vi.fn(),
  uploadFormFileAction: vi.fn(),
}));

it('verknüpft Feldbeschriftungen, Hilfetexte und Auswahlgruppen mit ihren Eingaben', () => {
  const types: FormFieldType[] = [
    'TEXT',
    'EMAIL',
    'PHONE',
    'TEXTAREA',
    'NUMBER',
    'MONEY',
    'DATE',
    'SELECT',
    'CHECKBOX',
  ];
  const fields = [...types, 'FILE' as const, 'MULTISELECT' as const].map((type) => ({
    id: type,
    key: type,
    label: `Feld ${type}`,
    type,
    required: type === 'FILE',
    helpText: `Hilfe ${type}`,
    defaultValue: null,
    minValue: null,
    maxValue: null,
    options: [{ value: 'a', label: 'Option A' }],
  }));
  render(
    <PortalFormFiller
      fields={fields}
      initialAnswers={{}}
      submitted={false}
      requestClosed={false}
      submissionId="test"
      fileStates={{}}
      revision="stand-1"
    />,
  );

  for (const type of types) {
    const input = screen.getByLabelText(`Feld ${type}`, { exact: true });
    expect(input.id).toBe(type);
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(
      `Hilfe ${type}`,
    );
  }
  const group = screen.getByRole('group', { name: 'Feld MULTISELECT' });
  expect(within(group).getByRole('checkbox', { name: 'Option A' })).toBeTruthy();
  const file = screen.getByLabelText(/Feld FILE.*Pflichtfeld.*Datei auswählen/);
  expect(file.getAttribute('type')).toBe('file');
  expect(
    file
      .getAttribute('aria-describedby')
      ?.split(' ')
      .map((id) => document.getElementById(id)?.textContent),
  ).toEqual(['Hilfe FILE', expect.stringContaining('Max.')]);
});

it('prüft eine Pflichtbestätigung vor dem Absendedialog', async () => {
  const field = {
    id: 'check',
    key: 'check',
    label: 'Angaben geprüft',
    type: 'CHECKBOX' as const,
    required: true,
    helpText: null,
    defaultValue: null,
    minValue: null,
    maxValue: null,
    options: null,
  };
  render(
    <PortalFormFiller
      fields={[field]}
      initialAnswers={{}}
      submitted={false}
      requestClosed={false}
      submissionId="test"
      fileStates={{}}
      revision="stand-1"
    />,
  );
  const send = screen.getByRole('button', { name: 'Absenden' });
  fireEvent.click(send);
  expect(screen.getByRole('alert').textContent).toBe(
    'Pflichtfeld nicht bestätigt: Angaben geprüft',
  );
  expect(confirmDialog).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Angaben geprüft/ }));
  fireEvent.click(send);
  expect(confirmDialog).toHaveBeenCalledTimes(1);
});

it('zeigt einen Verbindungsabbruch als Meldung und behält die Antworten', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.mocked(saveSubmissionDraftAction).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  vi.mocked(submitSubmissionAction).mockRejectedValueOnce(
    new Error('An unexpected response was received from the server.'),
  );
  vi.mocked(confirmDialog).mockResolvedValueOnce(true);
  const field = {
    id: 'text',
    key: 'text',
    label: 'Anliegen',
    type: 'TEXTAREA' as const,
    required: true,
    helpText: null,
    defaultValue: null,
    minValue: null,
    maxValue: null,
    options: null,
  };
  render(
    <PortalFormFiller
      fields={[field]}
      initialAnswers={{}}
      submitted={false}
      requestClosed={false}
      submissionId="test"
      fileStates={{}}
      revision="stand-1"
    />,
  );
  const answer = () => screen.getByLabelText<HTMLTextAreaElement>(/Anliegen/).value;
  fireEvent.change(screen.getByLabelText(/Anliegen/), { target: { value: 'Lange Antwort' } });
  for (const name of ['Entwurf speichern', 'Absenden']) {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
    });
    expect(screen.getByRole('alert').textContent).toContain('Keine Bestätigung vom Server.');
    expect(answer()).toBe('Lange Antwort');
  }
});

// Vollprüfung 2026-12-21 (H10): `type="number"` machte aus „1.500“ 1,5 und aus
// „2.500,00“ eine leere Antwort.
describe('Zahlen und Geldbeträge in deutscher Schreibweise', () => {
  const zahl = (type: 'NUMBER' | 'MONEY', extra: Partial<Record<string, string>> = {}) => ({
    id: type,
    key: type,
    label: `Feld ${type}`,
    type,
    required: false,
    helpText: null,
    defaultValue: null,
    minValue: null,
    maxValue: null,
    options: null,
    ...extra,
  });
  const zeige = (fields: ReturnType<typeof zahl>[], initialAnswers: Record<string, unknown> = {}) =>
    render(
      <PortalFormFiller
        fields={fields}
        initialAnswers={initialAnswers}
        submitted={false}
        requestClosed={false}
        submissionId="test"
        fileStates={{}}
        revision="stand-1"
      />,
    );
  const feld = (type: string) => screen.getByLabelText<HTMLInputElement>(`Feld ${type}`);
  const knopf = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const entwurf = vi.mocked(saveSubmissionDraftAction);
  const abgabe = vi.mocked(submitSubmissionAction);

  beforeEach(() => {
    vi.clearAllMocks();
    entwurf.mockResolvedValue({ ok: true });
    abgabe.mockResolvedValue({ ok: true });
  });

  it.each<[string, number]>([
    ['1.500', 1500],
    ['2.500,00', 2500],
    ['2500,00', 2500],
    ['12,50', 12.5],
  ])('„%s“ wird als %s gespeichert und abgegeben', async (text, wert) => {
    vi.mocked(confirmDialog).mockResolvedValueOnce(true);
    zeige([zahl('NUMBER'), zahl('MONEY')]);
    for (const type of ['NUMBER', 'MONEY']) {
      tippe(feld(type), text);
      expect(feld(type).value).toBe(text);
    }
    knopf('Entwurf speichern');
    await waitFor(() =>
      expect(entwurf).toHaveBeenCalledWith({
        submissionId: 'test',
        answers: { NUMBER: wert, MONEY: wert },
        expectedRevision: 'stand-1',
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Absenden' }).disabled).toBe(
        false,
      ),
    );
    knopf('Absenden');
    await waitFor(() =>
      expect(abgabe).toHaveBeenCalledWith({
        submissionId: 'test',
        answers: { NUMBER: wert, MONEY: wert },
        expectedRevision: 'stand-1',
      }),
    );
  });

  it('speichert eine mehrdeutige Eingabe weder als Entwurf noch als Abgabe', () => {
    zeige([zahl('MONEY')]);
    tippe(feld('MONEY'), '1,234.56');
    for (const name of ['Entwurf speichern', 'Absenden']) {
      knopf(name);
      expect(screen.getByRole('alert').textContent).toMatch(/„Feld MONEY".*Format 1\.234,56/);
    }
    expect(entwurf).not.toHaveBeenCalled();
    expect(confirmDialog).not.toHaveBeenCalled();
    expect(feld('MONEY').value).toBe('1,234.56');
  });

  it('zeigt gespeicherte Antworten und Vorbelegungen in lesbarer Schreibweise', async () => {
    zeige([zahl('NUMBER', { defaultValue: '1.500' }), zahl('MONEY')], { MONEY: 1234.5 });
    expect(feld('MONEY').value).toBe('1234,50');
    knopf('Entwurf speichern');
    await waitFor(() =>
      expect(entwurf).toHaveBeenCalledWith({
        submissionId: 'test',
        answers: { NUMBER: 1500, MONEY: 1234.5 },
        expectedRevision: 'stand-1',
      }),
    );
  });

  it('meldet die Grenzen der Vorlage am Feld', () => {
    zeige([zahl('NUMBER', { minValue: '1.000', maxValue: '2.000,5' })]);
    tippe(feld('NUMBER'), '999');
    expect(screen.getByText('Mindestens 1.000.')).toBeTruthy();
    tippe(feld('NUMBER'), '2.001');
    expect(screen.getByText('Höchstens 2.000,5.')).toBeTruthy();
    tippe(feld('NUMBER'), '1.500');
    expect(feld('NUMBER').hasAttribute('aria-invalid')).toBe(false);
  });
});
