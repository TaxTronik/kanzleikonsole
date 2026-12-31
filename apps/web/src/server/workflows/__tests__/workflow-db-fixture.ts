// =============================================================================
// Fixture der Workflow-Suiten gegen PostgreSQL: Kanzlei mit zwei Personen,
// freigegebener Mandant mit bestätigtem Kontakt, Workflow-Schritte je Art.
//
// Der synthetische Tenant bleibt nach dem Lauf in der Wegwerf-Datenbank: Seine
// Audit-Zeilen sind append-only (wie bulk-actions-db.test.ts). Offene Aufträge
// räumt `close` ab: Mit DB_TEST_WORKERS=1 laufen danach auch Worker-Suiten auf
// derselben Datenbank, und deren Läufe holen Aufträge aller Kanzleien ab.
// =============================================================================

import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { PrismaClient } from '@taxtronik/db';
import type { WorkflowStepKind } from '@/lib/workflow-step-kinds';
import type { StaffSession } from '@/server/auth/staff';

export interface WorkflowDbFixture {
  owner: PrismaClient;
  tenantId: string;
  staffId: string;
  kollegeId: string;
  clientId: string;
  session: StaffSession;
  /** Legt einen Vorgang mit diesem Schritt und einem offenen Folgeschritt an. */
  schritt(
    kind: WorkflowStepKind,
    config: object,
    data?: Partial<Prisma.WorkflowItemUncheckedCreateInput>,
  ): Promise<{ id: string; instanceId: string }>;
  item(id: string): ReturnType<PrismaClient['workflowItem']['findUniqueOrThrow']>;
  audits(resourceId: string): Promise<Array<{ action: string; after: unknown }>>;
  close(): Promise<void>;
}

export async function workflowDbFixture(): Promise<WorkflowDbFixture> {
  const { createVerifiedLegalEntityGwgFixture } = await import('@taxtronik/db/testing/gwg-fixture');
  const { prisma: app } = await import('@taxtronik/db');
  const { prismaOwner: owner } = await import('@taxtronik/db/owner-client');
  const suffix = randomUUID();
  const { id: tenantId } = await owner.tenant.create({
    data: { slug: `workflow-db-${suffix}`, name: 'Kanzlei Beispiel' },
  });
  const person = async (fullName: string, role: 'ADMIN' | 'EMPLOYEE') =>
    (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName,
          passwordHash: 'x',
          roles: { create: { role } },
        },
      })
    ).id;
  const staffId = await person('Anna Muster', 'ADMIN');
  const kollegeId = await person('Max Beispiel', 'EMPLOYEE');
  await owner.tenantSetting.create({
    data: {
      tenantId,
      key: 'modules',
      value: { yearEndCampaigns: true, forms: true, workflows: true },
    },
  });
  const { id: clientId } = await owner.client.create({
    data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' },
  });
  await createVerifiedLegalEntityGwgFixture(owner, { tenantId, clientId, verifiedBy: staffId });
  await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
  await owner.clientContact.create({
    data: {
      tenantId,
      clientId,
      fullName: 'Erika Beispiel',
      email: `kontakt-${suffix}@example.test`,
      lastLoginAt: new Date(),
    },
  });

  return {
    owner,
    tenantId,
    staffId,
    kollegeId,
    clientId,
    session: {
      user: { tenantId, staffId, name: 'Anna Muster', roles: ['ADMIN'], permissions: [] },
    } as unknown as StaffSession,
    schritt: async (kind, config, data = {}) => {
      const instance = await owner.workflowInstance.create({
        data: {
          tenantId,
          clientId,
          name: 'Vorgang',
          startedByStaff: staffId,
          // Hält den Vorgang nach dem Abschluss des geprüften Schritts aktiv.
          items: { create: { position: 2, title: 'Folgeschritt' } },
        },
      });
      return owner.workflowItem.create({
        data: {
          instanceId: instance.id,
          position: 1,
          title: 'Unterlagen',
          kind,
          config,
          ...data,
        },
        select: { id: true, instanceId: true },
      });
    },
    item: (id) => owner.workflowItem.findUniqueOrThrow({ where: { id } }),
    audits: (resourceId) =>
      owner.auditLog.findMany({
        where: { tenantId, resourceId },
        orderBy: { id: 'asc' },
        select: { action: true, after: true },
      }),
    close: async () => {
      try {
        await owner.workflowN8nDispatch.deleteMany({ where: { tenantId, enqueuedAt: null } });
        await owner.n8nOutbox.deleteMany({ where: { tenantId, status: 'PENDING' } });
        await owner.mailOutbox.deleteMany({ where: { tenantId, status: 'QUEUED' } });
      } finally {
        await Promise.all([owner.$disconnect(), app.$disconnect()]);
      }
    },
  };
}
