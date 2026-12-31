// @vitest-environment jsdom
// Fachkatalog: DSGVO-REQUEST-EVIDENCE-001, MAIL-OUTBOX-001
// Schaltflächen, die auch nach einer Ablehnung den Stand der Seite nachladen: Kommt
// keine Antwort vom Server, bleibt die Seite stehen. Next lüde sie sonst ganz neu,
// und die Meldung wäre weg. Dass keine Stelle fehlt, prüft action-form-contract.test.ts.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentOps } from '@/components/document-explorer/ops';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';
import { UPLOAD_UNCONFIRMED } from '@/lib/upload-error';

const h = vi.hoisted(() => ({ call: vi.fn(), refresh: vi.fn(), push: vi.fn(), pathname: '' }));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => router,
  usePathname: () => h.pathname,
}));
vi.mock('@/server/mail/resend-actions', () => ({ resendMailOutboxAction: h.call }));
vi.mock('@/server/notifications/actions', () => ({ markNotificationReadByIdAction: h.call }));
vi.mock('@/app/staff/(protected)/admin/dsgvo/actions', () => ({
  requestContactExportAction: h.call,
}));

import {
  EXPORT_STATUS_REFRESH_MS,
  ExportContactButton,
} from '@/app/staff/(protected)/admin/dsgvo/[id]/export-button';
import { AuditAnchorAutoRefresh } from '@/app/staff/(protected)/admin/audit/audit-anchor-auto-refresh';
import { BackupRunButton } from '@/app/staff/(protected)/admin/backup-run-button';
import { NotificationOpenLink } from '@/components/notification-open-link';
import { useBrowserOperations } from '@/components/document-explorer/browser-operations';
import { MailResendButton } from '@/components/mail-resend-button';
import { REACHABILITY_PROBES } from '@/lib/reachable-refresh';

const router = { refresh: h.refresh, push: h.push };
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  window.history.replaceState(null, '', '/staff/admin');
  h.call.mockReset();
  h.refresh.mockReset();
  h.push.mockReset();
  request.mockReset();
  vi.stubGlobal('fetch', request);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const FAELLE = [
  {
    name: 'Mail erneut senden',
    zeige: () =>
      render(
        <MailResendButton
          target={{
            purpose: 'gwg-invite',
            resourceType: 'gwg_onboarding_invite',
            resourceId: 'invite-1',
            outboxIds: ['outbox-1'],
            uncertain: false,
          }}
        />,
      ),
  },
  {
    name: 'Kontaktpaket anfordern',
    zeige: () => render(<ExportContactButton contactId="c-1" requestId="r-1" latest={null} />),
  },
];

describe('Nachladen nach einer Ablehnung', () => {
  it.each(FAELLE)('$name: nur mit Antwort vom Server', async ({ zeige }) => {
    zeige();
    const klick = () =>
      act(async () => {
        fireEvent.click(screen.getByRole('button'));
      });
    h.call.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await klick();
    expect(await screen.findByText(ACTION_UNCONFIRMED)).toBeTruthy();
    expect(h.refresh).not.toHaveBeenCalled();

    h.call.mockResolvedValueOnce({ ok: false, error: 'Bereits erledigt.' });
    await klick();
    expect(await screen.findByText('Bereits erledigt.')).toBeTruthy();
    expect(h.refresh).toHaveBeenCalledOnce();
  });
});

describe('Dateien in die Dokumentenliste ziehen', () => {
  const setOpError = vi.fn();
  function ablegen(dateien: string[]) {
    let upload!: (files: File[]) => void;
    function Ansicht() {
      const ops = {
        router,
        setOpError,
        start: (run: () => void) => run(),
      } as unknown as DocumentOps;
      upload = useBrowserOperations({
        ops,
        actions: {} as Parameters<typeof useBrowserOperations>[0]['actions'],
        folders: [],
        scope: { clientId: 'client-1' } as Parameters<typeof useBrowserOperations>[0]['scope'],
        deleted: false,
        currentFolderId: null,
        onMoved: vi.fn(),
        onShared: vi.fn(),
      }).uploadDropped;
      return null;
    }
    render(<Ansicht />);
    upload(dateien.map((name) => new File(['x'], name)));
  }
  const typen = () =>
    Response.json({ types: [{ id: 'typ-1', classificationKey: 'GENERAL', tier: 'NONE' }] });

  beforeEach(() => setOpError.mockReset());

  it('lädt die Liste ohne Antwort auf den letzten Upload nicht nach', async () => {
    request
      .mockResolvedValueOnce(typen())
      .mockResolvedValueOnce(Response.json({}))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    ablegen(['eins.pdf', 'zwei.pdf']);
    await vi.waitFor(() =>
      expect(setOpError).toHaveBeenLastCalledWith(
        `Upload-Fehler:\nzwei.pdf: ${UPLOAD_UNCONFIRMED}`,
      ),
    );
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it('lädt sie nach einer Ablehnung und nach wiederhergestellter Verbindung nach', async () => {
    request
      .mockResolvedValueOnce(typen())
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(Response.json({ error: 'TOO_LARGE' }, { status: 413 }));
    ablegen(['eins.pdf', 'zwei.pdf']);
    await vi.waitFor(() => expect(h.refresh).toHaveBeenCalledOnce());
    expect(setOpError.mock.lastCall![0]).toContain('zwei.pdf: Die Datei ist zu groß.');
  });
});

describe('Status eines laufenden Kontaktpakets', () => {
  it('lädt im Takt nur nach, solange der Server erreichbar ist', async () => {
    vi.useFakeTimers();
    render(
      <ExportContactButton
        contactId="c-1"
        requestId="r-1"
        latest={{
          status: 'RUNNING',
          requestedAt: '2026-12-21T10:00:00.000Z',
          finishedAt: null,
          error: null,
          stale: false,
          downloadable: false,
        }}
      />,
    );
    request.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await act(() => vi.advanceTimersByTimeAsync(EXPORT_STATUS_REFRESH_MS));
    expect(request).toHaveBeenLastCalledWith(REACHABILITY_PROBES.staff, expect.anything());
    expect(h.refresh).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(Response.json({}));
    await act(() => vi.advanceTimersByTimeAsync(EXPORT_STATUS_REFRESH_MS));
    expect(h.refresh).toHaveBeenCalledOnce();
  });
});

describe('Warten auf den Zeitstempel im Audit-Protokoll', () => {
  const ansicht = (
    <>
      <AuditAnchorAutoRefresh active />
      <input aria-label="Suche" />
    </>
  );

  beforeEach(() => {
    vi.useFakeTimers();
    request.mockImplementation(async () => Response.json({}));
  });

  it('lädt höchstens eine Minute lang nach', async () => {
    render(ansicht);
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(h.refresh).toHaveBeenCalledTimes(30);
  });

  it('wartet, solange jemand tippt, und lädt danach einmal nach', async () => {
    render(ansicht);
    const suche = screen.getByLabelText('Suche');
    act(() => suche.focus());
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(request).not.toHaveBeenCalled();
    act(() => suche.blur());
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(h.refresh).toHaveBeenCalledOnce();
  });
});

describe('Status eines laufenden Backups', () => {
  const TAKT = 3_000;
  const status = (job: string | null) => Response.json({ job, latest: { status: 'COMPLETED' } });
  const meldung = () => screen.getByRole('status').textContent;
  const starten = async () => {
    vi.useFakeTimers();
    const view = render(<BackupRunButton />);
    request.mockResolvedValueOnce(Response.json({ ok: true }, { status: 202 }));
    await act(async () => void fireEvent.click(screen.getByRole('button')));
    return view;
  };

  it('meldet ohne Antwort des Servers keinen Abschluss und lädt nicht nach', async () => {
    await starten();
    request.mockRejectedValue(new TypeError('Failed to fetch'));
    await act(() => vi.advanceTimersByTimeAsync(2 * 60 * 60_000 + 2 * TAKT));
    expect(meldung()).toBe('Status unbekannt — bitte die Seite später neu laden.');
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it('fragt nach Fehlern und einem unbekannten Auftrag weiter und meldet dann den Abschluss', async () => {
    await starten();
    request
      .mockResolvedValueOnce(Response.json({ error: 'backup_status_unavailable' }, { status: 503 }))
      .mockResolvedValueOnce(status('unknown'));
    await act(() => vi.advanceTimersByTimeAsync(2 * TAKT));
    expect(meldung()).toBe('Backup eingereiht');
    expect(h.refresh).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(status(null));
    await act(() => vi.advanceTimersByTimeAsync(TAKT));
    expect(meldung()).toBe('Backup abgeschlossen.');
    expect(h.refresh).toHaveBeenCalledOnce();
  });

  it('fragt nach dem Verlassen der Seite nicht weiter', async () => {
    const view = await starten();
    let antworten!: (response: Response) => void;
    request.mockReturnValueOnce(new Promise((resolve) => (antworten = resolve)));
    await act(() => vi.advanceTimersByTimeAsync(TAKT));
    view.unmount();
    const bisher = request.mock.calls.length;
    antworten(status('active'));
    await vi.advanceTimersByTimeAsync(10 * TAKT);
    expect(request).toHaveBeenCalledTimes(bisher);
    expect(h.refresh).not.toHaveBeenCalled();
  });
});

describe('Benachrichtigung öffnen, deren Ziel schon offen ist', () => {
  const oeffnen = async (href: string) => {
    h.pathname = '/staff/admin/audit';
    render(
      <NotificationOpenLink id="n-1" href={href} unread>
        Öffnen
      </NotificationOpenLink>,
    );
    await act(async () => void fireEvent.click(screen.getByRole('link', { name: 'Öffnen' })));
  };

  it.each([
    ['ohne Antwort bleibt die Seite stehen', () => h.call.mockRejectedValue(new TypeError()), 0],
    ['mit Antwort lädt sie nach', () => h.call.mockResolvedValue({ ok: true }), 1],
    ['auch nach einer Ablehnung', () => h.call.mockResolvedValue({ ok: false, error: 'x' }), 1],
  ])('%s', async (_fall, antwort, nachgeladen) => {
    antwort();
    await oeffnen('/staff/admin/audit');
    await vi.waitFor(() => expect(h.call).toHaveBeenCalledOnce());
    await act(async () => {});
    expect(h.refresh).toHaveBeenCalledTimes(nachgeladen);
    expect(h.push).not.toHaveBeenCalled();
  });

  it('öffnet ein anderes Ziel auch ohne Antwort', async () => {
    h.call.mockRejectedValue(new TypeError('Failed to fetch'));
    await oeffnen('/staff/requests/r-1');
    await vi.waitFor(() => expect(h.push).toHaveBeenCalledWith('/staff/requests/r-1'));
    expect(h.refresh).not.toHaveBeenCalled();
  });
});
