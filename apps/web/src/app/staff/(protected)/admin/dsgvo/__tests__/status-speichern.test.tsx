// @vitest-environment jsdom
// Fachkatalog: DSGVO-REQUEST-EVIDENCE-001
// Status einer Datenschutzanfrage, über die echte Seite: Nach dem Speichern zeigt
// das Formular den gespeicherten Stand, und ein zweites Speichern überträgt ihn.
// Vorher sprang die Auswahl auf den Status vom Seitenaufbau zurück, und der
// nächste Klick scheiterte an der Übergangstabelle.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  request: {
    id: '00000000-0000-4000-8000-000000000001',
    type: 'RECTIFICATION',
    status: 'RECEIVED',
    subjectType: 'EXTERNAL',
    subjectRefId: null,
    subjectName: 'Anna Muster',
    subjectEmail: 'anna@example.test',
    receivedAt: new Date('2026-12-01T00:00:00Z'),
    dueAt: new Date('2027-01-01T00:00:00Z'),
    updatedAt: new Date('2026-12-02T08:00:00Z'),
    notes: null as string | null,
    responseSentAt: null,
    responseMethod: null as string | null,
    rejectionReason: null,
    resultSha256: null as Uint8Array | null,
    resultDocumentId: null as string | null,
    resultPreparedAt: null as Date | null,
    resultReviewedAt: null,
    resultReviewedBy: null,
  },
  updateStatus: vi.fn(),
}));

vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: async () => ({ user: { tenantId: 'tenant-1', staffId: 'staff-1' } }),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_context: unknown, run: (tx: unknown) => unknown) =>
    run({
      dsgvoRequest: { findUnique: async () => h.request },
      dsgvoExport: { findFirst: async () => null },
    }),
}));
vi.mock('../actions', () => ({ updateStatusAction: h.updateStatus }));
vi.mock('../[id]/export-button', () => ({ ExportContactButton: () => null }));
vi.mock('../[id]/anonymize-contact-button', () => ({ AnonymizeContactButton: () => null }));

import DsgvoDetailPage from '../[id]/page';

const page = () =>
  DsgvoDetailPage({ params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) });
const status = () => screen.getByLabelText<HTMLSelectElement>('Neuer Status');
const notes = () => screen.getByLabelText<HTMLTextAreaElement>('Notizen / Maßnahmen');
const answeredBy = () => screen.getByLabelText<HTMLInputElement>('Antwortweg');
const reviewed = () =>
  screen.getByRole<HTMLInputElement>('checkbox', { name: /personell auf Vollständigkeit geprüft/ });

afterEach(cleanup);

it('zeigt nach dem Speichern den neuen Status und sendet ihn erneut', async () => {
  // Wie die Action: gespeichert wird der gesendete Stand, auch ein geleertes Feld.
  h.updateStatus.mockImplementation(async (_previous: unknown, data: FormData) => {
    h.request = {
      ...h.request,
      status: String(data.get('status')),
      notes: String(data.get('notes')).trim() || null,
      responseMethod: String(data.get('responseMethod')).trim() || null,
      updatedAt: new Date(h.request.updatedAt.getTime() + 1_000),
    };
    return { ok: true };
  });
  const view = render(await page());
  const save = async () => {
    await act(async () => void fireEvent.submit(status().form!));
    view.rerender(await page());
  };

  fireEvent.change(status(), { target: { value: 'IN_PROGRESS' } });
  fireEvent.change(notes(), { target: { value: ' Berichtigung veranlasst ' } });
  fireEvent.change(answeredBy(), { target: { value: 'Einschreiben' } });
  await save();
  expect([status().value, notes().value, answeredBy().value]).toEqual([
    'IN_PROGRESS',
    'Berichtigung veranlasst',
    'Einschreiben',
  ]);

  fireEvent.change(notes(), { target: { value: '' } });
  await save();
  const sent = h.updateStatus.mock.calls[1]![1] as FormData;
  // Das zweite Speichern beruht auf dem Stand, den das erste hinterlassen hat.
  expect([sent.get('status'), sent.get('expectedUpdatedAt')]).toEqual([
    'IN_PROGRESS',
    '2026-12-02T08:00:01.000Z',
  ]);
  expect([status().value, notes().value, answeredBy().value]).toEqual([
    'IN_PROGRESS',
    '',
    'Einschreiben',
  ]);
});

// Während ein Auftrag läuft, lädt die Seite alle fünf Sekunden neu und mit ihr den
// Vergleichswert des Formulars. Ein vorher gesetzter Haken gälte sonst dem neuen Paket.
it('verwirft einen gesetzten Prüfhaken, sobald ein anderes Ergebnis vorliegt', async () => {
  h.request = {
    ...h.request,
    type: 'ACCESS',
    status: 'IN_PROGRESS',
    resultSha256: new Uint8Array(32).fill(1),
    resultPreparedAt: new Date('2026-12-03T08:00:00Z'),
  };
  const view = render(await page());
  fireEvent.click(reviewed());
  fireEvent.change(notes(), { target: { value: 'Angefangene Notiz' } });

  // Neuladen ohne neues Ergebnis lässt die Eingaben stehen.
  view.rerender(await page());
  expect([reviewed().checked, notes().value]).toEqual([true, 'Angefangene Notiz']);

  h.request = {
    ...h.request,
    resultSha256: new Uint8Array(32).fill(2),
    resultPreparedAt: new Date('2026-12-03T08:05:00Z'),
    updatedAt: new Date('2026-12-03T08:05:00Z'),
  };
  view.rerender(await page());
  expect([reviewed().checked, notes().value]).toEqual([false, 'Angefangene Notiz']);
});

// Dasselbe Neuladen darf eine fremde Änderung nicht als gelesen ausgeben, solange das
// Formular noch die eigenen Eingaben von vorher enthält.
it('sendet nach dem Neuladen nur dann den neuen Stand, wenn es keine fremde Eingabe überschreibt', async () => {
  const sentVersion = async () => {
    h.updateStatus.mockReset().mockResolvedValue({ ok: false, error: 'abgewiesen' });
    await act(async () => void fireEvent.submit(status().form!));
    return (h.updateStatus.mock.calls[0]![1] as FormData).get('expectedUpdatedAt');
  };
  const at = (time: string) => new Date(`2026-12-04T${time}Z`);
  h.request = { ...h.request, notes: 'Erste Notiz', updatedAt: at('08:00:00') };
  const view = render(await page());
  fireEvent.change(notes(), { target: { value: 'Eigene Notiz' } });

  // Nur der Auftrag hat den Antrag fortgeschrieben.
  h.request = {
    ...h.request,
    resultSha256: new Uint8Array(32).fill(3),
    resultPreparedAt: at('08:01:00'),
    updatedAt: at('08:01:00'),
  };
  view.rerender(await page());
  expect(await sentVersion()).toBe('2026-12-04T08:01:00.000Z');

  // Eine andere Person hat eine Notiz gespeichert.
  h.request = { ...h.request, notes: 'Fremde Notiz', updatedAt: at('08:02:00') };
  view.rerender(await page());
  expect(notes().value).toBe('Eigene Notiz');
  expect(await sentVersion()).toBe('2026-12-04T08:01:00.000Z');

  // Ohne eigene Eingabe zeigt das Formular die fremde Notiz und gilt als gelesen.
  await act(async () => status().form!.reset());
  expect(notes().value).toBe('Fremde Notiz');
  expect(await sentVersion()).toBe('2026-12-04T08:02:00.000Z');

  h.request = { ...h.request, notes: 'Dritte Notiz', updatedAt: at('08:03:00') };
  view.rerender(await page());
  expect(notes().value).toBe('Dritte Notiz');
  expect(await sentVersion()).toBe('2026-12-04T08:03:00.000Z');
});
