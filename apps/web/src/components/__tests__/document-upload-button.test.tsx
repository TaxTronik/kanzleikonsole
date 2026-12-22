// @vitest-environment jsdom
// Fachdialoge verknüpfen das hochgeladene Dokument in `onUploaded`. Scheitert nur
// die Verknüpfung, lädt ein neuer Versuch dieselbe Datei nicht noch einmal hoch.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { DocumentUploadButton } from '../document-upload-button';

const TYPEN = [
  { id: 'allgemein', name: 'Allgemein', classificationKey: 'GENERAL' },
  { id: 'ausweis', name: 'Ausweis', classificationKey: null },
].map((typ) => ({ ...typ, tier: 'NONE', retentionYears: null, builtin: true }));

let uploads = 0;
beforeEach(() => {
  uploads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(
        url.includes('document-types') ? { types: TYPEN } : { documentId: `dokument-${++uploads}` },
      ),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

const waehlen = () =>
  fireEvent.change(screen.getByLabelText('Datei'), {
    target: { files: [new File(['x'], 'ausweis.pdf', { type: 'application/pdf' })] },
  });
const hochladen = () =>
  act(async () => {
    fireEvent.submit(screen.getByLabelText('Datei').closest('form')!);
  });

it('verknüpft beim nächsten Versuch das schon hochgeladene Dokument', async () => {
  const onUploaded = vi.fn().mockRejectedValue(new Error('Verknüpfung fehlgeschlagen.'));
  render(<DocumentUploadButton clientId="mandant-1" onUploaded={onUploaded} />);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Hochladen' }));
  });
  waehlen();
  await hochladen();
  expect(screen.getByText('Verknüpfung fehlgeschlagen.')).toBeTruthy();
  await hochladen();
  expect(uploads).toBe(1);
  expect(onUploaded.mock.calls).toEqual([
    [{ id: 'dokument-1', title: 'ausweis' }],
    [{ id: 'dokument-1', title: 'ausweis' }],
  ]);

  // Titel und Typ gehören zum gespeicherten Dokument, eine neue Wahl zur neuen Datei.
  fireEvent.change(screen.getByLabelText('Datei-Typ'), { target: { value: 'ausweis' } });
  await hochladen();
  expect(uploads).toBe(2);
  waehlen();
  onUploaded.mockResolvedValue(undefined);
  await hochladen();
  expect(uploads).toBe(3);
  expect(screen.queryByLabelText('Datei')).toBeNull();
});
