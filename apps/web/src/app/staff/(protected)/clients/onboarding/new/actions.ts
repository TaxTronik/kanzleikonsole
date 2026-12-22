'use server';

import { redirect } from 'next/navigation';
import { withTenantContext } from '@taxtronik/db';
import { staffAction, type ActionResult } from '@/server/actions/staff-action';
import {
  clientNumberConflict,
  createClientTx,
  parseCreateClientForm,
} from '@/server/clients/create';

export async function createOnboardingClientAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  // ACCESS-STAFF-PERMISSION-001: wie die Schnellanlage nur über das Einzelrecht
  // CLIENT_CREATE (ADMIN/PARTNER implizit); der Onboarding-Mandant startet mit
  // allowActive=false.
  const result = await staffAction({
    guard: { requirePermission: 'CLIENT_CREATE' },
    parse: () => parseCreateClientForm(formData),
    run: async (g, input) => ({
      clientId: await withTenantContext(g.ctx, (tx) =>
        createClientTx(tx, g, input, { onboarding: true }),
      ),
    }),
    onError: clientNumberConflict,
  });
  if (!result.ok) return result;
  redirect(`/staff/clients/onboarding/${result.clientId}?step=contact`);
}
