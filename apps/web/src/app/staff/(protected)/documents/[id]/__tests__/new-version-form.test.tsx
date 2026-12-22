// @vitest-environment jsdom
// Neue Dokumentversion: Weist der Reverse-Proxy den Upload ab (zu viele
// gleichzeitig), nennt das Formular den Grund und behält die Auswahl. Ablehnungen
// der App erscheinen mit ihrer eigenen Begründung.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { UPLOAD_BUSY } from '@/lib/upload-error';

const h = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: h.refresh }) }));

import { NewVersionForm } from '../new-version-form';

afterEach(() => vi.unstubAllGlobals());

it('bittet nach 429 vom Proxy um einen neuen Versuch, sonst zählt die Begründung der App', async () => {
  const upload = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('max connections reached: 6', { status: 429 }))
    .mockResolvedValueOnce(
      Response.json({ error: 'locked_by_poa', message: 'Dokument gesperrt.' }, { status: 409 }),
    )
    .mockResolvedValueOnce(Response.json({ versionId: 'version-2' }));
  vi.stubGlobal('fetch', upload);
  const { container } = render(<NewVersionForm documentId="dokument-1" />);
  fireEvent.change(screen.getByLabelText('Datei'), {
    target: { files: [new File(['x'], 'bericht.pdf', { type: 'application/pdf' })] },
  });
  const senden = async () => {
    await act(async () => {
      fireEvent.submit(container.querySelector('form')!);
    });
  };

  await senden();
  expect(screen.getByText(UPLOAD_BUSY)).toBeTruthy();
  expect(h.refresh).not.toHaveBeenCalled();

  await senden();
  expect(screen.getByText('Dokument gesperrt.')).toBeTruthy();

  await senden();
  expect(upload).toHaveBeenCalledTimes(3);
  expect(container.querySelector('.alert-error-sm')).toBeNull();
  expect(h.refresh).toHaveBeenCalledOnce();
});
