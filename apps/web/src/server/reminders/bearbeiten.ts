// =============================================================================
// Änderungen an einer Wiedervorlage (REMINDER-TICKET-001), je eine Funktion für
// eine Server-Action. Anlegen, Klonen, Zuweisen und Kommentieren selbst stehen
// in service.ts; hier kommen Regel und Protokoll der Bedienung dazu.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import type { ReminderPriority } from '@/lib/reminder-priority';
import { ActionError } from '@/server/actions/action-error';
import { audit } from '@/server/actions/audit';
import {
  OHNE_MANDANT,
  type Aenderung,
  type Datensatzart,
  type Vorgang,
} from '@/server/actions/datensatz-aktion';
import { assertLoadedIds } from '@/server/actions/record-states';
import type { StaffCtx } from '@/server/actions/staff-action';
import { cancelReminderDoneNotification } from '@/server/jobs/reminder-done-queue';
import {
  assertInterneAufgabe,
  assertReminderNotArchived,
  darfSteuern,
  lockReminderTx,
  REMINDER_ACCESS_SELECT,
} from './access';
import { meldeErledigt } from './rueckmeldung';
import {
  addReminderNoteTx,
  cloneReminderTx,
  createReminderTx,
  setReminderAssigneesTx,
} from './service';

const SELECT = {
  ...REMINDER_ACCESS_SELECT,
  subject: true,
  priority: true,
  doneAt: true,
  doneByStaff: true,
} satisfies Prisma.ClientReminderSelect;

type Wiedervorlage = Prisma.ClientReminderGetPayload<{ select: typeof SELECT }>;

/** Mandant eines Tickets; ohne ihn entscheidet die Beteiligung. */
export const WIEDERVORLAGE: Datensatzart<Wiedervorlage> = {
  modul: 'reminders',
  unbekannt: 'Wiedervorlage nicht gefunden.',
  laden: async (tx, { tenantId }, id) => {
    await lockReminderTx(tx, tenantId, id);
    return tx.clientReminder.findUnique({ where: { id, tenantId }, select: SELECT });
  },
  mandant: (satz, { session }) => {
    if (satz.clientId) return satz.clientId;
    assertInterneAufgabe(session, satz);
    return OHNE_MANDANT;
  },
  // Das Dashboard zeigt offene Tickets mit Betreff, Frist und Priorität.
  seiten: ['/staff/reminders', '/staff/dashboard'],
};

export async function legeWiedervorlageAnTx(
  tx: TxClient,
  { tenantId, staffId, session, ctx }: StaffCtx,
  data: {
    clientId: string | null;
    dueDate: string;
    subject: string;
    notes?: string | undefined;
    priority: ReminderPriority;
    assigneeStaffIds: string[];
    predecessorId?: string | null | undefined;
  },
): Promise<Aenderung> {
  const { clientId, dueDate, subject, assigneeStaffIds } = data;
  const predecessorId = data.predecessorId ?? null;
  const { id } = await createReminderTx(
    tx,
    {
      tenantId,
      createdByStaff: staffId,
      clientId,
      dueDate: new Date(dueDate),
      subject: subject.trim(),
      notes: data.notes?.trim() || null,
      priority: data.priority,
      assigneeStaffIds,
      predecessorId,
    },
    session,
  );
  return {
    protokoll: await audit(tx, ctx, {
      action: 'client_reminder.create',
      resourceType: 'client_reminder',
      resourceId: id,
      after: { clientId, dueDate, subject, assignees: assigneeStaffIds, predecessorId },
    }),
  };
}

/** Erledigte Aufgabe erneut aufsetzen oder als verkettete Nachfrage fortführen. */
export async function kloneWiedervorlageTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Wiedervorlage>,
  data: {
    alsNachfrage: boolean;
    alsVerknuepftesTicket?: boolean | undefined;
    dueDate: string;
    subject?: string | undefined;
    notes?: string | null | undefined;
    assigneeStaffIds?: string[] | undefined;
  },
): Promise<Aenderung<{ id: string }>> {
  const neu = await cloneReminderTx(
    tx,
    id,
    g,
    {
      alsNachfrage: data.alsNachfrage,
      ...(data.alsVerknuepftesTicket ? { alsVerknuepftesTicket: true } : {}),
      dueDate: new Date(data.dueDate),
      ...(data.subject !== undefined ? { subject: data.subject } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
      ...(data.assigneeStaffIds !== undefined ? { assigneeStaffIds: data.assigneeStaffIds } : {}),
    },
    g.session,
  );
  return {
    ergebnis: { id: neu.id },
    protokoll: await audit(tx, g, {
      action: data.alsNachfrage ? 'client_reminder.followup' : 'client_reminder.clone',
      resourceType: 'client_reminder',
      resourceId: neu.id,
      after: { quelle: id, clientId: satz.clientId },
    }),
  };
}

export async function kommentiereTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Wiedervorlage>,
  { body }: { body: string },
): Promise<Aenderung> {
  assertReminderNotArchived(satz);
  const { tenantId, staffId } = g;
  await addReminderNoteTx(tx, { tenantId, reminderId: id, staffId, body }, g.session);
  return { protokoll: { ohne: 'Die Wortmeldung selbst steht mit Person und Zeit im Ticket.' } };
}

export async function weiseZuTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Wiedervorlage>,
  { staffIds, loadedStaffIds }: { staffIds: string[]; loadedStaffIds?: string[] | undefined },
): Promise<Aenderung> {
  assertReminderNotArchived(satz);
  if (!darfSteuern(g.session, satz)) {
    throw new ActionError('Nur die delegierende Person oder Admin/Partner darf umverteilen.');
  }
  const vorher = satz.assignees.map((a) => a.staffId);
  assertLoadedIds(loadedStaffIds, vorher, 'Die Zuständigen');
  await setReminderAssigneesTx(tx, {
    tenantId: g.tenantId,
    reminderId: id,
    staffIds,
    von: g.staffId,
  });
  return {
    protokoll: await audit(tx, g, {
      action: 'client_reminder.assignees',
      resourceType: 'client_reminder',
      resourceId: id,
      before: { assignees: vorher },
      after: { assignees: staffIds },
    }),
  };
}

export async function erledigeTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Wiedervorlage>,
): Promise<Aenderung> {
  const { tenantId, staffId } = g;
  assertReminderNotArchived(satz);
  if (satz.doneAt) return { protokoll: { ohne: 'War schon erledigt.' } };
  await tx.clientReminder.update({
    where: { id, tenantId },
    data: { doneAt: new Date(), doneByStaff: staffId },
  });
  await loeseHinweiseTx(tx, tenantId, id);
  const protokoll = await audit(tx, g, {
    action: 'client_reminder.done',
    resourceType: 'client_reminder',
    resourceId: id,
  });
  // Nur bei echter Delegation — wer seine eigene Notiz abhakt, schickt sich
  // selbst keine Rückmeldung.
  if (satz.createdByStaff === staffId) return { protokoll };
  return { protokoll, danach: () => meldeErledigt(g, id, satz.createdByStaff) };
}

/**
 * Holt eine erledigte Wiedervorlage zurück und nimmt die eingeplante Rückmeldung
 * mit: Im Rücknahme-Fenster erfährt die delegierende Person gar nichts davon.
 */
export async function oeffneWiederTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Wiedervorlage>,
): Promise<Aenderung> {
  assertReminderNotArchived(satz);
  const danach = () => cancelReminderDoneNotification(id);
  if (!satz.doneAt) return { protokoll: { ohne: 'War noch offen.' }, danach };
  await tx.clientReminder.update({
    where: { id, tenantId: g.tenantId },
    data: { doneAt: null, doneByStaff: null },
  });
  await loeseHinweiseTx(tx, g.tenantId, id, ['CLIENT_REMINDER_DONE']);
  return {
    danach,
    protokoll: await audit(tx, g, {
      action: 'client_reminder.reopen',
      resourceType: 'client_reminder',
      resourceId: id,
      before: { doneAt: satz.doneAt },
      after: { doneAt: null },
    }),
  };
}

/**
 * Die delegierende Person kennt die Dringlichkeit. Die zugewiesene soll sich ihre
 * Aufgaben nicht selbst herunterstufen können, deshalb kein Recht aus der Zuweisung.
 */
export async function priorisiereTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Wiedervorlage>,
  { priority }: { priority: ReminderPriority },
): Promise<Aenderung> {
  assertReminderNotArchived(satz);
  if (!darfSteuern(g.session, satz)) {
    throw new ActionError('Nur die delegierende Person oder Admin/Partner darf umpriorisieren.');
  }
  if (satz.priority === priority) return { protokoll: { ohne: 'Priorität unverändert.' } };
  await tx.clientReminder.update({ where: { id, tenantId: g.tenantId }, data: { priority } });
  return {
    protokoll: await audit(tx, g, {
      action: 'client_reminder.priority',
      resourceType: 'client_reminder',
      resourceId: id,
      before: { priority: satz.priority },
      after: { priority },
    }),
  };
}

export async function archiviereTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Wiedervorlage>,
): Promise<Aenderung> {
  if (!darfSteuern(g.session, satz)) {
    throw new ActionError('Nur die anlegende Person oder Admin/Partner darf archivieren.');
  }
  const danach = () => cancelReminderDoneNotification(id);
  if (satz.archivedAt) return { protokoll: { ohne: 'War schon archiviert.' }, danach };
  if (!satz.doneAt || !satz.doneByStaff) {
    throw new ActionError('Bitte das Ticket zuerst mit dokumentiertem Abschluss erledigen.');
  }
  await loeseHinweiseTx(tx, g.tenantId, id);
  const abschluss = { archivedAt: new Date(), archivedByStaff: g.staffId };
  await tx.clientReminder.update({ where: { id, tenantId: g.tenantId }, data: abschluss });
  return {
    danach,
    protokoll: await audit(tx, g, {
      action: 'client_reminder.archive',
      resourceType: 'client_reminder',
      resourceId: id,
      before: { subject: satz.subject },
      after: abschluss,
    }),
  };
}

export async function holeAusArchivTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Wiedervorlage>,
): Promise<Aenderung> {
  if (!darfSteuern(g.session, satz)) {
    throw new ActionError('Nur die anlegende Person oder Admin/Partner darf zurückholen.');
  }
  if (!satz.archivedAt) return { protokoll: { ohne: 'War nicht archiviert.' } };
  await tx.clientReminder.update({
    where: { id, tenantId: g.tenantId },
    data: { archivedAt: null, archivedByStaff: null },
  });
  return {
    protokoll: await audit(tx, g, {
      action: 'client_reminder.restore',
      resourceType: 'client_reminder',
      resourceId: id,
      before: { archivedAt: satz.archivedAt },
      after: { archivedAt: null },
    }),
  };
}

/**
 * Persönlicher Benachrichtigungs-Modus: MENTIONS_ONLY heißt, vom laufenden
 * Austausch nur noch gezielte @-Ansprachen zu bekommen. Zuweisungen und
 * Fälligkeiten kommen immer — die sind Arbeitsauftrag, kein Rauschen.
 */
export async function setzeHinweismodusTx(
  tx: TxClient,
  { staffId, ctx }: StaffCtx,
  mode: 'ALL' | 'MENTIONS_ONLY',
): Promise<void> {
  await tx.staffUser.update({ where: { id: staffId }, data: { reminderNotifyMode: mode } });
  await audit(tx, ctx, {
    action: 'staff.reminder_notify_mode',
    resourceType: 'staff_user',
    resourceId: staffId,
    after: { reminderNotifyMode: mode },
  });
}

/** Schließt Hinweise zum Ticket, auch solche, die nur auf seine Seite verweisen. */
export async function loeseHinweiseTx(
  tx: TxClient,
  tenantId: string,
  id: string,
  kinds?: ['CLIENT_REMINDER_DONE'],
): Promise<void> {
  await resolveNotificationsTx(tx, {
    tenantId,
    resources: [{ resourceType: 'client_reminder', resourceId: id }],
    hrefs: [`/staff/reminders/${id}`],
    ...(kinds ? { kinds } : {}),
  });
}
