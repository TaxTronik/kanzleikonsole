// Kontakte für Missbrauchsproben der Portalfunktionen: eigener Mandant mit zwei Kontakten,
// ein Nachbarmandant derselben Kanzlei, einer mit beendetem Mandat und eine fremde Kanzlei.
import { randomUUID } from 'node:crypto';
import { openPortalFixture } from '@taxtronik/db/testing/gwg-fixture';
import { mitGesetztemAkteur } from '@taxtronik/db/testing/portalprozess';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';

export interface Portalkontakt {
  tenantId: string;
  clientId: string;
  contactId: string;
}

async function kanzlei(): Promise<{ tenantId: string; staffId: string }> {
  const { id: tenantId } = await owner.tenant.create({
    data: { slug: `portal-${randomUUID()}`, name: 'Kanzlei Beispiel' },
  });
  await owner.tenantSetting.create({
    data: { tenantId, key: 'portal.features', value: { clientInbox: true } },
  });
  const { id: staffId } = await owner.staffUser.create({
    data: {
      tenantId,
      email: `${randomUUID()}@example.test`,
      fullName: 'Ada Probe',
      passwordHash: 'geheim',
      roles: { create: { role: 'ADMIN' } },
    },
  });
  return { tenantId, staffId };
}

async function kontakt(tenantId: string, clientId: string): Promise<Portalkontakt> {
  const { id: contactId } = await owner.clientContact.create({
    data: {
      tenantId,
      clientId,
      fullName: 'Max Beispiel',
      email: `${randomUUID()}@example.test`,
    },
  });
  return { tenantId, clientId, contactId };
}

async function mandant(k: { tenantId: string; staffId: string }): Promise<Portalkontakt> {
  const { id } = await owner.client.create({
    data: { tenantId: k.tenantId, kind: 'JURPERS', name: 'Beispiel GmbH' },
  });
  await openPortalFixture(owner, { tenantId: k.tenantId, clientId: id, verifiedBy: k.staffId });
  return kontakt(k.tenantId, id);
}

export async function portalKontakte() {
  const eigene = await kanzlei();
  const ich = await mandant(eigene);
  const kollegin = await kontakt(ich.tenantId, ich.clientId);
  const nachbar = await mandant(eigene);
  const beendet = await mandant(eigene);
  await owner.client.update({
    where: { id: beendet.clientId },
    data: { mandateEndedAt: new Date() },
  });
  const fremd = await mandant(await kanzlei());
  return { staffId: eigene.staffId, ich, kollegin, nachbar, beendet, fremd };
}

export const alsKontakt = <T>(k: Portalkontakt, work: (tx: TxClient) => Promise<T>): Promise<T> =>
  withTenantContext(
    { tenantId: k.tenantId, actorId: k.contactId, actorType: 'CLIENT_CONTACT' },
    work,
  );

/** Akteurarten, die ein übernommener Portalprozess setzen könnte; jede gilt als PORTAL_GAST. */
export const VORGESPIELT = ['STAFF', 'SYSTEM', 'PORTAL_GAST', ''] as const;

/** Wie ein übernommener Portalprozess: gesetzt wird der Kontext, nicht über withTenantContext. */
export const vorgespielt = <T>(
  k: Portalkontakt,
  actorType: string,
  work: (tx: TxClient) => Promise<T>,
): Promise<T> =>
  mitGesetztemAkteur({ tenantId: k.tenantId, actorId: k.contactId, actorType }, work);
