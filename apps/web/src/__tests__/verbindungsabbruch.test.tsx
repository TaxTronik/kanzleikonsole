// @vitest-environment jsdom
// Fachkatalog: GWG-RISK-REVIEW-001, INV-VAT-TOTALS-001
// Bricht die Verbindung beim Senden ab, bleibt das Formular mit allen Eingaben
// stehen und nennt den offenen Ausgang. Ein in der Transition abgelehnter Aufruf
// ging sonst an die Fehlergrenze der Seite: Formular und Eingaben waren weg.
// Je Bauart ein Beispiel; dass keine Stelle fehlt, prüft action-form-contract.test.ts.
import { Component, type ReactElement, type ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';

const h = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/app/portal/(protected)/stammdaten/actions', () => ({
  submitMasterChangeAction: h.call,
}));
vi.mock('@/app/staff/(protected)/invoices/actions', () => ({
  createInvoiceAction: h.call,
  uploadExternalInvoiceAction: h.call,
}));
vi.mock('@/app/staff/(protected)/forms/actions', () => ({ saveFormTemplateAction: h.call }));
vi.mock('@/app/staff/(protected)/workflows/actions', () => ({ saveTemplateAction: h.call }));
vi.mock('@/app/staff/(protected)/clients/[id]/notices/actions', () => ({
  updateNoticeStatusAction: h.call,
}));
vi.mock('@/app/staff/(protected)/clients/[id]/requests/actions', () => ({
  addStaffResponseAction: h.call,
}));
vi.mock('@/app/staff/(protected)/dashboard/note-actions', () => ({
  addNoteAction: h.call,
  updateNoteAction: h.call,
  deleteNoteAction: h.call,
}));
vi.mock('@/app/staff/(protected)/clients/[id]/gwg/actions', () => ({
  saveRiskAnswersAction: h.call,
}));
vi.mock('@/app/staff/(protected)/clients/[id]/subsumtion/actions', () => ({
  analyzeAction: h.call,
}));
vi.mock('@/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-document', () => ({
  SubsumtionDocument: ({ onTextChange }: { onTextChange: (text: string) => void }) => (
    <textarea aria-label="Sachverhalt" onChange={(event) => onTextChange(event.target.value)} />
  ),
}));
vi.mock('@/app/staff/(protected)/clients/[id]/gwg/edit-state-context', () => ({
  useGwgEditState: () => ({ markDraft: vi.fn(), riskInvalidationGeneration: 0 }),
}));
vi.mock('@/components/ui/client-combobox', () => ({
  ClientCombobox: ({ onChange }: { onChange?: (c: { id: string; name: string }) => void }) => (
    <button type="button" onClick={() => onChange?.({ id: 'client-1', name: 'Max Beispiel GmbH' })}>
      Mandant wählen
    </button>
  ),
}));

import { StammdatenForm } from '@/app/portal/(protected)/stammdaten/form';
import { NoticeStatusSelect } from '@/app/staff/(protected)/clients/[id]/notices/status-select';
import { RiskAssessmentForm } from '@/app/staff/(protected)/clients/[id]/gwg/risk-assessment-form';
import { GwgShownClientKind } from '@/app/staff/(protected)/clients/[id]/gwg/shown-check';
import { SubsumtionCompose } from '@/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-compose';
import { NotesEditor } from '@/app/staff/(protected)/dashboard/notes-editor';
import { FormEditor } from '@/app/staff/(protected)/forms/[id]/editor';
import { NewInvoiceForm } from '@/app/staff/(protected)/invoices/new/form';
import { StaffResponseForm } from '@/app/staff/(protected)/requests/[id]/staff-response-form';
import { TemplateEditor } from '@/app/staff/(protected)/workflows/templates/[id]/editor';
import { PlanEditor } from '@/components/bwa/plan-editor';
import { TaxMasterDataForm } from '@/components/tax-master-data-form';

class Fehlergrenze extends Component<{ children: ReactNode }, { fehler: boolean }> {
  override state = { fehler: false };
  static getDerivedStateFromError() {
    return { fehler: true };
  }
  override render() {
    return this.state.fehler ? 'Seite konnte nicht geladen werden' : this.props.children;
  }
}

type Feld = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const feld = (label: string | RegExp) => screen.getByLabelText<Feld>(label);
const knopf = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

interface Fall {
  name: string;
  formular: ReactElement;
  /** Vor der Eingabe, etwa einen Bereich öffnen. */
  vorher?: () => void;
  eingabe: () => Feld;
  wert: string;
  senden: string | RegExp;
}

const FAELLE: Fall[] = [
  {
    name: 'Stammdatenänderung im Portal',
    formular: (
      <StammdatenForm
        clientId="client-1"
        current={{
          name: 'Max Beispiel GmbH',
          street: 'Hauptstr. 1',
          postalCode: '36304',
          city: 'Alsfeld',
          countryIso: 'DE',
          invoiceEmail: '',
        }}
        disabled={false}
        instanzName="der Kanzlei"
      />
    ),
    eingabe: () => feld('Straße'),
    wert: 'Nebenstr. 2',
    senden: 'Änderung einreichen',
  },
  {
    name: 'neue Rechnung',
    formular: <NewInvoiceForm initialIssueDate="2026-12-01" initialDueDate="2026-12-31" />,
    vorher: () => {
      knopf('Mandant wählen');
      fireEvent.change(feld(/^Beschreibung/), { target: { value: 'Beratung' } });
      fireEvent.change(feld(/^Einzelpreis/), { target: { value: '100' } });
    },
    eingabe: () => feld(/^Betreff/),
    wert: 'Beratung Dezember',
    senden: 'Rechnung anlegen',
  },
  {
    name: 'Formularvorlage',
    formular: (
      <FormEditor
        templateId="form-1"
        revision="stand"
        initialDescription=""
        initialIntroMd=""
        initialFields={[
          {
            key: 'name',
            label: 'Name',
            type: 'TEXT',
            required: false,
            helpText: '',
            defaultValue: '',
            minValue: '',
            maxValue: '',
            options: '',
          },
        ]}
      />
    ),
    eingabe: () => feld(/^Beschreibung/),
    wert: 'Angaben zur Lohnabrechnung',
    senden: 'Vorlage speichern',
  },
  {
    name: 'Workflow-Vorlage',
    formular: (
      <TemplateEditor
        templateId="template-1"
        revision="stand"
        initialDescription=""
        initialDefaultSkillId=""
        initialSteps={[
          {
            title: 'Unterlagen prüfen',
            description: '',
            dueAfterDays: null,
            skillId: '',
            kind: 'TASK',
            config: {},
            n8nEvent: '',
          },
        ]}
        skills={[]}
        formTemplates={[]}
        requestTemplates={[]}
        emailTemplates={[]}
      />
    ),
    eingabe: () => document.querySelector<HTMLTextAreaElement>('#tpl-desc')!,
    wert: 'Ablauf Jahresabschluss',
    senden: /speichern/i,
  },
  {
    name: 'Bescheidstatus mit Ereignisdatum',
    formular: (
      <NoticeStatusSelect
        noticeId="notice-1"
        currentStatus="GEPRUEFT"
        allowed={['EINSPRUCH']}
        evidence={{
          appealFiledAt: null,
          appealFiledComplete: false,
          appealResolvedAt: null,
          partialReliefReceivedAt: null,
          partialReliefComplete: false,
          decisionReceivedAt: null,
          decisionComplete: false,
          decisionInstruction: 'VALID',
          klageFiledAt: null,
          klageFiledComplete: false,
        }}
      />
    ),
    vorher: () =>
      void fireEvent.change(feld('Bescheid-Status ändern'), { target: { value: 'EINSPRUCH' } }),
    eingabe: () => feld(/^Einspruch eingelegt am/),
    wert: '2026-12-15',
    senden: 'Datum bestätigen',
  },
  {
    name: 'Antwort auf eine Anforderung',
    formular: <StaffResponseForm requestId="request-1" />,
    eingabe: () => screen.getByPlaceholderText<HTMLTextAreaElement>(/^Antwort an/),
    wert: 'Bitte noch den Mietvertrag.',
    senden: 'Antwort senden',
  },
  {
    name: 'Notiz im Dashboard',
    formular: <NotesEditor initial={[]} />,
    vorher: () => knopf('Notiz hinzufügen'),
    eingabe: () => screen.getByPlaceholderText<HTMLTextAreaElement>('Notiz…'),
    wert: 'Rückruf am Montag',
    senden: 'Speichern',
  },
  {
    name: 'Sachverhalt der Subsumtion',
    formular: (
      <SubsumtionCompose
        clientId="client-1"
        clientDocuments={[]}
        engineConfigured
        staffOptions={[]}
        initial={null}
      />
    ),
    eingabe: () => feld('Sachverhalt'),
    wert: 'Die Gesellschaft verkauft ein Grundstück.',
    senden: 'Analysieren',
  },
  {
    name: 'BWA-Planung',
    formular: (
      <PlanEditor
        planId="plan-1"
        revision="stand"
        initial={{ name: 'Planung 2027', notes: '', status: 'DRAFT', lines: [] }}
        backHref="/"
        onUpdate={h.call}
        onDelete={h.call}
      />
    ),
    eingabe: () => screen.getByDisplayValue<HTMLInputElement>(/^Planung/),
    wert: 'Planung 2027 vorsichtig',
    senden: 'Speichern',
  },
  {
    name: 'steuerliche Stammdaten',
    formular: (
      <TaxMasterDataForm
        clientId="client-1"
        initial={{ vatId: '', registrations: [] }}
        revision="rev-1"
        action={h.call}
      />
    ),
    eingabe: () => feld('USt-ID'),
    wert: 'DE123456789',
    senden: /speichern/i,
  },
  {
    name: 'GwG-Risikobewertung',
    formular: (
      <GwgShownClientKind kind="JURPERS">
        <RiskAssessmentForm
          checkId="check-1"
          clientId="client-1"
          factors={[
            {
              key: 'branche',
              label: 'Branche',
              options: [
                { value: 0, label: 'Unauffällig' },
                { value: 2, label: 'Bargeldintensiv' },
              ],
            },
          ]}
          currentAnswers={{}}
          currentScore={null}
          currentLevel={null}
          currentRevision="rev-1"
        />
      </GwgShownClientKind>
    ),
    eingabe: () => feld('Branche'),
    wert: '2',
    senden: 'Bewertung speichern',
  },
];

beforeEach(() => {
  h.call.mockReset().mockRejectedValue(new TypeError('Failed to fetch'));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('Verbindungsabbruch beim Senden', () => {
  it.each(FAELLE)('$name: Meldung im Formular, Eingabe bleibt', async (fall) => {
    render(<Fehlergrenze>{fall.formular}</Fehlergrenze>);
    fall.vorher?.();
    fireEvent.change(fall.eingabe(), { target: { value: fall.wert } });
    await act(async () => {
      knopf(fall.senden);
    });
    expect(h.call).toHaveBeenCalledOnce();
    expect(await screen.findByText(ACTION_UNCONFIRMED)).toBeTruthy();
    expect(fall.eingabe().value).toBe(fall.wert);
  });
});
