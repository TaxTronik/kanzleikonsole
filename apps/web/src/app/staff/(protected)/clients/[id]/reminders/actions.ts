'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import type { TxClient } from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import {
  RiskAnalysisArchivedError,
  requireWritableRiskAnalysisTx,
} from '@taxtronik/db/risk-analysis';
import { notify } from '@/server/notifications/service';
import { assertClientInTenant } from '@/server/db/assert-tenant';
import { assertClientAccessTx, filterStaffAccessClientTx } from '@/server/auth/rbac';
import {
  assertReminderAccessTx,
  assertReminderNotArchived,
  lockReminderTx,
  darfSteuern,
  REMINDER_ACCESS_SELECT,
} from '@/server/reminders/access';
import {
  createReminderTx,
  cloneReminderTx,
  addReminderNoteTx,
  setReminderAssigneesTx,
} from '@/server/reminders/service';
import { RESEARCH_MARKING_SELECT, submittableResearchTx } from '@/server/reminders/research';
import { REMINDER_PRIORITIES, type ReminderPriority } from '@/lib/reminder-priority';
import { withStaffModule, ActionError, type ActionResult } from '@/server/actions/staff-action';
import { log } from '@/server/logger';
import {
  scheduleReminderDoneNotification,
  cancelReminderDoneNotification,
} from '@/server/jobs/reminder-done-queue';
import { audit } from '@/server/actions/audit';
import { assertLoadedIds } from '@/server/actions/record-states';
import { formDefault, germanFieldError, parseFormData } from '@/server/actions/form-data';

const withRemindersStaff = withStaffModule('reminders');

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
  const parsed = parseFormData(CreateSchema, formData, {
    repeatable: ['assigneeStaffIds'],
    absentAsNull: true,
    errorMessage: (issues) => issues[0]?.message ?? 'Validierungsfehler.',
  });
  if (!parsed.ok) return parsed;

  const clientId = parsed.data.clientId;
  return withRemindersStaff(
    async (tx, { tenantId, staffId, session, ctx }) => {
      // Mit Mandant: die Mandanten-Policy entscheidet. Ohne Mandant ist es eine
      // interne Aufgabe — die darf jede:r fuer sich und Kolleg:innen anlegen.
      if (clientId) {
        await assertClientAccessTx(tx, session, clientId);
        await assertClientInTenant(tx, clientId);
      }

      const r = await createReminderTx(
        tx,
        {
          tenantId,
          createdByStaff: staffId,
          clientId,
          dueDate: new Date(parsed.data.dueDate),
          subject: parsed.data.subject.trim(),
          notes: parsed.data.notes?.trim() || null,
          priority: parsed.data.priority,
          assigneeStaffIds: parsed.data.assigneeStaffIds,
          predecessorId: parsed.data.predecessorId ?? null,
        },
        session,
      );
      await audit(tx, ctx, {
        action: 'client_reminder.create',
        resourceType: 'client_reminder',
        resourceId: r.id,
        after: {
          clientId,
          dueDate: parsed.data.dueDate,
          subject: parsed.data.subject,
          assignees: parsed.data.assigneeStaffIds,
          predecessorId: parsed.data.predecessorId ?? null,
        },
      });
    },
    {
      revalidate: clientId
        ? [`/staff/clients/${clientId}`, '/staff/dashboard', '/staff/reminders']
        : ['/staff/dashboard', '/staff/reminders'],
    },
  );
}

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
  const parsed = z
    .object({
      id: z.string().uuid(),
      alsNachfrage: z.boolean(),
      alsVerknuepftesTicket: z.boolean().optional(),
      dueDate: z.iso.date('Bitte ein gültiges Datum angeben.'),
      subject: z.string().max(200).optional(),
      notes: z.string().max(2000).nullable().optional(),
      assigneeStaffIds: z.array(z.string().uuid()).max(20).optional(),
    })
    .safeParse(input, { error: germanFieldError });
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Validierungsfehler.' };

  const r = await withRemindersStaff(async (tx, { tenantId, staffId, session, ctx }) => {
    const quelle = await tx.clientReminder.findUnique({
      where: { id: parsed.data.id, tenantId },
      select: REMINDER_ACCESS_SELECT,
    });
    if (!quelle) throw new ActionError('Wiedervorlage nicht gefunden.');
    await assertReminderAccessTx(tx, session, quelle);

    const neu = await cloneReminderTx(
      tx,
      parsed.data.id,
      { tenantId, staffId },
      {
        alsNachfrage: parsed.data.alsNachfrage,
        ...(parsed.data.alsVerknuepftesTicket ? { alsVerknuepftesTicket: true } : {}),
        dueDate: new Date(parsed.data.dueDate),
        ...(parsed.data.subject !== undefined ? { subject: parsed.data.subject } : {}),
        ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
        ...(parsed.data.assigneeStaffIds !== undefined
          ? { assigneeStaffIds: parsed.data.assigneeStaffIds }
          : {}),
      },
      session,
    );
    await audit(tx, ctx, {
      action: parsed.data.alsNachfrage ? 'client_reminder.followup' : 'client_reminder.clone',
      resourceType: 'client_reminder',
      resourceId: neu.id,
      after: { quelle: parsed.data.id, clientId: quelle.clientId },
    });
    return { id: neu.id, clientId: quelle.clientId };
  });

  if (r.ok) {
    if (r.clientId) revalidatePath(`/staff/clients/${r.clientId}`);
    revalidatePath('/staff/reminders');
  }
  return r;
}

/** Wortmeldung an einer Wiedervorlage (kurze Rueckfrage ohne neue Frist). */
export async function addReminderNoteAction(input: {
  id: string;
  body: string;
}): Promise<ActionResult> {
  const parsed = z
    .object({ id: z.string().uuid(), body: z.string().min(1).max(5000) })
    .safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Validierungsfehler.' };

  const r = await withRemindersStaff(async (tx, { tenantId, staffId, session }) => {
    await lockReminderTx(tx, tenantId, parsed.data.id);
    const rem = await tx.clientReminder.findUnique({
      where: { id: parsed.data.id, tenantId },
      select: REMINDER_ACCESS_SELECT,
    });
    if (!rem) throw new ActionError('Wiedervorlage nicht gefunden.');
    await assertReminderAccessTx(tx, session, rem);
    assertReminderNotArchived(rem);
    await addReminderNoteTx(
      tx,
      {
        tenantId,
        reminderId: parsed.data.id,
        staffId,
        body: parsed.data.body,
      },
      session,
    );
    return { clientId: rem.clientId };
  });
  if (r.ok) {
    if (r.clientId) revalidatePath(`/staff/clients/${r.clientId}`);
    revalidatePath('/staff/reminders');
  }
  return r;
}

/** Zustaendige neu setzen (mehrere moeglich). Nur anlegende Person/Admin. */
export async function setReminderAssigneesAction(input: {
  id: string;
  staffIds: string[];
  /** Zuständige, aus denen die Auswahl stammt. */
  loadedStaffIds?: string[];
}): Promise<ActionResult> {
  const parsed = z
    .object({
      id: z.string().uuid(),
      staffIds: z.array(z.string().uuid()).min(1).max(20),
      loadedStaffIds: z.array(z.string().uuid()).optional(),
    })
    .safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Validierungsfehler.' };

  const r = await withRemindersStaff(async (tx, { tenantId, staffId, session, ctx }) => {
    await lockReminderTx(tx, tenantId, parsed.data.id);
    const rem = await tx.clientReminder.findUnique({
      where: { id: parsed.data.id, tenantId },
      select: REMINDER_ACCESS_SELECT,
    });
    if (!rem) throw new ActionError('Wiedervorlage nicht gefunden.');
    await assertReminderAccessTx(tx, session, rem);
    assertReminderNotArchived(rem);
    if (!darfSteuern(session, rem)) {
      throw new ActionError('Nur die delegierende Person oder Admin/Partner darf umverteilen.');
    }
    const vorher = rem.assignees.map((a) => a.staffId);
    assertLoadedIds(parsed.data.loadedStaffIds, vorher, 'Die Zuständigen');
    await setReminderAssigneesTx(tx, {
      tenantId,
      reminderId: parsed.data.id,
      staffIds: parsed.data.staffIds,
      von: staffId,
    });
    await audit(tx, ctx, {
      action: 'client_reminder.assignees',
      resourceType: 'client_reminder',
      resourceId: parsed.data.id,
      before: { assignees: vorher },
      after: { assignees: parsed.data.staffIds },
    });
    return { clientId: rem.clientId };
  });
  if (r.ok) {
    if (r.clientId) revalidatePath(`/staff/clients/${r.clientId}`);
    revalidatePath('/staff/reminders');
  }
  return r;
}

export async function markReminderDoneAction(input: { id: string }): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  const r = await withRemindersStaff(async (tx, { tenantId, staffId, session, ctx }) => {
    await lockReminderTx(tx, tenantId, parsed.data.id);
    const rem = await tx.clientReminder.findUnique({
      where: { id: parsed.data.id, tenantId },
      select: { ...REMINDER_ACCESS_SELECT, doneAt: true },
    });
    if (!rem) throw new ActionError('Wiedervorlage nicht gefunden.');
    await assertReminderAccessTx(tx, session, rem);
    assertReminderNotArchived(rem);
    if (rem.doneAt) return { clientId: rem.clientId, notify: null };
    await tx.clientReminder.update({
      where: { id: parsed.data.id, tenantId },
      data: { doneAt: new Date(), doneByStaff: staffId },
    });
    await resolveNotificationsTx(tx, {
      tenantId,
      resources: [{ resourceType: 'client_reminder', resourceId: parsed.data.id }],
      hrefs: [`/staff/reminders/${parsed.data.id}`],
    });
    await audit(tx, ctx, {
      action: 'client_reminder.done',
      resourceType: 'client_reminder',
      resourceId: parsed.data.id,
    });

    // Nur bei echter Delegation — wer seine eigene Notiz abhakt, schickt sich
    // selbst keine Rueckmeldung. S-06: Der Job traegt nur IDs; Betreff und
    // Namen liest der Worker beim Zustellen aus der Datenbank.
    if (rem.createdByStaff === staffId) return { clientId: rem.clientId, notify: null };
    return {
      clientId: rem.clientId,
      notify: { tenantId, reminderId: parsed.data.id, staffId: rem.createdByStaff },
    };
  });

  const geplant = r.ok ? r.notify : null;
  if (geplant) {
    const eingeplant = await scheduleReminderDoneNotification(geplant);
    if (!eingeplant) {
      // Fail-safe: sofort zustellen statt die Rueckmeldung zu verlieren.
      const sofort = await withRemindersStaff(async (tx) => {
        await lockReminderTx(tx, geplant.tenantId, geplant.reminderId);
        const reminder = await tx.clientReminder.findFirst({
          where: { id: geplant.reminderId, tenantId: geplant.tenantId },
          select: {
            doneAt: true,
            doneByStaff: true,
            clientId: true,
            subject: true,
            archivedAt: true,
          },
        });
        if (!reminder?.doneAt || reminder.archivedAt) return;
        if (reminder.clientId) {
          const allowed = await filterStaffAccessClientTx(
            tx,
            geplant.tenantId,
            [geplant.staffId],
            reminder.clientId,
          );
          if (!allowed.has(geplant.staffId)) return;
        }
        // Wie der Worker: Name der erledigenden Person aus der Datenbank.
        const doneBy = reminder.doneByStaff
          ? await tx.staffUser.findUnique({
              where: { id: reminder.doneByStaff },
              select: { fullName: true },
            })
          : null;
        await notify(tx, {
          tenantId: geplant.tenantId,
          staffId: geplant.staffId,
          kind: 'CLIENT_REMINDER_DONE',
          title: `Wiedervorlage erledigt: ${reminder.subject}`,
          body: `${doneBy?.fullName ?? 'Ein Mitarbeiter'} hat die von dir delegierte Wiedervorlage abgeschlossen.`,
          href: reminder.clientId ? `/staff/clients/${reminder.clientId}` : '/staff/reminders',
          resourceType: 'client_reminder',
          resourceId: geplant.reminderId,
        });
      });
      if (!sofort.ok) {
        // Das Erledigen ist bereits gespeichert und bleibt gültig; verloren geht
        // nur die Rückmeldung — sie darf nicht still verschwinden (Review-Befund F-01).
        log.warn(
          { component: 'reminders', reminderId: geplant.reminderId, error: sofort.error },
          'Erledigt-Benachrichtigung konnte auch sofort nicht zugestellt werden',
        );
      }
    }
  }
  if (r.ok) {
    if (r.clientId) revalidatePath(`/staff/clients/${r.clientId}`);
    revalidatePath('/staff/dashboard');
    revalidatePath('/staff/reminders');
  }
  return r;
}

/**
 * Holt eine erledigte Wiedervorlage zurueck.
 *
 * Bisher war die Checkbox eine Einbahnstrasse: ein Klick, und die Aufgabe war
 * aus der offenen Liste verschwunden — ohne Weg zurueck. Das Zurueckholen
 * entfernt zugleich die eingeplante Rueckmeldung: passiert es im
 * Ruecknahme-Fenster, erfaehrt die delegierende Person gar nichts davon.
 */
export async function reopenReminderAction(input: { id: string }): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  const r = await withRemindersStaff(async (tx, { tenantId, session, ctx }) => {
    await lockReminderTx(tx, tenantId, parsed.data.id);
    const rem = await tx.clientReminder.findUnique({
      where: { id: parsed.data.id, tenantId },
      select: { ...REMINDER_ACCESS_SELECT, doneAt: true },
    });
    if (!rem) throw new ActionError('Wiedervorlage nicht gefunden.');
    await assertReminderAccessTx(tx, session, rem);
    assertReminderNotArchived(rem);
    if (!rem.doneAt) return { clientId: rem.clientId };
    await tx.clientReminder.update({
      where: { id: parsed.data.id, tenantId },
      data: { doneAt: null, doneByStaff: null },
    });
    await resolveNotificationsTx(tx, {
      tenantId,
      resources: [{ resourceType: 'client_reminder', resourceId: parsed.data.id }],
      hrefs: [`/staff/reminders/${parsed.data.id}`],
      kinds: ['CLIENT_REMINDER_DONE'],
    });
    await audit(tx, ctx, {
      action: 'client_reminder.reopen',
      resourceType: 'client_reminder',
      resourceId: parsed.data.id,
      before: { doneAt: rem.doneAt },
      after: { doneAt: null },
    });
    return { clientId: rem.clientId };
  });

  if (r.ok) await cancelReminderDoneNotification(parsed.data.id);
  if (r.ok) {
    if (r.clientId) revalidatePath(`/staff/clients/${r.clientId}`);
    revalidatePath('/staff/dashboard');
    revalidatePath('/staff/reminders');
  }
  return r;
}

/**
 * Priorität anheben oder senken.
 *
 * Erlaubt fuer die delegierende Person (sie kennt die Dringlichkeit) sowie
 * Admin/Partner. Die zugewiesene Person soll sich ihre Aufgaben NICHT selbst
 * herunterstufen koennen — deshalb kein Recht allein aus der Zuweisung.
 */
export async function setReminderPriorityAction(input: {
  id: string;
  priority: ReminderPriority;
}): Promise<ActionResult> {
  const parsed = z
    .object({
      id: z.string().uuid(),
      priority: z.enum(REMINDER_PRIORITIES),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  const r = await withRemindersStaff(async (tx, { tenantId, session, ctx }) => {
    await lockReminderTx(tx, tenantId, parsed.data.id);
    const rem = await tx.clientReminder.findUnique({
      where: { id: parsed.data.id, tenantId },
      select: { ...REMINDER_ACCESS_SELECT, priority: true },
    });
    if (!rem) throw new ActionError('Wiedervorlage nicht gefunden.');
    await assertReminderAccessTx(tx, session, rem);
    assertReminderNotArchived(rem);
    if (!darfSteuern(session, rem)) {
      throw new ActionError('Nur die delegierende Person oder Admin/Partner darf umpriorisieren.');
    }
    if (rem.priority === parsed.data.priority) return { clientId: rem.clientId };
    await tx.clientReminder.update({
      where: { id: parsed.data.id, tenantId },
      data: { priority: parsed.data.priority },
    });
    await audit(tx, ctx, {
      action: 'client_reminder.priority',
      resourceType: 'client_reminder',
      resourceId: parsed.data.id,
      before: { priority: rem.priority },
      after: { priority: parsed.data.priority },
    });
    return { clientId: rem.clientId };
  });
  if (r.ok) {
    if (r.clientId) revalidatePath(`/staff/clients/${r.clientId}`);
    revalidatePath('/staff/reminders');
  }
  return r;
}

// Mitarbeiter-Rücklauf: der/die Zugewiesene reicht das Recherche-Ergebnis direkt
// an der Delegations-Wiedervorlage ein → wird als RiskResearchResult der
// delegierten Markierung zugeordnet (Quelle=Mitarbeiter), landet im Recherche-Hub,
// und die Wiedervorlage gilt damit als erledigt (Aufgabe erfüllt).
const SubmitResearchResultSchema = z.object({
  reminderId: z.string().uuid(),
  clientId: z.string().uuid(),
  body: z.string().min(1, 'Bitte ein Ergebnis eingeben.').max(100_000),
});

async function loadResearchOrderTx(
  tx: TxClient,
  tenantId: string,
  { reminderId, clientId }: { reminderId: string; clientId: string },
) {
  const reminder = await tx.clientReminder.findUnique({
    where: { id: reminderId, tenantId },
    select: {
      id: true,
      archivedAt: true,
      doneAt: true,
      clientId: true,
      createdByStaff: true,
      assignees: { select: { staffId: true } },
      riskMarkings: RESEARCH_MARKING_SELECT,
    },
  });
  if (!reminder || reminder.clientId !== clientId)
    throw new ActionError('Wiedervorlage nicht gefunden.');
  assertReminderNotArchived(reminder);
  const marking = reminder.riskMarkings[0];
  if (!marking) throw new ActionError('Diese Wiedervorlage ist kein Rechercheauftrag.');
  return { reminder, marking };
}

/** Sperrt die Subsumtion; nach der Archivierung werden keine Ergebnisse mehr angenommen. */
async function lockOpenAnalysisTx(
  tx: TxClient,
  tenantId: string,
  analysisId: string,
): Promise<void> {
  try {
    await requireWritableRiskAnalysisTx(tx, tenantId, analysisId);
  } catch (error) {
    if (error instanceof RiskAnalysisArchivedError) throw new ActionError(error.message);
    throw error;
  }
}

export async function submitResearchResultAction(input: {
  reminderId: string;
  clientId: string;
  body: string;
}): Promise<ActionResult> {
  const parsed = SubmitResearchResultSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Validierungsfehler.' };

  const r = await withRemindersStaff(async (tx, { tenantId, staffId, session, ctx }) => {
    await assertClientAccessTx(tx, session, parsed.data.clientId);
    await assertClientInTenant(tx, parsed.data.clientId);
    // Die erste Abfrage bestimmt nur die Sperren (Subsumtion vor Ticket);
    // entschieden wird auf dem Stand danach.
    const { marking: auftrag } = await loadResearchOrderTx(tx, tenantId, parsed.data);
    await lockOpenAnalysisTx(tx, tenantId, auftrag.analysisId);
    await lockReminderTx(tx, tenantId, parsed.data.reminderId);
    const { reminder, marking } = await loadResearchOrderTx(tx, tenantId, parsed.data);
    if (marking.analysisId !== auftrag.analysisId) {
      throw new ActionError('Die Wiedervorlage wurde inzwischen geändert. Bitte neu laden.');
    }
    if (reminder.doneAt) throw new ActionError('Diese Wiedervorlage ist bereits erledigt.');
    const { id: markingId, analysisId } = marking;
    const berechtigt = await submittableResearchTx(tx, session, parsed.data.clientId, [reminder]);
    if (!berechtigt.has(reminder.id)) {
      throw new ActionError('Das Ergebnis kann nur die zuständige Person einreichen.');
    }

    const me = await tx.staffUser.findUnique({
      where: { id: staffId },
      select: { fullName: true },
    });
    const result = await tx.riskResearchResult.create({
      data: {
        tenantId,
        markingId,
        title: 'Ergebnis (Mitarbeiter)',
        body: parsed.data.body.trim(),
        source: `Mitarbeiter: ${me?.fullName ?? 'unbekannt'}`,
        status: 'ZUGEORDNET',
      },
      select: { id: true },
    });

    // Eingereicht = Aufgabe erfüllt → Wiedervorlage erledigen.
    await tx.clientReminder.update({
      where: { id: reminder.id },
      data: { doneAt: new Date(), doneByStaff: staffId },
    });
    await resolveNotificationsTx(tx, {
      tenantId,
      resources: [{ resourceType: 'client_reminder', resourceId: reminder.id }],
      hrefs: [`/staff/reminders/${reminder.id}`],
    });
    await resolveNotificationsTx(tx, {
      tenantId,
      resources: [{ resourceType: 'risk_marking', resourceId: markingId }],
      staffIds: [staffId],
    });

    await audit(tx, ctx, {
      action: 'risk.research.submitted',
      resourceType: 'risk_research_result',
      resourceId: result.id,
      after: { markingId, reminderId: reminder.id, source: 'Mitarbeiter' },
    });

    // Notify-on-arrival: der/die Delegierende wird informiert (nicht bei
    // Selbst-Zuweisung). Reuse REQUEST_RESPONDED (kein eigener Kind).
    if (reminder.createdByStaff && reminder.createdByStaff !== staffId) {
      const allowed = await filterStaffAccessClientTx(
        tx,
        tenantId,
        [reminder.createdByStaff],
        parsed.data.clientId,
      );
      if (allowed.has(reminder.createdByStaff)) {
        await notify(tx, {
          tenantId,
          staffId: reminder.createdByStaff,
          kind: 'REQUEST_RESPONDED',
          title: `Rechercheergebnis eingereicht: ${me?.fullName ?? 'Mitarbeiter'}`,
          href: `/staff/clients/${parsed.data.clientId}/subsumtion/${analysisId}`,
          resourceType: 'risk_research_result',
          resourceId: result.id,
        });
      }
    }
  });
  if (r.ok) {
    revalidatePath(`/staff/clients/${parsed.data.clientId}`);
    revalidatePath('/staff/dashboard');
  }
  return r;
}

export async function archiveReminderAction(input: { id: string }): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: 'Bitte prüfen Sie die markierten Angaben.',
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  }

  const r = await withRemindersStaff(async (tx, { tenantId, staffId, session, ctx }) => {
    await lockReminderTx(tx, tenantId, parsed.data.id);
    const rem = await tx.clientReminder.findUnique({
      where: { id: parsed.data.id, tenantId },
      select: { ...REMINDER_ACCESS_SELECT, subject: true, doneAt: true, doneByStaff: true },
    });
    if (!rem) throw new ActionError('Wiedervorlage nicht gefunden.');
    await assertReminderAccessTx(tx, session, rem);
    if (!darfSteuern(session, rem)) {
      throw new ActionError('Nur die anlegende Person oder Admin/Partner darf archivieren.');
    }
    if (rem.archivedAt) return { clientId: rem.clientId };
    if (!rem.doneAt || !rem.doneByStaff) {
      throw new ActionError('Bitte das Ticket zuerst mit dokumentiertem Abschluss erledigen.');
    }
    await resolveNotificationsTx(tx, {
      tenantId,
      resources: [{ resourceType: 'client_reminder', resourceId: parsed.data.id }],
      hrefs: [`/staff/reminders/${parsed.data.id}`],
    });
    const archivedAt = new Date();
    await tx.clientReminder.update({
      where: { id: parsed.data.id, tenantId },
      data: { archivedAt, archivedByStaff: staffId },
    });
    await audit(tx, ctx, {
      action: 'client_reminder.archive',
      resourceType: 'client_reminder',
      resourceId: parsed.data.id,
      before: { subject: rem?.subject ?? null },
      after: { archivedAt, archivedByStaff: staffId },
    });
    return { clientId: rem.clientId };
  });
  if (r.ok) {
    await cancelReminderDoneNotification(parsed.data.id);
    if (r.clientId) revalidatePath(`/staff/clients/${r.clientId}`);
    revalidatePath('/staff/dashboard');
    revalidatePath('/staff/reminders');
  }
  return r;
}

export async function restoreReminderAction(input: { id: string }): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: 'Bitte prüfen Sie die markierten Angaben.',
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const result = await withRemindersStaff(async (tx, { tenantId, session, ctx }) => {
    await lockReminderTx(tx, tenantId, parsed.data.id);
    const reminder = await tx.clientReminder.findUnique({
      where: { id: parsed.data.id, tenantId },
      select: REMINDER_ACCESS_SELECT,
    });
    if (!reminder) throw new ActionError('Wiedervorlage nicht gefunden.');
    await assertReminderAccessTx(tx, session, reminder);
    if (!darfSteuern(session, reminder)) {
      throw new ActionError('Nur die anlegende Person oder Admin/Partner darf zurückholen.');
    }
    if (!reminder.archivedAt) return { clientId: reminder.clientId };
    await tx.clientReminder.update({
      where: { id: parsed.data.id, tenantId },
      data: { archivedAt: null, archivedByStaff: null },
    });
    await audit(tx, ctx, {
      action: 'client_reminder.restore',
      resourceType: 'client_reminder',
      resourceId: parsed.data.id,
      before: { archivedAt: reminder.archivedAt },
      after: { archivedAt: null },
    });
    return { clientId: reminder.clientId };
  });
  if (result.ok) {
    if (result.clientId) revalidatePath(`/staff/clients/${result.clientId}`);
    revalidatePath('/staff/reminders');
  }
  return result;
}

/**
 * Persönlicher Benachrichtigungs-Modus für Wiedervorlagen-Aktivität.
 *
 * MENTIONS_ONLY: vom laufenden Austausch (Chat, Uploads, Nachfassen) erreichen
 * einen nur noch gezielte @-Ansprachen. Zuweisungen und Fälligkeiten kommen
 * IMMER — die sind Arbeitsauftrag, kein Rauschen.
 */
export async function setReminderNotifyModeAction(input: {
  mode: 'ALL' | 'MENTIONS_ONLY';
}): Promise<ActionResult> {
  const parsed = z.object({ mode: z.enum(['ALL', 'MENTIONS_ONLY']) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  return withRemindersStaff(
    async (tx, { staffId, ctx }) => {
      await tx.staffUser.update({
        where: { id: staffId },
        data: { reminderNotifyMode: parsed.data.mode },
      });
      await audit(tx, ctx, {
        action: 'staff.reminder_notify_mode',
        resourceType: 'staff_user',
        resourceId: staffId,
        after: { reminderNotifyMode: parsed.data.mode },
      });
    },
    { revalidate: '/staff/reminders' },
  );
}
