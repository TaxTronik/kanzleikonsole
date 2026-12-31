'use server';

import { revalidatePath } from 'next/cache';
import { ActionError } from '@/server/actions/action-error';
import { withPortalContext } from '@/server/actions/portal-action';
import {
  parseDisplayOptionsPatch,
  type DisplayOptionsPatch,
} from '@/lib/accessible-display-options';
import { audit } from '@/server/actions/audit';
import {
  updateDisplayOptionsTx,
  type AccessibleDisplayResult,
} from '@/server/actions/accessible-display-kern';

export async function savePortalAccessibleDisplayOptionsAction(
  expectedProfileKey: string,
  input: DisplayOptionsPatch,
): Promise<AccessibleDisplayResult> {
  const patch = parseDisplayOptionsPatch(input);
  if (!patch) return { ok: false, error: 'Ungültige Anzeigeoptionen.' };
  const result = await withPortalContext((tx, { tenantId, contactId, clientId }) =>
    updateDisplayOptionsTx(
      tx,
      'portal',
      { tenantId, actorId: contactId, clientId },
      expectedProfileKey,
      patch,
    ),
  );
  if (!result.ok)
    return {
      ok: false,
      error: result.error ?? 'Anzeigeoptionen konnten nicht gespeichert werden.',
    };
  revalidatePath('/portal', 'layout');
  return { ok: true };
}

export async function savePortalAccessibleDisplayAction(
  expectedProfileKey: string,
  enabled: boolean,
): Promise<AccessibleDisplayResult> {
  if (typeof enabled !== 'boolean') return { ok: false, error: 'Ungültige Anzeigeeinstellung.' };

  const result = await withPortalContext(async (tx, { tenantId, contactId, clientId, ctx }) => {
    // Profile switching in another tab changes the shared session cookie, not
    // the already rendered form. Never apply that old form to the new profile.
    if (expectedProfileKey !== `portal:${tenantId}:${contactId}`) {
      throw new ActionError(
        'Das aktive Benutzerprofil hat sich geändert. Bitte öffnen Sie die Profileinstellungen erneut.',
      );
    }
    const where = { id: contactId, tenantId, clientId };
    const before = await tx.clientContact.findFirst({
      where: { ...where, active: true },
      select: { accessibleDisplay: true },
    });
    if (!before) throw new ActionError('Kontaktprofil nicht gefunden oder deaktiviert.');
    if (before.accessibleDisplay === enabled) return;

    // Ohne `active`: Das Portal liest es nur über die Sicht. Sperrt die Kanzlei den Kontakt
    // inzwischen, ist seine Sitzung beendet, und die Zeile ist nicht mehr sichtbar.
    const updated = await tx.clientContact.updateMany({
      where,
      data: { accessibleDisplay: enabled },
    });
    if (updated.count !== 1) {
      throw new ActionError('Kontaktprofil nicht gefunden oder deaktiviert.');
    }
    await audit(tx, ctx, {
      action: 'portal.accessible_display.change',
      resourceType: 'client_contact',
      resourceId: contactId,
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
  revalidatePath('/portal', 'layout');
  return { ok: true };
}
