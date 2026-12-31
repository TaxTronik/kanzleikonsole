'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { datensatzAktion, neuanlageAktion, OHNE_MANDANT } from '@/server/actions/datensatz-aktion';
import { formDefault, parseActionInput, parseFormData } from '@/server/actions/form-data';
import type { ActionResult as BaseActionResult } from '@/server/actions/types';
import { ForbiddenError } from '@/server/auth/rbac';
import {
  erledigeNotizTx,
  leiteWeiterTx,
  markiereGelesenTx,
  nimmNotizAufTx,
  oeffneNotizWiederTx,
  TELEFONNOTIZ,
  uebernimmAlsWiedervorlageTx,
} from '@/server/phone-notes/bearbeiten';

export type ActionResult = BaseActionResult;

const CreateSchema = z.object({
  callerName: z.string().min(1).max(200),
  callerPhone: formDefault('', z.string().max(50).optional().or(z.literal(''))),
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(5000),
  clientId: formDefault('', z.string().uuid().optional().or(z.literal(''))),
  forwardToStaff: formDefault('', z.string().uuid().optional().or(z.literal(''))),
});

export async function createPhoneNoteAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return neuanlageAktion(TELEFONNOTIZ, {
    parse: () => parseFormData(CreateSchema, formData, { absentAsNull: true }),
    mandant: ({ clientId }) => clientId || OHNE_MANDANT,
    anlegen: nimmNotizAufTx,
  });
}

const ReadSchema = z
  .object({ noteId: z.string().uuid() })
  .transform(({ noteId }) => ({ id: noteId }));

export async function markNoteReadAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return datensatzAktion(TELEFONNOTIZ, {
    parse: () => parseFormData(ReadSchema, formData),
    aendern: markiereGelesenTx,
    // Fremde/vertrauliche IDs werden wie nicht vorhandene IDs gemeldet, damit
    // die Rückmeldung nichts über fremde Mandanten verrät (Review-Befund F-01).
    onError: (error) =>
      error instanceof ForbiddenError ? { ok: false, error: TELEFONNOTIZ.unbekannt } : undefined,
  });
}

const IdSchema = z.object({ id: z.string().uuid() });

export async function markPhoneNoteDoneAction(input: { id: string }): Promise<ActionResult> {
  return datensatzAktion(TELEFONNOTIZ, {
    parse: () => parseActionInput(IdSchema, input),
    aendern: erledigeNotizTx,
  });
}

export async function undoPhoneNoteDoneAction(input: { id: string }): Promise<ActionResult> {
  return datensatzAktion(TELEFONNOTIZ, {
    parse: () => parseActionInput(IdSchema, input),
    aendern: oeffneNotizWiederTx,
  });
}

export async function forwardPhoneNoteAction(input: {
  id: string;
  toStaffId: string;
}): Promise<ActionResult> {
  return datensatzAktion(TELEFONNOTIZ, {
    parse: () => parseActionInput(IdSchema.extend({ toStaffId: z.string().uuid() }), input),
    aendern: leiteWeiterTx,
  });
}

const ToReminderSchema = IdSchema.extend({
  dueDate: z.iso.date(),
  assigneeStaffId: z.string().uuid().nullable().optional(),
});

export async function phoneNoteToReminderAction(input: {
  id: string;
  dueDate: string;
  assigneeStaffId?: string | null;
}): Promise<ActionResult> {
  const r = await datensatzAktion(TELEFONNOTIZ, {
    parse: () => parseActionInput(ToReminderSchema, input),
    aendern: uebernimmAlsWiedervorlageTx,
  });
  if (r.ok) revalidatePath('/staff/reminders');
  return r;
}
