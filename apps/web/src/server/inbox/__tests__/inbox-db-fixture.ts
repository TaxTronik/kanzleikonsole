// Gemeinsame Fixture der Mandantenpost-DB-Suiten: ein Tenant mit eingeschaltetem
// Postfach, eine Admin-Person, eine Person mit PORTAL_INBOX_MANAGE und ein
// aktiver Mandant mit Portal-Kontakt. Nur für die Wegwerf-Datenbank der Suiten:
// Tenants mit Posteingangszeilen haben keine Löschkaskade und bleiben stehen.
import { randomUUID } from 'node:crypto';
import type { prismaOwner } from '@taxtronik/db/owner-client';
import type { PortalSession } from '@/server/auth/portal';
import type { StaffSession } from '@/server/auth/staff';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

export type InboxDbOwner = typeof prismaOwner;

export interface InboxDbFixture {
  tenantId: string;
  adminId: string;
  caseworkerId: string;
  clientId: string;
  contactId: string;
}

export async function createInboxStaff(
  owner: InboxDbOwner,
  tenantId: string,
  input: { role: 'ADMIN' | 'PARTNER' | 'EMPLOYEE'; inbox?: boolean; fullName?: string },
): Promise<string> {
  const staff = await owner.staffUser.create({
    data: {
      tenantId,
      email: `post-${randomUUID()}@example.test`,
      fullName: input.fullName ?? 'Anna Muster',
      passwordHash: 'synthetic',
      roles: { create: { role: input.role } },
    },
    select: { id: true },
  });
  if (input.inbox) {
    await owner.staffPermission.create({
      data: { staffUserId: staff.id, permission: 'PORTAL_INBOX_MANAGE' },
    });
  }
  return staff.id;
}

export async function createInboxClient(
  owner: InboxDbOwner,
  tenantId: string,
  verifiedBy: string,
  name = 'Max Beispiel GmbH',
): Promise<{ clientId: string; contactId: string }> {
  const client = await owner.client.create({
    data: { tenantId, kind: 'JURPERS', name, allowActive: false },
    select: { id: true },
  });
  await createVerifiedLegalEntityGwgFixture(owner, {
    tenantId,
    clientId: client.id,
    verifiedBy,
    registerNumber: `HRB-${randomUUID().slice(0, 8)}`,
  });
  await owner.client.update({ where: { id: client.id }, data: { allowActive: true } });
  const contact = await owner.clientContact.create({
    data: {
      tenantId,
      clientId: client.id,
      email: `kontakt-${client.id}@example.test`,
      fullName: 'Max Beispiel',
    },
    select: { id: true },
  });
  return { clientId: client.id, contactId: contact.id };
}

export async function createInboxDbFixture(owner: InboxDbOwner): Promise<InboxDbFixture> {
  const { id: tenantId } = await owner.tenant.create({
    data: { slug: `mandantenpost-${randomUUID()}`, name: 'Musterkanzlei' },
    select: { id: true },
  });
  await owner.tenantSetting.create({
    data: { tenantId, key: 'portal.features', value: { clientInbox: true } },
  });
  const adminId = await createInboxStaff(owner, tenantId, { role: 'ADMIN' });
  const caseworkerId = await createInboxStaff(owner, tenantId, {
    role: 'EMPLOYEE',
    inbox: true,
    fullName: 'Erika Beispiel',
  });
  return {
    tenantId,
    adminId,
    caseworkerId,
    ...(await createInboxClient(owner, tenantId, adminId)),
  };
}

export function portalSessionOf(fixture: InboxDbFixture): PortalSession {
  return {
    user: {
      tenantId: fixture.tenantId,
      clientId: fixture.clientId,
      contactId: fixture.contactId,
    },
  } as PortalSession;
}

export function staffSessionOf(
  tenantId: string,
  staffId: string,
  role: 'ADMIN' | 'PARTNER' | 'EMPLOYEE',
  permissions: readonly string[] = [],
): StaffSession {
  return { user: { tenantId, staffId, roles: [role], permissions } } as unknown as StaffSession;
}
