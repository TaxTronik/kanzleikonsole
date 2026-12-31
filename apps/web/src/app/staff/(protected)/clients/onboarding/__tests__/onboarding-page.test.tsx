// @vitest-environment jsdom
// Fachkatalog: GWG-RISK-REVIEW-001 (GwG-Schritt nur nach vollständigem Berufsträger-Review erledigt)
// Mandanten-Onboarding (Schritte 2 bis n) als Render- und Verhaltenstest
// (B-08, Welle 15) statt Quelltextprüfung. Ersetzt contact-navigation.test.ts
// und gwg-completion.test.ts.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderServer, resolveServerTree } from '@/__tests__/render-helpers';
import { formRevision } from '@/server/actions/form-revision';

const CLIENT_ID = '22222222-2222-4222-8222-222222222222';

const h = vi.hoisted(() => ({
  addContact: vi.fn(),
  sendGwg: vi.fn(),
  skip: vi.fn(),
  complete: vi.fn(),
  captureInOffice: vi.fn(),
  client: {} as Record<string, unknown>,
  contactCount: 0,
  firstContact: null as Record<string, unknown> | null,
  gwgCheck: null as Record<string, unknown> | null,
  invite: null as Record<string, unknown> | null,
  poaCount: 0,
  createQuick: vi.fn(),
  quickDialogs: [] as Array<Record<string, unknown>>,
  router: { refresh: vi.fn(), push: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  redirect: (href: string) => {
    throw new Error(`redirect:${href}`);
  },
  notFound: () => {
    throw new Error('notFound');
  },
  useRouter: () => h.router,
}));
vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: vi.fn(async () => ({
    user: { tenantId: 'tenant-1', staffId: 'staff-1', roles: ['STAFF'] },
  })),
}));
vi.mock('@/server/auth/rbac', () => ({ canAccessClient: vi.fn(async () => true) }));
vi.mock('@/server/settings/modules', () => ({
  readModules: vi.fn(async () => ({ poaMode: 'BASIC' })),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: vi.fn(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn({
      client: { findUnique: vi.fn(async () => h.client) },
      clientContact: {
        count: vi.fn(async () => h.contactCount),
        findFirst: vi.fn(async () => h.firstContact),
      },
      gwgOnboardingInvite: { findFirst: vi.fn(async () => h.invite) },
      gwgCheck: { findFirst: vi.fn(async () => h.gwgCheck) },
      tenantSetting: {
        findUnique: async () => ({
          value: {
            responsibleBody: 'Musterkanzlei',
            supervisoryAuthority: 'Musteraufsicht',
            privacyContact: 'datenschutz@example.test',
          },
        }),
      },
      powerOfAttorney: { count: vi.fn(async () => h.poaCount) },
      request: { count: vi.fn(async () => 0) },
    }),
  ),
}));
vi.mock('@/server/gwg-onboarding/invite-uploads', () => ({
  loadInviteUploadedDocumentsTx: vi.fn(async () => []),
}));
vi.mock('@/server/mail/delivery-status', () => ({
  loadMailDeliveryTx: vi.fn(async () => new Map()),
}));
vi.mock('@/server/mail/resend-actions', () => ({ resendMailOutboxAction: vi.fn() }));
vi.mock('../[id]/actions', () => ({
  onboardingAddContactAction: h.addContact,
  onboardingSendGwgAction: h.sendGwg,
  onboardingSkipAction: h.skip,
  onboardingCompleteAction: h.complete,
  onboardingCaptureGwgInOfficeAction: h.captureInOffice,
}));
vi.mock('@/app/staff/(protected)/clients/[id]/requests/actions', () => ({
  createQuickRequestAction: h.createQuick,
}));
vi.mock('@/components/gwg-submission-summary', () => ({ GwgSubmissionSummary: () => null }));
vi.mock('@/components/quick-request-dialog', () => ({
  QuickRequestDialog: (props: Record<string, unknown>) => {
    h.quickDialogs.push(props);
    return null;
  },
}));

import OnboardingStepPage from '../[id]/page';

function verifiedCheck(overrides: Record<string, unknown> = {}) {
  return {
    id: 'check-1',
    status: 'VERIFIED',
    verifiedAt: new Date('2026-10-01T08:00:00.000Z'),
    verifiedBy: 'staff-2',
    reviewSubmittedAt: new Date('2026-09-30T08:00:00.000Z'),
    reviewSubmittedBy: 'staff-1',
    validUntil: null,
    beneficialOwners: [],
    idDocuments: [],
    ...overrides,
  };
}

function stepPage(step: string, search: { loginLink?: string } = {}) {
  return OnboardingStepPage({
    params: Promise.resolve({ id: CLIENT_ID }),
    searchParams: Promise.resolve({ step, ...search }),
  });
}

async function renderStep(step: string, search: { loginLink?: string } = {}) {
  return renderServer(stepPage(step, search));
}

function stepper(): HTMLElement {
  return document.querySelector('ol') as HTMLElement;
}

function stepItem(label: string): HTMLElement {
  return within(stepper()).getByText(label).closest('li') as HTMLElement;
}

function formData(mock: ReturnType<typeof vi.fn>) {
  return Object.fromEntries(mock.mock.calls[0]![1] as FormData);
}

beforeEach(() => {
  vi.clearAllMocks();
  h.client = {
    id: CLIENT_ID,
    name: 'Muster GmbH',
    kind: 'JURPERS',
    street: 'Hauptstr. 1',
    postalCode: '36304',
    city: 'Alsfeld',
    countryIso: 'DE',
    allowActive: false,
    onboardingCompletedAt: null,
  };
  h.contactCount = 0;
  h.firstContact = null;
  h.gwgCheck = null;
  h.invite = null;
  h.poaCount = 0;
  h.quickDialogs.length = 0;
  for (const action of [h.addContact, h.sendGwg, h.skip, h.captureInOffice]) {
    action.mockResolvedValue({ ok: false, error: 'nicht im Test' });
  }
});

describe('Ansprechpartner-Schritt im Onboarding', () => {
  it('verschachtelt die Überspringen-Aktion nicht im Kontaktformular', async () => {
    await renderStep('contact');
    const name = screen.getByLabelText(/^Name/);
    const contactForm = name.closest('form')!;
    const skip = screen.getByRole('button', { name: 'Überspringen' });
    const create = screen.getByRole('button', { name: 'Anlegen & weiter' }) as HTMLButtonElement;

    expect(contactForm.contains(skip)).toBe(false);
    expect(skip.closest('form')).not.toBe(contactForm);
    // Der Absenden-Button steht außerhalb, gehört aber per form-Attribut dazu.
    expect(contactForm.contains(create)).toBe(false);
    expect(create.form).toBe(contactForm);

    await act(async () => {
      fireEvent.click(skip);
    });
    expect(h.addContact).not.toHaveBeenCalled();
    expect(formData(h.skip)).toEqual({ clientId: CLIENT_ID, next: 'gwg' });

    fireEvent.change(name, { target: { value: 'Max Muster' } });
    // Pflichtfelder füllen: jsdom prüft wie der Browser die Formularvalidierung.
    fireEvent.change(screen.getByLabelText(/^E-Mail/), {
      target: { value: 'max@mandant.example' },
    });
    await act(async () => {
      fireEvent.click(create);
    });
    expect(formData(h.addContact)).toMatchObject({ clientId: CLIENT_ID, fullName: 'Max Muster' });
    expect(h.skip).toHaveBeenCalledOnce();
  });
});

describe('Ansprechpartner-Schritt erneut geöffnet', () => {
  const contact = {
    id: '33333333-3333-4333-8333-333333333333',
    fullName: 'Anna Muster',
    email: 'anna@mandant.example',
    phone: '06631 1234',
    role: 'Geschäftsführerin',
  };

  it('belegt Telefon und Rolle vor und schickt sie unverändert mit', async () => {
    h.contactCount = 1;
    h.firstContact = contact;
    await renderStep('contact');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Anlegen & weiter' }));
    });
    expect(formData(h.addContact)).toMatchObject({
      prefilledContactId: contact.id,
      prefilledRevision: formRevision({
        fullName: contact.fullName,
        email: contact.email,
        phone: contact.phone,
        role: contact.role,
      }),
      fullName: contact.fullName,
      email: contact.email,
      phone: contact.phone,
      role: contact.role,
    });
  });

  it('hebt den Stand der Vorbelegung bei offenen Eingaben nicht an', async () => {
    h.contactCount = 1;
    h.firstContact = contact;
    const page = await renderStep('contact');
    const { id, ...geladen } = contact;
    fireEvent.change(screen.getByLabelText(/^Telefon/), { target: { value: '06631 9999' } });
    // Inzwischen hat jemand anderes die Rolle geändert.
    h.firstContact = { ...contact, role: 'Prokuristin' };
    page.rerender(
      await resolveServerTree(
        OnboardingStepPage({
          params: Promise.resolve({ id: CLIENT_ID }),
          searchParams: Promise.resolve({ step: 'contact' }),
        }),
      ),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Anlegen & weiter' }));
    });
    expect(formData(h.addContact)).toMatchObject({
      prefilledContactId: id,
      prefilledRevision: formRevision(geladen),
      phone: '06631 9999',
    });
  });
});

// Fachkatalog: GWG-SELF-ONBOARDING-001
describe('Hinweis auf eine vorhandene GwG-Einladung', () => {
  it.each([
    ['STARTED', '2100-01-01T00:00:00Z', 'In Bearbeitung'],
    ['PENDING', '2026-01-01T00:00:00Z', 'Abgelaufen'],
  ])('nennt den Status %s (gültig bis %s) als „%s“', async (status, expiresAt, text) => {
    h.contactCount = 1;
    h.invite = {
      id: '55555555-5555-4555-8555-555555555555',
      inviteEmail: 'anna@example.test',
      inviteName: 'Anna Muster',
      status,
      expiresAt: new Date(expiresAt),
      createdAt: new Date('2025-12-01T00:00:00Z'),
    };
    await renderStep('gwg');
    const hinweis = screen.getByText(/^GwG-Einladung bereits an/).textContent;
    expect(hinweis).toBe(
      `GwG-Einladung bereits an anna@example.test verschickt (Status: ${text}).`,
    );
  });
});

// Fachkatalog: GWG-SELF-ONBOARDING-001.
describe('GwG-Einladung aus einem überholten Schritt', () => {
  it('lädt nach der Abweisung den aktuellen Stand nach und behält Meldung und Eingaben', async () => {
    const grund = 'Die Einladung wurde inzwischen geändert oder versendet.';
    h.sendGwg.mockResolvedValue({ ok: false, errorCode: 'CONFLICT', error: grund });
    await renderStep('gwg');
    const mail = screen.getByLabelText(/^E-Mail/) as HTMLInputElement;
    fireEvent.change(screen.getByLabelText(/^Name des Mandanten/), {
      target: { value: 'Muster GmbH' },
    });
    fireEvent.change(mail, { target: { value: 'neu@mandant.example' } });
    await act(async () => {
      fireEvent.click(document.querySelector(`button[form="${mail.form!.id}"]`)!);
    });
    expect(h.router.refresh).toHaveBeenCalledOnce();
    expect(screen.getByText(grund)).toBeTruthy();
    expect(mail.value).toBe('neu@mandant.example');
  });

  // Beide Formulare verschwinden mit der Freigabe, und mit ihnen stünde die Meldung nirgends.
  it.each([
    ['Einladung senden', () => h.sendGwg],
    ['Selbst erfassen', () => h.captureInOffice],
  ])('nennt nach „%s“ den Grund auch, wenn die Prüfung freigegeben ist', async (name, action) => {
    const grund = 'Die GwG-Prüfung wurde inzwischen freigegeben.';
    action().mockResolvedValue({ ok: false, errorCode: 'CONFLICT', error: grund });
    const { rerender } = await renderStep('gwg');
    fireEvent.change(screen.getByLabelText(/^E-Mail/), { target: { value: 'a@example.test' } });
    fireEvent.change(screen.getByLabelText(/^Name des Mandanten/), {
      target: { value: 'Muster GmbH' },
    });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name })));
    expect(h.router.refresh).toHaveBeenCalledOnce();
    expect(screen.getAllByText(grund)).toHaveLength(1);

    h.gwgCheck = verifiedCheck();
    const freigegeben = await resolveServerTree(stepPage('gwg'));
    await act(async () => rerender(<>{freigegeben}</>));
    expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe(grund);
  });

  it('lädt nach einem Eingabefehler nicht nach', async () => {
    h.sendGwg.mockResolvedValue({ ok: false, errorCode: 'VALIDATION_ERROR', error: 'Ungültig.' });
    await renderStep('gwg');
    const mail = screen.getByLabelText(/^E-Mail/) as HTMLInputElement;
    fireEvent.change(screen.getByLabelText(/^Name des Mandanten/), {
      target: { value: 'Muster GmbH' },
    });
    fireEvent.change(mail, { target: { value: 'neu@mandant.example' } });
    await act(async () => {
      fireEvent.click(document.querySelector(`button[form="${mail.form!.id}"]`)!);
    });
    expect(screen.getByText('Ungültig.')).toBeTruthy();
    expect(h.router.refresh).not.toHaveBeenCalled();
  });
});

// Vollprüfung 2026-12-21 (N79, M92). Fachkatalog: ACCESS-TENANT-RLS-001.
describe('Ansprechpartner mit vorhandener E-Mail und Login-Link', () => {
  it('fragt nach und sendet die Bestätigung für genau diesen Ansprechpartner', async () => {
    const id = '44444444-4444-4444-8444-444444444444';
    h.addContact.mockResolvedValue({
      ok: false,
      errorCode: 'CONFLICT',
      error: 'Mit dieser E-Mail ist bereits Anna Muster als Ansprechpartner hinterlegt.',
      existingContact: { id, active: true },
    });
    await renderStep('contact');
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Anna Beispiel' } });
    fireEvent.change(screen.getByLabelText(/^E-Mail/), { target: { value: 'anna@example.test' } });
    const weiter = () =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Anlegen & weiter' }));
      });
    await weiter();
    expect(formData(h.addContact)).not.toHaveProperty('confirmedContactId');
    expect(screen.getByRole('alert').textContent).toContain('bereits Anna Muster');

    fireEvent.click(screen.getByLabelText(/Vorhandenen Ansprechpartner aktualisieren/));
    await weiter();
    expect(Object.fromEntries(h.addContact.mock.calls[1]![1] as FormData)).toMatchObject({
      confirmedContactId: id,
      fullName: 'Anna Beispiel',
      email: 'anna@example.test',
    });
  });

  it('nennt im GwG-Schritt, wenn der Login-Link nicht versendet wurde', async () => {
    await renderStep('gwg', { loginLink: 'failed' });
    expect(screen.getByRole('alert').textContent).toMatch(/Mailversand ist fehlgeschlagen/);
  });

  it.each([{}, { loginLink: 'toString' }])('zeigt für %o keinen Hinweis', async (search) => {
    await renderStep('gwg', search);
    expect(screen.queryByText(/Login-Link/)).toBeNull();
  });
});

describe('abgeschlossene GwG im Onboarding', () => {
  it('zeigt nach der Verifikation nur noch den nächsten Schritt an', async () => {
    h.gwgCheck = verifiedCheck();
    await renderStep('gwg');
    expect(screen.queryByRole('button', { name: 'Einladung senden' })).toBeNull();
    expect(screen.queryByLabelText(/^Name des Mandanten/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Selbst erfassen' })).toBeNull();
    const next = screen.getByRole('button', { name: 'Weiter' });
    await act(async () => {
      fireEvent.click(next);
    });
    expect(formData(h.skip)).toEqual({ clientId: CLIENT_ID, next: 'poa' });
    // Im Stepper gilt der GwG-Schritt als erledigt.
    expect(stepItem('GwG-Onboarding').querySelector('svg.lucide-check')).not.toBeNull();
  });

  it('behandelt einen unvollständigen Legacy-VERIFIED-Status fail-closed', async () => {
    h.gwgCheck = verifiedCheck({ reviewSubmittedAt: null, reviewSubmittedBy: null });
    await renderStep('gwg');
    expect(screen.getByText(/keinen vollständigen, dokumentierten/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Neuen Prüfzyklus starten' }).getAttribute('href'),
    ).toBe(`/staff/clients/${CLIENT_ID}/gwg?from=onboarding`);
    expect(screen.queryByRole('button', { name: 'Weiter' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Einladung senden' })).toBeNull();
    expect(screen.queryByLabelText(/^Name des Mandanten/)).toBeNull();
    expect(stepItem('GwG-Onboarding').querySelector('svg.lucide-check')).toBeNull();
  });

  it('nennt eine freigegebene, aber abgelaufene Prüfung abgelaufen und nicht ungeprüft', async () => {
    h.gwgCheck = verifiedCheck({ validUntil: new Date('2026-10-02T00:00:00.000Z') });
    await renderStep('gwg');
    expect(screen.getByText(/^Die letzte GwG-Prüfung ist abgelaufen\./)).toBeTruthy();
    expect(screen.queryByText(/keinen vollständigen, dokumentierten/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Neuen Prüfzyklus starten' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Einladung senden' })).toBeNull();
  });

  it('bietet ohne Prüfung Einladung und Kanzleierfassung an', async () => {
    await renderStep('gwg');
    expect(screen.getByRole('button', { name: 'Einladung senden' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Selbst erfassen' })).toBeTruthy();
    expect(screen.queryByText(/keinen vollständigen, dokumentierten/)).toBeNull();
  });
});

describe('Vollmacht-Schritt im Onboarding', () => {
  it('verlinkt die Vollmachtanlage mit Mandant und Onboarding-Kontext', async () => {
    await renderStep('poa');
    expect(screen.getByRole('link', { name: 'Vollmacht anlegen' }).getAttribute('href')).toBe(
      `/staff/poa/new?clientId=${CLIENT_ID}&from=onboarding`,
    );
  });
});

describe('Erste Anforderung im Onboarding', () => {
  it('bindet den Quick-Dialog mit der Quick-Action statt eines Seitenwechsels ein', async () => {
    h.client = { ...h.client, allowActive: true };
    const { container } = await renderStep('first_request');
    expect(h.quickDialogs).toEqual([
      expect.objectContaining({
        createAction: h.createQuick,
        client: expect.objectContaining({ id: CLIENT_ID, allowActive: true }),
      }),
    ]);
    expect(container.querySelector('a[href*="requests/new?from=onboarding"]')).toBeNull();
  });
});

describe('Navigation zwischen Wizard-Schritten', () => {
  it('verlinkt bereits durchlaufene Schritte und den vorherigen Schritt', async () => {
    h.contactCount = 1;
    await renderStep('poa');
    const href = (label: string) =>
      within(stepItem(label)).queryByRole('link')?.getAttribute('href') ?? null;
    expect(href('Stammdaten')).toBeNull();
    expect(href('Ansprechpartner + Portal-Zugang')).toBe(
      `/staff/clients/onboarding/${CLIENT_ID}?step=contact`,
    );
    expect(href('GwG-Onboarding')).toBe(`/staff/clients/onboarding/${CLIENT_ID}?step=gwg`);
    expect(href('Vollmacht')).toBeNull();
    expect(href('Erste Anforderung')).toBeNull();
    expect(href('Fertig')).toBeNull();
    // Die Verlinkung ändert keinen Abschlusszustand: GwG bleibt offen.
    expect(stepItem('GwG-Onboarding').querySelector('svg.lucide-check')).toBeNull();
    expect(screen.getByRole('link', { name: 'Zurück: GwG-Onboarding' }).getAttribute('href')).toBe(
      `/staff/clients/onboarding/${CLIENT_ID}?step=gwg`,
    );
  });

  it('verlinkt auch spätere, bereits erledigte Schritte', async () => {
    h.poaCount = 1;
    await renderStep('contact');
    const links = within(stepper())
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(links).toEqual([`/staff/clients/onboarding/${CLIENT_ID}?step=poa`]);
  });

  it('verlinkt nach Abschluss alle Schritte außer Stammdaten und dem aktuellen', async () => {
    h.client = { ...h.client, onboardingCompletedAt: new Date('2026-10-01T08:00:00.000Z') };
    await renderStep('contact');
    const links = within(stepper())
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(links).toEqual(
      ['gwg', 'poa', 'first_request', 'done'].map(
        (step) => `/staff/clients/onboarding/${CLIENT_ID}?step=${step}`,
      ),
    );
    // Vor dem Ansprechpartner-Schritt liegen nur die Stammdaten: kein Zurück-Link.
    expect(screen.queryByRole('link', { name: /^Zurück:/ })).toBeNull();
  });
});
