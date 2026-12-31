// @vitest-environment jsdom
// Zeitgesteuertes Nachladen: Antwortet der Server nicht, bleibt die Seite stehen.
// Vorher ersetzte der Takt sie durch die Fehlerseite des Browsers oder des Proxys.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REACHABILITY_PROBES, createReachableRefresh, serverReachable } from '../reachable-refresh';

const request = vi.fn<typeof fetch>();
const refresh = vi.fn();
const settle = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  request.mockReset();
  refresh.mockReset();
  vi.stubGlobal('fetch', request);
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  window.history.replaceState(null, '', '/');
});

/** Setzt den Fokus in ein Feld der Seite; `verlassen` nimmt ihn wieder heraus. */
function tippen() {
  const feld = document.body.appendChild(document.createElement('textarea'));
  feld.focus();
  return { verlassen: () => feld.blur() };
}

describe('createReachableRefresh', () => {
  it('lädt nach, sobald der Server geantwortet hat', async () => {
    request.mockResolvedValue(Response.json({ status: 'alive' }));
    createReachableRefresh(refresh).tick();
    expect(refresh).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(request.mock.calls[0]![1]).toMatchObject({ cache: 'no-store' });
  });

  it.each([
    ['/staff/admin/dsgvo/1', REACHABILITY_PROBES.staff],
    ['/portal/dashboard', REACHABILITY_PROBES.portal],
    ['/payroll/employee', REACHABILITY_PROBES.portal],
    ['/gwg-onboarding', REACHABILITY_PROBES.portal],
  ])('fragt auf %s den Pfad der eigenen Oberfläche ab', (seite, pfad) => {
    window.history.replaceState(null, '', seite);
    request.mockResolvedValue(Response.json({ status: 'alive' }));
    createReachableRefresh(refresh).tick();
    expect(request.mock.calls.map(([url]) => url)).toEqual([pfad]);
  });

  it('lässt den Takt aus, solange jemand tippt', async () => {
    request.mockImplementation(async () => Response.json({ status: 'alive' }));
    const reachable = createReachableRefresh(refresh);
    const vorher = tippen();
    reachable.tick();
    await settle();
    expect(request).not.toHaveBeenCalled();
    vorher.verlassen();

    // Auch, wer erst während der Abfrage zu tippen beginnt, wird nicht gestört.
    reachable.tick();
    const waehrend = tippen();
    await settle();
    expect(request).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
    waehrend.verlassen();

    reachable.tick();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  });

  it('lässt den Takt ohne Verbindung und bei einer Fehlerseite des Proxys aus', async () => {
    const reachable = createReachableRefresh(refresh);
    request.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    reachable.tick();
    await settle();
    request.mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }));
    reachable.tick();
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
    expect(refresh).not.toHaveBeenCalled();

    // Der nächste Takt versucht es erneut.
    request.mockResolvedValueOnce(Response.json({}));
    reachable.tick();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  });

  it('verdoppelt eine laufende Prüfung nicht und lädt nach dem Ende nichts mehr', async () => {
    let answer!: (response: Response) => void;
    request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const reachable = createReachableRefresh(refresh);
    reachable.tick();
    reachable.tick();
    expect(request).toHaveBeenCalledOnce();
    reachable.stop();
    expect(request.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    answer(Response.json({}));
    await settle();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('serverReachable', () => {
  it('zählt nur eine Antwort der App, solange die Abfrage gilt', async () => {
    const offen = new AbortController();
    request.mockResolvedValueOnce(Response.json({ status: 'alive' }));
    expect(await serverReachable(offen.signal)).toBe(true);
    for (const status of [404, 502]) {
      request.mockResolvedValueOnce(new Response('', { status }));
      expect(await serverReachable(offen.signal), String(status)).toBe(false);
    }
    request.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await serverReachable(offen.signal)).toBe(false);
    request.mockImplementationOnce(async () => {
      offen.abort();
      return Response.json({ status: 'alive' });
    });
    expect(await serverReachable(offen.signal)).toBe(false);
  });
});
