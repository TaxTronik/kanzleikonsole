// Einstiege, die die Staff-Sitzung selbst lesen und bei fehlendem Recht werfen; die
// Regeln dahinter stehen in ./rbac.

import { withTenantContext } from '@taxtronik/db/tenant-context';
import { UnauthorizedError } from '@/server/actions/action-error';
import { assertClientAccessTx } from './rbac';
import { staffAuth, type StaffSession } from './staff';

/**
 * Liefert die aktive StaffSession oder wirft `UnauthorizedError`.
 */
export async function requireStaffSession(): Promise<StaffSession> {
  const session = await staffAuth();
  if (!session?.user) throw new UnauthorizedError();
  return session;
}

/** Wirft `ForbiddenError`, wenn kein Zugriff auf den Mandanten besteht. */
export async function requireClientAccess(clientId: string): Promise<StaffSession> {
  const session = await requireStaffSession();
  const { tenantId, staffId } = session.user;
  await withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, (tx) =>
    assertClientAccessTx(tx, session, clientId),
  );
  return session;
}

/**
 * Subsumtions-Workspace-Zugang. Nutzt jetzt die zentrale `canAccessClient`-Policy
 * (OPEN-Default + Vertraulich-Ventil) statt einer eigenen Responsibility-Prüfung —
 * damit Mitarbeiter mandantenübergreifend mitarbeiten können. Name bleibt für die
 * bestehenden Call-Sites.
 */
export async function requireSubsumtionAccess(clientId: string): Promise<StaffSession> {
  return requireClientAccess(clientId);
}
