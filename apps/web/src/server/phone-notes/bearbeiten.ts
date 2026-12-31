import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { fmtDateShort } from '@/lib/fmt';
import { ActionError } from '@/server/actions/action-error';
import { audit } from '@/server/actions/audit';
import {
  OHNE_MANDANT,
  type Aenderung,
  type Datensatzart,
  type Vorgang,
} from '@/server/actions/datensatz-aktion';
import type { StaffCtx } from '@/server/actions/staff-action';
import { canOtherStaffAccessClientTx } from '@/server/auth/rbac';
import { assertStaffInTenant } from '@/server/db/assert-tenant';
import { emitN8nEvent } from '@/server/n8n/emit';
import { notify } from '@/server/notifications/service';
import { createReminderTx } from '@/server/reminders/service';
import { assertModuleEnabledTx } from '@/server/settings/modules';

const SELECT = {
  clientId: true,
  subject: true,
  callerName: true,
  callerPhone: true,
  body: true,
  forwardToStaff: true,
  doneAt: true,
  createdAt: true,
} satisfies Prisma.PhoneNoteSelect;

type Telefonnotiz = Prisma.PhoneNoteGetPayload<{ select: typeof SELECT }>;

export const TELEFONNOTIZ: Datensatzart<Telefonnotiz> = {
  modul: 'phoneNotes',
  unbekannt: 'Telefonnotiz nicht gefunden.',
  // Gesperrt: Ein gleichzeitiger zweiter Aufruf sieht den Stand des ersten.
  laden: async (tx, { tenantId }, id) => {
    await tx.$queryRaw`SELECT id FROM phone_note
      WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR NO KEY UPDATE`;
    return tx.phoneNote.findUnique({ where: { id, tenantId }, select: SELECT });
  },
  // Ohne Mandant liest und bearbeitet sie das ganze Team.
  mandant: ({ clientId }) => clientId ?? OHNE_MANDANT,
  // Das Dashboard zeigt und zählt offene Telefonnotizen.
  seiten: ['/staff/phone-notes', '/staff/dashboard'],
};

/** Weiterleiten nur an Personen der Kanzlei, die den Mandanten sehen dürfen. */
async function pruefeEmpfaengerTx(
  tx: TxClient,
  tenantId: string,
  staffId: string,
  clientId: string | null,
): Promise<void> {
  await assertStaffInTenant(tx, staffId);
  if (clientId && !(await canOtherStaffAccessClientTx(tx, tenantId, staffId, clientId))) {
    throw new ActionError(
      'Die ausgewählte Person hat nach dem Kanzlei-Zugriffsmodus keinen Zugriff auf diesen Mandanten.',
    );
  }
}

/** An sich selbst weitergeleitet erzeugt keinen Hinweis. */
async function meldeWeiterleitungTx(
  tx: TxClient,
  { tenantId, staffId }: StaffCtx,
  id: string,
  an: string,
  titel: string,
  { callerName, callerPhone }: { callerName: string; callerPhone: string | null },
): Promise<void> {
  if (an === staffId) return;
  await notify(tx, {
    tenantId,
    staffId: an,
    kind: 'PHONE_NOTE_FORWARDED',
    title: titel,
    body: `Anrufer: ${callerName}${callerPhone ? ' · ' + callerPhone : ''}`,
    href: `/staff/phone-notes`,
    resourceType: 'phone_note',
    resourceId: id,
  });
}

async function loeseHinweiseTx(
  tx: TxClient,
  tenantId: string,
  id: string,
  staffIds?: string[],
): Promise<void> {
  await resolveNotificationsTx(tx, {
    tenantId,
    resources: [{ resourceType: 'phone_note', resourceId: id }],
    ...(staffIds ? { staffIds } : {}),
  });
}

export async function nimmNotizAufTx(
  tx: TxClient,
  g: StaffCtx,
  data: {
    callerName: string;
    callerPhone?: string | undefined;
    subject: string;
    body: string;
    clientId?: string | undefined;
    forwardToStaff?: string | undefined;
  },
): Promise<Aenderung> {
  const { tenantId, staffId } = g;
  const { callerName, subject, body } = data;
  const callerPhone = data.callerPhone || null;
  const clientId = data.clientId || null;
  const forwardToStaff = data.forwardToStaff || null;
  if (forwardToStaff) await pruefeEmpfaengerTx(tx, tenantId, forwardToStaff, clientId);
  const { id: noteId } = await tx.phoneNote.create({
    data: {
      tenantId,
      callerName,
      callerPhone,
      subject,
      body,
      clientId,
      forwardToStaff,
      takenByStaff: staffId,
    },
  });
  const protokoll = await audit(tx, g, {
    action: 'phone_note.create',
    resourceType: 'phone_note',
    resourceId: noteId,
    after: { callerName, subject, forwardToStaff, clientId },
  });
  if (!forwardToStaff) return { protokoll };
  await meldeWeiterleitungTx(tx, g, noteId, forwardToStaff, `Telefonnotiz: ${subject}`, {
    callerName,
    callerPhone,
  });
  return {
    protokoll,
    danach: async () => {
      await emitN8nEvent(
        'phone_note.created',
        { tenantId, noteId, forwardToStaff, subject },
        { tenantId },
      );
    },
  };
}

export async function markiereGelesenTx(
  tx: TxClient,
  { g, id }: Vorgang<Telefonnotiz>,
): Promise<Aenderung> {
  await tx.phoneNote.updateMany({ where: { id, readAt: null }, data: { readAt: new Date() } });
  await loeseHinweiseTx(tx, g.tenantId, id, [g.staffId]);
  return { protokoll: { ohne: 'Lesen ändert nichts am Vorgang.' } };
}

export async function erledigeNotizTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Telefonnotiz>,
): Promise<Aenderung> {
  if (satz.doneAt) return { protokoll: { ohne: 'War schon erledigt.' } };
  const now = new Date();
  await tx.phoneNote.update({
    where: { id },
    data: { doneAt: now, doneByStaff: g.staffId, readAt: now },
  });
  await loeseHinweiseTx(tx, g.tenantId, id);
  return {
    protokoll: await audit(tx, g, {
      action: 'phone_note.done',
      resourceType: 'phone_note',
      resourceId: id,
    }),
  };
}

export async function oeffneNotizWiederTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Telefonnotiz>,
): Promise<Aenderung> {
  if (!satz.doneAt) return { protokoll: { ohne: 'War noch offen.' } };
  await tx.phoneNote.update({ where: { id }, data: { doneAt: null, doneByStaff: null } });
  return {
    protokoll: await audit(tx, g, {
      action: 'phone_note.undone',
      resourceType: 'phone_note',
      resourceId: id,
    }),
  };
}

export async function leiteWeiterTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Telefonnotiz>,
  { toStaffId }: { toStaffId: string },
): Promise<Aenderung> {
  const { forwardToStaff, clientId } = satz;
  if (satz.doneAt) throw new ActionError('Erledigte Zettel können nicht übertragen werden.');
  if (forwardToStaff === toStaffId) return { protokoll: { ohne: 'Liegt schon bei der Person.' } };
  await pruefeEmpfaengerTx(tx, g.tenantId, toStaffId, clientId);
  await tx.phoneNote.update({
    where: { id },
    data: { forwardToStaff: toStaffId, readAt: null },
  });
  await loeseHinweiseTx(tx, g.tenantId, id);
  await meldeWeiterleitungTx(
    tx,
    g,
    id,
    toStaffId,
    `Telefonnotiz (übertragen): ${satz.subject}`,
    satz,
  );
  return {
    protokoll: await audit(tx, g, {
      action: 'phone_note.forward',
      resourceType: 'phone_note',
      resourceId: id,
      before: { forwardToStaff },
      after: { forwardToStaff: toStaffId },
    }),
  };
}

/**
 * Legt eine verknüpfte Wiedervorlage an; die Notiz bleibt offen. Mehrere je Notiz
 * sind erlaubt, dieselbe (Frist und Person) erst wieder nach dem Erledigen.
 */
export async function uebernimmAlsWiedervorlageTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Telefonnotiz>,
  data: { dueDate: string; assigneeStaffId?: string | null | undefined },
): Promise<Aenderung> {
  const { tenantId, staffId } = g;
  const { clientId, callerName, callerPhone } = satz;
  const { dueDate } = data;
  const faellig = new Date(dueDate);
  await assertModuleEnabledTx(tx, tenantId, 'reminders');
  if (!clientId) {
    throw new ActionError('Telefonzettel ohne Mandantenbezug — Wiedervorlage nicht möglich.');
  }
  if (satz.doneAt) throw new ActionError('Bereits erledigt.');
  const zustaendig = data.assigneeStaffId ?? satz.forwardToStaff ?? staffId;
  await pruefeEmpfaengerTx(tx, tenantId, zustaendig, clientId);
  const dieselbe = await tx.clientReminder.findFirst({
    where: {
      phoneNoteId: id,
      dueDate: faellig,
      doneAt: null,
      assignees: { some: { staffId: zustaendig } },
    },
    select: { id: true },
  });
  if (dieselbe) return { protokoll: { ohne: 'Schon als Wiedervorlage übernommen.' } };

  const reminder = await createReminderTx(
    tx,
    {
      tenantId,
      clientId,
      phoneNoteId: id,
      dueDate: faellig,
      subject: `${callerName}: ${satz.subject}`,
      notes: `Telefonnotiz vom ${fmtDateShort(satz.createdAt)}${callerPhone ? ' (Tel ' + callerPhone + ')' : ''}\n\n${satz.body}`,
      priority: 'NORMAL',
      createdByStaff: staffId,
      assigneeStaffIds: [zustaendig],
    },
    g.session,
  );
  await audit(tx, g, {
    action: 'phone_note.to_reminder',
    resourceType: 'phone_note',
    resourceId: id,
    after: { reminderId: reminder.id, dueDate },
  });
  return {
    protokoll: await audit(tx, g, {
      action: 'client_reminder.create',
      resourceType: 'client_reminder',
      resourceId: reminder.id,
      after: { clientId, dueDate, phoneNoteId: id },
    }),
  };
}
