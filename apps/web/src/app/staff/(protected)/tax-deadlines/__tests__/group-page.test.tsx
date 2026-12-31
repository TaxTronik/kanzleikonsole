// @vitest-environment jsdom
// Fachkatalog: TAX-CONTROL-STATUS-001
// Rendert die Mandantenliste einer Termin-Gruppe gegen eine nachgebildete
// Tenant-Tx: Mandanten derselben Art und Periode haben je nach Dauerfrist oder
// Beratung verschiedene Fälligkeiten.
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: vi.fn(async () => ({
    user: { tenantId: 'tenant-1', staffId: 'staff-1', roles: ['STAFF'] },
  })),
}));
vi.mock('@/server/settings/module-page', () => ({
  requireStaffModulePage: vi.fn(async () => ({})),
}));
vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: vi.fn(async () => ({})) }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: vi.fn(async (_ctx: unknown, fn: (t: unknown) => unknown) =>
    fn({ taxDeadline: { findMany: h.findMany } }),
  ),
}));
vi.mock('@/components/action-form', () => ({
  ActionForm: ({ children }: { children: ReactNode }) => <form>{children}</form>,
}));
vi.mock('../actions', () => ({
  markDeadlineDoneAction: vi.fn(),
  markDeadlinesDoneAction: vi.fn(),
  suppressAutoRequestAction: vi.fn(),
  suppressDeadlinesAction: vi.fn(),
  unsuppressAutoRequestAction: vi.fn(),
}));

import TaxDeadlineGroupPage from '../group/page';

function termin(name: string, dueDate: string, status = 'PLANNED') {
  return {
    id: `termin-${name}`,
    status,
    requestId: null,
    completedAt: null,
    staffNotifiedAt: null,
    autoRequestSuppressedAt: null,
    autoRequestNotificationStatus: null,
    autoRequestNotificationAttemptCount: 0,
    autoRequestNotificationEscalatedAt: null,
    dueDate: new Date(`${dueDate}T00:00:00.000Z`),
    client: { id: `client-${name}`, name },
    config: { active: true, autoRequest: false, reminderDaysBefore: 14, staffLeadDays: 5 },
  };
}

async function seite() {
  render(
    await TaxDeadlineGroupPage({
      searchParams: Promise.resolve({ kind: 'USTA_MONATLICH', period: '2026-12' }),
    }),
  );
}
const kopf = () => screen.getByText(/^Periode 2026-12/).textContent;
const zeile = (name: string) => screen.getByText(name).closest('tr')!.textContent;

describe('Steuertermine einer Gruppe', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-22T09:00:00.000Z'), toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('nennt je Mandant die eigene Fälligkeit und im Kopf den Zeitraum', async () => {
    h.findMany.mockResolvedValue([
      termin('Mit Dauerfrist GmbH', '2027-03-10'),
      termin('Ohne Dauerfrist GmbH', '2027-02-10'),
    ]);
    await seite();
    expect(kopf()).toBe(
      'Periode 2026-12 · verschiedene Fälligkeiten vom 10.2.2027 bis 10.3.2027 · 2 Mandanten',
    );
    expect(zeile('Ohne Dauerfrist GmbH')).toContain('fällig am 10.2.2027');
    expect(zeile('Mit Dauerfrist GmbH')).toContain('fällig am 10.3.2027');
  });

  it('nennt ein gemeinsames Datum im Kopf und trotzdem in jeder Zeile, auch der erledigten', async () => {
    h.findMany.mockResolvedValue([
      termin('Anna Muster', '2027-02-10', 'OVERDUE'),
      termin('Max Beispiel GmbH', '2027-02-10', 'DONE'),
    ]);
    await seite();
    expect(kopf()).toBe('Periode 2026-12 · fällig am 10.2.2027 · 2 Mandanten');
    expect(zeile('Anna Muster')).toContain('fällig am 10.2.2027');
    expect(zeile('Max Beispiel GmbH')).toContain('fällig am 10.2.2027');
  });

  // Sechs Spalten sind breiter als ein Tablet; abgeschnitten wären Status und Knöpfe.
  it('lässt eine zu breite Liste scrollen', async () => {
    h.findMany.mockResolvedValue([termin('Anna Muster', '2027-02-10')]);
    await seite();
    const karte = screen.getByRole('table').parentElement!;
    expect([...karte.classList]).toContain('overflow-x-auto');
    expect([...karte.classList]).not.toContain('overflow-hidden');
  });

  it('zeigt eine leere Gruppe ohne Fälligkeit', async () => {
    h.findMany.mockResolvedValue([]);
    await seite();
    expect(kopf()).toBe('Periode 2026-12 · 0 Mandanten');
  });
});
