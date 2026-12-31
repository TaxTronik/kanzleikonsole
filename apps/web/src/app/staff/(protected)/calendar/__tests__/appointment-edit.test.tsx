// Review-Befund C1: Kalender-UI für „Termin bearbeiten" und „Termin absagen".
// Welle 15: Checkbox „Mandant per E-Mail informieren“ in beiden Dialogteilen
// (Fachkatalog: MAIL-OUTBOX-001, APPT-CLIENT-VISIBILITY-001).
//
// Kein DOM in der Testumgebung: Die Tests rendern serverseitig, fangen die Props
// der gerenderten <button> ab und rufen Handler direkt auf. useActionState und
// useTransition werden so ersetzt, dass die Aufrufe der Server-Actions sichtbar
// werden.

import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const probe = vi.hoisted(() => ({
  buttons: [] as Array<Record<string, unknown>>,
  reducers: [] as Array<(previous: unknown, data: FormData) => Promise<unknown>>,
  transitions: [] as Array<Promise<unknown>>,
  refresh: vi.fn(),
  updateAppointmentAction: vi.fn(),
  cancelAppointmentAction: vi.fn(),
}));

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useActionState: (reducer: (previous: unknown, data: FormData) => Promise<unknown>) => {
      probe.reducers.push(reducer);
      return [null, () => undefined, false] as const;
    },
    useTransition: () =>
      [
        false,
        (callback: () => unknown) => {
          probe.transitions.push(Promise.resolve(callback()));
        },
      ] as const,
  };
});

for (const runtime of ['react/jsx-runtime', 'react/jsx-dev-runtime']) {
  vi.doMock(runtime, async () => {
    const original =
      await vi.importActual<Record<string, (...args: unknown[]) => unknown>>(runtime);
    const capture =
      (factory: (...args: unknown[]) => unknown) =>
      (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => {
        if (type === 'button') probe.buttons.push(props);
        return factory(type, props, ...rest);
      };
    return {
      ...original,
      ...(original.jsx ? { jsx: capture(original.jsx), jsxs: capture(original.jsxs!) } : {}),
      ...(original.jsxDEV ? { jsxDEV: capture(original.jsxDEV) } : {}),
    };
  });
}

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: probe.refresh }) }));
vi.mock('../actions', () => ({
  updateAppointmentAction: probe.updateAppointmentAction,
  cancelAppointmentAction: probe.cancelAppointmentAction,
}));
// Ohne DOM rendert das Portal nichts; der Inhalt steht hier direkt im Markup.
vi.mock('@/components/ui/modal', () => ({
  Modal: ({ children, title }: { children: ReactNode; title: string }) => (
    <div role="dialog" aria-label={title}>
      {children}
    </div>
  ),
}));

const { AppointmentPills, editableAppointment, sortCancelledLast } =
  await import('../appointment-pills');
const {
  AppointmentEditModal,
  ownerOptionsFor,
  APPOINTMENT_MAIL_LABEL,
  APPOINTMENT_MAIL_OPT_IN_HINT,
} = await import('../edit-appointment-dialog');
type CalendarAppointment = import('../appointment-pills').CalendarAppointment;

const OWNER = '22222222-2222-4222-8222-222222222222';
const STAFF = [{ id: OWNER, fullName: 'Erika Beispiel' }];
const REACHABLE = {
  recipients: [{ contactId: 'contact-1', fullName: 'Max Mustermann', email: 'max@example.test' }],
  unavailableReason: null,
};
const UNREACHABLE = {
  recipients: [],
  unavailableReason:
    'Für den Mandanten ist kein aktiver Kontakt mit eingeschalteten Benachrichtigungen hinterlegt.',
};

function row(overrides: Partial<CalendarAppointment> = {}): CalendarAppointment {
  return {
    id: 'appointment-1',
    title: 'Jahresgespräch',
    kind: 'CLIENT_MEETING',
    status: 'CONFIRMED',
    ownerStaffId: OWNER,
    owner: { fullName: 'Erika Beispiel' },
    client: { id: 'client-1', name: 'Beispiel GmbH' },
    // 10:00–11:30 Berlin (CEST)
    startsAt: new Date('2026-10-20T08:00:00.000Z'),
    endsAt: new Date('2026-10-20T09:30:00.000Z'),
    location: 'Büro',
    notes: null,
    fromRequestId: null,
    updatedAt: new Date('2026-10-01T07:00:00.123Z'),
    clientMail: REACHABLE,
    ...overrides,
  };
}

function modal(overrides: Partial<CalendarAppointment> = {}, onClose = vi.fn()) {
  const appointment = row(overrides);
  const html = renderToStaticMarkup(
    <AppointmentEditModal
      appointment={editableAppointment(appointment, 'CONFIRMED')}
      staffOptions={STAFF}
      onClose={onClose}
    />,
  );
  return { html, onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  probe.buttons = [];
  probe.reducers = [];
  probe.transitions = [];
});

describe('Terminpillen im Kanzleikalender', () => {
  it('öffnet aktive Termine zum Bearbeiten und zeigt abgesagte durchgestrichen ohne Aktion', () => {
    const html = renderToStaticMarkup(
      <AppointmentPills
        appointments={[
          row({ id: 'cancelled', status: 'CANCELLED', startsAt: new Date('2026-10-20T07:00:00Z') }),
          row({ id: 'active' }),
        ]}
        staffOptions={STAFF}
        limit={3}
      />,
    );

    expect(html).toContain('data-appointment-edit="active"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain(
      'title="10:00 – 11:30: Jahresgespräch · Beispiel GmbH — bearbeiten oder absagen"',
    );
    expect(html).not.toContain('data-appointment-edit="cancelled"');
    expect(html).toContain('class="cal-pill cal-pill-cancelled"');
    expect(html).toContain('title="Abgesagt — 09:00 – 11:30: Jahresgespräch · Beispiel GmbH"');
    expect(html).toMatch(/Abgesagt<\/span><s> · 09:00 · Beispiel GmbH · Jahresgespräch<\/s>/);
    // Der aktive Termin steht vor dem abgesagten, obwohl dieser früher beginnt.
    expect(html.indexOf('data-appointment-edit="active"')).toBeLessThan(
      html.indexOf('cal-pill-cancelled'),
    );
    // Keine Platzhalter-Links mehr für Termine ohne Mandant.
    expect(html).not.toContain('href="#"');
  });

  it('verdrängt mit abgesagten Terminen keine aktiven aus den Pillen eines Tages', () => {
    const appointments = [
      row({ id: 'c1', status: 'CANCELLED' }),
      row({ id: 'a1' }),
      row({ id: 'a2' }),
      row({ id: 'a3' }),
    ];
    expect(sortCancelledLast(appointments).map((a) => a.id)).toEqual(['a1', 'a2', 'a3', 'c1']);

    const html = renderToStaticMarkup(
      <AppointmentPills appointments={appointments} staffOptions={STAFF} limit={3} />,
    );
    expect(html.match(/data-appointment-edit=/g)).toHaveLength(3);
    expect(html).not.toContain('cal-pill-cancelled');
    const overflow = renderToStaticMarkup(
      <AppointmentPills appointments={appointments} staffOptions={STAFF} offset={3} />,
    );
    expect(overflow).toContain('cal-pill-cancelled');
    expect(overflow).not.toContain('data-appointment-edit=');
  });

  it('gibt von einem abgesagten Termin nur an den Browser, was die Pille zeigt', () => {
    const list = AppointmentPills({
      appointments: [row({ status: 'CANCELLED', notes: 'Interne Notiz' })],
      staffOptions: STAFF,
    });
    expect(list?.props.appointments).toEqual([
      {
        id: 'appointment-1',
        title: 'Jahresgespräch',
        status: 'CANCELLED',
        client: { name: 'Beispiel GmbH' },
        startsAt: '2026-10-20T10:00',
        endsAt: '2026-10-20T11:30',
      },
    ]);
  });

  it('übergibt dem Dialog die Berlin-Wanduhrzeit und die Herkunft aus einer Terminanfrage', () => {
    expect(
      editableAppointment(row({ fromRequestId: 'request-1', notes: 'Notiz' }), 'PLANNED'),
    ).toEqual({
      id: 'appointment-1',
      updatedAt: '2026-10-01T07:00:00.123Z',
      title: 'Jahresgespräch',
      kind: 'CLIENT_MEETING',
      status: 'PLANNED',
      ownerStaffId: OWNER,
      ownerName: 'Erika Beispiel',
      client: { id: 'client-1', name: 'Beispiel GmbH' },
      startsAt: '2026-10-20T10:00',
      endsAt: '2026-10-20T11:30',
      location: 'Büro',
      notes: 'Notiz',
      fromRequest: true,
      clientMail: REACHABLE,
    });
  });
});

describe('Dialog „Termin bearbeiten"', () => {
  it('belegt alle Felder vor und bietet „abgesagt" nicht als Status an', () => {
    const { html } = modal({ fromRequestId: 'request-1' });

    expect(html).toContain('<input type="hidden" name="id" value="appointment-1"/>');
    expect(html).toMatch(/name="title"[^>]*value="Jahresgespräch"/);
    expect(html).toMatch(/name="startsAt"[^>]*value="2026-10-20T10:00"/);
    expect(html).toMatch(/name="endsAt"[^>]*value="2026-10-20T11:30"/);
    expect(html).toContain('<input type="hidden" name="clientId" value="client-1"/>');
    expect(html).toMatch(/<option value="CONFIRMED" selected="">Bestätigt<\/option>/);
    expect(html).toMatch(/<option value="CLIENT_MEETING" selected="">Mandantentermin<\/option>/);
    expect(html).not.toContain('value="CANCELLED"');
    expect(html).toContain(APPOINTMENT_MAIL_OPT_IN_HINT);
    expect(html).toContain('stammt aus einer Terminanfrage im Portal');
    expect(html).toContain('href="/staff/clients/client-1"');
    expect(html).toContain('Termin absagen …');
    expect(html).toContain('Absage bestätigen');
  });

  it('behält einen inzwischen deaktivierten Owner als Auswahl, statt still zu wechseln', () => {
    expect(ownerOptionsFor({ ownerStaffId: OWNER, ownerName: 'Erika Beispiel' }, STAFF)).toBe(
      STAFF,
    );
    expect(ownerOptionsFor({ ownerStaffId: 'old-owner', ownerName: 'Max Alt' }, STAFF)).toEqual([
      { id: 'old-owner', fullName: 'Max Alt (nicht mehr aktiv)' },
      ...STAFF,
    ]);
  });

  // Das Speichern selbst prüft appointment-edit-save.test.tsx mit echtem DOM.

  it('sagt über cancelAppointmentAction ab und schließt erst nach Erfolg', async () => {
    const { onClose } = modal();
    const confirm = probe.buttons.find((props) => props['data-appointment-cancel']);
    expect(confirm?.['data-appointment-cancel']).toBe('appointment-1');

    probe.cancelAppointmentAction.mockResolvedValueOnce({
      ok: false,
      error: 'Der Termin ist bereits abgesagt.',
    });
    (confirm!['onClick'] as () => void)();
    await Promise.all(probe.transitions);
    expect(probe.cancelAppointmentAction).toHaveBeenLastCalledWith({
      id: 'appointment-1',
      expectedUpdatedAt: '2026-10-01T07:00:00.123Z',
      notifyClient: true,
    });
    expect(onClose).not.toHaveBeenCalled();

    probe.cancelAppointmentAction.mockResolvedValueOnce({ ok: true });
    (confirm!['onClick'] as () => void)();
    await Promise.all(probe.transitions);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(probe.refresh).toHaveBeenCalledTimes(1);
    expect(probe.updateAppointmentAction).not.toHaveBeenCalled();
  });
});

describe('Welle 15: „Mandant per E-Mail informieren“', () => {
  /** Die beiden Checkboxen: Bearbeiten (Formularfeld) und Absagen (gesteuert). */
  function checkboxes(html: string) {
    return [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map(([tag]) => tag);
  }

  it('wählt die Mail mit erreichbarem Kontakt vor und nennt den Empfänger', () => {
    const { html } = modal();

    const [edit, cancel] = checkboxes(html);
    expect(html.match(new RegExp(APPOINTMENT_MAIL_LABEL, 'g'))).toHaveLength(2);
    expect(edit).toContain('name="notifyClient"');
    expect(edit).toContain('checked=""');
    expect(edit).not.toContain('disabled');
    // Die Absage-Checkbox ist kein Formularfeld: Speichern bleibt unbeeinflusst.
    expect(cancel).not.toContain('name=');
    expect(cancel).toContain('checked=""');
    expect(html).toContain('An: Max Mustermann (max@example.test).');
    expect(html).toContain('keine Notizen');
  });

  it('deaktiviert die Mail ohne erreichbaren Kontakt und nennt den Grund', async () => {
    const { html } = modal({ clientMail: UNREACHABLE });

    for (const box of checkboxes(html)) {
      expect(box).toContain('disabled=""');
      expect(box).not.toContain('checked');
    }
    expect(html).toContain(`Nicht möglich: ${UNREACHABLE.unavailableReason}`);

    const confirm = probe.buttons.find((props) => props['data-appointment-cancel']);
    probe.cancelAppointmentAction.mockResolvedValueOnce({ ok: true });
    (confirm!['onClick'] as () => void)();
    await Promise.all(probe.transitions);
    expect(probe.cancelAppointmentAction).toHaveBeenLastCalledWith({
      id: 'appointment-1',
      expectedUpdatedAt: '2026-10-01T07:00:00.123Z',
      notifyClient: false,
    });
  });

  it.each(['INTERNAL', 'PRIVATE'] as const)(
    'bietet für einen Termin der Art %s keine Mail an',
    async (kind) => {
      const { html } = modal({ kind });

      for (const box of checkboxes(html)) {
        expect(box).toContain('disabled=""');
        expect(box).not.toContain('checked');
      }
      expect(html).toContain('Interne und private Termine sind für Mandanten nicht sichtbar');
      expect(html).not.toContain('max@example.test');

      const confirm = probe.buttons.find((props) => props['data-appointment-cancel']);
      probe.cancelAppointmentAction.mockResolvedValueOnce({ ok: true });
      (confirm!['onClick'] as () => void)();
      await Promise.all(probe.transitions);
      expect(probe.cancelAppointmentAction).toHaveBeenLastCalledWith({
        id: 'appointment-1',
        expectedUpdatedAt: '2026-10-01T07:00:00.123Z',
        notifyClient: false,
      });
    },
  );

  it('sagt an der Art, was der Mandant sieht', () => {
    const { html } = modal();
    expect(html).toContain('Mandanten sehen nur Mandantentermine, nie die Notizen.');
  });

  it('zeigt die Feldmeldung der Absage, wenn kein Empfänger mehr erreichbar ist', async () => {
    modal();
    const confirm = probe.buttons.find((props) => props['data-appointment-cancel']);
    probe.cancelAppointmentAction.mockResolvedValueOnce({
      ok: false,
      error: 'Bitte prüfen Sie die markierten Angaben.',
      fieldErrors: { notifyClient: ['Der Mandant ist anonymisiert.'] },
    });
    (confirm!['onClick'] as () => void)();
    await Promise.all(probe.transitions);
    expect(probe.refresh).not.toHaveBeenCalled();
  });
});
