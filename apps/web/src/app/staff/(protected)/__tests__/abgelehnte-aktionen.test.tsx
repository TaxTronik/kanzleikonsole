// @vitest-environment jsdom
// Fachkatalog: GWG-SELF-ONBOARDING-001 (Einladung zurückziehen)
// Kleine Aktionen ohne eigenes Formular (Zeilenknöpfe, Kontrollkästchen): Lehnt
// der Server ab oder kommt keine Antwort, steht der Grund an der Stelle und die
// Anzeige behauptet keine Änderung. Vorher verwarfen diese Stellen das Ergebnis.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListChecks } from 'lucide-react';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';

const h = vi.hoisted(() => ({ call: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: h.refresh, push: vi.fn() }),
}));
vi.mock('../admin/skills/actions', () => ({
  updateSkillAction: h.call,
  deleteSkillAction: h.call,
}));
vi.mock('../forms/actions', () => ({
  setFormActiveAction: h.call,
  deleteFormTemplateAction: h.call,
}));
vi.mock('../workflows/actions', () => ({
  setTemplateActiveAction: h.call,
  deleteTemplateAction: h.call,
}));
vi.mock('../phone-notes/actions', () => ({
  markPhoneNoteDoneAction: h.call,
  undoPhoneNoteDoneAction: h.call,
  forwardPhoneNoteAction: h.call,
  phoneNoteToReminderAction: h.call,
  markPhoneNoteReadAction: h.call,
}));
vi.mock('../dashboard/bookmark-actions', () => ({
  toggleBookmarkAction: h.call,
  removeBookmarkAction: h.call,
}));
vi.mock('../dashboard/rss-feed-actions', () => ({
  addRssFeedAction: h.call,
  toggleRssFeedAction: h.call,
  deleteRssFeedAction: h.call,
  resetRssFeedDefaultsAction: h.call,
}));
vi.mock('../clients/[id]/reminders/actions', () => ({
  createReminderAction: h.call,
  markReminderDoneAction: h.call,
  reopenReminderAction: h.call,
  setReminderPriorityAction: h.call,
  archiveReminderAction: h.call,
  submitResearchResultAction: h.call,
  setReminderNotifyModeAction: h.call,
}));
vi.mock('../clients/[id]/workflows/actions', () => ({
  toggleItemDoneAction: h.call,
  setItemAssigneeAction: h.call,
  setItemDueDateAction: h.call,
  executeItemAction: h.call,
  completeItemWithoutExecutionAction: h.call,
}));
vi.mock('../clients/[id]/workflows/workflow-upload-button', () => ({
  WorkflowUploadButton: () => null,
}));
vi.mock('../clients/[id]/workflows/comments', () => ({ WorkflowItemComments: () => null }));
vi.mock('../clients/[id]/workflows/handover-button', () => ({ HandoverButton: () => null }));
vi.mock('../knowledge/context/actions', () => ({ loadKnowledgeContextAction: vi.fn() }));
vi.mock('@/components/mail-delivery-status', () => ({ MailDeliveryStatus: () => null }));
vi.mock('../clients/[id]/gwg/invite-actions', () => ({
  sendInviteAction: h.call,
  cancelInviteAction: h.call,
}));
vi.mock('../admin/settings/actions', () => ({
  saveSmtpAction: vi.fn(),
  sendTestMailAction: vi.fn(),
  resetSmtpAction: h.call,
}));

import { SkillRow } from '../admin/skills/row';
import { SmtpForm } from '../admin/settings/smtp-form';
import { FormRowActions } from '../forms/row-forms';
import { ToggleActiveForm } from '../workflows/templates/row-forms';
import { BookmarkButton } from '../dashboard/bookmark-button';
import { BookmarkRemoveButton } from '../dashboard/bookmark-remove-button';
import { PhoneNoteRow } from '../dashboard/phone-note-check';
import { RssReaderManage } from '../dashboard/rss-reader-manage';
import { PhoneNotesList } from '../clients/[id]/phone-notes-list';
import { ClientStatusFlowCard, type ClientStatusFlowItem } from '../clients/[id]/status-flow-card';
import { RemindersBlock } from '../clients/[id]/reminders/reminders-block';
import { WorkflowItemRow } from '../clients/[id]/workflows/item-row';
import { InviteSection } from '../clients/[id]/gwg/invite-section';
import { NotifyModeToggle } from '../reminders/notify-mode-toggle';

const GRUND = 'Keine Berechtigung für diese Änderung.';
const JETZT = '2026-12-21T10:00:00.000Z';
const STAFF = [
  { id: 'staff-1', fullName: 'Anna Muster' },
  { id: 'staff-2', fullName: 'Max Beispiel' },
];

type Scope = Pick<typeof screen, 'getByRole'>;
async function click(name: string | RegExp, scope: Scope = screen) {
  await act(async () => {
    fireEvent.click(scope.getByRole('button', { name }));
  });
}
const inDialog = () => within(screen.getByRole('dialog'));

const telefonzettel = {
  id: 'note-1',
  subject: 'Rückruf',
  callerName: 'Max Beispiel',
  callerPhone: null,
  body: 'Bitte zurückrufen.',
  forwardToStaff: null,
  forwardToStaffName: null,
  doneAt: null,
  readAt: JETZT,
  createdAt: JETZT,
  takenByStaff: 'staff-1',
  clientId: null,
  reminders: [],
};
const wiedervorlage = {
  id: 'reminder-1',
  ticketNumber: 1,
  archivedAt: null,
  canArchive: true,
  dueDate: JETZT,
  subject: 'Unterlagen prüfen',
  notes: null,
  doneAt: null,
  assigneeNames: ['Anna Muster'],
  canSubmitResearch: false,
  researchMarkingId: null,
  researchAnalysisId: null,
  createdByStaff: 'staff-1',
  createdByName: 'Anna Muster',
  assigneeStaffIds: ['staff-1'],
  priority: 'NORMAL' as const,
};
const schritt = {
  id: 'item-1',
  clientId: 'client-1',
  title: 'Unterlagen anfordern',
  description: null,
  kind: 'TASK' as const,
  config: {},
  n8nEvent: null,
  dueDate: null,
  doneAt: null,
  state: 'NOT_EXECUTED' as const,
  unsentRecipients: [],
  notes: null,
  assigneeStaffId: 'staff-1',
  skill: null,
  staffOptions: STAFF,
  triggeredRequestId: null,
  comments: [],
  documents: [],
};

/** Meldung im Text der Seite; Hinweisdialoge tragen sie selbst. */
const FAELLE: Array<{ name: string; zeige: () => void; aktion: () => Promise<void> }> = [
  {
    name: 'Kompetenz löschen',
    zeige: () =>
      render(
        <table>
          <tbody>
            <SkillRow
              id="skill-1"
              slug="lohn"
              label="Lohn"
              color={null}
              isSystem={false}
              assignments={2}
              colorHint="Standard"
              revision="stand"
            />
          </tbody>
        </table>,
      ),
    aktion: async () => {
      await click('Löschen');
      await click('Löschen', inDialog());
    },
  },
  {
    name: 'Formularvorlage deaktivieren',
    zeige: () => render(<FormRowActions id="form-1" name="Stammdaten" active submissions={0} />),
    aktion: () => click('Deaktivieren'),
  },
  {
    name: 'Workflow-Vorlage deaktivieren',
    zeige: () => render(<ToggleActiveForm id="template-1" active />),
    aktion: () => click('Deaktivieren'),
  },
  {
    name: 'Lesezeichen setzen',
    zeige: () =>
      render(
        <BookmarkButton
          resourceType="ARTICLE"
          resourceId="article-1"
          label="Artikel"
          href={null}
          initiallyBookmarked={false}
        />,
      ),
    aktion: () => click('Merken'),
  },
  {
    name: 'Lesezeichen entfernen',
    zeige: () => render(<BookmarkRemoveButton id="bookmark-1" />),
    aktion: () => click('Lesezeichen entfernen'),
  },
  {
    name: 'Telefonzettel im Dashboard erledigen',
    zeige: () =>
      render(
        <ul>
          <PhoneNoteRow id="note-1">Rückruf</PhoneNoteRow>
        </ul>,
      ),
    aktion: () => click('Als erledigt markieren'),
  },
  {
    name: 'Telefonzettel in der Akte erledigen',
    zeige: () =>
      render(
        <PhoneNotesList
          notes={[telefonzettel]}
          staffOptions={STAFF}
          currentStaffId="staff-1"
          todayYmd="2026-12-21"
        />,
      ),
    aktion: () => click('Als erledigt markieren'),
  },
  {
    name: 'Telefonzettel übertragen',
    zeige: () =>
      render(
        <PhoneNotesList
          notes={[telefonzettel]}
          staffOptions={STAFF}
          currentStaffId="staff-1"
          todayYmd="2026-12-21"
        />,
      ),
    aktion: async () => {
      await click('Übertragen');
      await act(async () => {
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'staff-2' } });
      });
    },
  },
  {
    name: 'Feedliste zurücksetzen',
    zeige: () => render(<RssReaderManage feeds={[]} />),
    aktion: async () => {
      await click('Feeds verwalten');
      await click('Standardfeeds laden');
    },
  },
  {
    name: 'Priorität einer Wiedervorlage ändern',
    zeige: () =>
      render(
        <RemindersBlock
          clientId="client-1"
          initial={[wiedervorlage]}
          staffOptions={STAFF}
          currentStaffId="staff-1"
        />,
      ),
    aktion: () => click(/^Priorität auf/),
  },
  {
    name: 'Benachrichtigungen zu Wiedervorlagen umschalten',
    zeige: () => render(<NotifyModeToggle initial="ALL" />),
    aktion: () => click('Nur @-Erwähnungen'),
  },
  {
    name: 'Workflow-Schritt abhaken',
    zeige: () => render(<WorkflowItemRow {...schritt} />),
    aktion: () => click('Als erledigt markieren'),
  },
  {
    name: 'Statusliste weiterschalten',
    zeige: () =>
      render(
        <ClientStatusFlowCard<'OPEN' | 'DONE', ClientStatusFlowItem<'OPEN' | 'DONE'>>
          title="Übergaben"
          icon={ListChecks}
          items={[{ id: 'entry-1', label: 'Ordner', contents: null, status: 'OPEN' }]}
          flow={{
            terminalStatus: 'DONE',
            labels: { OPEN: 'Offen', DONE: 'Erledigt' },
            badgeClasses: { OPEN: '', DONE: '' },
            next: { OPEN: 'DONE', DONE: null },
            transitionLabels: { OPEN: 'Abschließen', DONE: '' },
          }}
          emptyText="Leer"
          renderCreateForm={() => null}
          renderMeta={() => null}
          renderCompletedMeta={() => null}
          completedSummary={(count) => count}
          confirmDelete={() => true}
          updateStatus={h.call}
          deleteItem={h.call}
        />,
      ),
    aktion: () => click(/Abschließen/),
  },
  {
    name: 'GwG-Einladung zurückziehen',
    zeige: () =>
      render(
        <InviteSection
          clientId="client-1"
          clientName="Max Beispiel GmbH"
          contacts={[]}
          latestInviteId="invite-1"
          invites={[
            {
              id: 'invite-1',
              inviteName: 'Anna Muster',
              inviteEmail: 'anna@example.test',
              status: 'PENDING',
              createdAt: JETZT,
              expiresAt: JETZT,
              submittedAt: null,
            },
          ]}
        />,
      ),
    aktion: async () => {
      await click(/zurückziehen/i);
      await click('Zurückziehen', inDialog());
    },
  },
  {
    name: 'SMTP-Konfiguration zurücksetzen',
    zeige: () =>
      render(
        <SmtpForm
          initial={{
            host: 'smtp.example.test',
            port: 587,
            secure: false,
            user: '',
            from: 'kanzlei@example.test',
            replyTo: '',
            passwordState: 'NONE',
          }}
          revision="stand-1"
          envFallback={{ host: 'mail.example.test', port: 25, from: 'kanzlei@example.test' }}
          defaultTestTo="anna@example.test"
        />,
      ),
    aktion: async () => {
      await click(/zurücksetzen/i);
      await act(async () => {
        fireEvent.click(inDialog().getAllByRole('button').at(-1)!);
      });
    },
  },
];

beforeEach(() => {
  h.call.mockReset();
  h.refresh.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  // Hinweisdialoge gehören der Anwendung, nicht dem gerenderten Baum.
  if (screen.queryByRole('button', { name: 'OK' })) await click('OK');
  vi.restoreAllMocks();
});

describe('abgelehnte Aktionen', () => {
  it.each(FAELLE)('$name: nennt den Grund', async ({ zeige, aktion }) => {
    h.call.mockResolvedValue({ ok: false, error: GRUND });
    zeige();
    await aktion();
    expect(h.call).toHaveBeenCalledOnce();
    expect(await screen.findByText(new RegExp(GRUND))).toBeTruthy();
  });

  it.each(FAELLE)('$name: meldet eine fehlende Antwort', async ({ zeige, aktion }) => {
    h.call.mockRejectedValue(new TypeError('Failed to fetch'));
    zeige();
    await aktion();
    expect(await screen.findByText(new RegExp(ACTION_UNCONFIRMED))).toBeTruthy();
    // Ohne Verbindung lüde Next die ganze Seite neu: Meldung und Eingaben wären weg.
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it('lässt den Telefonzettel im Dashboard nach einer Ablehnung stehen', async () => {
    h.call.mockResolvedValue({ ok: false, error: GRUND });
    const { container } = render(<PhoneNoteRow id="note-1">Rückruf</PhoneNoteRow>);
    await click('Als erledigt markieren');
    expect(container.textContent).toContain('Rückruf');
  });

  it('zeigt nach einer abgelehnten Frist- oder Statusänderung wieder den gespeicherten Stand', async () => {
    h.call.mockResolvedValue({ ok: false, error: GRUND });
    render(<WorkflowItemRow {...schritt} />);
    await click('Als erledigt markieren');
    expect(screen.getByRole('button', { name: 'Als erledigt markieren' })).toBeTruthy();
    await click('+ Frist setzen');
    const feld = document.querySelector('input[type="date"]')!;
    fireEvent.change(feld, { target: { value: '2027-01-15' } });
    await act(async () => {
      fireEvent.keyDown(feld, { key: 'Enter' });
    });
    expect(screen.getByRole('button', { name: '+ Frist setzen' })).toBeTruthy();
  });
});
