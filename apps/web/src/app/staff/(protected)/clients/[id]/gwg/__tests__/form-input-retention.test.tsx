// @vitest-environment jsdom
// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, GWG-SCREENING-001, GWG-RISK-REVIEW-001
// Eine abgelehnte GwG-Erfassung darf keine Angabe verändern: Ein zweiter Klick
// ohne Korrektur überträgt dieselben Werte wie der erste. Kontrollierte Auswahl-
// felder und Kontrollkästchen fielen nach Reacts Formular-Reset auf die erste
// freie Option bzw. den Zustand beim Aufbau, während der React-Zustand stehen blieb.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  updatePerson: vi.fn(),
  updateIdDocuments: vi.fn(),
  startCycle: vi.fn(),
  sendInvite: vi.fn(),
  cancelInvite: vi.fn(),
}));
const router = { refresh: vi.fn() };
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => router,
}));
vi.mock('../owner-actions', () => ({ updateGwgPersonGeneralAction: h.updatePerson }));
vi.mock('../id-document-actions', () => ({
  addIdDocumentAction: vi.fn(),
  extendIdentityDocumentSetAction: vi.fn(),
  removeGwgEvidenceLinkAction: vi.fn(),
  selectCurrentIdentityDocumentSetAction: vi.fn(),
  updateIdDocumentsAction: h.updateIdDocuments,
}));
vi.mock('../actions', () => ({ startNewCheckCycleAction: h.startCycle }));
vi.mock('../invite-actions', () => ({
  sendInviteAction: h.sendInvite,
  cancelInviteAction: h.cancelInvite,
}));
vi.mock('../use-gwg-document-search', () => ({
  useUnlinkedGwgDocumentSearch: () => ({
    documents: [],
    pending: false,
    normalizedQuery: '',
    limited: false,
    error: null,
  }),
}));
vi.mock('@/components/document-preview', () => ({ DocumentPreviewButton: () => null }));
vi.mock('@/components/document-upload-button', () => ({ DocumentUploadButton: () => null }));

import { IdentityDocumentReview, type IdentityReviewDocument } from '../identity-document-review';
import { PersonGeneralForm } from '../person-general-form';
import { StartCheckCycleForm } from '../start-check-cycle-form';

const ABGELEHNT = { ok: false, error: 'Bitte später erneut versuchen.' };

async function click(name: string | RegExp) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

beforeEach(() => {
  for (const mock of Object.values(h)) mock.mockReset();
});

describe('Personenangaben', () => {
  it('PEP-Status bleibt nach einem allgemeinen Fehler gewählt und geht erneut mit', async () => {
    h.updatePerson.mockResolvedValue(ABGELEHNT);
    render(
      <PersonGeneralForm
        ownerId="owner-1"
        representativeId={null}
        checkId="check-1"
        clientId="client-1"
        value={{
          fullName: 'Anna Muster',
          birthDate: '1980-01-01',
          birthPlace: 'Bremen',
          nationality: 'DE',
          residence: 'Musterweg 1, 28195 Bremen',
          isPep: null,
        }}
        revision="r1"
        disabled={false}
      />,
    );
    await click('Bearbeiten');
    const pep = screen.getByLabelText<HTMLSelectElement>('PEP-Status');
    fireEvent.change(pep, { target: { value: 'true' } });

    await click('Allgemeine Angaben speichern');
    expect(screen.getByText('Bitte später erneut versuchen.')).toBeTruthy();
    expect(pep.value).toBe('true');
    await click('Allgemeine Angaben speichern');
    expect(h.updatePerson.mock.calls.map(([, data]) => data.get('isPep'))).toEqual([
      'true',
      'true',
    ]);
  });
});

function passport(): IdentityReviewDocument {
  return {
    id: 'doc-1',
    gwgCheckId: 'check-1',
    documentSetId: 'set-1',
    documentId: 'file-1',
    type: 'REISEPASS',
    ownerName: 'Person Zwei',
    number: 'C01X00T47',
    issuedBy: 'Stadt Bremen',
    issueDate: '2020-01-01',
    expiryDate: '2030-01-01',
    verifiedAt: null,
    naturalClientSubjectId: null,
    beneficialOwnerSubjectId: '2',
    representativeSubjectId: null,
    identityAssignmentConfirmedAt: null,
    identityAssignmentConfirmedBy: null,
    notes: null,
    document: { id: 'file-1', title: 'Pass', createdAt: '2026-01-01' },
  };
}

describe('Ausweisangaben', () => {
  it('Ausweistyp und identifizierte Person bleiben nach einer Ablehnung', async () => {
    h.updateIdDocuments.mockResolvedValue(ABGELEHNT);
    render(
      <IdentityDocumentReview
        checkId="check-1"
        clientId="client-1"
        groups={[
          {
            key: 'set-1',
            documentSetId: 'set-1',
            documents: [passport()],
            subjectKey: 'owner:2',
            revision: 'r1',
          },
        ]}
        subjectOptions={['1', '2'].map((id, position) => ({
          key: `owner:${id}`,
          id,
          kind: 'BENEFICIAL_OWNER' as const,
          name: `Person ${id === '1' ? 'Eins' : 'Zwei'}`,
          roles: ['WIRTSCHAFTLICH_BERECHTIGT' as const],
          position,
        }))}
        clientDocuments={[]}
        grandfathered={false}
        disabled={false}
      />,
    );
    await click('Bearbeiten');
    // Darunter steht das Formular für einen weiteren Ausweis mit gleichen Beschriftungen.
    const form = within(screen.getByRole('button', { name: 'Angaben speichern' }).closest('form')!);
    fireEvent.change(form.getByLabelText('Ausweisnummer'), { target: { value: 'C01X00T48' } });
    const type = form.getByLabelText<HTMLSelectElement>('Ausweistyp');
    const person = form.getByLabelText<HTMLSelectElement>('Identifizierte Person');

    await click('Angaben speichern');
    expect(screen.getByText('Bitte später erneut versuchen.')).toBeTruthy();
    expect([type.value, person.value]).toEqual(['REISEPASS', 'owner:2']);
    await click('Angaben speichern');
    expect(
      h.updateIdDocuments.mock.calls.map(([, data]) => [
        data.get('type'),
        data.get('subjectKey'),
        data.get('number'),
      ]),
    ).toEqual([
      ['REISEPASS', 'owner:2', 'C01X00T48'],
      ['REISEPASS', 'owner:2', 'C01X00T48'],
    ]);
  });
});

describe('Prüfzyklus starten', () => {
  const contacts = [
    { fullName: 'Anna Muster', email: 'a@example.test' },
    { fullName: 'Max Beispiel', email: 'b@example.test' },
  ];

  async function start() {
    await click('Änderung erfassen und Prüfung neu starten');
    const dialog = within(screen.getByRole('dialog'));
    await act(async () => {
      fireEvent.click(dialog.getByRole('button', { name: 'Prüfung starten' }));
    });
  }

  function renderForm() {
    render(
      <StartCheckCycleForm
        clientId="client-1"
        checkId="check-1"
        status="VERIFIED"
        contacts={contacts}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.change(screen.getByLabelText('Empfänger der GwG-Einladung'), {
      target: { value: '1' },
    });
  }

  it('Einladung und Empfänger bleiben nach einer Ablehnung', async () => {
    h.startCycle.mockResolvedValue(ABGELEHNT);
    renderForm();
    await start();
    expect(screen.getByRole('alert').textContent).toBe('Bitte später erneut versuchen.');
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(true);
    expect(screen.getByLabelText<HTMLSelectElement>('Empfänger der GwG-Einladung').value).toBe('1');
    await start();
    expect(
      h.startCycle.mock.calls.map(([, data]) => [data.get('sendInvite'), data.get('inviteEmail')]),
    ).toEqual([
      ['on', 'b@example.test'],
      ['on', 'b@example.test'],
    ]);
  });

  it('meldet einen gestarteten Zyklus auch, wenn der Einladungsversand abbricht', async () => {
    h.startCycle.mockResolvedValue({ ok: true, checkId: 'check-2' });
    h.sendInvite.mockRejectedValue(new TypeError('Failed to fetch'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderForm();
    await start();
    expect(screen.getByText(/Prüfzyklus wurde gestartet/)).toBeTruthy();
  });
});
