// @vitest-environment jsdom
// Fachkatalog: GWG-OCR-ASSIST-001, GWG-SELF-ONBOARDING-001
// Echter Assistent mit echter Ausweishilfe: Wer einen angehakten Vorschlag vor
// dem Übernehmen selbst gleichlautend einträgt, darf die Eingabe nicht verlieren.
// Ersetzt sind nur das Laden des Bildes und die Texterkennung.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, expect, it, vi } from 'vitest';
import type { LoadedInviteDraftOwner } from '@/server/gwg-onboarding/service';

const h = vi.hoisted(() => ({ load: vi.fn(), recognize: vi.fn() }));

vi.mock('../actions', () => ({
  uploadIdImageAction: vi.fn(),
  discardOnboardingUploadAction: vi.fn(),
  submitOnboardingAction: vi.fn(),
  saveOnboardingDraftAction: vi.fn(async () => ({
    ok: true,
    revision: 1,
    updatedAt: '2026-12-21T10:00:00.000Z',
  })),
  loadOnboardingIdentitySourceAction: h.load,
}));
vi.mock('@/lib/gwg/identity-image', () => ({
  loadIdentityImage: async () => ({
    pages: 1,
    render: async () => ({ width: 10, height: 10, toDataURL: () => 'data:image/png;base64,' }),
    dispose: vi.fn(),
  }),
  cropIdentityImage: () => ({ width: 10, height: 10, toDataURL: () => 'data:image/png;base64,' }),
  recognizeIdentityImage: h.recognize,
}));

import { OnboardingWizard } from '../wizard';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OWNER: LoadedInviteDraftOwner = {
  id: 'owner-1',
  fullName: '',
  birthDate: '',
  birthPlace: '',
  nationality: 'DE',
  street: '',
  postalCode: '',
  city: '',
  countryIso: 'DE',
  sharePercent: '100%',
  isPep: false,
  idType: 'PERSONALAUSWEIS',
  idNumber: '',
  idIssuedBy: '',
  idIssueDate: '',
  idExpiryDate: '',
  idFront: { documentId: uuid(1), fileName: 'vorne.jpg', versionId: uuid(101) },
  idBack: null,
};

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as never;
});

it('GWG-OCR-ASSIST-001 übernimmt die übrigen Vorschläge nach einer Handeingabe', async () => {
  h.load.mockResolvedValue({
    ok: true,
    base64: 'AA==',
    mimeType: 'image/jpeg',
    versionId: uuid(101),
  });
  h.recognize.mockResolvedValue({
    fields: { fullName: 'ERIKA MUSTERMANN', idNumber: 'LZ6311T47' },
    warnings: [],
  });
  render(
    <OnboardingWizard
      token="token-1"
      inviteName="Erika Mustermann"
      client={{
        id: 'client-1',
        name: 'Muster GmbH',
        kind: 'JURPERS',
        street: 'Hauptstr. 1',
        postalCode: '36304',
        city: 'Alsfeld',
        countryIso: 'DE',
      }}
      initialDraft={{
        checkId: 'check-1',
        noRegisterEntry: null,
        owners: [OWNER],
        representatives: [],
        extraDocuments: [],
      }}
      noticeBody="Datenschutzhinweise"
      noticeVersion={1}
      consentOptions={[]}
      consentDisplayRevision="rev-1"
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
  fireEvent.click(screen.getByRole('button', { name: /^Person 1: / }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Vorderseite.*auslesen/ }));
  });

  fireEvent.click(await screen.findByRole('checkbox', { name: /Vollständiger Name/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Ausweisnummer/ }));
  const name = screen.getByLabelText<HTMLInputElement>(/^Vollständiger Name\*?$/);
  fireEvent.change(name, { target: { value: 'Erika Mustermann' } });
  fireEvent.click(screen.getByRole('button', { name: 'Angehakte Angaben übernehmen' }));

  expect(name.value).toBe('Erika Mustermann');
  // Selbst Eingetragenes gilt nicht als aus dem Ausweis übernommen.
  expect(name.dataset.identityApplied).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: /Weiter: Angaben/ }));
  const number = screen.getByLabelText<HTMLInputElement>(/^Ausweisnummer/);
  expect(number.value).toBe('LZ6311T47');
  expect(number.dataset.identityApplied).toBe('true');
});
