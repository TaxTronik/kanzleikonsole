// @vitest-environment jsdom
// Fachkatalog: DSGVO-REQUEST-DEADLINE-001
// Liste der DSGVO-Anfragen: überfällig erst nach dem Berliner Fristtag.
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: async () => ({ user: { tenantId: 'tenant-1', staffId: 'staff-1' } }),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({ dsgvoRequest: { findMany: h.findMany, count: async () => 1 } }),
}));

import DsgvoPage from '../page';

afterEach(() => {
  vi.useRealTimers();
});

describe('Frist in der Liste der DSGVO-Anfragen', () => {
  // Um 23:30 Uhr UTC am 20.12. ist in Berlin bereits der 21.12.
  it.each([
    ['gestern', '2026-12-20', '2026-12-20T23:30:00.000Z', true],
    ['heute', '2026-12-21', '2026-12-20T23:30:00.000Z', false],
    ['heute', '2026-12-21', '2026-12-21T12:00:00.000Z', false],
    ['morgen', '2026-12-22', '2026-12-21T22:30:00.000Z', false],
  ])('%s (%s) um %s: überfällig %s', async (_tag, faellig, jetzt, erwartet) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(jetzt) });
    h.findMany.mockResolvedValue([
      {
        id: 'request-1',
        type: 'ACCESS',
        status: 'IN_PROGRESS',
        subjectName: 'Anna Muster',
        subjectEmail: 'anna.muster@example.test',
        receivedAt: new Date('2026-11-21T00:00:00.000Z'),
        dueDate: new Date(`${faellig}T00:00:00.000Z`),
      },
    ]);
    render(await DsgvoPage({ searchParams: Promise.resolve({}) }));
    const [, , , frist] = screen.getAllByRole('cell');
    expect(frist!.className.includes('text-red-700')).toBe(erwartet);
  });
});
