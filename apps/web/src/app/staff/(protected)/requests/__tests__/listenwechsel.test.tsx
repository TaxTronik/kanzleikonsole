// @vitest-environment jsdom
// Fachkatalog: REQ-LIFECYCLE-001
// Seiten-, Filter- und Statuswechsel ändern nur die Suchparameter; Next lässt die
// Seite dabei montiert. Filterfelder und die Auswahl zum gesammelten Schließen
// dürfen den alten Stand nicht mitnehmen.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  close: vi.fn(),
  tx: {} as Record<string, unknown>,
}));
vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: async () => ({ user: { tenantId: 'tenant', staffId: 'staff' } }),
}));
vi.mock('@/server/auth/rbac', () => ({ accessibleClientsWhereFor: async () => ({}) }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) => run(h.tx),
}));
vi.mock('@/server/request-creation-options', () => ({
  readRequestCreationOptionsTx: async () => ({ requestTemplates: [], requestFormTemplates: [] }),
}));
vi.mock('@/app/staff/(protected)/clients/[id]/requests/actions', () => ({
  createQuickRequestAction: vi.fn(),
}));
vi.mock('@/components/quick-request-dialog', () => ({ QuickRequestDialog: () => null }));
vi.mock('@/components/ui/modal', () => ({ confirmDialog: async () => true }));
vi.mock('../bulk-actions', () => ({ bulkCloseRequestsAction: h.close }));

import RequestsOverviewPage from '../page';

const zeile = (id: string, status = 'OPEN') => ({
  id,
  status,
  title: `Anforderung ${id}`,
  priority: 'NORMAL',
  dueAt: null,
  client: { id: 'client', name: 'Max Beispiel GmbH', datevNo: null, addisonNo: null },
});

async function seite(params: Record<string, string>, ids: string[]) {
  h.rows = ids.map((id) => zeile(id));
  return RequestsOverviewPage({ searchParams: Promise.resolve(params) });
}

const haken = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLInputElement>('[data-bulk-id]')]
    .filter((el) => el.checked)
    .map((el) => el.dataset['bulkId']);
const anhaken = (container: HTMLElement, id: string) =>
  fireEvent.click(container.querySelector(`[data-bulk-id="${id}"]`)!);

beforeEach(() => {
  h.close.mockReset();
  h.tx['request'] = { findMany: async () => h.rows, count: async () => 220 };
  h.tx['requestResponse'] = { groupBy: async () => [] };
});

describe('Anforderungsliste bei Wechsel der Suchparameter', () => {
  it('setzt Sortierung, Reihenfolge und Häkchen nach „Reset“ zurück', async () => {
    const { container, rerender } = render(
      await seite({ q: 'Beleg', sort: 'due', dir: 'asc', mine: '1' }, ['a1']),
    );
    const gesendet = () => Object.fromEntries(new FormData(container.querySelector('form')!));
    expect(gesendet()).toEqual({ q: 'Beleg', sort: 'due', dir: 'asc', mine: '1' });
    rerender(await seite({}, ['a1']));
    expect(gesendet()).toEqual({ q: '', sort: 'created', dir: 'desc' });
  });

  it('verwirft die Auswahl beim Blättern', async () => {
    const { container, rerender } = render(await seite({}, ['a1', 'a2']));
    anhaken(container, 'a1');
    anhaken(container, 'a2');
    expect(screen.getByText('2 ausgewählt')).toBeTruthy();

    rerender(await seite({ page: '2' }, ['b1', 'b2']));
    expect(screen.queryByText(/ausgewählt/)).toBeNull();
    anhaken(container, 'b1');
    h.close.mockResolvedValue({ ok: true });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '1 schließen' })));
    expect(h.close).toHaveBeenCalledWith({ ids: ['b1'] });
  });

  it('behält beim Blättern den Tastaturfokus auf der Seitennavigation', async () => {
    const { rerender } = render(await seite({ page: '2' }, ['a1']));
    const weiter = screen.getByRole('link', { name: /Weiter|Nächste/ });
    weiter.focus();
    rerender(await seite({ page: '3' }, ['b1']));
    expect(document.activeElement).toBe(weiter);
  });

  it('zeigt nach einem Filterwechsel keine Häkchen ohne Auswahl', async () => {
    const { container, rerender } = render(await seite({}, ['a1', 'a2']));
    anhaken(container, 'a1');
    rerender(await seite({ status: 'OPEN' }, ['a1']));
    expect(haken(container)).toEqual([]);
    expect(screen.queryByText(/ausgewählt/)).toBeNull();
  });

  it('nimmt Anforderungen, die aus der Liste fallen, aus der Auswahl', async () => {
    const { container, rerender } = render(await seite({}, ['a1', 'a2']));
    anhaken(container, 'a1');
    anhaken(container, 'a2');
    rerender(await seite({}, ['a2', 'a3']));
    expect(haken(container)).toEqual(['a2']);
    expect(screen.getByText('1 ausgewählt')).toBeTruthy();
  });

  it('behält nach einem Teilerfolg die nicht geschlossenen samt Begründung', async () => {
    const { container, rerender } = render(await seite({}, ['a1', 'a2']));
    anhaken(container, 'a1');
    anhaken(container, 'a2');
    h.close.mockResolvedValue({
      ok: false,
      error: '1 Anforderung nicht geschlossen',
      failed: [{ id: 'a2', title: 'Anforderung a2', reason: 'Bereits geschlossen' }],
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '2 schließen' })));
    rerender(await seite({}, ['a2', 'a3']));
    expect(screen.getByText('1 ausgewählt')).toBeTruthy();
    expect(haken(container)).toEqual(['a2']);
    expect(screen.getByText(/Bereits geschlossen/)).toBeTruthy();
  });

  it('nennt die Begründung auch, wenn keine schließbare Anforderung übrig bleibt', async () => {
    const { container, rerender } = render(await seite({}, ['a1', 'a2']));
    anhaken(container, 'a1');
    anhaken(container, 'a2');
    h.close.mockResolvedValue({
      ok: false,
      error: '1 Anforderung nicht geschlossen',
      failed: [{ id: 'a2', title: 'Anforderung a2', reason: 'Bereits geschlossen' }],
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '2 schließen' })));
    rerender(await seite({}, []));
    expect(screen.getByRole('alert').textContent).toBe('1 Anforderung nicht geschlossen');
    expect(screen.getByText(/Bereits geschlossen/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /schließen|auswählen/ })).toBeNull();
  });

  it('zeigt ohne schließbare Anforderung und ohne Meldung keine Leiste', async () => {
    render(await seite({}, []));
    expect(screen.queryByRole('button', { name: /schließen|auswählen/ })).toBeNull();
  });
});
