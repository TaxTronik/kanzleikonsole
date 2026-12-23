// @vitest-environment jsdom
// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, GWG-SCREENING-001
// Dieselbe Probe für die übrigen Formulare: jedes sichtbare Feld ausfüllen,
// absenden, abweisen. Danach zeigt das Formular dasselbe wie zuvor, und ein
// zweiter Klick überträgt dieselben Werte. Ebenso ohne Antwort des Servers.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/staff',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../poa/actions', () => ({
  createPoaAction: h.call,
  loadPoaSignerContactsAction: vi.fn(),
}));
vi.mock('../calendar/actions', () => ({ createAppointmentAction: h.call }));
vi.mock('../clients/[id]/gwg/owner-actions', () => ({ addBeneficialOwnerRoleAction: h.call }));
vi.mock('../clients/[id]/gwg/actions', () => ({ saveLegalEntityDetailsAction: h.call }));
vi.mock('../clients/[id]/screening/actions', () => ({
  recordPepResearchAction: h.call,
  reviewScreeningAction: h.call,
  runEuScreeningAction: h.call,
}));
vi.mock('../clients/[id]/reminders/actions', () => ({ createReminderAction: h.call }));
vi.mock('@/app/staff/(protected)/phone-notes/actions', () => ({ createPhoneNoteAction: h.call }));
vi.mock('../clients/[id]/binders/actions', () => ({ createBinderAction: h.call }));
vi.mock('../clients/[id]/handovers/actions', () => ({ createHandoverAction: h.call }));
vi.mock('../clients/[id]/elster/actions', () => ({ kontoabfrageAction: h.call }));
vi.mock('../admin/users/actions', () => ({ createUserAction: h.call }));
vi.mock('../admin/skills/actions', () => ({ createSkillAction: h.call }));
vi.mock('../service-providers/actions', () => ({ createServiceProviderAction: h.call }));
vi.mock('../forms/actions', () => ({ createFormTemplateAction: h.call }));
vi.mock('../workflows/actions', () => ({ createTemplateAction: h.call }));
vi.mock('../time/actions', () => ({ startTimerAction: h.call }));
vi.mock('../fristen/actions', () => ({ completeDailyReviewAction: h.call }));
vi.mock('../gwg/actions', () => ({ changePersonLinkAction: h.call }));
vi.mock('../knowledge/actions', () => ({ createCategoryAction: h.call }));
vi.mock('../dashboard/rss-feed-actions', () => ({ addRssFeedAction: h.call }));
vi.mock('@/components/mail-delivery-status', () => ({ MailDeliveryStatus: () => null }));

import { ClientAssistanceForm } from '@/components/client-assistance-form';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';
import { CreateSkillForm } from '../admin/skills/create-form';
import { CreateUserForm } from '../admin/users/create-form';
import { NewAppointmentDialog } from '../calendar/new-appointment-dialog';
import { BindersBlock } from '../clients/[id]/binders/binders-block';
import { KontoabfrageForm } from '../clients/[id]/elster/kontoabfrage-form';
import { AddBeneficialOwnerRoleForm } from '../clients/[id]/gwg/add-beneficial-owner-role-form';
import { GwgEditStateProvider } from '../clients/[id]/gwg/edit-state-context';
import { GwgShownClientKind } from '../clients/[id]/gwg/shown-check';
import { LegalEntityDetailsForm } from '../clients/[id]/gwg/legal-entity-details-form';
import { HandoversBlock } from '../clients/[id]/handovers/handovers-block';
import { QuickPhoneNote } from '../clients/[id]/quick-phone-note';
import { RemindersBlock } from '../clients/[id]/reminders/reminders-block';
import { ScreeningForms, ScreeningReviewForm } from '../clients/[id]/screening/forms';
import { RssReaderManage } from '../dashboard/rss-reader-manage';
import { CreateFormForm } from '../forms/create-form';
import { DailyReviewForm } from '../fristen/daily-review-form';
import { PersonLinkForm } from '../gwg/person-link-form';
import { CategoryForm } from '../knowledge/categories/new/form';
import { InlineCategoryForm } from '../knowledge/inline-category-form';
import { NewPhoneNoteForm } from '../phone-notes/new-form';
import { NewPoaForm } from '../poa/new/form';
import { NewReminderForm } from '../reminders/new-reminder-form';
import { NewProviderForm } from '../service-providers/new-form';
import { StartTimerForm } from '../time/start-form';
import { CreateTemplateForm } from '../workflows/templates/create-form';

const GRUND = 'Bitte später erneut versuchen.';
const STAFF = [
  { id: 'staff-1', fullName: 'Anna Muster' },
  { id: 'staff-2', fullName: 'Max Beispiel' },
];
const KATEGORIEN = [{ id: 'kategorie-1', name: 'Umsatzsteuer' }];
const gwg = (formular: ReactElement) => (
  <GwgShownClientKind kind="JURPERS">
    <GwgEditStateProvider initialStatus="DRAFT">{formular}</GwgEditStateProvider>
  </GwgShownClientKind>
);
/** Den Grund einer Abweisung führt der Rollenbereich für seine Formulare. */
function Doppelrolle() {
  const [grund, setGrund] = useState<string>();
  const [anteil, setAnteil] = useState('');
  return (
    <AddBeneficialOwnerRoleForm
      checkId="check-1"
      clientId="client-1"
      representativeId="person-1"
      personName="Anna Muster"
      share={anteil}
      onShareChange={setAnteil}
      onSaved={() => undefined}
      error={grund}
      onSend={() => setGrund(undefined)}
      onResult={(result) => setGrund(result.error)}
    />
  );
}

const FAELLE: Array<{ name: string; formular: ReactElement; oeffnen?: string }> = [
  {
    name: 'Vollmacht',
    formular: (
      <NewPoaForm
        poaMode="MARKDOWN_OTP"
        initialValidFrom="2026-12-22"
        initialClient={{
          id: 'client-1',
          name: 'Max Beispiel GmbH',
          contacts: [{ id: 'contact-1', fullName: 'Anna Muster', email: 'anna@example.test' }],
        }}
      />
    ),
  },
  {
    name: 'Termin',
    formular: <NewAppointmentDialog staffOptions={STAFF} currentStaffId="staff-1" />,
    oeffnen: 'Neuer Termin',
  },
  {
    name: 'Rolle als wirtschaftlich Berechtigte',
    formular: gwg(<Doppelrolle />),
  },
  {
    name: 'Rechtsträger ohne Registereintrag',
    formular: gwg(
      <LegalEntityDetailsForm
        checkId="check-1"
        clientId="client-1"
        current={{
          legalForm: null,
          registerNumber: null,
          registerAuthority: null,
          noRegisterEntry: false,
          representatives: [],
          ownershipStructureNotes: null,
        }}
        currentRevision="revision-1"
        disabled={false}
      />,
    ),
  },
  {
    name: 'Sanktions- und PEP-Prüfung',
    formular: (
      <ScreeningForms
        clientId="client-1"
        defaultName="Max Beispiel GmbH"
        context={{
          hash: 'hash-1',
          status: 'IN_REVIEW',
          targets: [{ key: 'client', name: 'Max Beispiel GmbH', role: 'Mandant' }],
        }}
      />
    ),
  },
  {
    name: 'Beurteilung einer Prüfung',
    formular: <ScreeningReviewForm clientId="client-1" runId="run-1" pep />,
  },
  {
    name: 'Ticket in der Akte',
    formular: (
      <RemindersBlock
        clientId="client-1"
        initial={[]}
        staffOptions={STAFF}
        currentStaffId="staff-1"
      />
    ),
    oeffnen: 'Neues Ticket',
  },
  {
    name: 'Ticket',
    formular: <NewReminderForm staffOptions={STAFF} />,
    oeffnen: 'Neues Ticket',
  },
  {
    name: 'Telefonzettel in der Akte',
    formular: (
      <QuickPhoneNote clientId="client-1" contacts={[]} staff={STAFF} currentStaffId="staff-1" />
    ),
    oeffnen: 'Neu',
  },
  {
    name: 'Telefonzettel',
    formular: <NewPhoneNoteForm staff={STAFF} currentStaffId="staff-1" callers={[]} />,
  },
  {
    name: 'Pendelordner',
    formular: <BindersBlock clientId="client-1" initial={[]} />,
    oeffnen: 'Neu',
  },
  {
    name: 'Übergabe',
    formular: <HandoversBlock clientId="client-1" initial={[]} />,
    oeffnen: 'Neu',
  },
  {
    name: 'Kontoabfrage',
    formular: (
      <KontoabfrageForm
        clientId="client-1"
        registrations={['1', '2'].map((nummer) => ({
          id: `steuernummer-${nummer}`,
          label: `Steuernummer ${nummer}`,
          numberElster: `260000000000${nummer}`,
          isPrimary: nummer === '1',
        }))}
      />
    ),
  },
  { name: 'Benutzerkonto', formular: <CreateUserForm canAssignAdmin /> },
  { name: 'Tätigkeitsbereich', formular: <CreateSkillForm /> },
  { name: 'Dienstleister', formular: <NewProviderForm /> },
  { name: 'Formularvorlage', formular: <CreateFormForm /> },
  { name: 'Workflow-Vorlage', formular: <CreateTemplateForm /> },
  { name: 'Zeiterfassung', formular: <StartTimerForm /> },
  { name: 'Fristentagesprüfung', formular: <DailyReviewForm openCount={1} /> },
  {
    name: 'Personen verknüpfen',
    formular: (
      <PersonLinkForm
        people={[
          { id: 'person-1', name: 'Anna Muster', clientName: 'Max Beispiel GmbH' },
          { id: 'person-2', name: 'Anna Muster', clientName: 'Beispiel KG' },
        ]}
        links={[]}
      />
    ),
  },
  { name: 'Wissenskategorie', formular: <CategoryForm categories={KATEGORIEN} /> },
  {
    name: 'Wissenskategorie im Artikel',
    formular: <InlineCategoryForm categories={KATEGORIEN} />,
    oeffnen: 'Kategorie anlegen',
  },
  {
    name: 'Nachrichtenquelle',
    formular: <RssReaderManage feeds={[]} />,
    oeffnen: 'Feeds verwalten',
  },
  {
    name: 'Mandantenangaben',
    formular: <ClientAssistanceForm action={h.call} clientId="client-1" kind="BEWIRTUNG" />,
  },
];

type Feld = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const WERTE: Record<string, string> = {
  date: '2027-03-04',
  'datetime-local': '2027-03-04T09:15',
  email: 'max@example.test',
  number: '7',
  time: '09:15',
  url: 'https://example.test/feed',
};
const NICHT_AUSFUELLEN = new Set(['hidden', 'file', 'submit', 'button']);

function felder(form: HTMLFormElement): Feld[] {
  return [...form.elements].filter(
    (element): element is Feld =>
      !(element instanceof HTMLButtonElement || element instanceof HTMLFieldSetElement) &&
      !NICHT_AUSFUELLEN.has((element as Feld).type),
  );
}

function ausfuellen(feld: Feld) {
  if (feld.disabled) return;
  if (feld instanceof HTMLSelectElement) {
    const letzte = [...feld.options].filter((option) => !option.disabled).at(-1)!;
    fireEvent.change(feld, { target: { value: letzte.value } });
  } else if (feld.type === 'checkbox' || feld.type === 'radio') {
    fireEvent.click(feld);
  } else {
    fireEvent.change(feld, { target: { value: WERTE[feld.type] ?? 'Angabe' } });
  }
}

const anzeige = (form: HTMLFormElement) =>
  felder(form).map((feld) => [
    feld.name || feld.id,
    'checked' in feld && /checkbox|radio/u.test(feld.type) ? feld.checked : feld.value,
  ]);

/** Übertragene Werte eines Aufrufs; der erste Parameter ist das vorige Ergebnis. */
const gesendet = (aufruf: unknown[]) =>
  aufruf.slice(1).map((wert) => (wert instanceof FormData ? [...wert] : wert));

beforeEach(() => {
  h.call.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ clients: [] })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('zweiter Versuch ohne Korrektur', () => {
  it.each(FAELLE)('$name', async ({ formular, oeffnen }) => {
    render(formular);
    if (oeffnen) fireEvent.click(screen.getByRole('button', { name: oeffnen }));
    // Auswahllisten entstehen teils erst beim Aufklappen.
    await act(async () => document.querySelectorAll('summary').forEach((el) => el.click()));
    const form = document.querySelector('form')!;
    // Auswahlen blenden Felder ein: erst auswählen, dann alles Übrige ausfüllen.
    for (const auswahl of form.querySelectorAll('select')) ausfuellen(auswahl);
    for (const feld of felder(form)) {
      if (!(feld instanceof HTMLSelectElement)) ausfuellen(feld);
    }
    const eingegeben = anzeige(form);
    const absenden = () => act(async () => void fireEvent.submit(form));

    h.call.mockResolvedValueOnce({ ok: false, error: GRUND });
    await absenden();
    expect(document.body.textContent).toContain(GRUND);
    expect(anzeige(form)).toEqual(eingegeben);

    h.call.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await absenden();
    expect(document.body.textContent).toContain(ACTION_UNCONFIRMED);
    expect(anzeige(form)).toEqual(eingegeben);

    expect(h.call).toHaveBeenCalledTimes(2);
    const [erster, zweiter] = h.call.mock.calls;
    expect(gesendet(zweiter!)).toEqual(gesendet(erster!));
  });
});
