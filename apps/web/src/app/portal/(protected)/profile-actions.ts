'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { loginPath } from '@/server/auth/login-path';
import { portalAuth } from '@/server/auth/portal';
import { switchPortalProfile } from '@/server/auth/portal-profiles';
import { safeReturnTo } from '@/lib/return-to';

const SwitchProfileSchema = z.object({
  contactId: z.string().uuid(),
});

export async function switchPortalProfileAction(formData: FormData): Promise<void> {
  const session = await portalAuth();
  if (!session?.user) redirect(await loginPath('portal'));

  // Optionaler Rücksprung nach dem Wechsel (z. B. Anforderungs-Detail nach
  // E-Mail-Link im falschen Profil). Open-Redirect-sicher via safeReturnTo.
  const returnTo = safeReturnTo('portal', formData.get('returnTo'));

  const parsed = SwitchProfileSchema.safeParse({ contactId: formData.get('contactId') });
  if (!parsed.success) redirect('/portal/dashboard');

  const { tenantId, contactId: currentContactId } = session.user;
  const switched =
    // Ein anderer Tab hat schon gewechselt.
    parsed.data.contactId === currentContactId ||
    (await switchPortalProfile({ tenantId, contactId: currentContactId }, parsed.data.contactId));
  if (!switched) redirect('/portal/dashboard');
  // Die Sitzung gilt jetzt für das andere Profil: Name und Navigation mit neu laden.
  revalidatePath('/portal', 'layout');
  redirect(returnTo);
}
