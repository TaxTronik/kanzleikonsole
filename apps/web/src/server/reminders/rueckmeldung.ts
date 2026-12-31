import { withTenantContext } from '@taxtronik/db/tenant-context';
import type { StaffCtx } from '@/server/actions/staff-action';
import { filterStaffAccessClientTx } from '@/server/auth/rbac';
import { scheduleReminderDoneNotification } from '@/server/jobs/reminder-done-queue';
import { log } from '@/server/logger';
import { notify } from '@/server/notifications/service';
import { lockReminderTx } from './access';

/**
 * Meldet der delegierenden Person das Erledigen, verzögert über die Warteschlange.
 * S-06: Der Job trägt nur IDs; Betreff und Namen liest der Worker aus der Datenbank.
 */
export async function meldeErledigt(g: StaffCtx, reminderId: string, an: string): Promise<void> {
  const { tenantId } = g;
  if (await scheduleReminderDoneNotification({ tenantId, reminderId, staffId: an })) return;
  try {
    // Ohne Warteschlange sofort zustellen, statt die Rückmeldung zu verlieren.
    await stelleSofortZu(g, reminderId, an);
  } catch (error) {
    // Das Erledigen ist bereits gespeichert und bleibt gültig; verloren geht nur
    // die Rückmeldung — sie darf nicht still verschwinden (Review-Befund F-01).
    log.warn(
      {
        component: 'reminders',
        reminderId,
        err: error instanceof Error ? error.message : String(error),
      },
      'Erledigt-Benachrichtigung konnte auch sofort nicht zugestellt werden',
    );
  }
}

function stelleSofortZu({ ctx, tenantId }: StaffCtx, reminderId: string, an: string) {
  return withTenantContext(ctx, async (tx) => {
    await lockReminderTx(tx, tenantId, reminderId);
    const reminder = await tx.clientReminder.findFirst({
      where: { id: reminderId, tenantId },
      select: { doneAt: true, doneByStaff: true, clientId: true, subject: true, archivedAt: true },
    });
    if (!reminder?.doneAt || reminder.archivedAt) return;
    const { clientId, doneByStaff } = reminder;
    if (clientId && !(await filterStaffAccessClientTx(tx, tenantId, [an], clientId)).has(an)) {
      return;
    }
    // Wie der Worker: Name der erledigenden Person aus der Datenbank.
    const doneBy = doneByStaff
      ? await tx.staffUser.findUnique({ where: { id: doneByStaff }, select: { fullName: true } })
      : null;
    await notify(tx, {
      tenantId,
      staffId: an,
      kind: 'CLIENT_REMINDER_DONE',
      title: `Wiedervorlage erledigt: ${reminder.subject}`,
      body: `${doneBy?.fullName ?? 'Ein Mitarbeiter'} hat die von dir delegierte Wiedervorlage abgeschlossen.`,
      href: clientId ? `/staff/clients/${clientId}` : '/staff/reminders',
      resourceType: 'client_reminder',
      resourceId: reminderId,
    });
  });
}
