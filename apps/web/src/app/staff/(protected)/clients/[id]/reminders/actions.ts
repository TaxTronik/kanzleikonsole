'use server';

import { z } from 'zod';
import { REMINDER_PRIORITIES, type ReminderPriority } from '@/lib/reminder-priority';
import { datensatzAktion, neuanlageAktion, OHNE_MANDANT } from '@/server/actions/datensatz-aktion';
import {
  ersteMeldung,
  formDefault,
  parseActionInput,
  parseFormData,
} from '@/server/actions/form-data';
import { withStaffModule, type ActionResult } from '@/server/actions/staff-action';
import {
  archiviereTx,
  erledigeTx,
  holeAusArchivTx,
  kloneWiedervorlageTx,
  kommentiereTx,
  legeWiedervorlageAnTx,
  oeffneWiederTx,
  priorisiereTx,
  setzeHinweismodusTx,
  weiseZuTx,
  WIEDERVORLAGE,
} from '@/server/reminders/bearbeiten';
import { RECHERCHEAUFTRAG, reicheErgebnisEinTx } from '@/server/reminders/rechercheergebnis';

const withRemindersStaff = withStaffModule('reminders');

const IdSchema = z.object({ id: z.string().uuid() });

const CreateSchema = z.object({
  // null/leer = interne Aufgabe ohne Mandantenbezug.
  clientId: z.preprocess((value) => {
    const roh = String(value ?? '').trim();
    return roh === '' || roh === 'intern' ? null : roh;
  }, z.string().uuid().nullable()),
  dueDate: z.iso.date('Bitte ein gültiges Datum angeben.'),
  subject: z.string().min(1).max(200),
  notes: formDefault('', z.string().max(2000).optional().or(z.literal(''))),
  // Mehrfachauswahl (repeatable): sonst käme nur die erste Person an.
  assigneeStaffIds: z.preprocess(
    (value) => (Array.isArray(value) ? value.map(String).filter(Boolean) : value),
    z.array(z.string().uuid()).max(20),
  ),
  priority: z.preprocess(
    (value) => String(value ?? 'NORMAL'),
    z.enum(REMINDER_PRIORITIES).default('NORMAL'),
  ),
  /** Gesetzt, wenn dies eine Nachfrage zu einer bestehenden Aufgabe ist. */
  predecessorId: z.preprocess(
    (value) => String(value ?? '') || null,
    z.string().uuid().nullable().optional(),
  ),
});

export async function createReminderAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return neuanlageAktion(WIEDERVORLAGE, {
    parse: () =>
      parseFormData(CreateSchema, formData, {
        repeatable: ['assigneeStaffIds'],
        absentAsNull: true,
        errorMessage: ersteMeldung,
      }),
    mandant: ({ clientId }) => clientId ?? OHNE_MANDANT,
    anlegen: legeWiedervorlageAnTx,
  });
}

const CloneSchema = IdSchema.extend({
  alsNachfrage: z.boolean(),
  alsVerknuepftesTicket: z.boolean().optional(),
  dueDate: z.iso.date('Bitte ein gültiges Datum angeben.'),
  subject: z.string().max(200).optional(),
  notes: z.string().max(2000).nullable().optional(),
  assigneeStaffIds: z.array(z.string().uuid()).max(20).optional(),
});

/**
 * Klont eine Wiedervorlage — wahlweise als verkettete Nachfrage.
 *
 * Deckt zwei Wuensche mit einem Mechanismus ab: eine erledigte Aufgabe erneut
 * aufsetzen (Klon ohne Verweis) und die Rueckfrage zu einem gelieferten
 * Ergebnis (Folgestufe mit Verweis auf die vorige).
 */
export async function cloneReminderAction(input: {
  id: string;
  alsNachfrage: boolean;
  alsVerknuepftesTicket?: boolean;
  dueDate: string;
  subject?: string;
  notes?: string | null;
  assigneeStaffIds?: string[];
}): Promise<ActionResult & { id?: string }> {
  return datensatzAktion(WIEDERVORLAGE, {
    parse: () => parseActionInput(CloneSchema, input, ersteMeldung),
    aendern: kloneWiedervorlageTx,
  });
}

/** Wortmeldung an einer Wiedervorlage (kurze Rueckfrage ohne neue Frist). */
export async function addReminderNoteAction(input: {
  id: string;
  body: string;
}): Promise<ActionResult> {
  return datensatzAktion(WIEDERVORLAGE, {
    parse: () =>
      parseActionInput(IdSchema.extend({ body: z.string().min(1).max(5000) }), input, ersteMeldung),
    aendern: kommentiereTx,
  });
}

const AssigneesSchema = IdSchema.extend({
  staffIds: z.array(z.string().uuid()).min(1).max(20),
  loadedStaffIds: z.array(z.string().uuid()).optional(),
});

/** Zustaendige neu setzen (mehrere moeglich). Nur anlegende Person/Admin. */
export async function setReminderAssigneesAction(input: {
  id: string;
  staffIds: string[];
  /** Zuständige, aus denen die Auswahl stammt. */
  loadedStaffIds?: string[];
}): Promise<ActionResult> {
  return datensatzAktion(WIEDERVORLAGE, {
    parse: () => parseActionInput(AssigneesSchema, input, ersteMeldung),
    aendern: weiseZuTx,
  });
}

export async function markReminderDoneAction(input: { id: string }): Promise<ActionResult> {
  return datensatzAktion(WIEDERVORLAGE, {
    parse: () => parseActionInput(IdSchema, input),
    aendern: erledigeTx,
  });
}

export async function reopenReminderAction(input: { id: string }): Promise<ActionResult> {
  return datensatzAktion(WIEDERVORLAGE, {
    parse: () => parseActionInput(IdSchema, input),
    aendern: oeffneWiederTx,
  });
}

export async function setReminderPriorityAction(input: {
  id: string;
  priority: ReminderPriority;
}): Promise<ActionResult> {
  return datensatzAktion(WIEDERVORLAGE, {
    parse: () =>
      parseActionInput(IdSchema.extend({ priority: z.enum(REMINDER_PRIORITIES) }), input),
    aendern: priorisiereTx,
  });
}

const SubmitResearchResultSchema = z
  .object({
    reminderId: z.string().uuid(),
    clientId: z.string().uuid(),
    body: z.string().min(1, 'Bitte ein Ergebnis eingeben.').max(100_000),
  })
  .transform(({ reminderId, ...rest }) => ({ id: reminderId, ...rest }));

export async function submitResearchResultAction(input: {
  reminderId: string;
  clientId: string;
  body: string;
}): Promise<ActionResult> {
  return datensatzAktion(RECHERCHEAUFTRAG, {
    parse: () => parseActionInput(SubmitResearchResultSchema, input, ersteMeldung),
    aendern: reicheErgebnisEinTx,
  });
}

export async function archiveReminderAction(input: { id: string }): Promise<ActionResult> {
  return datensatzAktion(WIEDERVORLAGE, {
    parse: () => parseActionInput(IdSchema, input),
    aendern: archiviereTx,
  });
}

export async function restoreReminderAction(input: { id: string }): Promise<ActionResult> {
  return datensatzAktion(WIEDERVORLAGE, {
    parse: () => parseActionInput(IdSchema, input),
    aendern: holeAusArchivTx,
  });
}

/** Persönlicher Benachrichtigungs-Modus für Wiedervorlagen-Aktivität. */
export async function setReminderNotifyModeAction(input: {
  mode: 'ALL' | 'MENTIONS_ONLY';
}): Promise<ActionResult> {
  const parsed = parseActionInput(z.object({ mode: z.enum(['ALL', 'MENTIONS_ONLY']) }), input);
  if (!parsed.ok) return parsed;
  return withRemindersStaff((tx, g) => setzeHinweismodusTx(tx, g, parsed.data.mode), {
    revalidate: '/staff/reminders',
  });
}
