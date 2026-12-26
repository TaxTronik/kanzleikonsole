// @vitest-environment jsdom
// Fachkatalog: GWG-SELF-ONBOARDING-001, GWG-REPRESENTATIVE-AUTHORITY-001
// GwG-Onboarding-Wizard als Verhaltenstest (B-08, Welle 15) statt
// Quelltextprüfung: Schrittfolge, explizite Doppelrollen-Entscheidung,
// Übermittlung mit stabilen lokalen IDs, generische Ausweis-Uploads für beide
// Rollen und die gekoppelte Register-/Dokumenttyp-Auswahl. Ersetzt
// wizard-representatives.test.ts und die Verhaltensteile von
// wizard-steps-structure.test.ts (dort bleibt nur der Architektur-Guard). Der
// Personenschritt zeigt eine Übersicht; bearbeitet wird eine Person nach der anderen.
import type { ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';
import { fullIdentityViewport } from '@/lib/gwg/identity-viewport';
import type { LoadedOnboardingDraft } from '@/server/gwg-onboarding/draft';
import type { ResolvedConsentOption } from '@/server/privacy/consent';
import type {
  LoadedInviteDraft,
  LoadedInviteDraftOwner,
  LoadedInviteDraftRepresentative,
} from '@/server/gwg-onboarding/service';

const h = vi.hoisted(() => ({
  upload: vi.fn(),
  discard: vi.fn(),
  submit: vi.fn(),
  calls: [] as string[],
}));

vi.mock('../actions', () => ({
  uploadIdImageAction: h.upload,
  discardOnboardingUploadAction: h.discard,
  submitOnboardingAction: h.submit,
  saveOnboardingDraftAction: vi.fn(async () => ({
    ok: true,
    revision: 1,
    updatedAt: '2026-10-22T10:00:00.000Z',
  })),
  loadOnboardingIdentitySourceAction: vi.fn(),
}));
// Die Ausweishilfe (PDF-/Bildvorschau) ist für diese Abläufe nicht nötig.
vi.mock('@/components/gwg/identity-capture', () => ({ IdentityCapture: () => null }));

import { OnboardingWizard } from '../wizard';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const CLIENT = {
  id: 'client-1',
  name: 'Muster GmbH',
  kind: 'JURPERS' as const,
  street: 'Hauptstr. 1',
  postalCode: '36304',
  city: 'Alsfeld',
  countryIso: 'DE',
};

function idFile(n: number, side: 'front' | 'back') {
  return {
    documentId: uuid(n),
    fileName: `ausweis-${side}-${n}.pdf`,
    versionId: uuid(100 + n),
    viewport: fullIdentityViewport(uuid(100 + n), side),
  };
}

const OWNER: LoadedInviteDraftOwner = {
  id: 'owner-draft-1',
  fullName: 'Max Muster',
  birthDate: '1980-02-01',
  birthPlace: 'Alsfeld',
  nationality: 'DE',
  street: 'Hauptstr. 1',
  postalCode: '36304',
  city: 'Alsfeld',
  countryIso: 'DE',
  sharePercent: '100%',
  isPep: false,
  idType: 'PERSONALAUSWEIS',
  idNumber: 'L01X00T47',
  idIssuedBy: 'Stadt Alsfeld',
  idIssueDate: '2020-01-15',
  idExpiryDate: '2030-01-14',
  idFront: idFile(1, 'front'),
  idBack: idFile(2, 'back'),
};

function representative(
  overrides: Partial<LoadedInviteDraftRepresentative>,
): LoadedInviteDraftRepresentative {
  return {
    id: 'rep-1',
    fullName: '',
    linkedOwnerId: null,
    idType: 'PERSONALAUSWEIS',
    idNumber: '',
    idIssuedBy: '',
    idIssueDate: '',
    idExpiryDate: '',
    idFront: null,
    idBack: null,
    ...overrides,
  };
}

function draft(overrides: Partial<LoadedInviteDraft> = {}): LoadedInviteDraft {
  return {
    checkId: 'check-1',
    noRegisterEntry: null,
    owners: [OWNER],
    representatives: [],
    extraDocuments: [],
    ...overrides,
  };
}

function renderWizard(
  initialDraft: LoadedInviteDraft | null,
  consentOptions: ResolvedConsentOption[] = [],
  reactStrictMode = false,
  mandate: {
    client?: ComponentProps<typeof OnboardingWizard>['client'];
    savedDraft?: LoadedOnboardingDraft;
  } = {},
) {
  return render(
    <OnboardingWizard
      token="token-1"
      inviteName="Max Muster"
      client={mandate.client ?? CLIENT}
      initialDraft={initialDraft}
      savedDraft={mandate.savedDraft}
      noticeBody="Datenschutzhinweise der Kanzlei"
      noticeVersion={1}
      consentOptions={consentOptions}
      consentDisplayRevision="rev-1"
    />,
    { reactStrictMode },
  );
}

const next = () => fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
const stepHeading = (name: string) => screen.getByRole('heading', { level: 2, name });

/** Öffnet eine Person aus der Übersicht und liefert ihre Bearbeitung. */
function openPerson(title: string): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${title}: `) }));
  return editor(title);
}

function editor(title: string): HTMLElement {
  return screen.getByRole('heading', { level: 2, name: title }).closest('.card') as HTMLElement;
}

function section(scope: HTMLElement, label: string) {
  fireEvent.click(within(scope).getByRole('button', { name: new RegExp(`^\\d\\. ${label}`) }));
}

const backToOverview = () => fireEvent.click(screen.getByRole('button', { name: 'Zur Übersicht' }));

function identitySelect(scope: HTMLElement): HTMLSelectElement {
  return within(scope).getByLabelText(
    'Ist diese Person bereits wirtschaftlich berechtigt?',
  ) as HTMLSelectElement;
}

/** Eingabe eines Feldes, dessen <label> (ohne htmlFor) direkt davor steht. */
function field(scope: HTMLElement, label: string): HTMLInputElement {
  const element = [...scope.querySelectorAll('label')].find(
    (entry) => entry.textContent?.replace('*', '').trim() === label,
  );
  return element!.nextElementSibling as HTMLInputElement;
}

function uploadInput(scope: HTMLElement, label: string): HTMLInputElement {
  const element = [...scope.querySelectorAll('label, p')].find(
    (entry) => entry.textContent?.replace('*', '').trim() === label,
  );
  return element!.parentElement!.querySelector('input[type="file"]') as HTMLInputElement;
}

/**
 * Wählt eine Datei wie der Browser: Das Zurücksetzen von `value` leert auch
 * `files`. Liest der Handler die Datei erst nach dem Zurücksetzen, kommt kein
 * Upload an.
 */
function selectFile(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, 'value', {
    configurable: true,
    get: () => '',
    set: (value: string) => {
      h.calls.push(`reset:${value}`);
      Object.defineProperty(input, 'files', { configurable: true, value: [] });
    },
  });
  fireEvent.change(input, { target: { files: [file] } });
}

function uploadedFile(call: number): File {
  return (h.upload.mock.calls[call]![1] as FormData).get('file') as File;
}

let uploadSeq = 0;

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as never;
  // jsdom kennt keine Objekt-URLs; der Wizard nutzt sie für Vorschaubilder.
  let previewSequence = 0;
  URL.createObjectURL = vi.fn(() => `blob:vorschau-${++previewSequence}`);
  URL.revokeObjectURL = vi.fn();
});

beforeEach(() => {
  vi.clearAllMocks();
  h.calls.length = 0;
  uploadSeq = 0;
  h.upload.mockImplementation(async () => {
    h.calls.push('upload');
    uploadSeq += 1;
    return { ok: true, documentId: uuid(10 + uploadSeq), versionId: uuid(110 + uploadSeq) };
  });
  h.discard.mockResolvedValue({ ok: true });
  h.submit.mockResolvedValue({ ok: true });
});

describe('GwG-Onboarding – Schrittfolge', () => {
  it('führt mit Stepper und Navigation durch die fünf Schritte', async () => {
    renderWizard(
      draft({
        noRegisterEntry: false,
        representatives: [representative({ id: 'rep-linked', linkedOwnerId: OWNER.id })],
        extraDocuments: [
          { documentId: uuid(5), fileName: 'hr.pdf', type: 'HANDELSREGISTERAUSZUG' },
        ],
      }),
    );
    const current = () =>
      [...screen.getByRole('list', { name: 'Fortschritt' }).querySelectorAll('span')]
        .filter((span) => span.className.includes('font-medium'))
        .map((span) => span.textContent);

    expect(stepHeading('Stammdaten')).toBeTruthy();
    expect(current()).toEqual(['Stammdaten']);
    expect((screen.getByRole('button', { name: 'Zurück' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    next();
    expect(stepHeading('Wirtschaftlich Berechtigte')).toBeTruthy();
    expect(current()).toEqual(['Wirtschaftlich Berechtigte']);
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(stepHeading('Stammdaten')).toBeTruthy();
    next();
    next();
    expect(stepHeading('Rechtsträgernachweise')).toBeTruthy();
    next();
    expect(stepHeading('Datenschutz')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Ich habe die Datenschutzhinweise zur Kenntnis genommen.',
      }),
    );
    next();
    expect(stepHeading('Zusammenfassung')).toBeTruthy();
    expect(current()).toEqual(['Übermitteln']);
    expect(screen.queryByRole('button', { name: 'Weiter' })).toBeNull();
  });
});

// Gegenprüfung 2026-12-23: Im offenen Entwurf stehen nach dem Wechsel der Mandantenart noch
// die Vertretungen des Rechtsträgers. Das Formular zeigte sie nicht, verlangte aber „Keine
// Vertretung erwartet.“ und ließ sich nicht absenden.
describe('GwG-Onboarding – Mandant inzwischen eine natürliche Person', () => {
  const client = { ...CLIENT, name: 'Max Muster', kind: 'NATPERS' as const };
  const leftover = representative({
    fullName: 'Erika Beispiel',
    idNumber: 'T22000129',
    idIssuedBy: 'Stadt Gießen',
    idIssueDate: '2021-03-01',
    idExpiryDate: '2031-02-28',
    idFront: idFile(3, 'front'),
    idBack: idFile(4, 'back'),
  });
  const { street, postalCode, city, countryIso } = CLIENT;
  const saved: LoadedOnboardingDraft = {
    revision: 3,
    updatedAt: '2026-10-22T08:15:00.000Z',
    payload: {
      version: 1,
      step: 0,
      reached: 0,
      master: { companyName: 'Max Muster', street, postalCode, city, countryIso },
      owners: [OWNER],
      representatives: [leftover],
      extraDocuments: [],
      noRegisterEntry: false,
    } as LoadedOnboardingDraft['payload'],
  };

  it.each([
    ['Prüfentwurf der Kanzlei', draft({ representatives: [leftover] }), undefined],
    ['gespeicherter Zwischenstand', null, saved],
  ])('lässt sich ohne die früheren Vertretungen absenden (%s)', async (_from, initial, stored) => {
    renderWizard(initial, [], false, { client, savedDraft: stored });
    next();
    expect(screen.queryByText('Erika Beispiel')).toBeNull();
    next();
    expect(stepHeading('Weitere Nachweise (optional)')).toBeTruthy();
    next();
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Ich habe die Datenschutzhinweise zur Kenntnis genommen.',
      }),
    );
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Jetzt übermitteln' }));
    await waitFor(() => expect(h.submit).toHaveBeenCalledOnce());
    expect(h.submit.mock.calls[0]![0]).toMatchObject({
      legalEntity: null,
      owners: [{ localId: OWNER.id }],
      representatives: [],
    });
  });
});

describe('GwG-Onboarding – explizite Doppelrollen-UX', () => {
  it('startet neutral mit ausdrücklicher Auswahl zwischen eigener Person und Doppelrolle', () => {
    renderWizard(null);
    next();
    const select = identitySelect(openPerson('Vertretung 1'));
    expect(select.value).toBe('');
    expect([...select.options].map((option) => [option.textContent, option.disabled])).toEqual([
      ['— bitte ausdrücklich auswählen —', true],
      ['Nein – eigenständige Person erfassen', false],
      ['Ja – Max Muster (dieselbe Person)', false],
    ]);
  });

  it('blockiert Weiter ohne bewusste Rollenentscheidung', () => {
    renderWizard(draft());
    next();
    // Eine neue Vertretung öffnet sich direkt zur Bearbeitung.
    fireEvent.click(screen.getByRole('button', { name: /Weitere Vertretung hinzufügen/ }));
    expect(identitySelect(editor('Vertretung 1')).value).toBe('');

    backToOverview();
    next();
    // Die Übersicht nennt die offene Entscheidung und springt in den Abschnitt „Rolle“.
    const issues = screen.getByRole('heading', { name: 'Bitte noch ergänzen' })
      .parentElement as HTMLElement;
    expect(issues.textContent).toContain(
      'Vertretung 1: Entscheidung, ob die Person bereits wirtschaftlich berechtigt ist',
    );
    expect(stepHeading('Wirtschaftlich Berechtigte')).toBeTruthy();

    fireEvent.click(within(issues).getByRole('button', { name: 'Vertretung 1 ergänzen' }));
    expect(within(editor('Vertretung 1')).getByText(/^Hier fehlt noch: Entscheidung/)).toBeTruthy();
    fireEvent.change(identitySelect(editor('Vertretung 1')), { target: { value: OWNER.id } });
    const linked = editor('Vertretung 1');
    expect(linked.textContent).toContain('Max Muster wird mit beiden Rollen gespeichert');
    expect(linked.querySelector('input[type="file"]')).toBeNull();
    // Bei der Doppelrolle bleibt nur die Rollenentscheidung.
    fireEvent.click(within(linked).getByRole('button', { name: /Fertig – zur Übersicht/ }));
    next();
    expect(stepHeading('Rechtsträgernachweise')).toBeTruthy();
  });

  it('übermittelt stabile lokale IDs und entweder Owner-Link oder eigenen Ausweis', async () => {
    renderWizard(
      draft({
        noRegisterEntry: false,
        representatives: [
          representative({ id: 'rep-linked', linkedOwnerId: OWNER.id }),
          representative({
            id: 'rep-separate',
            fullName: 'Erika Beispiel',
            idNumber: 'T22000129',
            idIssuedBy: 'Stadt Gießen',
            idIssueDate: '2021-03-01',
            idExpiryDate: '2031-02-28',
            idFront: idFile(3, 'front'),
            idBack: idFile(4, 'back'),
          }),
        ],
        extraDocuments: [
          { documentId: uuid(5), fileName: 'hr.pdf', type: 'HANDELSREGISTERAUSZUG' },
        ],
      }),
    );
    next();
    next();
    next();
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Ich habe die Datenschutzhinweise zur Kenntnis genommen.',
      }),
    );
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Jetzt übermitteln' }));

    await waitFor(() => expect(h.submit).toHaveBeenCalledOnce());
    const [payload] = h.submit.mock.calls[0]!;
    expect(payload.owners).toEqual([
      expect.objectContaining({
        localId: OWNER.id,
        idFrontDocumentId: uuid(1),
        idBackDocumentId: uuid(2),
      }),
    ]);
    expect(payload.representatives).toEqual([
      expect.objectContaining({
        localId: 'rep-linked',
        fullName: 'Max Muster',
        linkedOwnerLocalId: OWNER.id,
        idFrontDocumentId: null,
        idBackDocumentId: null,
      }),
      expect.objectContaining({
        localId: 'rep-separate',
        fullName: 'Erika Beispiel',
        linkedOwnerLocalId: null,
        idFrontDocumentId: uuid(3),
        idBackDocumentId: uuid(4),
      }),
    ]);
    expect(await screen.findByRole('heading', { name: 'Vielen Dank!' })).toBeTruthy();
  });
});

describe('GwG-Onboarding – Personenübersicht', () => {
  const chips = (title: string) =>
    [
      ...(
        screen.getByRole('heading', { level: 3, name: title }).closest('li') as HTMLElement
      ).querySelectorAll('ul > li'),
    ].map((chip) => chip.textContent);

  it('zeigt je Person den Stand und führt durch Ausweis, Angaben, Beteiligung und PEP', () => {
    renderWizard(null);
    next();
    expect(chips('Person 1')).toEqual([
      'Ausweis offen',
      'Angaben offen',
      'Beteiligung und PEP offen',
    ]);

    const person = openPerson('Person 1');
    // Während der Bearbeitung führt nur die Person; die Schrittnavigation ruht.
    expect(screen.queryByRole('button', { name: 'Weiter' })).toBeNull();
    expect(
      within(person)
        .getAllByRole('button', { name: /^\d\. / })
        .map((button) => button.textContent),
    ).toEqual(['1. Ausweis', '2. Angaben', '3. Beteiligung und PEP']);
    expect(within(person).getByRole('heading', { level: 3, name: 'Ausweis' })).toBeTruthy();
    expect(within(person).queryByLabelText(/Geburtsort/)).toBeNull();

    fireEvent.click(within(person).getByRole('button', { name: /Weiter: Angaben/ }));
    expect(within(person).getByLabelText(/Geburtsort/)).toBeTruthy();
    fireEvent.click(within(person).getByRole('button', { name: /Weiter: Beteiligung und PEP/ }));
    fireEvent.change(field(person, 'Anteil (z. B. 50% oder „Alleingesellschafter")'), {
      target: { value: '100%' },
    });
    fireEvent.change(within(person).getByLabelText(/Politisch exponierte Person/), {
      target: { value: 'false' },
    });
    fireEvent.click(within(person).getByRole('button', { name: /Fertig – zur Übersicht/ }));

    expect(chips('Person 1')).toEqual([
      'Ausweis offen',
      'Angaben offen',
      'Beteiligung und PEP erledigt',
    ]);
    expect(screen.getByRole('button', { name: 'Weiter' })).toBeTruthy();
  });

  it('öffnet eine neue Person direkt und bietet vollständige Personen zum Bearbeiten an', () => {
    renderWizard(draft({ representatives: [representative({ linkedOwnerId: OWNER.id })] }));
    next();
    expect(screen.getByRole('button', { name: 'Person 1: Bearbeiten' })).toBeTruthy();
    expect(chips('Vertretung 1')).toEqual(['Rolle erledigt']);

    fireEvent.click(screen.getByRole('button', { name: /Weitere Person hinzufügen/ }));
    const added = editor('Person 2');
    expect((field(added, 'Vollständiger Name') as HTMLInputElement).value).toBe('');
    backToOverview();
    expect(screen.getByRole('button', { name: 'Person 2: Angaben ergänzen' })).toBeTruthy();
  });

  it('ergänzt vergessene Personen aus der Zusammenfassung und kehrt dorthin zurück', async () => {
    renderWizard(
      draft({
        noRegisterEntry: false,
        representatives: [representative({ id: 'rep-linked', linkedOwnerId: OWNER.id })],
        extraDocuments: [
          { documentId: uuid(5), fileName: 'hr.pdf', type: 'HANDELSREGISTERAUSZUG' },
        ],
      }),
    );
    next();
    next();
    next();
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Ich habe die Datenschutzhinweise zur Kenntnis genommen.',
      }),
    );
    next();
    const summary = stepHeading('Zusammenfassung').closest('.card') as HTMLElement;
    // Namen statt bloßer Anzahl, damit eine fehlende Person auffällt.
    expect(summary.textContent).toContain('Max Muster (Doppelrolle)');

    fireEvent.click(
      within(summary).getByRole('button', { name: /Wirtschaftlich berechtigte Person hinzufügen/ }),
    );
    // Die neue Person öffnet sich direkt im Personenschritt.
    fireEvent.click(within(editor('Person 2')).getByRole('button', { name: 'Zur Übersicht' }));
    // Bereits geprüfte Schritte bleiben in der Fortschrittsleiste erledigt.
    const circle = (label: string) =>
      [...screen.getByRole('list', { name: 'Fortschritt' }).querySelectorAll('li')].find((item) =>
        item.textContent?.includes(label),
      )!.firstElementChild!.textContent;
    expect([circle('Nachweise'), circle('Datenschutz'), circle('Übermitteln')]).toEqual([
      '',
      '',
      '5',
    ]);
    const back = screen.getByRole('button', { name: 'Weiter zur Zusammenfassung' });
    // Die Pflichtprüfung gilt auch auf dem Rückweg.
    fireEvent.click(back);
    // Alle offenen Angaben auf einmal, verständlich und ohne Paragrafen.
    const issues = screen.getByRole('heading', { name: 'Bitte noch ergänzen' })
      .parentElement as HTMLElement;
    expect(issues.textContent).toContain(
      'Person 2: Foto der Vorderseite, Foto der Rückseite, Name, Geburtsdatum, Geburtsort, Wohnanschrift',
    );
    expect(issues.textContent).not.toMatch(/§|GwG/);
    expect(within(issues).getByRole('button', { name: 'Person 2 ergänzen' })).toBeTruthy();
    expect(stepHeading('Wirtschaftlich Berechtigte')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Person 2 entfernen' }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { level: 3, name: 'Person 2' })).toBeNull(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Weiter zur Zusammenfassung' }));
    // Nachweise und Datenschutz bleiben erhalten; es geht direkt zurück.
    expect(stepHeading('Zusammenfassung')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Weiter zur Zusammenfassung' })).toBeNull();
  });
});

describe('GwG-Onboarding – Länder als Auswahl', () => {
  it('erfasst Land und Staatsangehörigkeiten mit ISO-Codes und deutschen Namen', async () => {
    renderWizard(null);
    next();
    const person = openPerson('Person 1');
    fireEvent.click(within(person).getByRole('button', { name: /Weiter: Angaben/ }));
    const nationality = within(person).getByLabelText(/^Staatsangehörigkeit/) as HTMLSelectElement;
    expect(nationality.value).toBe('DE');
    expect(nationality.selectedOptions[0]!.textContent).toBe('Deutschland');
    expect((within(person).getByLabelText(/^Land/) as HTMLSelectElement).value).toBe('DE');

    fireEvent.click(within(person).getByRole('button', { name: /Weitere Staatsangehörigkeit/ }));
    fireEvent.change(within(person).getByLabelText('Weitere Staatsangehörigkeit'), {
      target: { value: 'TR' },
    });
    const second = within(person).getByLabelText(
      'Weitere Staatsangehörigkeit 1',
    ) as HTMLSelectElement;
    expect(second.selectedOptions[0]!.textContent).toBe('Türkei');
    fireEvent.click(
      within(person).getByRole('button', { name: 'Weitere Staatsangehörigkeit 1 entfernen' }),
    );
    expect(within(person).queryByLabelText('Weitere Staatsangehörigkeit 1')).toBeNull();
  });

  it('zeigt eine ältere Freitextangabe weiter an, statt sie still zu verwerfen', () => {
    renderWizard(draft({ owners: [{ ...OWNER, nationality: 'deutsch' }] }));
    next();
    const person = openPerson('Person 1');
    fireEvent.click(within(person).getByRole('button', { name: /^2\. Angaben/ }));
    const nationality = within(person).getByLabelText(/^Staatsangehörigkeit/) as HTMLSelectElement;
    expect(nationality.value).toBe('deutsch');
    expect(nationality.selectedOptions[0]!.textContent).toBe('deutsch (bisherige Angabe)');
  });
});

describe('GwG-Onboarding – Fotos, Seitentausch und Verlassen', () => {
  const slot = (scope: HTMLElement, label: string) =>
    [...scope.querySelectorAll('p')].find(
      (entry) => entry.textContent?.replace('*', '').trim() === label,
    )!.parentElement as HTMLElement;

  it('zeigt Vorschaubilder und tauscht vertauschte Ausweisseiten', async () => {
    renderWizard(null);
    next();
    const person = openPerson('Person 1');
    selectFile(
      uploadInput(person, 'Personalausweis Vorderseite'),
      new File(['hinten'], 'eigentlich-hinten.jpg', { type: 'image/jpeg' }),
    );
    await waitFor(() =>
      expect(
        within(editor('Person 1')).getByAltText('Vorschau: Personalausweis Vorderseite'),
      ).toBeTruthy(),
    );
    selectFile(
      uploadInput(editor('Person 1'), 'Personalausweis Rückseite'),
      new File(['vorne'], 'eigentlich-vorne.jpg', { type: 'image/jpeg' }),
    );
    await waitFor(() =>
      expect(within(editor('Person 1')).getByText('eigentlich-vorne.jpg')).toBeTruthy(),
    );

    fireEvent.click(within(editor('Person 1')).getByRole('button', { name: 'Seiten tauschen' }));
    expect(slot(editor('Person 1'), 'Personalausweis Vorderseite').textContent).toContain(
      'eigentlich-vorne.jpg',
    );
    expect(slot(editor('Person 1'), 'Personalausweis Rückseite').textContent).toContain(
      'eigentlich-hinten.jpg',
    );
  });

  it('hält eine lokale Foto-URL nur solange ihre Ausweisvorschau sichtbar ist', async () => {
    const { unmount } = renderWizard(null, [], true);
    const created = () => vi.mocked(URL.createObjectURL).mock.results.map((call) => call.value);
    const revoked = () => vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url);
    const live = () => created().filter((url) => !revoked().includes(url));
    const label = 'Personalausweis Vorderseite';
    const preview = () => screen.findByRole('img', { name: `Vorschau: ${label}` });
    const photo = new File(['Foto'], 'vorne.jpg', { type: 'image/jpeg' });
    next();
    selectFile(uploadInput(openPerson('Person 1'), label), photo);
    const firstPreview = await preview();
    expect(live()).toEqual([firstPreview.getAttribute('src')]);

    backToOverview();
    expect(live()).toEqual([]);
    openPerson('Person 1');
    const reopened = await preview();
    expect(live()).toEqual([reopened.getAttribute('src')]);
    expect(h.upload).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: `${label} entfernen` }));
    await waitFor(() => expect(live()).toEqual([]));

    selectFile(uploadInput(editor('Person 1'), label), photo);
    await preview();
    unmount();
    expect(revoked().sort()).toEqual(created().sort());
  });

  it('fragt vor dem Verlassen nur bei Ungespeichertem nach und nach dem Übermitteln nicht mehr', async () => {
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    renderWizard(
      draft({
        noRegisterEntry: false,
        representatives: [representative({ id: 'rep-linked', linkedOwnerId: OWNER.id })],
        extraDocuments: [
          { documentId: uuid(5), fileName: 'hr.pdf', type: 'HANDELSREGISTERAUSZUG' },
        ],
      }),
    );
    // Noch nichts geändert: nichts, was verloren gehen könnte.
    expect(leave()).toBe(false);
    next();
    // Der neue Stand ist noch nicht zwischengespeichert.
    expect(leave()).toBe(true);
    next();
    next();
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Ich habe die Datenschutzhinweise zur Kenntnis genommen.',
      }),
    );
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Jetzt übermitteln' }));
    expect(await screen.findByRole('heading', { name: 'Vielen Dank!' })).toBeTruthy();
    // React baut den Listener im Effekt nach dem Commit ab, ggf. einen Takt später.
    await waitFor(() => expect(leave()).toBe(false));
  });
});

describe('GwG-Onboarding – Datenschutz-Auswahl', () => {
  // Fachkatalog: DSGVO-CONSENT-SNAPSHOT-001
  it('verlangt Pflichtoptionen und bindet die Erklärung an die angezeigte Revision', async () => {
    const required: ResolvedConsentOption = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      builtin: false,
      section: 'OTHER',
      label: 'Eigene Bestätigung',
      description: null,
      active: true,
      required: true,
      recommended: false,
      sortOrder: 200,
      serviceProviderId: null,
      serviceProvider: null,
      providerMissing: false,
    };
    renderWizard(
      draft({
        noRegisterEntry: false,
        representatives: [representative({ id: 'rep-linked', linkedOwnerId: OWNER.id })],
        extraDocuments: [
          { documentId: uuid(5), fileName: 'hr.pdf', type: 'HANDELSREGISTERAUSZUG' },
        ],
      }),
      [required],
    );
    next();
    next();
    next();
    const option = screen.getByRole('checkbox', { name: /Eigene Bestätigung/ }) as HTMLInputElement;
    expect(option.checked).toBe(false);
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Ich habe die Datenschutzhinweise zur Kenntnis genommen.',
      }),
    );
    next();
    expect(
      screen.getByText('Bitte bestätigen Sie die folgenden Pflichtoptionen: Eigene Bestätigung.'),
    ).toBeTruthy();
    expect(stepHeading('Datenschutz')).toBeTruthy();

    fireEvent.click(option);
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Jetzt übermitteln' }));
    await waitFor(() => expect(h.submit).toHaveBeenCalledOnce());
    const [payload] = h.submit.mock.calls[0]!;
    expect(payload.consent).toMatchObject({
      noticeAcknowledged: true,
      signedByName: 'Max Muster',
      displayRevision: 'rev-1',
    });
    expect(payload.consent.selections.optionSelections).toEqual([
      expect.objectContaining({ optionId: required.id }),
    ]);
  });
});

describe('GwG-Onboarding – Übermittlung ohne Antwort des Servers', () => {
  it('meldet den Verbindungsabbruch, behält die Angaben und lässt erneut senden', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.submit.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    renderWizard(
      draft({
        noRegisterEntry: false,
        representatives: [representative({ id: 'rep-linked', linkedOwnerId: OWNER.id })],
        extraDocuments: [
          { documentId: uuid(5), fileName: 'hr.pdf', type: 'HANDELSREGISTERAUSZUG' },
        ],
      }),
    );
    next();
    next();
    next();
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Ich habe die Datenschutzhinweise zur Kenntnis genommen.',
      }),
    );
    next();
    const send = async () =>
      fireEvent.click(await screen.findByRole('button', { name: 'Jetzt übermitteln' }));
    await send();
    expect(await screen.findByText(ACTION_UNCONFIRMED)).toBeTruthy();
    await send();
    await waitFor(() => expect(h.submit).toHaveBeenCalledTimes(2));
    expect(h.submit.mock.calls[1]).toEqual(h.submit.mock.calls[0]);
  });
});

describe('GwG-Onboarding – Ausweis- und Nachweis-Uploads', () => {
  it('lädt Ausweise für Berechtigte und Vertretungen über denselben Ablauf hoch', async () => {
    renderWizard(null);
    next();

    // Der Ausweis ist der erste Abschnitt einer Person.
    const ownerFront = new File(['vorne'], 'vorne.png', { type: 'image/png' });
    selectFile(uploadInput(openPerson('Person 1'), 'Personalausweis Vorderseite'), ownerFront);
    await waitFor(() => expect(within(editor('Person 1')).getByText('vorne.png')).toBeTruthy());
    expect(h.upload).toHaveBeenLastCalledWith(
      { token: 'token-1', kind: 'ID_DOCUMENT', personName: 'Max Muster' },
      expect.any(FormData),
    );
    expect(uploadedFile(0)).toBe(ownerFront);

    backToOverview();
    const representativeEditor = openPerson('Vertretung 1');
    fireEvent.change(identitySelect(representativeEditor), { target: { value: 'SEPARATE' } });
    fireEvent.change(field(representativeEditor, 'Vollständiger Name'), {
      target: { value: 'Erika Beispiel' },
    });
    section(representativeEditor, 'Ausweis');
    const representativeBack = new File(['hinten'], 'hinten.png', { type: 'image/png' });
    selectFile(uploadInput(representativeEditor, 'Personalausweis Rückseite'), representativeBack);
    await waitFor(() =>
      expect(within(editor('Vertretung 1')).getByText('hinten.png')).toBeTruthy(),
    );
    expect(h.upload).toHaveBeenLastCalledWith(
      { token: 'token-1', kind: 'ID_DOCUMENT', personName: 'Erika Beispiel' },
      expect.any(FormData),
    );
    expect(uploadedFile(1)).toBe(representativeBack);
    expect(h.calls).toEqual(['upload', 'reset:', 'upload', 'reset:']);
    backToOverview();
    expect(within(openPerson('Person 1')).queryByText('hinten.png')).toBeNull();
    backToOverview();

    // Wird die Vertretung nachträglich mit dem Berechtigten verknüpft, verwirft
    // der Wizard ihren eigenen Ausweis.
    const select = identitySelect(openPerson('Vertretung 1'));
    const ownerOption = [...select.options].find(
      (option) => option.textContent === 'Ja – Max Muster (dieselbe Person)',
    )!;
    fireEvent.change(select, { target: { value: ownerOption.value } });
    await waitFor(() =>
      expect(h.discard).toHaveBeenCalledWith({ token: 'token-1', documentId: uuid(12) }),
    );
  });

  it('koppelt Registerstatus und Dokumenttyp und setzt die Dateiauswahl nach dem Upload zurück', async () => {
    renderWizard(
      draft({ representatives: [representative({ id: 'rep-linked', linkedOwnerId: OWNER.id })] }),
    );
    next();
    next();
    expect(stepHeading('Rechtsträgernachweise')).toBeTruthy();
    const type = screen.getByLabelText('Dokumenttyp') as HTMLSelectElement;
    const register = screen.getByLabelText('Registerstatus des Rechtsträgers') as HTMLSelectElement;
    expect(type.value).toBe('GESELLSCHAFTSVERTRAG');

    fireEvent.change(type, { target: { value: 'VOLLMACHT' } });
    fireEvent.change(register, { target: { value: 'NO_REGISTER' } });
    expect(register.value).toBe('NO_REGISTER');
    expect(type.value).toBe('GESELLSCHAFTSVERTRAG');
    expect(screen.getByText(/nicht registerpflichtige Gesellschaft wird kein/)).toBeTruthy();

    fireEvent.change(type, { target: { value: 'HANDELSREGISTERAUSZUG' } });
    fireEvent.change(register, { target: { value: 'REGISTERED' } });
    expect(type.value).toBe('HANDELSREGISTERAUSZUG');

    const evidence = new File(['hr'], 'registerauszug.pdf', { type: 'application/pdf' });
    const stepCard = stepHeading('Rechtsträgernachweise').closest('.card') as HTMLElement;
    selectFile(stepCard.querySelector('input[type="file"]') as HTMLInputElement, evidence);
    expect(h.calls).toEqual(['upload', 'reset:']);
    expect(h.upload).toHaveBeenCalledWith(
      { token: 'token-1', kind: 'EXTRA', personName: undefined },
      expect.any(FormData),
    );
    expect(uploadedFile(0)).toBe(evidence);
    const item = (await screen.findByText('registerauszug.pdf')).closest('li')!;
    expect(item.textContent).toContain('Handelsregisterauszug');
  });
});

// Prüfung 2026-12-25: Ein zweiter Upload auf dieselbe Seite oder eine entfernte Person ließ
// eine Ausweiskopie ohne Zuordnung zurück.
describe('GwG-Onboarding – laufende Ausweis-Uploads', () => {
  const photo = (name: string) => new File([name], name, { type: 'image/jpeg' });
  const FRONT = 'Personalausweis Vorderseite';
  /** Hält Uploads an, bis der Test sie beantwortet. */
  function holdUploads() {
    const answers: Array<(n: number) => void> = [];
    h.upload.mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push((n) => resolve({ ok: true, documentId: uuid(n), versionId: uuid(100 + n) }));
        }),
    );
    return answers;
  }
  const inputs = (scope: HTMLElement) => [
    ...uploadInput(scope, FRONT).closest('div')!.querySelectorAll<HTMLInputElement>('input'),
  ];

  it('sperrt die Seite und zeigt den Upload an, bis die Antwort da ist', async () => {
    const answers = holdUploads();
    renderWizard(null);
    next();
    selectFile(uploadInput(openPerson('Person 1'), FRONT), photo('a.jpg'));
    const running = await within(editor('Person 1')).findByText('Wird hochgeladen …');
    expect(running.getAttribute('role')).toBe('status');
    expect(inputs(editor('Person 1')).map((input) => input.disabled)).toEqual([true, true]);
    // Auch nach dem Wechsel in die Übersicht; eine zweite Auswahl startet nichts.
    backToOverview();
    selectFile(uploadInput(openPerson('Person 1'), FRONT), photo('b.jpg'));
    expect(h.upload).toHaveBeenCalledTimes(1);

    answers[0]!(11);
    expect(await within(editor('Person 1')).findByText('a.jpg')).toBeTruthy();
    expect(screen.queryByText('Wird hochgeladen …')).toBeNull();
    expect(h.discard).not.toHaveBeenCalled();
  });

  it('gibt die Seite nach einem gescheiterten Upload wieder frei', async () => {
    h.upload.mockResolvedValueOnce({ ok: false, error: 'Datei abgelehnt.' });
    renderWizard(null);
    next();
    selectFile(uploadInput(openPerson('Person 1'), FRONT), photo('a.jpg'));
    expect(await screen.findByText('Datei abgelehnt.')).toBeTruthy();
    expect(inputs(editor('Person 1')).map((input) => input.disabled)).toEqual([false, false]);
  });

  it.each([
    ['Person 2', /Weitere Person hinzufügen/],
    ['Vertretung 2', /Weitere Vertretung hinzufügen/],
  ])('verwirft die Datei, wenn %s inzwischen entfernt ist', async (title, add) => {
    const answers = holdUploads();
    renderWizard(null);
    next();
    fireEvent.click(screen.getByRole('button', { name: add }));
    if (title.startsWith('Vertretung')) {
      fireEvent.change(identitySelect(editor(title)), { target: { value: 'SEPARATE' } });
      section(editor(title), 'Ausweis');
    }
    selectFile(uploadInput(editor(title), FRONT), photo('a.jpg'));
    backToOverview();
    fireEvent.click(screen.getByRole('button', { name: `${title} entfernen` }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { level: 3, name: title })).toBeNull(),
    );
    expect(h.discard).not.toHaveBeenCalled();

    answers[0]!(11);
    await waitFor(() => expect(h.discard).toHaveBeenCalledTimes(1));
    expect(h.discard).toHaveBeenCalledWith({ token: 'token-1', documentId: uuid(11) });
  });

  it('verwirft die Datei, wenn die Vertretung inzwischen verknüpft ist', async () => {
    const answers = holdUploads();
    renderWizard(draft({ representatives: [representative({ fullName: 'Erika Beispiel' })] }));
    next();
    const person = openPerson('Vertretung 1');
    section(person, 'Ausweis');
    selectFile(uploadInput(person, FRONT), photo('a.jpg'));
    section(editor('Vertretung 1'), 'Rolle');
    fireEvent.change(identitySelect(editor('Vertretung 1')), { target: { value: OWNER.id } });
    answers[0]!(11);
    await waitFor(() => expect(h.discard).toHaveBeenCalledTimes(1));

    // Wieder eigenständig: Die verworfene Datei taucht nicht auf.
    fireEvent.change(identitySelect(editor('Vertretung 1')), { target: { value: 'SEPARATE' } });
    await waitFor(() =>
      expect(
        within(editor('Vertretung 1')).getByRole('button', { name: /^2\. Ausweis/ }),
      ).toBeTruthy(),
    );
    section(editor('Vertretung 1'), 'Ausweis');
    expect(screen.queryByText('a.jpg')).toBeNull();
  });
});

// Prüfung 2026-12-25: Ein ersetzter Reisepass wurde weiter als Reisepass gespeichert.
describe('GwG-Onboarding – vorbelegter Reisepass', () => {
  const PASS = {
    idType: 'REISEPASS' as const,
    idNumber: 'C01X00T47',
    idIssuedBy: 'Stadt Gießen',
    idIssueDate: '2021-03-01',
    idExpiryDate: '2031-02-28',
  };
  const passOwner = { ...OWNER, ...PASS };
  const passRepresentative = (files = true) =>
    representative({
      fullName: 'Erika Beispiel',
      ...PASS,
      idFront: files ? idFile(3, 'front') : null,
      idBack: files ? idFile(4, 'back') : null,
    });
  const extraDocuments: LoadedInviteDraft['extraDocuments'] = [
    { documentId: uuid(5), fileName: 'hr.pdf', type: 'HANDELSREGISTERAUSZUG' },
  ];
  const passDraft = () =>
    draft({
      noRegisterEntry: false,
      owners: [passOwner],
      representatives: [passRepresentative()],
      extraDocuments,
    });

  async function submitFromPersons() {
    next();
    next();
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Ich habe die Datenschutzhinweise zur Kenntnis genommen.',
      }),
    );
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Jetzt übermitteln' }));
    await waitFor(() => expect(h.submit).toHaveBeenCalledOnce());
    return h.submit.mock.calls[0]![0];
  }
  async function remove(title: string, label: string) {
    fireEvent.click(within(editor(title)).getByRole('button', { name: `${label} entfernen` }));
    await waitFor(() =>
      expect(
        within(editor(title)).queryByRole('button', { name: `${label} entfernen` }),
      ).toBeNull(),
    );
  }
  async function add(title: string, label: string, name: string) {
    selectFile(uploadInput(editor(title), label), new File([name], name, { type: 'image/jpeg' }));
    await within(editor(title)).findByText(name);
  }

  it('nennt ihn beim Namen und übermittelt ihn unverändert, auch mit einer neuen Seite', async () => {
    renderWizard(passDraft());
    next();
    const person = openPerson('Person 1');
    expect(person.textContent).toContain('Für diese Person ist ein Reisepass erfasst.');
    expect(person.textContent).not.toContain('Personalausweis Vorderseite');
    await remove('Person 1', 'Reisepass Rückseite');
    await add('Person 1', 'Reisepass Rückseite', 'neu-hinten.jpg');
    backToOverview();
    const sent = await submitFromPersons();
    expect(sent.owners[0]).toMatchObject({ ...PASS, idBackDocumentId: uuid(11) });
    expect(sent.representatives[0]).toMatchObject(PASS);
  });

  it.each([
    ['Person 1', 'owners'],
    ['Vertretung 1', 'representatives'],
  ] as const)(
    'beginnt ohne seine Dateien einen Personalausweis mit neuen Angaben (%s)',
    async (title, group) => {
      renderWizard(passDraft());
      next();
      openPerson(title);
      if (group === 'representatives') section(editor(title), 'Ausweis');
      await remove(title, 'Reisepass Vorderseite');
      await remove(title, 'Reisepass Rückseite');
      await add(title, 'Personalausweis Vorderseite', 'pa-vorne.jpg');
      await add(title, 'Personalausweis Rückseite', 'pa-hinten.jpg');
      section(editor(title), 'Angaben');
      const values = {
        Ausweisnummer: 'L01X00T48',
        'Ausstellende Behörde': 'Stadt Alsfeld',
        'Ausgestellt am': '2024-05-02',
        'Gültig bis': '2034-05-01',
      };
      for (const [label, value] of Object.entries(values)) {
        // Nummer, Behörde und Daten des Passes sind nicht mehr vorbelegt.
        expect(field(editor(title), label).value).toBe('');
        fireEvent.change(field(editor(title), label), { target: { value } });
      }
      backToOverview();
      const sent = await submitFromPersons();
      expect(sent[group][0]).toMatchObject({
        idType: 'PERSONALAUSWEIS',
        idNumber: 'L01X00T48',
        idIssuedBy: 'Stadt Alsfeld',
        idIssueDate: '2024-05-02',
        idExpiryDate: '2034-05-01',
        idFrontDocumentId: uuid(11),
        idBackDocumentId: uuid(12),
      });
      const other = group === 'owners' ? 'representatives' : 'owners';
      expect(sent[other][0]).toMatchObject(PASS);
    },
  );

  it.each([
    [true, 'Reisepass', PASS.idNumber],
    [false, 'Personalausweis', ''],
  ])('setzt einen Zwischenstand fort (Dateien vorhanden: %s)', (files, name, idNumber) => {
    const { street, postalCode, city, countryIso } = CLIENT;
    renderWizard(null, [], false, {
      savedDraft: {
        revision: 3,
        updatedAt: '2026-10-22T08:15:00.000Z',
        payload: {
          version: 1,
          step: 1,
          reached: 1,
          master: { companyName: CLIENT.name, street, postalCode, city, countryIso },
          owners: [files ? passOwner : { ...passOwner, idFront: null, idBack: null }],
          representatives: [passRepresentative(files)],
          extraDocuments: [],
          noRegisterEntry: false,
        } as LoadedOnboardingDraft['payload'],
      },
    });
    for (const title of ['Person 1', 'Vertretung 1']) {
      openPerson(title);
      section(editor(title), 'Ausweis');
      expect(editor(title).textContent).toContain(`${name} Vorderseite`);
      section(editor(title), 'Angaben');
      expect(field(editor(title), 'Ausweisnummer').value).toBe(idNumber);
      backToOverview();
    }
  });
});
