'use server';

import { redirect } from 'next/navigation';
import { withTenantContext } from '@taxtronik/db';
import { staffAction, type ActionResult } from '@/server/actions/staff-action';
import {
  clientNumberConflict,
  createClientTx,
  parseCreateClientForm,
} from '@/server/clients/create';

export async function createClientAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  // ACCESS-STAFF-PERMISSION-001: Mandanten anlegen verlangt das Einzelrecht
  // CLIENT_CREATE; ADMIN/PARTNER besitzen es implizit, andere Mitarbeitende per
  // Grant (Benutzerverwaltung). Dieselbe Prüfung (hasStaffPermission) steuert
  // Seite, Buttons und Leerzustände. Neue Mandanten starten mit
  // allowActive=false; die GwG-Schranke bleibt also geschlossen.
  const result = await staffAction({
    guard: { requirePermission: 'CLIENT_CREATE' },
    parse: () => parseCreateClientForm(formData),
    run: async (g, input) => ({
      clientId: await withTenantContext(g.ctx, (tx) => createClientTx(tx, g, input)),
    }),
    onError: clientNumberConflict,
  });
  if (!result.ok) return result;
  redirect(`/staff/clients/${result.clientId}`);
}
