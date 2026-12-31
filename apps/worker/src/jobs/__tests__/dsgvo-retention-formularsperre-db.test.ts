// Fachkatalog: DSGVO-OPERATIONAL-RETENTION-001, REQ-LIFECYCLE-001
//
// purgeRequests behält request_id am Formular als nicht auflösbaren Verweis,
// damit es im Portal zu bleibt. Gegen PostgreSQL, nur mit DB_TESTS=1.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {}, queues: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
  deleteTenantFixtures,
} from '../../__tests__/app-role-db';
import { prismaOwner } from '../../prisma-owner';
import { processors } from './mocks/bullmq';
import '../dsgvo-retention';

dbSuite('Formular nach dem Löschlauf', () => {
  let tenantId = '';
  let staffId = '';
  let clientId = '';
  beforeAll(async () => {
    tenantId = await createTenantFixture(prismaOwner, 'formularsperre');
    staffId = await createStaffFixture(prismaOwner, tenantId, { name: 'Muster' });
    clientId = await createActiveClientFixture(prismaOwner, tenantId, staffId, 'Beispiel');
  });
  afterAll(async () => {
    await deleteTenantFixtures(prismaOwner, [tenantId]);
    await prismaOwner.$disconnect();
  });

  it('request_id bleibt nach dem Löschen der Anforderung stehen', async () => {
    const { id: templateId } = await prismaOwner.formTemplate.create({
      data: { tenantId, name: 'Checkliste', createdByStaff: staffId },
    });
    const { id } = await prismaOwner.formSubmission.create({
      data: { tenantId, clientId, templateId, name: 'Checkliste', createdByStaff: staffId },
    });
    const { id: requestId } = await prismaOwner.request.create({
      data: {
        tenantId,
        clientId,
        title: 'Checkliste',
        description: '',
        status: 'CLOSED',
        closedAt: new Date('2015-05-01'),
        createdByStaff: staffId,
        formSubmissionId: id,
      },
    });
    await prismaOwner.formSubmission.update({ where: { id }, data: { requestId } });

    const lauf = [...processors.entries()].find(([name]) => /retention/.test(name));
    await lauf![1]({ data: {} });

    expect(await prismaOwner.request.count({ where: { id: requestId } })).toBe(0);
    expect(
      await prismaOwner.formSubmission.findUniqueOrThrow({
        where: { id },
        select: { status: true, requestId: true },
      }),
    ).toEqual({ status: 'PENDING', requestId });
  });
});
