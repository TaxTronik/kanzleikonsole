'use server';

import { revalidatePath } from 'next/cache';
import { ActionError, withStaff } from '@/server/actions/staff-action';
import {
  parseDisplayOptionsPatch,
  type DisplayOptionsPatch,
} from '@/lib/accessible-display-options';
import { audit } from '@/server/actions/audit';
import {
  updateDisplayOptionsTx,
  type AccessibleDisplayResult,
} from '@/server/actions/accessible-display-kern';

export async function saveStaffAccessibleDisplayOptionsAction(
  expectedProfileKey: string,
  input: DisplayOptionsPatch,
): Promise<AccessibleDisplayResult> {
  const patch = parseDisplayOptionsPatch(input);
  if (!patch) return { ok: false, error: 'Ungültige Anzeigeoptionen.' };
  const result = await withStaff((tx, { tenantId, staffId }) =>
    updateDisplayOptionsTx(tx, 'staff', { tenantId, actorId: staffId }, expectedProfileKey, patch),
  );
  if (!result.ok)
    return {
      ok: false,
      error: result.error ?? 'Anzeigeoptionen konnten nicht gespeichert werden.',
    };
  revalidatePath('/staff', 'layout');
  return { ok: true };
}

export async function saveStaffAccessibleDisplayAction(
  expectedProfileKey: string,
  enabled: boolean,
): Promise<AccessibleDisplayResult> {
  if (typeof enabled !== 'boolean') return { ok: false, error: 'Ungültige Anzeigeeinstellung.' };

  const result = await withStaff(async (tx, { tenantId, staffId, ctx }) => {
    // A stale tab may still display a previous login/profile. This key is only
    // a comparison guard; every database identifier comes from the session.
    if (expectedProfileKey !== `staff:${tenantId}:${staffId}`) {
      throw new ActionError(
        'Das aktive Benutzerprofil hat sich geändert. Bitte öffnen Sie die Profileinstellungen erneut.',
      );
    }
    const where = { id: staffId, tenantId, active: true };
    const before = await tx.staffUser.findFirst({
      where,
      select: { accessibleDisplay: true },
    });
    if (!before) throw new ActionError('Benutzerkonto nicht gefunden oder deaktiviert.');
    if (before.accessibleDisplay === enabled) return;

    const updated = await tx.staffUser.updateMany({
      where,
      data: { accessibleDisplay: enabled },
    });
    if (updated.count !== 1) {
      throw new ActionError('Benutzerkonto nicht gefunden oder deaktiviert.');
    }
    await audit(tx, ctx, {
      action: 'staff.accessible_display.change',
      resourceType: 'staff_user',
      resourceId: staffId,
      before: { accessibleDisplay: before.accessibleDisplay },
      after: { accessibleDisplay: enabled },
    });
  });

  if (!result.ok) {
    return {
      ok: false,
      error: result.error ?? 'Die Anzeigeeinstellung konnte nicht gespeichert werden.',
    };
  }
  revalidatePath('/staff', 'layout');
  return { ok: true };
}
