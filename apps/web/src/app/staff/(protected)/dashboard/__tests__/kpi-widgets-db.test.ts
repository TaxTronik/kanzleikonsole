// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Die Kennzahl-Kacheln zählen denselben Bestand, den die verlinkten Listen der
// Person zeigen: gesperrte Mandanten zählen weder selbst noch über Dokumente,
// Telefonzettel oder Workflows mit. Gegen echtes PostgreSQL über die App-Rolle;
// läuft nur mit DB_TESTS=1.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import type { StaffSession } from '@/server/auth/staff';
import type { WidgetType } from '@/server/dashboard/widgets';
import type { RenderCtx } from '../widgets/_shared';

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));

dbSuite('Dashboard-Kennzahlen gegen PostgreSQL', () => {
  let db: typeof import('@taxtronik/db');
  let owner: typeof import('@taxtronik/db/owner-client').prismaOwner;
  let tenantId = '';
  let adminId = '';
  let employeeId = '';
  let vertraulichId = '';

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    tenantId = (
      await owner.tenant.create({
        data: { slug: `kpi-${randomUUID()}`, name: 'Kennzahlen' },
      })
    ).id;
    const person = async (role: 'ADMIN' | 'EMPLOYEE') =>
      (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: `${randomUUID()}@example.test`,
            fullName: 'Anna Muster',
            passwordHash: 'unused',
            roles: { create: { role } },
          },
        })
      ).id;
    adminId = await person('ADMIN');
    employeeId = await person('EMPLOYEE');
    const template = await owner.workflowTemplate.create({
      data: { tenantId, name: 'Abschluss', createdByStaff: adminId },
    });

    const bestand = async (clientId: string | null) => {
      await owner.phoneNote.create({
        data: {
          tenantId,
          clientId,
          callerName: 'Anruf',
          subject: 'Rückruf',
          body: 'Bitte zurückrufen',
          takenByStaff: adminId,
        },
      });
      // Nur die Zählung ist Gegenstand: Beleg ohne den GwG-Aktivierungsweg anlegen.
      await ohneSchutztrigger(async (tx) => {
        await tx.document.create({
          data: {
            tenantId,
            clientId,
            title: 'Beleg',
            classification: 'GENERAL',
            mimeType: 'application/pdf',
          },
        });
      });
      if (clientId) {
        await owner.workflowInstance.create({
          data: {
            tenantId,
            clientId,
            templateId: template.id,
            name: 'Abschluss',
            status: 'ACTIVE',
            startedByStaff: adminId,
          },
        });
      }
    };
    for (const vertraulich of [false, true, true]) {
      const client = await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH', vertraulich },
      });
      if (vertraulich) vertraulichId = client.id;
      await bestand(client.id);
    }
    // Ohne Mandant: bleibt wie in den Listen für alle sichtbar.
    await bestand(null);
  });

  beforeEach(async () => {
    (await import('@/server/dashboard/document-count')).resetDocumentCountCache();
  });

  afterAll(async () => {
    if (tenantId) await owner.tenant.delete({ where: { id: tenantId } });
    await db.prisma.$disconnect();
  });

  function session(staffId: string, role: 'ADMIN' | 'EMPLOYEE'): StaffSession {
    return {
      user: { tenantId, staffId, roles: [role], permissions: [] },
    } as unknown as StaffSession;
  }

  async function kacheln(staffId: string, role: 'ADMIN' | 'EMPLOYEE') {
    const { accessibleClientsWhereFor } = await import('@/server/auth/rbac');
    const { renderWidget } = await import('../widgets');
    return db.withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, async (tx) => {
      const clientAccess = await accessibleClientsWhereFor(tx, session(staffId, role));
      const zahl = async (type: WidgetType) => {
        const html = renderToStaticMarkup(
          await renderWidget(type, {
            tx: tx as RenderCtx['tx'],
            tenantId,
            staffId,
            modules: {} as RenderCtx['modules'],
            clientAccess,
          }),
        );
        return Number(/tabular-nums">(?:<span[^>]*>)?([\d.]+)/.exec(html)?.[1]?.replace('.', ''));
      };
      return {
        mandanten: await zahl('kpi_clients'),
        dokumente: await zahl('kpi_documents'),
        telefonzettel: await zahl('kpi_unread_notes'),
        workflows: await zahl('kpi_open_workflows'),
      };
    });
  }

  it('zählen für die Leitung den ganzen Bestand', async () => {
    expect(await kacheln(adminId, 'ADMIN')).toEqual({
      mandanten: 3,
      dokumente: 4,
      telefonzettel: 4,
      workflows: 3,
    });
  });

  it('zählen ohne Zuordnung nur den sichtbaren Bestand, wie die verlinkten Listen', async () => {
    const zahlen = await kacheln(employeeId, 'EMPLOYEE');
    expect(zahlen).toEqual({ mandanten: 1, dokumente: 2, telefonzettel: 2, workflows: 1 });

    const { accessibleClientsWhereFor } = await import('@/server/auth/rbac');
    const { clientListWhere, parseClientListFilters } = await import('../../clients/list-query');
    const liste = await db.withTenantContext(
      { tenantId, actorId: employeeId, actorType: 'STAFF' },
      async (tx) =>
        tx.client.count({
          where: clientListWhere(
            parseClientListFilters({}),
            employeeId,
            await accessibleClientsWhereFor(tx, session(employeeId, 'EMPLOYEE')),
          ),
        }),
    );
    expect(zahlen.mandanten).toBe(liste);
  });

  it('zählen einen vertraulichen Mandanten ab der Zuordnung mit', async () => {
    await owner.clientResponsibility.create({
      data: { tenantId, clientId: vertraulichId, staffId: employeeId, role: 'HAUPTBEARBEITER' },
    });
    expect(await kacheln(employeeId, 'EMPLOYEE')).toEqual({
      mandanten: 2,
      dokumente: 3,
      telefonzettel: 3,
      workflows: 2,
    });
  });
});
