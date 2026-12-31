import { withTenantContext, type TxClient } from '@taxtronik/db';

export interface PortalProfileOption {
  contactId: string;
  clientId: string;
  clientName: string;
  contactName: string;
  email: string;
}

const profileSelect = {
  id: true,
  clientId: true,
  fullName: true,
  email: true,
  client: { select: { name: true } },
} as const;

function toProfile(contact: {
  id: string;
  clientId: string;
  fullName: string;
  email: string;
  client: { name: string };
}): PortalProfileOption {
  return {
    contactId: contact.id,
    clientId: contact.clientId,
    clientName: contact.client.name,
    contactName: contact.fullName,
    email: contact.email,
  };
}

/** Zeile aus `app.portal_profiles` und `app.portal_profile_switch`. */
type ProfileRow = Omit<PortalProfileOption, 'email'>;

/**
 * Liefert für die Anmeldung per Link alle aktiven Portalprofile fuer dieselbe
 * E-Mail innerhalb genau eines Tenants. Die Parent-Mandanten muessen die
 * GwG-/Anonymisierungs-Gates passieren. Angemeldete Kontakte erhalten ihre
 * Profile nach denselben Bedingungen und in derselben Reihenfolge aus
 * `app.portal_profiles`, weil sie Kontakte anderer Mandanten nicht lesen.
 */
export async function findEligiblePortalProfilesByEmail(input: {
  tenantId: string;
  email: string;
}): Promise<PortalProfileOption[]> {
  const contacts = await withTenantContext(
    { tenantId: input.tenantId, actorId: null, actorType: 'SYSTEM' },
    (tx) =>
      tx.clientContact.findMany({
        where: {
          tenantId: input.tenantId,
          email: input.email.toLowerCase(),
          active: true,
          client: { allowActive: true, anonymizedAt: null, mandateEndedAt: null },
        },
        select: profileSelect,
        orderBy: [{ client: { name: 'asc' } }, { createdAt: 'asc' }],
      }),
  );
  return contacts.map(toProfile);
}

/**
 * Ermittelt die fuer eine laufende Session umschaltbaren Profile. Die E-Mail
 * muss weiterhin zur verifizierten Session passen. Eine zwischenzeitliche
 * Stammdaten-Aenderung darf keine fremde Mailbox-Identitaet uebernehmen.
 */
export async function findPortalProfilesForContact(input: {
  tenantId: string;
  contactId: string;
  email: string;
}): Promise<PortalProfileOption[]> {
  return withTenantContext(
    { tenantId: input.tenantId, actorId: input.contactId, actorType: 'CLIENT_CONTACT' },
    (tx) => findPortalProfilesForContactTx(tx, input),
  );
}

/** Adresse des aktiven Kontakts, wenn sie noch die der Sitzung ist. */
async function confirmedEmailTx(
  tx: TxClient,
  input: { tenantId: string; contactId: string; email: string },
): Promise<string | null> {
  const current = await tx.clientContact.findFirst({
    where: {
      id: input.contactId,
      tenantId: input.tenantId,
      active: true,
      client: { allowActive: true, anonymizedAt: null, mandateEndedAt: null },
    },
    select: { email: true },
  });
  if (!current || current.email.trim().toLowerCase() !== input.email.trim().toLowerCase())
    return null;
  return current.email;
}

/** Variante für eine bereits geöffnete Tenant-Transaktion des Kontakts (Portal-Layout). */
export async function findPortalProfilesForContactTx(
  tx: TxClient,
  input: { tenantId: string; contactId: string; email: string },
): Promise<PortalProfileOption[]> {
  const email = await confirmedEmailTx(tx, input);
  if (email === null) return [];
  const rows = await tx.$queryRaw<ProfileRow[]>`
    SELECT contact_id::text AS "contactId", client_id::text AS "clientId",
           contact_name AS "contactName", client_name AS "clientName"
      FROM app.portal_profiles()`;
  return rows.map((row) => ({ ...row, email }));
}

/**
 * Fail-closed Aufloesung eines Profilwechsels innerhalb derselben Identitaet. Vermerkt
 * dabei die Anmeldung am Zielprofil; ohne zulaessiges Ziel aendert sich nichts.
 */
export async function switchPortalProfileTx(
  tx: TxClient,
  input: { tenantId: string; currentContactId: string; targetContactId: string; email: string },
): Promise<PortalProfileOption | null> {
  const email = await confirmedEmailTx(tx, {
    tenantId: input.tenantId,
    contactId: input.currentContactId,
    email: input.email,
  });
  if (email === null) return null;
  const [row] = await tx.$queryRaw<ProfileRow[]>`
    SELECT contact_id::text AS "contactId", client_id::text AS "clientId",
           contact_name AS "contactName", client_name AS "clientName"
      FROM app.portal_profile_switch(${input.targetContactId}::uuid)`;
  return row ? { ...row, email } : null;
}
