// @vitest-environment jsdom
// Formulare, die die Seite mit dem gespeicherten Stand neu aufbaut, zeigen ihre
// Erfolgsmeldung weiter. Zusatz zur Vollprüfung 2026-12-21. Über die Seiten gegen
// PostgreSQL prüfen es speichermeldung-db, mandatsorganisation-db, erfolgsmeldung-db
// und stammdaten-db.test.tsx. Der Fokus geht auf die Meldung über, weil der
// Absendeknopf mit dem alten Formular verschwindet.
import type { ReactElement } from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ speichern: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  usePathname: () => '/portal/client-assistance',
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@/app/staff/(protected)/clients/[id]/gwg/actions', () => ({
  saveLegalEntityDetailsAction: h.speichern,
}));

import { GwgEditStateProvider } from '@/app/staff/(protected)/clients/[id]/gwg/edit-state-context';
import { LegalEntityDetailsForm } from '@/app/staff/(protected)/clients/[id]/gwg/legal-entity-details-form';
import { GwgShownClientKind } from '@/app/staff/(protected)/clients/[id]/gwg/shown-check';
import { ActionForm } from '../action-form';
import { ClientAssistanceForm } from '../client-assistance-form';
import { SavedMessageScope } from '../saved-message';

const rechtstraeger = (stand: number) => (
  <GwgShownClientKind kind="JURPERS">
    <GwgEditStateProvider initialStatus="DRAFT">
      <SavedMessageScope key="check-1">
        <LegalEntityDetailsForm
          key={stand}
          checkId="check-1"
          clientId="client-1"
          current={{
            legalForm: 'GmbH',
            registerNumber: 'HRB 1',
            registerAuthority: 'Amtsgericht Beispiel',
            noRegisterEntry: false,
            representatives: [],
            ownershipStructureNotes: 'Stand laut Register',
          }}
          currentRevision={String(stand)}
          disabled={false}
        />
      </SavedMessageScope>
    </GwgEditStateProvider>
  </GwgShownClientKind>
);
const mandantenhilfe = (stand: number, id = 'vorgang-1') => (
  <SavedMessageScope key={id}>
    <ClientAssistanceForm
      key={stand}
      action={h.speichern}
      clientId="client-1"
      kind="BEWIRTUNG"
      item={{ id, revision: stand, answers: {}, status: 'DRAFT' }}
    />
  </SavedMessageScope>
);
const actionForm = (stand: number) => (
  <SavedMessageScope key="vorgang-1">
    <ActionForm key={stand} action={h.speichern} successMessage="Gespeichert." submitLabel="Ja" />
  </SavedMessageScope>
);

const absenden = (container: HTMLElement) =>
  act(async () => container.querySelector('form')!.requestSubmit());

beforeEach(() => void h.speichern.mockReset().mockResolvedValue({ ok: true }));

it.each<[string, (stand: number) => ReactElement, RegExp]>([
  ['Rechtsträger-Angaben', rechtstraeger, /^Rechtsträger-Angaben gespeichert/],
  ['Mandantenhilfe', mandantenhilfe, /^Gespeichert\. Die Übersicht/],
  ['ActionForm', actionForm, /^Gespeichert\.$/],
])('%s: die Meldung übersteht den Neuaufbau und weicht einem Fehler', async (_n, form, text) => {
  const { container, rerender } = render(form(1));
  await absenden(container);
  rerender(form(2));
  expect(document.activeElement).toBe(screen.getByText(text));

  h.speichern.mockResolvedValue({ ok: false, error: 'Bitte die Seite neu laden.' });
  await absenden(container);
  expect(screen.queryByText(text)).toBeNull();
  expect(screen.getByText('Bitte die Seite neu laden.')).toBeTruthy();
});

it('ein anderer Vorgang übernimmt die Meldung nicht', async () => {
  const { container, rerender } = render(mandantenhilfe(1));
  await absenden(container);
  rerender(mandantenhilfe(1, 'vorgang-2'));
  expect(screen.queryByText(/^Gespeichert/)).toBeNull();
});
