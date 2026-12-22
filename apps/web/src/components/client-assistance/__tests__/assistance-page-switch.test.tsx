// @vitest-environment jsdom
// Fachkatalog: CLIENT-ASSISTANCE-001
// Wechsel zwischen Vorgängen oder Fassungen: Prüfentscheidung, Vermerk, Dateiwahl
// und Bestätigung gelten nur für die Fassung, zu der sie eingegeben wurden.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CASE_DEFINITIONS } from '@/server/client-assistance/definitions';
import {
  buildAssistanceSnapshot,
  assistanceSnapshotHash,
} from '@/server/client-assistance/snapshot';

const h = vi.hoisted(() => ({
  cases: [] as Array<Record<string, unknown> & { id: string }>,
  versions: vi.fn(),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/staff/client-assistance',
}));
vi.mock('@/server/actions/staff-action', () => ({
  staffActionGuard: async () => ({
    ok: true,
    staffId: 'staff',
    ctx: { tenantId: 'tenant', actorId: 'staff', actorType: 'STAFF' },
  }),
}));
vi.mock('@/server/actions/portal-action', () => ({ portalActionGuard: vi.fn() }));
vi.mock('@/server/auth/rbac', () => ({ hasStaffPermission: () => true }));
vi.mock('@/server/clients/picker', () => ({ hasClientPickerOptionTx: vi.fn() }));
vi.mock('@/server/settings/modules', () => ({
  readModules: async () => ({ expenseAssistance: true, clientProcedures: true }),
}));
vi.mock('@taxtronik/db', () => ({ withTenantContext: vi.fn() }));
vi.mock('@/components/client-assistance-form', () => ({ ClientAssistanceForm: () => null }));
const word = {
  id: 'word-1',
  versionNo: 1,
  document: {
    title: 'Verfahren.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
};
const tx = {
  clientAssistanceCase: {
    findMany: async () => h.cases,
    findFirst: async ({ where }: { where: { id: string } }) =>
      h.cases.find((item) => item.id === where.id) ?? null,
    count: async () => h.cases.length,
  },
  documentVersion: { findMany: h.versions },
  clientAssistanceRevision: {
    count: async () => 1,
    findMany: async ({ where }: { where: { caseId: string } }) => {
      const item = h.cases.find((entry) => entry.id === where.caseId)!;
      // Berlin 22.12., UTC noch 21.12.
      const occurredAt = new Date('2026-12-21T23:30:00Z');
      const snapshot = buildAssistanceSnapshot(item as never, occurredAt);
      return [
        {
          id: 'r-' + item.id,
          revision: item.revision,
          status: item.status,
          actorType: 'CLIENT_CONTACT',
          occurredAt,
          snapshot,
          snapshotHash: assistanceSnapshotHash(snapshot),
          outputs: [
            {
              id: 'alt',
              format: 'pdf',
              status: 'PENDING',
              generatorVersion: 'client-assistance/1',
              createdBy: 'staff',
              documentVersion: null,
            },
          ],
        },
      ];
    },
  },
};
vi.mock('@/server/client-assistance/service', () => ({
  withAssistance: async (
    _surface: string,
    _kind: string,
    _clientId: string,
    run: (client: unknown) => unknown,
  ) => run(tx),
  assistanceDocumentWhere: () => ({}),
}));

import { AssistancePage } from '../assistance-page';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const assistanceCase = (id: string, revision = 1) => ({
  id,
  kind: 'PROCEDURE',
  title: 'Verfahrensdokumentation',
  status: 'SUBMITTED',
  revision,
  answers: { effectiveFrom: '2026-12-01' },
  schemaSnapshot: CASE_DEFINITIONS.PROCEDURE,
  sourceDocumentVersionId: null,
  sourceHash: null,
  externalDocumentVersionId: null,
  externalDocumentHash: null,
  confirmedAt: null,
  reviewNote: null,
  reviewedByStaff: null,
});
const review = vi.fn();
const reimport = vi.fn();
const page = (id: string) =>
  AssistancePage({
    surface: 'staff',
    search: { clientId: '33333333-3333-4333-8333-333333333333', kind: 'PROCEDURE', id },
    saveAction: async () => ({ ok: true }),
    archiveAction: async () => ({ ok: true }),
    reviewAction: review,
    reimportAction: reimport,
  });
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(new RegExp('^' + name));
const send = (button: string) =>
  act(
    async () =>
      void fireEvent.submit(screen.getByRole('button', { name: button }).closest('form')!),
  );
const sent = (action: ReturnType<typeof vi.fn>) =>
  Object.fromEntries((action.mock.calls.at(-1)![0] as FormData).entries());

function fillReviewAndReimport() {
  fireEvent.change(field('Entscheidung'), { target: { value: 'RETURNED' } });
  fireEvent.change(field('Prüfvermerk'), { target: { value: 'Nur zu dieser Fassung' } });
  fireEvent.click(field('Ich habe die konkrete Fassung'));
  fireEvent.change(field('Geprüfte Word-Datei'), { target: { value: 'word-1' } });
  fireEvent.click(field('Diese Datei enthält die neue Fassung'));
}
function expectEmpty() {
  expect(field('Entscheidung').value).toBe('REVIEWED');
  expect(field('Prüfvermerk').value).toBe('');
  expect(field('Ich habe die konkrete Fassung').checked).toBe(false);
  expect(field('Geprüfte Word-Datei').value).toBe('');
  expect(field('Diese Datei enthält die neue Fassung').checked).toBe(false);
}

beforeEach(() => {
  review.mockReset().mockResolvedValue({ ok: true });
  reimport.mockReset().mockResolvedValue({ ok: true });
  h.cases = [assistanceCase(A), assistanceCase(B)];
  h.versions.mockReset().mockResolvedValue([word]);
});
afterEach(cleanup);

it('verwirft Prüfentscheidung und Reimport beim Wechsel zu einem anderen Vorgang', async () => {
  const view = render(await page(A));
  fillReviewAndReimport();
  view.rerender(await page(B));
  expectEmpty();
  await send('Prüfentscheidung protokollieren');
  expect(sent(review)).toMatchObject({ id: B, decision: 'REVIEWED', note: '' });
  expect(sent(review)).not.toHaveProperty('confirmed');
  await send('Neue Word-Fassung einreichen');
  expect(sent(reimport)).toMatchObject({ id: B, documentVersionId: '' });
});

it('verwirft sie auch, wenn inzwischen eine neue Fassung vorliegt', async () => {
  const view = render(await page(A));
  fillReviewAndReimport();
  h.cases = [assistanceCase(A, 2), assistanceCase(B)];
  view.rerender(await page(A));
  expectEmpty();
});

it('behält nach dem Speichern die Rückmeldung an der neuen Fassung', async () => {
  const view = render(await page(A));
  fillReviewAndReimport();
  await send('Prüfentscheidung protokollieren');
  expect(sent(review)).toMatchObject({ id: A, revision: '1', decision: 'RETURNED' });
  h.cases = [assistanceCase(A, 2), assistanceCase(B)];
  view.rerender(await page(A));
  expect(field('Prüfvermerk').value).toBe('');
  expect(screen.getAllByText('Gespeichert.')).toHaveLength(1);
});

it('sucht Word-Dateien gezielt statt unter den neuesten Dokumenten', async () => {
  await page(A);
  expect(h.versions).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      // Der Typ gilt je Fassung; ohne eigene Angabe zählt der des Dokuments.
      where: expect.objectContaining({
        document: {},
        OR: [
          { mimeType: word.document.mimeType },
          { mimeType: null, document: { mimeType: word.document.mimeType } },
        ],
      }),
    }),
  );
});

it('zeigt Bearbeitungsstand und Berliner Tag in Leseform', async () => {
  const { container } = render(await page(A));
  expect(container.textContent).toContain('V1 · Eingereicht · 22.12.2026 · Portal');
  expect(container.textContent).toContain(
    'PDF · nicht abgeschlossen, Ausgabe unten neu ablegen · client-assistance/1',
  );
  expect(container.textContent).toContain('01.12.2026');
  expect(container.textContent).not.toMatch(/SUBMITTED|PENDING|2026-12-/);
});
