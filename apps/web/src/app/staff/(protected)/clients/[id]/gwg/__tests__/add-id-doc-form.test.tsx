// @vitest-environment jsdom
// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Profiler, type ComponentProps } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { DocumentUploadButton } from '@/components/document-upload-button';
import { AddIdDocumentForm } from '../add-id-doc-form';
import { addIdDocumentAction } from '../id-document-actions';

vi.mock('../id-document-actions', () => ({ addIdDocumentAction: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/gwg/identity-capture', () => ({ IdentityCapture: () => null }));
vi.mock('@/components/document-preview', () => ({ DocumentPreviewButton: () => null }));
vi.mock('@/components/document-upload-button', () => ({
  DocumentUploadButton: ({ disabled, onUploaded }: ComponentProps<typeof DocumentUploadButton>) =>
    ['Erster Beleg', 'Zweiter Beleg'].map((title) => (
      <button
        key={title}
        type="button"
        disabled={disabled}
        onClick={() => void onUploaded?.({ id: title, title })}
      >
        {title}
      </button>
    )),
}));

beforeEach(() => vi.mocked(addIdDocumentAction).mockReset());

it('ordnet den nächsten Beleg beim ersten Klick nach der sichtbaren Speicherbestätigung zu', async () => {
  let freigeben!: (result: { ok: true }) => void;
  const ersteSpeicherung = new Promise<{ ok: true }>((resolve) => {
    freigeben = resolve;
  });
  const speichern = vi
    .mocked(addIdDocumentAction)
    .mockReturnValueOnce(ersteSpeicherung)
    .mockResolvedValueOnce({ ok: true });
  let naechsterBeleg = false;
  render(
    <Profiler
      id="Nachweiszuordnung"
      onRender={() => {
        if (naechsterBeleg || !screen.queryByText('Nachweis wurde direkt zugeordnet.')) return;
        const zweiter = screen.getByRole<HTMLButtonElement>('button', { name: 'Zweiter Beleg' });
        if (zweiter.disabled) return;
        naechsterBeleg = true;
        zweiter.click();
      }}
    >
      <AddIdDocumentForm checkId="check" clientId="mandant" clientDocuments={[]} variant="entity" />
    </Profiler>,
  );
  await act(async () => screen.getByRole('button', { name: 'Erster Beleg' }).click());
  expect(speichern).toHaveBeenCalledOnce();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Zweiter Beleg' }).disabled).toBe(
    true,
  );
  await act(async () => freigeben({ ok: true }));
  await waitFor(() => expect(speichern).toHaveBeenCalledTimes(2));
  expect(speichern.mock.calls.map(([, data]) => data.getAll('documentIds'))).toEqual([
    ['Erster Beleg'],
    ['Zweiter Beleg'],
  ]);
});

it('behält Ausweistyp, Person, Angaben und Dateien nach einer Ablehnung', async () => {
  const speichern = vi
    .mocked(addIdDocumentAction)
    .mockResolvedValue({ ok: false, error: 'Bitte erneut versuchen.' });
  render(
    <AddIdDocumentForm
      checkId="check"
      clientId="mandant"
      clientDocuments={[]}
      variant="identity"
      subjectOptions={['Anna Muster', 'Max Beispiel'].map((name, index) => ({
        key: `owner:${index + 1}`,
        id: String(index + 1),
        kind: 'BENEFICIAL_OWNER',
        name,
        roles: ['WIRTSCHAFTLICH_BERECHTIGT'],
      }))}
    />,
  );
  const typ = screen.getByLabelText<HTMLSelectElement>('Nachweistyp');
  const person = screen.getByLabelText<HTMLSelectElement>('Identifizierte Person');
  const nummer = screen.getByLabelText<HTMLInputElement>('Ausweisnummer');
  fireEvent.change(typ, { target: { value: 'REISEPASS' } });
  fireEvent.change(person, { target: { value: 'owner:2' } });
  fireEvent.change(nummer, { target: { value: 'C01X00T47' } });
  await act(async () => screen.getByRole('button', { name: 'Erster Beleg' }).click());

  for (const versuch of [1, 2]) {
    await act(async () => void fireEvent.submit(typ.form!));
    expect(speichern).toHaveBeenCalledTimes(versuch);
    expect(screen.getByText('Bitte erneut versuchen.')).toBeTruthy();
    expect([typ.value, person.value, nummer.value]).toEqual(['REISEPASS', 'owner:2', 'C01X00T47']);
  }
  const [erster, zweiter] = speichern.mock.calls.map(([, data]) => [...data]);
  expect(erster).toEqual(
    expect.arrayContaining([
      ['type', 'REISEPASS'],
      ['subjectKey', 'owner:2'],
      ['documentIds', 'Erster Beleg'],
    ]),
  );
  expect(zweiter).toEqual(erster);
});
