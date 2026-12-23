// @vitest-environment jsdom
// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, GWG-OCR-ASSIST-001, GWG-REPRESENTATIVE-AUTHORITY-001
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { Profiler, useState, type ComponentProps } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { DocumentUploadButton } from '@/components/document-upload-button';
import type { IdentityCapture } from '@/components/gwg/identity-capture';
import type { IdentitySubjectOption } from '@/server/gwg/identity-subject';
import { GwgIdentitySubjectsProvider } from '../identity-subjects-context';
import { PersonGeneralForm } from '../person-general-form';
import { AddIdDocumentForm } from '../add-id-doc-form';
import { addIdDocumentAction } from '../id-document-actions';
import { renderGwg as render } from './gwg-seite';

vi.mock('../id-document-actions', () => ({ addIdDocumentAction: vi.fn() }));
vi.mock('../owner-actions', () => ({ updateGwgPersonGeneralAction: vi.fn() }));
const h = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: h.refresh }) }));
// Steht für die Ausweishilfe: Sie merkt sich, wie oft sie bedient wurde.
vi.mock('@/components/gwg/identity-capture', () => ({
  IdentityCapture: function Ausweishilfe({ onApply }: ComponentProps<typeof IdentityCapture>) {
    const [anzahl, setAnzahl] = useState(0);
    return (
      <button
        type="button"
        onClick={() => {
          setAnzahl(anzahl + 1);
          onApply({ birthPlace: 'Hamburg' });
        }}
      >
        Übernommen: {anzahl}
      </button>
    );
  },
}));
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

it('lädt die Seite auch neu, wenn das Formular vor der Antwort geschlossen wurde', async () => {
  let antworten!: (result: { ok: true }) => void;
  vi.mocked(addIdDocumentAction).mockReturnValue(
    new Promise((resolve) => {
      antworten = resolve;
    }),
  );
  const { unmount } = render(
    <AddIdDocumentForm
      checkId="check"
      clientId="mandant"
      clientDocuments={[]}
      variant="entity"
      subjectOptions={[]}
    />,
  );
  await act(async () => screen.getByRole('button', { name: 'Erster Beleg' }).click());
  expect(addIdDocumentAction).toHaveBeenCalledTimes(1);
  unmount();
  h.refresh.mockClear();
  await act(async () => antworten({ ok: true }));
  expect(h.refresh).toHaveBeenCalledTimes(1);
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
        personState: name,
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

const berechtigt = (id: string, linkedRepresentativeId?: string): IdentitySubjectOption => ({
  key: `owner:${id}`,
  id,
  kind: 'BENEFICIAL_OWNER',
  name: `Person ${id}`,
  roles: ['WIRTSCHAFTLICH_BERECHTIGT'],
  linkedRepresentativeId,
  personState: id,
});
const vertretung = (id: string, linkedBeneficialOwnerId: string): IdentitySubjectOption => ({
  key: `representative:${id}`,
  id,
  kind: 'REPRESENTATIVE',
  name: `Person ${linkedBeneficialOwnerId}`,
  roles: ['VERTRETUNGSBERECHTIGT', 'WIRTSCHAFTLICH_BERECHTIGT'],
  linkedBeneficialOwnerId,
  personState: linkedBeneficialOwnerId,
});

it('behält die gewählte Person samt Ausweishilfe, wenn ihre Rollen wechseln', () => {
  const formular = (subjectOptions: IdentitySubjectOption[]) => (
    <AddIdDocumentForm
      checkId="check"
      clientId="mandant"
      clientDocuments={[]}
      variant="identity"
      subjectOptions={subjectOptions}
      defaultSubjectKey="owner:a"
    />
  );
  const person = () => screen.getByLabelText<HTMLSelectElement>('Identifizierte Person');
  const hilfe = () => screen.getByRole('button', { name: /^Übernommen/ });
  const nurBerechtigt = [berechtigt('a'), berechtigt('b'), berechtigt('c')];
  const { rerender } = render(formular(nurBerechtigt));
  expect(person().value).toBe('owner:a');
  fireEvent.change(person(), { target: { value: 'owner:b' } });
  fireEvent.click(hilfe());

  rerender(
    formular([vertretung('r', 'b'), berechtigt('a'), berechtigt('b', 'r'), berechtigt('c')]),
  );
  expect(person().value).toBe('representative:r');
  expect(hilfe().textContent).toBe('Übernommen: 1');
  rerender(formular(nurBerechtigt));
  expect([person().value, hilfe().textContent]).toEqual(['owner:b', 'Übernommen: 1']);

  // Die Person ist nicht mehr erfasst: Der Ausweis gehört nicht der voreingestellten.
  rerender(formular([berechtigt('a'), berechtigt('c')]));
  expect(person().value).toBe('');
  expect(screen.queryByRole('button', { name: /^Übernommen/ })).toBeNull();
  // Auch nicht, wenn nur sie übrig bleibt.
  rerender(formular([berechtigt('a')]));
  expect(person().value).toBe('');
});

it('wählt in der Karte einer Person nur diese vor, sonst die einzige erfasste', () => {
  const formular = (subjectOptions: IdentitySubjectOption[], defaultSubjectKey?: string) => (
    <AddIdDocumentForm
      checkId="check"
      clientId="mandant"
      clientDocuments={[]}
      variant="identity"
      subjectOptions={subjectOptions}
      defaultSubjectKey={defaultSubjectKey}
    />
  );
  const gewaehlt = (...eingabe: Parameters<typeof formular>) => {
    const { unmount } = render(formular(...eingabe));
    const { value } = screen.getByLabelText<HTMLSelectElement>('Identifizierte Person');
    unmount();
    return value;
  };
  // Der Browser kennt die Doppelrolle vor der Seite, die noch die Owner-ID nennt.
  expect(gewaehlt([vertretung('r', 'a'), berechtigt('a', 'r')], 'owner:a')).toBe(
    'representative:r',
  );
  expect(gewaehlt([berechtigt('b')], 'owner:a')).toBe('');
  expect(gewaehlt([berechtigt('b')])).toBe('owner:b');
  expect(gewaehlt([berechtigt('a'), berechtigt('b')])).toBe('');
});

it('hält übernommene Ausweisangaben bei der Person, wenn ihre Rollen wechseln', () => {
  const seite = (subjects: IdentitySubjectOption[], representativeId: string | null) => (
    <GwgIdentitySubjectsProvider initialOptions={subjects}>
      <AddIdDocumentForm
        checkId="check"
        clientId="mandant"
        clientDocuments={[]}
        variant="identity"
        defaultSubjectKey="owner:a"
      />
      <PersonGeneralForm
        ownerId="a"
        representativeId={representativeId}
        checkId="check"
        clientId="mandant"
        value={{
          fullName: 'Person a',
          birthDate: '',
          birthPlace: '',
          residence: '',
          nationality: '',
          isPep: null,
        }}
        revision="r1"
        disabled={false}
      />
    </GwgIdentitySubjectsProvider>
  );
  const vorschlag = () => screen.queryByText('Geburtsort: Hamburg');
  const vorher = [berechtigt('a'), berechtigt('b')];
  const nachher = [vertretung('r', 'a'), berechtigt('a', 'r'), berechtigt('b')];
  const { rerender } = render(seite(vorher, null));
  fireEvent.click(screen.getByRole('button', { name: /^Übernommen/ }));
  expect(vorschlag()).toBeTruthy();
  // Der Browser kennt die neue Rolle vor dem Stand der Seite.
  rerender(seite(nachher, null));
  expect(vorschlag()).toBeTruthy();
  rerender(seite(nachher, 'r'));
  expect(vorschlag()).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));
  expect(vorschlag()).toBeNull();
  rerender(seite(vorher, null));
  expect(vorschlag()).toBeNull();
});
