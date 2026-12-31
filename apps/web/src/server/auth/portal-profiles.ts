import { withTenantContext, type TxClient } from '@taxtronik/db';
import { portalSessionSecret } from './portal-session';

export interface PortalProfileOption {
  contactId: string;
  clientId: string;
  clientName: string;
  contactName: string;
}

interface CurrentContact {
  tenantId: string;
  contactId: string;
}

const alsKontakt = <T>(
  { tenantId, contactId }: CurrentContact,
  work: (tx: TxClient) => Promise<T>,
): Promise<T> =>
  withTenantContext({ tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' }, work);

/**
 * Die Profile, zwischen denen der Kontakt der Transaktion wechseln kann, sein eigenes
 * eingeschlossen: offene Zugänge derselben Kanzlei mit seiner Adresse.
 */
export async function findPortalProfilesTx(tx: TxClient): Promise<PortalProfileOption[]> {
  return tx.$queryRaw<PortalProfileOption[]>`
    SELECT contact_id::text AS "contactId", client_id::text AS "clientId",
           contact_name AS "contactName", client_name AS "clientName"
      FROM app.portal_profiles()`;
}

/** Das andere Profil derselben Person, zu dem eine hier unbekannte Anforderung gehört. */
export async function findRequestProfile(
  contact: CurrentContact,
  requestId: string,
): Promise<PortalProfileOption | null> {
  return alsKontakt(contact, async (tx) => {
    const [ziel] = await tx.$queryRaw<{ contactId: string | null }[]>`
      SELECT app.portal_request_profile(${requestId}::uuid)::text AS "contactId"`;
    if (!ziel?.contactId || ziel.contactId === contact.contactId) return null;
    const profile = await findPortalProfilesTx(tx);
    return profile.find(({ contactId }) => contactId === ziel.contactId) ?? null;
  });
}

/**
 * Stellt die laufende Sitzung auf ein anderes Profil derselben Person um. Die Datenbank prüft
 * das Ziel, vermerkt die Anmeldung und schreibt den Nachweis; ohne zulässiges Ziel ändert sich
 * nichts.
 */
export async function switchPortalProfile(
  current: CurrentContact,
  targetContactId: string,
): Promise<boolean> {
  const secret = await portalSessionSecret();
  if (!secret) return false;
  return alsKontakt(current, async (tx) => {
    const [ergebnis] = await tx.$queryRaw<{ gewechselt: boolean }[]>`
      SELECT app.portal_profile_switch(${secret}, ${targetContactId}::uuid) AS gewechselt`;
    return ergebnis!.gewechselt;
  });
}
