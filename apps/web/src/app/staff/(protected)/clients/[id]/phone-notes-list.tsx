'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Check, RotateCcw, UserPlus, CalendarClock, X, Building2, Eye } from 'lucide-react';
import { berlinYmd, berlinYmdAfterDays, fmtDateShort, fmtDateTimeShort } from '@/lib/fmt';
import {
  phoneNoteReminderStatus,
  type PhoneNoteReminderStatus,
} from '@/lib/phone-note-reminder-status';
import {
  markPhoneNoteDoneAction,
  undoPhoneNoteDoneAction,
  forwardPhoneNoteAction,
  phoneNoteToReminderAction,
} from '@/app/staff/(protected)/phone-notes/actions';
import {
  MARK_READ_LABEL,
  usePhoneNoteReadStatus,
} from '@/app/staff/(protected)/phone-notes/read-status';
import { noticeDialog } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';
import type { ActionResult } from '@/server/actions/types';

export interface PhoneNoteItem {
  id: string;
  subject: string;
  callerName: string;
  callerPhone: string | null;
  body: string;
  forwardToStaff: string | null;
  /** Name der zuständigen Person, auch wenn sie nicht mehr in der Auswahl steht. */
  forwardToStaffName: string | null;
  doneAt: string | null;
  readAt: string | null;
  createdAt: string;
  takenByStaff: string;
  clientId: string | null;
  client?: { id: string; name: string } | null;
  reminders: Array<{
    id: string;
    subject: string;
    dueDate: string;
    doneAt: string | null;
  }>;
}

interface StaffOption {
  id: string;
  fullName: string;
}

export function PhoneNotesList({
  notes,
  staffOptions,
  currentStaffId,
  todayYmd,
  compactEmpty = false,
}: {
  notes: PhoneNoteItem[];
  staffOptions: StaffOption[];
  currentStaffId: string;
  todayYmd: string;
  /** Im Mandanten-Cockpit: leerer Zustand als eine Zeile statt großer Fläche. */
  compactEmpty?: boolean;
}) {
  const router = useRouter();
  const [isMutating, startMut] = useTransition();
  const [activePanel, setActivePanel] = useState<{
    id: string;
    kind: 'forward' | 'reminder';
  } | null>(null);
  const readStatus = usePhoneNoteReadStatus(notes, { startTransition: startMut, router });

  function mutate(title: string, call: () => Promise<ActionResult>, onDone?: () => void) {
    startMut(async () => {
      const result = await callAction(call);
      if (!result.ok) {
        await noticeDialog(result.error ?? 'Der Telefonzettel wurde nicht geändert.', { title });
        return;
      }
      onDone?.();
      router.refresh();
    });
  }

  function markDone(id: string) {
    mutate('Telefonzettel erledigen', () => markPhoneNoteDoneAction({ id }));
  }

  function undoDone(id: string) {
    mutate('Telefonzettel wieder öffnen', () => undoPhoneNoteDoneAction({ id }));
  }

  function forwardTo(id: string, toStaffId: string) {
    mutate(
      'Telefonzettel übertragen',
      () => forwardPhoneNoteAction({ id, toStaffId }),
      () => setActivePanel(null),
    );
  }

  function toReminder(id: string, dueDate: string, assigneeStaffId: string) {
    startMut(async () => {
      const res = await callAction(() =>
        phoneNoteToReminderAction({
          id,
          dueDate,
          assigneeStaffId: assigneeStaffId || null,
        }),
      );
      if (!res.ok) {
        await noticeDialog(res.error ?? 'Konnte Wiedervorlage nicht anlegen.', {
          title: 'Wiedervorlage anlegen',
        });
        return;
      }
      setActivePanel(null);
      router.refresh();
    });
  }

  const open_items = notes.filter((n) => !n.doneAt);
  const done_items = notes.filter((n) => n.doneAt);

  return (
    <div>
      {open_items.length === 0 && done_items.length === 0 ? (
        <p
          className={
            compactEmpty
              ? 'px-6 py-3 text-sm text-disabled'
              : 'px-6 py-8 text-sm text-disabled text-center'
          }
        >
          Keine Telefonzettel.
        </p>
      ) : (
        <ul className="divide-y divide-border-subtle">
          {open_items.map((p) => (
            <PhoneNoteRow
              key={p.id}
              note={p}
              currentStaffId={currentStaffId}
              todayYmd={todayYmd}
              isMutating={isMutating}
              unread={readStatus.isUnread(p)}
              activePanel={activePanel?.id === p.id ? activePanel.kind : null}
              onMarkRead={() => readStatus.markRead(p.id)}
              onMarkDone={() => markDone(p.id)}
              onForwardOpen={() => setActivePanel({ id: p.id, kind: 'forward' })}
              onReminderOpen={() => setActivePanel({ id: p.id, kind: 'reminder' })}
              onClosePanel={() => setActivePanel(null)}
              onForward={(toStaffId) => forwardTo(p.id, toStaffId)}
              onToReminder={(dueDate, assigneeStaffId) =>
                toReminder(p.id, dueDate, assigneeStaffId)
              }
              staffOptions={staffOptions}
            />
          ))}
        </ul>
      )}

      {done_items.length > 0 && (
        <details className="border-t border-default">
          <summary className="px-6 py-2 text-xs text-muted cursor-pointer">
            {done_items.length} erledigt
          </summary>
          <ul className="divide-y divide-border-subtle">
            {done_items.map((p) => (
              <li key={p.id} className="px-6 py-2 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-secondary line-through truncate">{p.subject}</p>
                  <p className="text-[11px] text-disabled">
                    {p.callerName} · erledigt {p.doneAt ? fmtDateTimeShort(new Date(p.doneAt)) : ''}
                  </p>
                  <PhoneNoteReminderLinks reminders={p.reminders} todayYmd={todayYmd} />
                </div>
                <button
                  type="button"
                  onClick={() => undoDone(p.id)}
                  disabled={isMutating}
                  className="text-disabled hover:text-secondary p-1 shrink-0"
                  title="Auf offen zurücksetzen"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function PhoneNoteRow({
  note,
  currentStaffId,
  todayYmd,
  isMutating,
  unread,
  activePanel,
  onMarkRead,
  onMarkDone,
  onForwardOpen,
  onReminderOpen,
  onClosePanel,
  onForward,
  onToReminder,
  staffOptions,
}: {
  note: PhoneNoteItem;
  currentStaffId: string;
  todayYmd: string;
  isMutating: boolean;
  unread: boolean;
  activePanel: 'forward' | 'reminder' | null;
  onMarkRead: () => void;
  onMarkDone: () => void;
  onForwardOpen: () => void;
  onReminderOpen: () => void;
  onClosePanel: () => void;
  onForward: (toStaffId: string) => void;
  onToReminder: (dueDate: string, assigneeStaffId: string) => void;
  staffOptions: StaffOption[];
}) {
  const recipient = noteRecipient(note, staffOptions);

  return (
    <li className="px-6 py-3">
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={onMarkDone}
          disabled={isMutating}
          className="mt-0.5 w-5 h-5 rounded border-2 border-strong hover:border-emerald-600 hover:bg-emerald-50 flex items-center justify-center text-transparent hover:text-emerald-600 dark:hover:border-emerald-500 dark:hover:bg-emerald-900/20 shrink-0"
          title="Als erledigt markieren"
        >
          <Check className="h-3 w-3" />
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-medium text-primary">{note.subject}</p>
            {unread && <span className="badge-yellow text-[10px]">ungelesen</span>}
          </div>
          <p className="text-xs text-muted flex flex-wrap items-center gap-x-2">
            <span>
              {note.callerName}
              {note.callerPhone && ` · ${note.callerPhone}`}
            </span>
            {note.client && (
              <Link
                href={`/staff/clients/${note.client.id}`}
                className="inline-flex items-center gap-1 hover:text-brand-700"
              >
                <Building2 className="h-3 w-3" />
                {note.client.name}
              </Link>
            )}
            {recipient && (
              <span>
                {`· an ${recipient.name}${recipient.selectable ? '' : ' (nicht mehr wählbar)'}`}
              </span>
            )}
          </p>
          <p className="text-xs text-secondary mt-1 whitespace-pre-wrap line-clamp-3">
            {note.body}
          </p>
          <p className="text-[10px] text-disabled mt-0.5">
            {fmtDateTimeShort(new Date(note.createdAt))}
          </p>

          <PhoneNoteReminderLinks reminders={note.reminders} todayYmd={todayYmd} />

          <div className="flex items-center gap-2 mt-2">
            {unread && (
              <>
                <button
                  type="button"
                  onClick={onMarkRead}
                  disabled={isMutating}
                  aria-label={`${MARK_READ_LABEL}: ${note.subject}`}
                  className="text-[11px] text-muted hover:text-brand-700 inline-flex items-center gap-1"
                >
                  <Eye className="h-3 w-3" />
                  {MARK_READ_LABEL}
                </button>
                <span className="text-disabled">·</span>
              </>
            )}
            <button
              type="button"
              onClick={onForwardOpen}
              disabled={isMutating}
              className="text-[11px] text-muted hover:text-brand-700 inline-flex items-center gap-1"
            >
              <UserPlus className="h-3 w-3" />
              Übertragen
            </button>
            {note.clientId && (
              <>
                <span className="text-disabled">·</span>
                <button
                  type="button"
                  onClick={onReminderOpen}
                  disabled={isMutating}
                  className="text-[11px] text-muted hover:text-brand-700 inline-flex items-center gap-1"
                >
                  <CalendarClock className="h-3 w-3" />
                  Wiedervorlage
                </button>
              </>
            )}
          </div>

          {activePanel === 'forward' && (
            <div className="mt-2 p-2 rounded bg-surface-raised border border-default flex items-center gap-2">
              <select
                className="input text-xs flex-1"
                // Löst beim Wählen aus; nach einer Ablehnung ist dieselbe Person erneut wählbar.
                value=""
                onChange={(e) => {
                  if (e.target.value) onForward(e.target.value);
                }}
                disabled={isMutating}
              >
                <option value="">— Mitarbeiter wählen —</option>
                {staffOptions
                  .filter((s) => s.id !== note.forwardToStaff)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                onClick={onClosePanel}
                className="text-disabled hover:text-secondary p-1"
                title="Abbrechen"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {activePanel === 'reminder' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                onToReminder(String(fd.get('dueDate') ?? ''), String(fd.get('assignee') ?? ''));
              }}
              className="mt-2 p-2 rounded bg-surface-raised border border-default grid grid-cols-3 gap-2"
            >
              <ReminderDueDateInput />
              <ReminderAssigneeSelect
                recipient={recipient}
                staffOptions={staffOptions}
                currentStaffId={currentStaffId}
              />
              <div className="flex items-center gap-1">
                <button
                  type="submit"
                  disabled={isMutating}
                  className="btn-primary text-[11px] py-1 flex-1"
                >
                  Anlegen
                </button>
                <button
                  type="button"
                  onClick={onClosePanel}
                  className="text-disabled hover:text-secondary p-1"
                  title="Abbrechen"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {recipient && !recipient.selectable && (
                <p className="col-span-3 text-xs text-amber-700 dark:text-amber-400">
                  {`Bisher zuständig, nicht mehr wählbar: ${recipient.name}`}
                </p>
              )}
            </form>
          )}
        </div>
      </div>
    </li>
  );
}

interface NoteRecipient {
  id: string;
  name: string;
  selectable: boolean;
}

function noteRecipient(note: PhoneNoteItem, staffOptions: StaffOption[]): NoteRecipient | null {
  if (!note.forwardToStaff) return null;
  return {
    id: note.forwardToStaff,
    name: note.forwardToStaffName ?? 'unbekannte Person',
    selectable: staffOptions.some((staff) => staff.id === note.forwardToStaff),
  };
}

/**
 * Zuständige Person der neuen Wiedervorlage. Ist die bisherige nicht mehr
 * wählbar, bleibt die Auswahl offen: Der Browser belegte sonst ungefragt die
 * erste Person der Liste.
 */
function ReminderAssigneeSelect({
  recipient,
  staffOptions,
  currentStaffId,
}: {
  recipient: NoteRecipient | null;
  staffOptions: StaffOption[];
  currentStaffId: string;
}) {
  const unavailable = recipient !== null && !recipient.selectable;
  return (
    <select
      name="assignee"
      aria-label="Zuständig"
      required
      defaultValue={unavailable ? '' : (recipient?.id ?? currentStaffId)}
      className="input text-xs"
    >
      {unavailable && <option value="">— Person wählen —</option>}
      {staffOptions.map((s) => (
        <option key={s.id} value={s.id}>
          {s.fullName}
        </option>
      ))}
    </select>
  );
}

function ReminderDueDateInput() {
  const now = new Date();
  return (
    <input
      type="date"
      name="dueDate"
      aria-label="Fällig"
      defaultValue={berlinYmdAfterDays(now, 1)}
      min={berlinYmd(now)}
      className="input text-xs"
      required
    />
  );
}

const REMINDER_STATUS: Record<PhoneNoteReminderStatus, { label: string; className: string }> = {
  DONE: { label: 'Erledigt', className: 'text-muted' },
  OVERDUE: { label: 'Überfällig', className: 'text-red-700 dark:text-red-400' },
  DUE_TODAY: { label: 'Heute fällig', className: 'text-yellow-700 dark:text-yellow-400' },
  OPEN: { label: 'Offen', className: 'text-brand-700 dark:text-brand-400' },
};

function PhoneNoteReminderLinks({
  reminders,
  todayYmd,
}: {
  reminders: PhoneNoteItem['reminders'];
  todayYmd: string;
}) {
  if (reminders.length === 0) return null;

  return (
    <div className="mt-2 rounded border border-default bg-surface-raised px-2.5 py-2">
      <p className="text-[10px] font-medium uppercase tracking-wide text-muted">
        Wiedervorlagen ({reminders.length})
      </p>
      <ul className="mt-1 space-y-1">
        {reminders.map((reminder) => {
          const status = REMINDER_STATUS[phoneNoteReminderStatus(reminder, todayYmd)];
          return (
            <li key={reminder.id}>
              <Link
                href={`/staff/reminders/${reminder.id}`}
                className="group flex items-center gap-1.5 text-[11px] hover:text-brand-700"
              >
                <CalendarClock className="h-3 w-3 shrink-0 text-disabled group-hover:text-brand-700" />
                <span className="min-w-0 flex-1 truncate text-secondary group-hover:text-brand-700">
                  {reminder.subject}
                </span>
                <span className={`shrink-0 ${status.className}`}>
                  {status.label} · fällig {fmtDateShort(new Date(reminder.dueDate))}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
