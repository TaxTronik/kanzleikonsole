'use server';

import { z } from 'zod';
import { VACATION_DECISION_NOTE_LIMIT } from '@/lib/text-limits';
import {
  beantrageUrlaubTx,
  beendeAbwesenheitTx,
  EIGENE_ABWESENHEIT,
  entscheideUrlaubTx,
  loescheAbwesenheitTx,
  meldeAbwesenheitTx,
  URLAUBSANTRAG,
  zieheUrlaubZurueckTx,
} from '@/server/absences/bearbeiten';
import { datensatzAktion, neuanlageAktion, OHNE_MANDANT } from '@/server/actions/datensatz-aktion';
import { formDefault, formOptional, parseFormData } from '@/server/actions/form-data';
import type { ActionResult as BaseActionResult } from '@/server/actions/types';

export type ActionResult = BaseActionResult;

/** ISO-Daten ordnen sich als Text wie im Kalender; derselbe Tag ist erlaubt. */
const endeAbBeginn = ({
  startDate,
  endDate,
}: {
  startDate: string;
  endDate?: string | undefined;
}) => !endDate || endDate >= startDate;
const AM_ENDDATUM = {
  path: ['endDate'],
  error: 'Das Enddatum darf nicht vor dem Beginn liegen.',
};

const VacationRequestSchema = z
  .object({
    startDate: z.string().date(),
    endDate: z.string().date(),
    reason: z.string().max(1000).optional().or(z.literal('')),
  })
  .refine(endeAbBeginn, AM_ENDDATUM);

export async function createVacationRequestAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return neuanlageAktion(URLAUBSANTRAG, {
    parse: () => parseFormData(VacationRequestSchema, formData),
    mandant: () => OHNE_MANDANT,
    anlegen: beantrageUrlaubTx,
  });
}

const DecideSchema = z
  .object({
    requestId: z.string().uuid(),
    approve: formOptional(z.enum(['1', 'true']).optional()),
    // Begründung einer Ablehnung, freiwillig.
    note: formDefault('', z.string().trim().max(VACATION_DECISION_NOTE_LIMIT)),
  })
  .transform(({ requestId, approve, note }) => ({ id: requestId, approve: !!approve, note }));

/**
 * iter87: Entscheiden braucht ABSENCE_DECIDE (ADMIN/PARTNER implizit), delegierbar
 * an einzelne Mitarbeiter, z. B. Personalverantwortliche.
 */
export async function decideVacationAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return datensatzAktion(URLAUBSANTRAG, {
    guard: { requirePermission: 'ABSENCE_DECIDE' },
    parse: () => parseFormData(DecideSchema, formData, { absentAsNull: true }),
    aendern: entscheideUrlaubTx,
  });
}

const CancelSchema = z
  .object({ requestId: z.string().uuid() })
  .transform(({ requestId }) => ({ id: requestId }));

export async function cancelVacationAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return datensatzAktion(URLAUBSANTRAG, {
    parse: () => parseFormData(CancelSchema, formData),
    aendern: zieheUrlaubZurueckTx,
  });
}

const AbsenceSchema = z
  .object({
    kind: z.enum(['SICKNESS', 'OTHER']).default('SICKNESS'),
    startDate: z.string().date(),
    endDate: z.string().date().optional().or(z.literal('')),
    notes: z.string().max(1000).optional().or(z.literal('')),
  })
  .refine(endeAbBeginn, AM_ENDDATUM);

export async function reportAbsenceAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return neuanlageAktion(EIGENE_ABWESENHEIT, {
    parse: () => parseFormData(AbsenceSchema, formData),
    mandant: () => OHNE_MANDANT,
    anlegen: meldeAbwesenheitTx,
  });
}

const IdSchema = z.object({ id: z.string().uuid() });

export async function endAbsenceAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return datensatzAktion(EIGENE_ABWESENHEIT, {
    parse: () => parseFormData(IdSchema, formData),
    aendern: beendeAbwesenheitTx,
  });
}

export async function deleteAbsenceAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return datensatzAktion(EIGENE_ABWESENHEIT, {
    parse: () => parseFormData(IdSchema, formData),
    aendern: loescheAbwesenheitTx,
  });
}
