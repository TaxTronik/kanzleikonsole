// @vitest-environment jsdom
// Fachkatalog: WORKFLOW-DEPENDENCY-001
// Veranlagungsjahr auf der Seite der Workflow-Abhängigkeiten: Mitgesendet wird das
// bestätigte Jahr, das beim Beginn der Eingabe galt. Hat es inzwischen jemand anderes
// geändert, weist der Dienst das Speichern ab, statt es zu überschreiben.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ items: [] as unknown[], assign: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) => run({}),
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: vi.fn() }));
vi.mock('@/server/mandate-expansion/service', () => ({
  DEPENDENCY_ITEM_LIMIT: 1000,
  loadDependenciesTx: async () => ({
    clients: [{ id: 'mandant', name: 'Max Beispiel GmbH' }],
    items: h.items,
    predecessorOptions: [],
    successorOptions: [],
    truncated: false,
    dependencies: [],
    hiddenDependencies: [],
    anonymizedDependencies: [],
  }),
}));
vi.mock('../common', () => ({
  expansionPage: async () => ({ ctx: {}, session: {} }),
  ExpansionNavigation: () => null,
}));
vi.mock('../actions', () => ({
  assignWorkflowYearAction: h.assign,
  changeDependencyAction: vi.fn(),
}));

import DependenciesPage from '../dependencies/page';

const seite = () => DependenciesPage({ searchParams: Promise.resolve({}) });

const workflow = (id: string, assessmentYear: number | null) => ({
  id: `schritt-${id}`,
  title: 'Abgabe',
  instanceId: id,
  instance: { clientId: 'mandant', name: `Workflow ${id}`, assessmentYear },
});
const year = (id: string) => screen.getByLabelText<HTMLInputElement>(new RegExp(`Workflow ${id}`));
async function send(id: string) {
  await act(async () => void fireEvent.submit(year(id).form!));
  const data = h.assign.mock.calls.at(-1)![1] as FormData;
  return [data.get('expectedYear'), data.get('year')];
}

afterEach(cleanup);

it('überschreibt mit einer offenen Eingabe kein inzwischen bestätigtes Jahr', async () => {
  h.assign.mockResolvedValue({ ok: true });
  h.items = [workflow('A', null), workflow('B', null)];
  const view = render(await seite());
  fireEvent.change(year('A'), { target: { value: '2025' } });
  fireEvent.change(year('B'), { target: { value: '2023' } });
  expect(await send('B')).toEqual(['', '2023']);

  // Der Neuaufbau nach dem Speichern von B bringt das fremde Jahr zu A mit.
  h.items = [workflow('A', 2024), workflow('B', 2023)];
  view.rerender(await seite());
  expect(await send('A')).toEqual(['', '2025']);
  // B: gespeichertes Jahr und Meldung stehen weiter da, die nächste Änderung geht durch.
  expect(year('B').form!.textContent).toContain('Gespeichert.');
  fireEvent.change(year('B'), { target: { value: '2022' } });
  expect(await send('B')).toEqual(['2023', '2022']);
});

it('übernimmt ein fremdes Jahr, solange das Feld unberührt ist', async () => {
  h.assign.mockResolvedValue({ ok: true });
  h.items = [workflow('A', null)];
  const view = render(await seite());
  h.items = [workflow('A', 2024)];
  view.rerender(await seite());
  expect(await send('A')).toEqual(['2024', '2024']);
});
