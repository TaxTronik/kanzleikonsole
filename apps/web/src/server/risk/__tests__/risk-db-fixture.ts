// =============================================================================
// Fixture der Subsumtions-Suiten gegen PostgreSQL: Kanzlei, Mandant und Personen
// der Workflow-Fixture (Anna Muster mit Vollzugriff, Max Beispiel ohne
// Schreibrecht) samt einer Subsumtion mit einer Markierung.
// =============================================================================

import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { TenantContext } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
import {
  workflowDbFixture,
  type WorkflowDbFixture,
} from '@/server/workflows/__tests__/workflow-db-fixture';

export const SACHVERHALT = 'Die Gesellschaft zahlt eine verdeckte Gewinnausschüttung.';

export interface RiskDbFixture extends WorkflowDbFixture {
  ctx: TenantContext;
  /** Sitzung von Max Beispiel: Mandantenzugriff, aber kein Schreibrecht. */
  kollegeSession: StaffSession;
  kollegeCtx: TenantContext;
  analyse(data?: Partial<Prisma.RiskAnalysisUncheckedCreateInput>): Promise<{ id: string }>;
  markierung(
    analysisId: string,
    data?: Partial<Prisma.RiskMarkingUncheckedCreateInput>,
  ): Promise<{ id: string }>;
  /** Rechercheauftrag wie aus der Delegation: Ticket samt Verweis der Markierung. */
  rechercheauftrag(
    markingId: string,
    zustaendig: { ticket: string; markierung: string },
    data?: Partial<Prisma.ClientReminderUncheckedCreateInput>,
  ): Promise<{ id: string }>;
  /** Bindet einen Archivverweis; ab dann ist die Subsumtion schreibgeschützt. */
  archivieren(analysisId: string): Promise<void>;
}

export async function riskDbFixture(): Promise<RiskDbFixture> {
  const f = await workflowDbFixture();
  const context = (actorId: string): TenantContext => ({
    tenantId: f.tenantId,
    actorId,
    actorType: 'STAFF',
  });
  return {
    ...f,
    ctx: context(f.staffId),
    kollegeCtx: context(f.kollegeId),
    kollegeSession: {
      user: {
        tenantId: f.tenantId,
        staffId: f.kollegeId,
        name: 'Max Beispiel',
        roles: ['EMPLOYEE'],
        permissions: [],
      },
    } as unknown as StaffSession,
    analyse: (data = {}) =>
      f.owner.riskAnalysis.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          sourceText: SACHVERHALT,
          title: 'Gewinnausschüttung',
          textHash: createHash('sha256').update(SACHVERHALT, 'utf8').digest('hex'),
          katalogVersion: 'test',
          engineVersion: 'test',
          createdById: f.staffId,
          ...data,
        },
        select: { id: true },
      }),
    markierung: (analysisId, data = {}) =>
      f.owner.riskMarking.create({
        data: {
          tenantId: f.tenantId,
          analysisId,
          start: 28,
          end: 56,
          matchedText: 'verdeckte Gewinnausschüttung',
          herkunft: 'WOERTLICH',
          begriff: 'Verdeckte Gewinnausschüttung',
          normAnker: ['§ 8 KStG'],
          ...data,
        },
        select: { id: true },
      }),
    rechercheauftrag: async (markingId, zustaendig, data = {}) => {
      const ticket = await f.owner.clientReminder.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          subject: 'Risiko-Recherche: Verdeckte Gewinnausschüttung',
          dueDate: new Date('2027-01-15'),
          originRiskMarkingId: markingId,
          createdByStaff: f.staffId,
          assignees: { create: { staffId: zustaendig.ticket } },
          ...data,
        },
        select: { id: true },
      });
      await f.owner.riskMarking.update({
        where: { id: markingId },
        data: { reminderId: ticket.id, verantwortlichId: zustaendig.markierung },
      });
      return ticket;
    },
    archivieren: async (analysisId) => {
      await f.owner.riskAnalysis.update({
        where: { id: analysisId },
        data: {
          archivedAt: new Date(),
          archiveBucket: 'gobd',
          archiveKey: `tenants/${f.tenantId}/gobd/${analysisId}.json.gz`,
        },
      });
    },
  };
}
