// Fachkatalog: TAX-CONTROL-STATUS-001, TAX-DEADLINE-AUTOREQUEST-001
//
// Zahl der überfälligen Anforderungen in den Auswertungen gegen PostgreSQL
// (App-Rolle): Automatische Anforderungen stehen auf 00:00 Uhr UTC ihres
// Fälligkeitstags und dürfen an diesem Tag noch nicht als überfällig zählen.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prismaOwner as owner, withTenantContext } from '@taxtronik/db';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../../../packages/db/src/__tests__/gwg-test-fixture';
import { loadReports } from '../data';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Auswertungen: überfällige Anforderungen', () => {
  let tenantId = '';
  let staffId = '';

  beforeAll(async () => {
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `rep-due-${suffix}`, name: 'Musterkanzlei' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `rep-due-${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    const clientId = (
      await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' },
      })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, { tenantId, clientId, verifiedBy: staffId });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    await owner.request.create({
      data: {
        tenantId,
        clientId,
        title: 'USt-Voranmeldung (monatlich) 2026-12 bis 11.1.2027',
        description: 'Bitte stellen Sie die Unterlagen bereit.',
        createdByStaff: staffId,
        dueAt: new Date('2027-01-11T00:00:00.000Z'),
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['am Fälligkeitstag um 09:00 Uhr', '2027-01-11T08:00:00.000Z', 0],
    ['am Fälligkeitstag um 23:59 Uhr', '2027-01-11T22:59:00.000Z', 0],
    ['am Folgetag um 00:30 Uhr (23:30 UTC)', '2027-01-11T23:30:00.000Z', 1],
    ['am Folgetag um 09:00 Uhr', '2027-01-12T08:00:00.000Z', 1],
  ])('%s', async (_fall, uhr, anzahl) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(uhr));
    const { overdueRequests } = await withTenantContext(
      { tenantId, actorId: staffId, actorType: 'STAFF' },
      (tx) => loadReports(tx, false, {}),
    );
    expect(overdueRequests).toBe(anzahl);
  });
});
