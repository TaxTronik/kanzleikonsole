// Fachkatalog: ACCESS-SEARCH-SCOPE-001, ACCESS-CLIENT-MODE-001
// =============================================================================
// Die Seiten der Steuertermin-Listen ergeben zusammen genau die ganze Liste in ihrer
// Reihenfolge, auch wenn viele Termine auf einen Tag fallen (PostgreSQL, App-Rolle, RLS).
// =============================================================================

import { randomUUID } from 'node:crypto';
import { beforeAll, expect, it } from 'vitest';
import type { TaxDeadlineStatus } from '@prisma/client';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import {
  OVERDUE_PAGE_SIZE,
  UPCOMING_PAGE_SIZE,
  UPCOMING_STATUSES,
  loadDeadlineListTx,
} from '../_list-data';

const STATUS: TaxDeadlineStatus[] = ['OVERDUE', ...UPCOMING_STATUSES, 'DONE', 'SKIPPED'];

dbSuite('Seiten der Steuertermin-Listen', () => {
  let tenantId: string;
  let staffId: string;

  beforeAll(async () => {
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `terminliste-${suffix}`, name: 'Musterkanzlei' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `terminliste-${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'EMPLOYEE' } },
        },
      })
    ).id;
    const mandanten = await owner.client.createManyAndReturn({
      data: [false, true].map((vertraulich) => ({
        tenantId,
        kind: 'JURPERS' as const,
        name: 'Beispiel GmbH',
        vertraulich,
      })),
      select: { id: true, vertraulich: true },
    });
    // Ungleich verteilt: Seitengrenzen fallen mitten in einen Tag und genau auf sein Ende.
    await owner.taxDeadline.createMany({
      data: mandanten.flatMap(({ id: clientId, vertraulich }) =>
        Array.from({ length: vertraulich ? 60 : 1_400 }, (_, i) => {
          const status = STATUS[i % 7]!;
          const tag = i % 3 === 0 ? 10 : 1 + ((i * i) % 25);
          return {
            tenantId,
            clientId,
            kind: 'USTA_MONATLICH' as const,
            period: `P${i}`,
            dueDate: new Date(Date.UTC(2027, i % 2, tag)),
            status,
            completedAt: status === 'DONE' && i % 2 === 0 ? new Date() : null,
          };
        }),
      ),
    });
  });

  it('ergeben zusammen die ganze Liste, die Zähler ihre Länge', async () => {
    const gelesen = await withTenantContext(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      async (tx: TxClient) => {
        const alle = (where: object) =>
          tx.taxDeadline.findMany({
            where: { tenantId, ...where },
            orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
            select: { id: true },
          });
        const overdue: string[] = [];
        const upcoming: string[] = [];
        let letzte = await loadDeadlineListTx(tx, {}, { overdue: 1, upcoming: 1 });
        for (let page = 1; page <= 5; page++) {
          letzte = await loadDeadlineListTx(tx, {}, { overdue: page, upcoming: page });
          if (letzte.pages.overdue === page) overdue.push(...letzte.overdue.map(({ id }) => id));
          if (letzte.pages.upcoming === page) upcoming.push(...letzte.upcoming.map(({ id }) => id));
        }
        return {
          overdue,
          upcoming,
          zaehler: [letzte.overdueCount, letzte.upcomingCount, letzte.doneCount],
          soll: {
            overdue: (await alle({ status: 'OVERDUE' })).map(({ id }) => id),
            upcoming: (await alle({ status: { in: [...UPCOMING_STATUSES] } })).map(({ id }) => id),
            done: (await alle({ status: 'DONE', completedAt: { not: null } })).length,
          },
        };
      },
    );
    expect(gelesen.soll.overdue).toHaveLength(200);
    expect(gelesen.soll.overdue.length).toBeGreaterThan(OVERDUE_PAGE_SIZE);
    expect(gelesen.soll.upcoming).toHaveLength(800);
    expect(gelesen.soll.upcoming.length).toBeGreaterThan(3 * UPCOMING_PAGE_SIZE);
    expect(gelesen.overdue).toEqual(gelesen.soll.overdue);
    expect(gelesen.upcoming).toEqual(gelesen.soll.upcoming);
    expect(gelesen.zaehler).toEqual([200, 800, gelesen.soll.done]);
  });
});
