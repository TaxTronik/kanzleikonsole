'use client';

import { useState, useTransition } from 'react';
import {
  cloneReminderAction,
  setReminderAssigneesAction,
} from '../../clients/[id]/reminders/actions';
import { berlinYmdAfterDays } from '@/lib/fmt';
import { StaffPicker } from '../staff-picker';

export function inZweiWochen(): string {
  return berlinYmdAfterDays(new Date(), 14);
}

type FormProps = {
  reminderId: string;
  staffOptions: Array<{ id: string; fullName: string }>;
  assignees: ReadonlyArray<{ staffId: string; fullName: string }>;
  onSaved: (id?: string) => void;
  onError: (error: string) => void;
};

/**
 * Bisherige Zuständige, getrennt nach Wählbarkeit. Deaktivierte Personen stehen
 * nicht in der Auswahl; vorbelegt wären sie weder sichtbar noch abwählbar, und
 * der Server wiese das Formular ab.
 */
function splitAssignees({ assignees, staffOptions }: FormProps) {
  const selectable = new Set(staffOptions.map((staff) => staff.id));
  return {
    selectedIds: assignees.map((a) => a.staffId).filter((id) => selectable.has(id)),
    unavailable: assignees.filter((a) => !selectable.has(a.staffId)).map((a) => a.fullName),
  };
}

function UnavailableAssignees({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  return (
    <p className="text-xs text-amber-700 dark:text-amber-400">
      Bisher zuständig, nicht mehr wählbar: {names.join(', ')}
    </p>
  );
}

/** REMINDER-TICKET-001: Eigenständige Aufgabe mit Verweis, keine künstliche Nachfragekette. */
export function LinkedTicketForm(props: FormProps) {
  const [due, setDue] = useState(inZweiWochen);
  const [subject, setSubject] = useState('');
  const { selectedIds, unavailable } = splitAssignees(props);
  const [staffIds, setStaffIds] = useState(selectedIds);
  const [text, setText] = useState('');
  const [busy, start] = useTransition();
  return (
    <form
      className="rounded-md border border-default bg-surface-raised p-3 space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          try {
            const result = await cloneReminderAction({
              id: props.reminderId,
              alsNachfrage: false,
              alsVerknuepftesTicket: true,
              dueDate: due,
              subject: subject.trim(),
              notes: text.trim() || null,
              assigneeStaffIds: staffIds,
            });
            if (result.ok) props.onSaved(result.id);
            else props.onError(result.error ?? 'Ticket konnte nicht angelegt werden.');
          } catch {
            props.onError('Ticket konnte nicht angelegt werden. Bitte erneut versuchen.');
          }
        });
      }}
    >
      <p className="text-sm font-medium text-primary">Neues verknüpftes Ticket</p>
      <fieldset disabled={busy} className="space-y-2">
        <label className="block text-xs text-muted">
          Titel
          <input
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            required
            maxLength={200}
            className="input text-sm w-full mt-0.5"
          />
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="text-xs text-muted">
            Fällig
            <input
              type="date"
              value={due}
              onChange={(event) => setDue(event.target.value)}
              required
              className="input text-sm w-full mt-0.5"
            />
          </label>
          <StaffPicker
            label="Zuständig"
            options={props.staffOptions}
            value={staffIds}
            onChange={setStaffIds}
          />
        </div>
        <UnavailableAssignees names={unavailable} />
        <label className="block text-xs text-muted">
          Beschreibung
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={3}
            maxLength={2000}
            className="input text-sm w-full mt-0.5"
          />
        </label>
      </fieldset>
      <p className="text-xs text-muted">
        Die neue Aufgabe verweist auf dieses Ticket. Für eine kurze Rückfrage genügt ein Kommentar.
      </p>
      <button
        type="submit"
        disabled={busy || !subject.trim() || !due}
        className="btn-primary text-xs"
      >
        {busy ? 'Lege an …' : 'Verknüpftes Ticket anlegen'}
      </button>
    </form>
  );
}

export function AssigneeForm(props: FormProps) {
  const { selectedIds, unavailable } = splitAssignees(props);
  const [loadedStaffIds] = useState(() => props.assignees.map((a) => a.staffId));
  const [staffIds, setStaffIds] = useState(selectedIds);
  const [busy, start] = useTransition();
  return (
    <form
      className="rounded-md border border-default bg-surface-raised p-3 space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          try {
            const result = await setReminderAssigneesAction({
              id: props.reminderId,
              staffIds,
              loadedStaffIds,
            });
            if (result.ok) props.onSaved();
            else props.onError(result.error ?? 'Zuweisung fehlgeschlagen.');
          } catch {
            props.onError('Zuweisung fehlgeschlagen. Bitte erneut versuchen.');
          }
        });
      }}
    >
      <fieldset disabled={busy}>
        <StaffPicker
          label="Zuständige"
          options={props.staffOptions}
          value={staffIds}
          onChange={setStaffIds}
        />
      </fieldset>
      <UnavailableAssignees names={unavailable} />
      <button
        type="submit"
        disabled={busy || staffIds.length === 0}
        className="btn-primary text-xs"
      >
        Übernehmen
      </button>
    </form>
  );
}
