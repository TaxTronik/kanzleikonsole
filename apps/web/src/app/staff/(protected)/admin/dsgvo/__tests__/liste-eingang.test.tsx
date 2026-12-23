// Fachkatalog: DSGVO-REQUEST-DEADLINE-001
//
// Die Liste der DSGVO-Anfragen über die echte Seite: „Eingegangen“ zeigt den
// erfassten Eingangstag, aus dem sich die Frist ergibt, nicht den Tag der
// Erfassung. Der Eingangstag ist eine reine Datumsangabe; die Uhr steht auf
// einem Zeitpunkt, an dem UTC und Berliner Zeit verschiedene Tage zeigen.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: async () => ({ user: { tenantId: 'tenant-1', staffId: 'staff-1' } }),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_context: unknown, run: (tx: unknown) => unknown) =>
    run({ dsgvoRequest: { findMany: h.findMany, count: async () => 1 } }),
}));

import DsgvoPage from '../page';

beforeEach(() => {
  vi.useFakeTimers();
  // 10.12.2026, 00:30 Uhr in Berlin, noch 09.12.2026 in UTC.
  vi.setSystemTime(new Date('2026-12-09T23:30:00.000Z'));
});
afterEach(() => vi.useRealTimers());

it('zeigt unter „Eingegangen“ den Eingangstag einer nacherfassten Anfrage', async () => {
  h.findMany.mockResolvedValue([
    {
      id: 'request-1',
      type: 'ACCESS',
      status: 'RECEIVED',
      subjectName: 'Anna Muster',
      subjectEmail: 'anna@example.test',
      receivedAt: new Date('2026-12-01T00:00:00.000Z'),
      dueDate: new Date('2027-01-04T00:00:00.000Z'),
      createdAt: new Date(),
    },
  ]);

  const html = renderToStaticMarkup(await DsgvoPage({ searchParams: Promise.resolve({}) }));
  const cells = [...html.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((cell) =>
    cell[1]!.replace(/<[^>]*>/g, '').trim(),
  );

  expect(cells.at(-1)).toBe('1.12.2026');
  expect(html).toContain('4.1.2027');
  expect(html).not.toContain('10.12.2026');
});
