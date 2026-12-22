// @vitest-environment jsdom
// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const retagDocumentsAction = vi.hoisted(() => vi.fn());
vi.mock('@/app/staff/(protected)/documents/actions', () => ({ retagDocumentsAction }));
vi.mock('@/app/staff/(protected)/documents/folder-actions', () => ({}));

import { RetagDialog } from '../document-dialogs';

const TYPES = [
  { id: 'brief', name: 'Korrespondenz', tier: 'NONE', retentionYears: null, builtin: true },
  { id: 'rechnung', name: 'Rechnung', tier: 'GOBD', retentionYears: 8, builtin: true },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function open(currentTier: 'NONE' | 'GOBD', currentTypeId: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ types: TYPES }) }),
  );
  const onDone = vi.fn();
  render(
    <RetagDialog
      documentIds={['d1']}
      documentTitle="Beleg"
      currentTier={currentTier}
      currentTypeId={currentTypeId}
      onClose={vi.fn()}
      onDone={onDone}
    />,
  );
  await screen.findByRole('radio', { name: /Rechnung/ });
  return onDone;
}

it('nennt bei der Höherstufung, dass alle Versionen gesichert werden', async () => {
  await open('NONE', 'brief');
  const submit = screen.getByRole('button', { name: 'Typ ändern' });
  expect(submit.matches(':disabled')).toBe(true);
  expect(screen.queryByText(/Ältere Versionen ohne Löschschutz/)).toBeNull();

  fireEvent.click(screen.getByRole('radio', { name: /Rechnung/ }));

  expect(screen.getByText(/Alle Versionen der Datei werden virengeprüft/)).toBeTruthy();
  expect(submit.matches(':disabled')).toBe(false);
});

it('sichert ältere Versionen über den aktuellen Typ nach', async () => {
  retagDocumentsAction.mockResolvedValue({ ok: true, done: 1, rejected: [] });
  const onDone = await open('GOBD', 'rechnung');
  expect(screen.getByText(/Ältere Versionen ohne Löschschutz/)).toBeTruthy();
  expect(screen.getByRole('radio', { name: /Korrespondenz/ }).matches(':disabled')).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'Versionen sichern' }));

  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  expect(retagDocumentsAction).toHaveBeenCalledWith({
    documentIds: ['d1'],
    documentTypeId: 'rechnung',
  });
});
