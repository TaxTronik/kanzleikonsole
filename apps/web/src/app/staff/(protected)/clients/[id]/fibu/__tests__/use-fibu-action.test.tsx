// @vitest-environment jsdom
// Fachkatalog: FIBU-POST-STEPUP-001 (ungeprüfter Entwurf)
// Befund 1 aus docs/reviews/2026-12-16-fibu-modul-m4.md (Nachtrag 89053e02):
// Nach Erfolg lädt `router.refresh()` die Serverdaten neu. Sollwert je Einstieg:
// Die Erfolgsmeldung bleibt nach dem Neuladen sichtbar, auch wenn ihre
// Komponente dabei ersetzt (Einrichtung → Übersicht, gesperrtes
// Wirtschaftsjahr), per `key` neu aufgebaut (Buchungseditor) oder nach dem
// Erfolg geschlossen wird (Dialoge). Der Router-Mock ersetzt hier die
// Serverdaten im selben Übergang wie in Next.js.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  serverChange: null as null | (() => void),
  refreshes: 0,
  router: {
    refresh: () => {
      h.refreshes += 1;
      h.serverChange?.();
    },
  },
}));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => h.router,
}));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));

import { ACTION_UNCONFIRMED } from '@/lib/call-action';
import { ActionFeedback } from '../_components/feedback';
import { FibuFeedbackScope } from '../_components/feedback-scope';
import { useFibuAction, type RunOptions } from '../_components/use-fibu-action';

type Result = { ok: true } | { ok: false; error: string };

function antwort(result: Result | Error): Result {
  if (result instanceof Error) throw result;
  return result;
}

/** Komponente mit einer Aktion, wie die fibu-Formulare. */
function ActionButton({
  label,
  slot,
  result = { ok: true },
  options,
}: {
  label: string;
  slot?: string;
  /** Ergebnis der Action; ein Fehler steht für den Abbruch der Verbindung. */
  result?: Result | Error;
  options: RunOptions<Result>;
}) {
  const { run, feedback } = useFibuAction(slot ? { slot } : {});
  return (
    <section aria-label={label}>
      <button type="button" onClick={() => void run(async () => antwort(result), options)}>
        {label}
      </button>
      <ActionFeedback feedback={feedback} />
    </section>
  );
}

/** Neue Serverdaten beim Neuladen: wie `router.refresh()` mit neuem RSC-Baum. */
function useServerVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    h.serverChange = () => setVersion((current) => current + 1);
    return () => {
      h.serverChange = null;
    };
  }, []);
  return version;
}

function pageArea(): HTMLElement | null {
  return document.querySelector('[data-fibu-feedback="page"]');
}

async function click(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
  // Abschluss des Übergangs und des Aufräumens nach dem Aushängen.
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  h.refreshes = 0;
  h.serverChange = null;
});

describe('useFibuAction: Rückmeldung über das Neuladen hinweg', () => {
  it('Einrichtung: das Formular wird durch die Übersicht ersetzt, die Meldung bleibt', async () => {
    function OverviewPage() {
      const version = useServerVersion();
      return (
        <FibuFeedbackScope>
          {version === 0 ? (
            <ActionButton
              label="Buchhaltung einrichten"
              options={{ success: 'Buchhaltung eingerichtet: 719 Konten angelegt.' }}
            />
          ) : (
            <p>Stapel im Entwurf</p>
          )}
        </FibuFeedbackScope>
      );
    }
    render(<OverviewPage />);
    await click('Buchhaltung einrichten');

    expect(h.refreshes).toBe(1);
    expect(screen.queryByRole('button', { name: 'Buchhaltung einrichten' })).toBeNull();
    expect(screen.getByText('Stapel im Entwurf')).toBeTruthy();
    const message = screen.getByRole('status');
    expect(message.textContent).toBe('Buchhaltung eingerichtet: 719 Konten angelegt.');
    expect(pageArea()?.contains(message)).toBe(true);
  });

  it('Buchungseditor: neu aufgebaut per key, die Meldung bleibt am festen Platz', async () => {
    function Workbench() {
      const version = useServerVersion();
      const [item, setItem] = useState('a');
      return (
        <FibuFeedbackScope>
          <button type="button" onClick={() => setItem('b')}>
            Transaktion B
          </button>
          <button type="button" onClick={() => setItem('a')}>
            Transaktion A
          </button>
          <ActionButton
            key={`${item}:${version}`}
            label="Buchung speichern"
            slot={`booking:${item}`}
            options={{ success: 'Transaktion gebucht.' }}
          />
        </FibuFeedbackScope>
      );
    }
    render(<Workbench />);
    await click('Buchung speichern');

    const editor = screen.getByRole('region', { name: 'Buchung speichern' });
    expect(editor.textContent).toContain('Transaktion gebucht.');
    expect(pageArea()).toBeNull();

    // Andere Transaktion gewählt und zurück: keine alte Meldung.
    await click('Transaktion B');
    expect(screen.queryByText('Transaktion gebucht.')).toBeNull();
    await click('Transaktion A');
    expect(screen.queryByText('Transaktion gebucht.')).toBeNull();
  });

  it('Dialog: schließt sich nach Erfolg, die Meldung erscheint im Seitenbereich', async () => {
    function Host() {
      useServerVersion();
      const [open, setOpen] = useState(true);
      return (
        <FibuFeedbackScope>
          {open ? (
            <ActionButton
              label="Buchung erfassen"
              options={{ success: 'Buchung M-1 erfasst.', onSuccess: () => setOpen(false) }}
            />
          ) : null}
        </FibuFeedbackScope>
      );
    }
    render(<Host />);
    await click('Buchung erfassen');

    expect(screen.queryByRole('button', { name: 'Buchung erfassen' })).toBeNull();
    expect(pageArea()?.textContent).toBe('Buchung M-1 erfasst.');
  });

  it('Gesperrtes Wirtschaftsjahr: die Schaltfläche weicht dem Status, die Meldung bleibt', async () => {
    function FiscalYears() {
      const version = useServerVersion();
      return (
        <FibuFeedbackScope>
          {version === 0 ? (
            <ActionButton label="Sperren" options={{ success: 'Wirtschaftsjahr 2026 gesperrt.' }} />
          ) : (
            <span>gesperrt</span>
          )}
        </FibuFeedbackScope>
      );
    }
    render(<FiscalYears />);
    await click('Sperren');
    expect(screen.getByText('gesperrt')).toBeTruthy();
    expect(pageArea()?.textContent).toBe('Wirtschaftsjahr 2026 gesperrt.');
  });

  it('Formular bleibt stehen: die Meldung bleibt an ihrem Platz, die nächste Aktion räumt auf', async () => {
    function Requests() {
      const version = useServerVersion();
      return (
        <FibuFeedbackScope>
          {version === 0 ? (
            <ActionButton label="Einrichten" options={{ success: 'Eingerichtet.' }} />
          ) : null}
          <ActionButton label="EÜR berechnen" options={{ success: 'EÜR 2026 beauftragt.' }} />
        </FibuFeedbackScope>
      );
    }
    render(<Requests />);
    await click('Einrichten');
    expect(pageArea()?.textContent).toBe('Eingerichtet.');

    await click('EÜR berechnen');
    expect(pageArea()).toBeNull();
    const form = screen.getByRole('region', { name: 'EÜR berechnen' });
    expect(form.textContent).toContain('EÜR 2026 beauftragt.');
  });

  it('Fehler bleiben am Platz und lösen kein Neuladen aus', async () => {
    render(
      <FibuFeedbackScope>
        <ActionButton
          label="Festschreiben"
          result={{ ok: false, error: 'Der Stapel ist nicht ausgeglichen.' }}
          options={{ success: 'Festgeschrieben.' }}
        />
      </FibuFeedbackScope>,
    );
    await click('Festschreiben');
    expect(h.refreshes).toBe(0);
    expect(screen.getByRole('alert').textContent).toBe('Der Stapel ist nicht ausgeglichen.');
    expect(pageArea()).toBeNull();
  });

  it.each([
    ['ohne erneute Anmeldung', {}],
    ['mit erneuter Anmeldung', { stepUp: 'FIBU_BATCH_POST' }],
  ] as const)(
    'Abbruch der Verbindung %s: die Meldung fordert keinen zweiten Versuch, bevor nachgesehen ist',
    async (_fall, anmeldung) => {
      // Die Buchung kann gespeichert sein; „Bitte erneut versuchen“ führte zur doppelten.
      const gemeldet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      render(
        <FibuFeedbackScope>
          <ActionButton
            label="Buchung speichern"
            result={new TypeError('Failed to fetch')}
            options={{ success: 'Gebucht.', ...anmeldung }}
          />
        </FibuFeedbackScope>,
      );
      await click('Buchung speichern');
      expect(screen.getByRole('alert').textContent).toBe(ACTION_UNCONFIRMED);
      expect(h.refreshes).toBe(0);
      expect(gemeldet).toHaveBeenCalledOnce();
      gemeldet.mockRestore();
    },
  );

  it('ohne Rahmen bleibt die Meldung wie bisher an der Komponente', async () => {
    render(<ActionButton label="Speichern" options={{ success: 'Gespeichert.' }} />);
    await click('Speichern');
    expect(h.refreshes).toBe(1);
    expect(screen.getByRole('status').textContent).toBe('Gespeichert.');
  });
});
