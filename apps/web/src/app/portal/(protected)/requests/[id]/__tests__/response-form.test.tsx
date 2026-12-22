// @vitest-environment jsdom
// Antwort mit Anlage im Mandantenportal: Weist der Reverse-Proxy den Upload ab
// (zu viele gleichzeitig), nennt das Formular den Grund, behält die Eingaben und
// speichert keine Antwort ohne Anlage. Ein zweiter Versuch geht durch. Scheitert
// nur das Speichern der Antwort, wird die Anlage nicht noch einmal hochgeladen.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UPLOAD_BUSY } from '@/lib/upload-error';

const h = vi.hoisted(() => ({ respond: vi.fn(), refresh: vi.fn() }));
vi.mock('../actions', () => ({ addPortalResponseAction: h.respond }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: h.refresh }) }));

import { ShownClientProvider } from '@/components/shown-client';
import { PortalResponseForm } from '../response-form';

beforeEach(() => {
  h.respond.mockReset();
  h.refresh.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const senden = (container: HTMLElement) =>
  act(async () => {
    fireEvent.submit(container.querySelector('form')!);
  });
const waehlen = (container: HTMLElement, name: string) =>
  fireEvent.change(container.querySelector('input[type="file"]')!, {
    target: { files: [new File(['x'], name, { type: 'application/pdf' })] },
  });
const gesendet = (aufruf: number) =>
  (h.respond.mock.calls[aufruf]![0] as FormData).get('documentId');

it('bittet nach 429 vom Proxy um einen neuen Versuch und behält Text und Datei', async () => {
  const upload = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('max connections reached: 6', { status: 429 }))
    .mockResolvedValueOnce(Response.json({ documentId: 'dokument-1' }));
  vi.stubGlobal('fetch', upload);
  h.respond.mockResolvedValue({});
  const { container } = render(<PortalResponseForm requestId="anfrage-1" instanzName="Kanzlei" />);
  const text = screen.getByRole<HTMLTextAreaElement>('textbox');
  fireEvent.change(text, { target: { value: 'Anbei der Beleg.' } });
  waehlen(container, 'beleg.pdf');

  await senden(container);
  expect(screen.getByText(UPLOAD_BUSY)).toBeTruthy();
  expect(h.respond).not.toHaveBeenCalled();
  expect(text.value).toBe('Anbei der Beleg.');
  expect(screen.getByText('beleg.pdf')).toBeTruthy();

  await senden(container);
  expect(screen.queryByText(UPLOAD_BUSY)).toBeNull();
  expect(gesendet(0)).toBe('dokument-1');
  expect(h.refresh).toHaveBeenCalledOnce();
});

it('verwendet die hochgeladene Anlage beim nächsten Versuch wieder, bis die Datei wechselt', async () => {
  let nummer = 0;
  const upload = vi.fn(async (_url: string, init: RequestInit) => {
    expect((init.body as FormData).get('shownClientId')).toBe('mandant-a');
    return Response.json({ documentId: `dokument-${++nummer}` });
  });
  vi.stubGlobal('fetch', upload);
  h.respond
    .mockResolvedValueOnce({ ok: false, error: 'Bitte später erneut versuchen.' })
    .mockResolvedValueOnce({ ok: false, error: 'Bitte später erneut versuchen.' })
    .mockResolvedValue({ ok: true });
  const { container } = render(
    <ShownClientProvider clientId="mandant-a">
      <PortalResponseForm requestId="anfrage-1" instanzName="Kanzlei" />
    </ShownClientProvider>,
  );
  const text = screen.getByRole<HTMLTextAreaElement>('textbox');
  const schreiben = () => fireEvent.change(text, { target: { value: 'Anbei der Beleg.' } });
  schreiben();
  waehlen(container, 'beleg.pdf');

  await senden(container);
  expect(screen.getByText('Bitte später erneut versuchen.')).toBeTruthy();
  await senden(container);
  expect(upload).toHaveBeenCalledOnce();
  expect([gesendet(0), gesendet(1)]).toEqual(['dokument-1', 'dokument-1']);

  // Eine andere Datei, auch gleichen Namens, wird hochgeladen.
  fireEvent.click(screen.getByRole('button', { name: 'Anlage entfernen' }));
  waehlen(container, 'beleg.pdf');
  await senden(container);
  expect(upload).toHaveBeenCalledTimes(2);
  expect(gesendet(2)).toBe('dokument-2');

  // Nach dem Senden beginnt die nächste Antwort ohne die alte Anlage.
  schreiben();
  await senden(container);
  expect(upload).toHaveBeenCalledTimes(2);
  expect(gesendet(3)).toBeNull();
});
