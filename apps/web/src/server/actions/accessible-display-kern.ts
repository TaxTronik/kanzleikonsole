import 'server-only';
import type { TxClient } from '@taxtronik/db/tenant-context';
import { evidenceService } from '@/server/container';
import { ActionError } from '@/server/actions/action-error';
import {
  DISPLAY_OPTIONS_SELECT,
  displayOptionsFromProfile,
  displayOptionsToColumns,
  type DisplayOptionsPatch,
} from '@/lib/accessible-display-options';

// Gemeinsamer Teil von accessible-display-staff.ts und accessible-display-portal.ts. Ohne
// 'use server', und die Actions liegen getrennt: Eine Datei mit beiden zöge sie über das
// Layout in beide Prozesse.

export type AccessibleDisplayResult = { ok: true } | { ok: false; error: string };

export async function updateDisplayOptionsTx(
  tx: TxClient,
  surface: 'staff' | 'portal',
  profile: { tenantId: string; actorId: string; clientId?: string },
  expectedProfileKey: string,
  patch: DisplayOptionsPatch,
) {
  const { tenantId, actorId, clientId } = profile;
  if (expectedProfileKey !== `${surface}:${tenantId}:${actorId}`) {
    throw new ActionError(
      'Das aktive Benutzerprofil hat sich geändert. Bitte öffnen Sie die Profileinstellungen erneut.',
    );
  }
  const zeile = { id: actorId, tenantId, ...(clientId ? { clientId } : {}) };
  const where = { ...zeile, active: true };
  const before =
    surface === 'staff'
      ? await tx.staffUser.findFirst({ where, select: DISPLAY_OPTIONS_SELECT })
      : await tx.clientContact.findFirst({ where, select: DISPLAY_OPTIONS_SELECT });
  if (!before) throw new ActionError('Benutzerprofil nicht gefunden oder deaktiviert.');
  const beforeOptions = displayOptionsFromProfile(before);
  if (
    Object.entries(patch).every(
      ([key, value]) => beforeOptions[key as keyof typeof patch] === value,
    )
  )
    return;
  const data = displayOptionsToColumns(patch);
  const updated =
    surface === 'staff'
      ? await tx.staffUser.updateMany({ where, data })
      : // Im Portal ohne `active`, siehe accessible-display-portal.ts.
        await tx.clientContact.updateMany({ where: zeile, data });
  if (updated.count !== 1) throw new ActionError('Benutzerprofil nicht gefunden oder deaktiviert.');
  await evidenceService.record(tx, {
    tenantId,
    actorType: surface === 'staff' ? 'STAFF' : 'CLIENT_CONTACT',
    actorId,
    action: `${surface}.accessible_display.options.change`,
    resourceType: surface === 'staff' ? 'staff_user' : 'client_contact',
    resourceId: actorId,
    before: Object.fromEntries(
      Object.keys(patch).map((key) => [key, beforeOptions[key as keyof typeof patch]]),
    ),
    after: { ...patch },
  });
}
