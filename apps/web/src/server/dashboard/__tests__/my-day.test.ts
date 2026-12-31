import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadMyDayEntries } from '../my-day';

// RESTRICTED-Regel eines Nicht-Admins (Form wie accessibleClientsWhereFor).
const restrictedAccess = { responsibilities: { some: { staffId: 'staff-1' } } };

function createTx() {
  return {
    workflowItem: { findMany: vi.fn() },
    clientReminder: { findMany: vi.fn() },
    appointment: { findMany: vi.fn() },
    phoneNote: { findMany: vi.fn() },
  };
}

describe('PORTAL-INBOX-SUBMISSION-001: loadMyDayEntries', () => {
  const tx = createTx();

  beforeEach(() => {
    vi.clearAllMocks();
    tx.workflowItem.findMany.mockResolvedValue([]);
    tx.clientReminder.findMany.mockResolvedValue([]);
    tx.appointment.findMany.mockResolvedValue([]);
    tx.phoneNote.findMany.mockResolvedValue([]);
  });

  it('bündelt die persönlich zugewiesenen Quellen chronologisch', async () => {
    tx.workflowItem.findMany.mockResolvedValue([
      {
        id: 'workflow-1',
        title: 'Unterlagen prüfen',
        dueDate: null,
        instance: {
          clientId: 'client-1',
          name: 'Jahresabschluss',
          client: { name: 'Muster GmbH' },
        },
      },
    ]);
    tx.clientReminder.findMany.mockResolvedValueOnce([
      {
        id: 'reminder-1',
        subject: 'Rückruf',
        dueDate: new Date('2026-08-05T00:00:00.000Z'),
        client: null,
      },
    ]);
    tx.appointment.findMany.mockResolvedValue([
      {
        id: 'appointment-1',
        title: 'Besprechung',
        startsAt: new Date('2026-08-06T08:00:00.000Z'),
        endsAt: new Date('2026-08-06T09:00:00.000Z'),
        location: 'Kanzlei',
        client: { name: 'Muster GmbH' },
      },
    ]);
    tx.phoneNote.findMany.mockResolvedValue([
      {
        id: 'phone-1',
        subject: 'Bitte zurückrufen',
        callerName: 'Erika Beispiel',
        createdAt: new Date('2026-08-04T10:00:00.000Z'),
        client: null,
      },
    ]);

    const result = await loadMyDayEntries(
      tx as never,
      'staff-1',
      restrictedAccess,
      new Date('2026-08-05T12:00:00.000Z'),
    );

    expect(result.map((entry) => entry.kind)).toEqual([
      'phone-note',
      'reminder',
      'appointment',
      'workflow',
    ]);
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'workflow',
          href: '/staff/clients/client-1/workflows',
        }),
        expect.objectContaining({
          kind: 'reminder',
          href: '/staff/reminders/reminder-1',
          context: 'Intern (ohne Mandant)',
        }),
      ]),
    );
  });

  // Fachkatalog: WORKFLOW-LIFECYCLE-001
  it('erlaubt den Haken nur für Aufgaben und ausgeführte Schritte', async () => {
    const schritt = (id: string, kind: string, data: object = {}) => ({
      id,
      title: id,
      dueDate: null,
      kind,
      startedAt: null,
      documents: [],
      emailRecipients: [],
      n8nDispatch: null,
      instance: { clientId: 'client-1', name: 'Jahresabschluss', client: { name: 'Muster GmbH' } },
      ...data,
    });
    const versendet = new Date('2026-08-05T10:00:00.000Z');
    tx.workflowItem.findMany.mockResolvedValue([
      schritt('aufgabe', 'TASK'),
      schritt('mail-offen', 'CLIENT_EMAIL'),
      schritt('mail-versendet', 'CLIENT_EMAIL', {
        startedAt: versendet,
        emailRecipients: [{ claimedAt: versendet, sentAt: versendet }],
      }),
      schritt('mail-unklar', 'CLIENT_EMAIL', {
        startedAt: null,
        emailRecipients: [{ claimedAt: versendet, sentAt: null }],
      }),
      schritt('anforderung-offen', 'CLIENT_REQUEST'),
      schritt('upload-leer', 'DOCUMENT_UPLOAD'),
      schritt('upload-da', 'DOCUMENT_UPLOAD', { documents: [{ id: 'dokument-1' }] }),
    ]);

    const result = await loadMyDayEntries(
      tx as never,
      'staff-1',
      restrictedAccess,
      new Date('2026-08-05T12:00:00.000Z'),
    );

    expect(
      Object.fromEntries(
        result.map((entry) => [entry.id, entry.kind === 'workflow' && entry.completable]),
      ),
    ).toEqual({
      aufgabe: true,
      'mail-offen': false,
      'mail-versendet': true,
      'mail-unklar': false,
      'anforderung-offen': false,
      'upload-leer': false,
      'upload-da': true,
    });
  });

  it('grenzt jede Quelle auf Zuständigkeit und sichtbare Mandanten ein', async () => {
    const now = new Date('2026-08-05T12:00:00.000Z');

    await loadMyDayEntries(tx as never, 'staff-1', restrictedAccess, now);

    expect(tx.workflowItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          assigneeStaffId: 'staff-1',
          doneAt: null,
          instance: { AND: [{ status: 'ACTIVE' }, { client: restrictedAccess }] },
        },
      }),
    );
    // Zugewiesen oder ohne Zuweisung selbst angelegt; beide Abfragen mit Mandantenfilter.
    expect(tx.clientReminder.findMany.mock.calls.map(([args]) => args.where)).toEqual(
      [
        { assignees: { some: { staffId: 'staff-1' } } },
        { assignees: { none: {} }, createdByStaff: 'staff-1' },
      ].map((zustaendig) => ({
        doneAt: null,
        OR: [{ clientId: null }, { client: restrictedAccess }],
        ...zustaendig,
      })),
    );
    expect(tx.appointment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ownerStaffId: 'staff-1',
          status: { not: 'CANCELLED' },
          endsAt: { gte: now },
          OR: [{ clientId: null }, { client: restrictedAccess }],
        }),
      }),
    );
    expect(tx.phoneNote.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          forwardToStaff: 'staff-1',
          doneAt: null,
          OR: [{ clientId: null }, { client: restrictedAccess }],
        }),
      }),
    );
  });

  it('führt zugewiesene und selbst angelegte Wiedervorlagen nach Fälligkeit zusammen', async () => {
    const wiedervorlage = (id: string, tag: number, stunde = 0) => ({
      id,
      subject: 'Rückruf',
      dueDate: new Date(Date.UTC(2026, 7, tag)),
      createdAt: new Date(Date.UTC(2026, 6, 1, stunde)),
      client: null,
    });
    tx.clientReminder.findMany
      .mockResolvedValueOnce([wiedervorlage('a', 1), wiedervorlage('d', 3, 2)])
      .mockResolvedValueOnce([
        wiedervorlage('b', 2),
        wiedervorlage('c', 3, 1),
        wiedervorlage('e', 4),
      ]);
    const nurWiedervorlagen = {
      workflows: false,
      reminders: true,
      appointments: false,
      phoneNotes: false,
    };

    const result = await loadMyDayEntries(
      tx as never,
      'staff-1',
      {},
      new Date('2026-08-05T12:00:00.000Z'),
      nurWiedervorlagen,
      4,
    );

    expect(result.map((entry) => entry.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('fragt deaktivierte Teilmodule nicht ab', async () => {
    await loadMyDayEntries(tx as never, 'staff-1', {}, new Date(), {
      workflows: false,
      reminders: true,
      appointments: false,
      phoneNotes: false,
    });

    expect(tx.workflowItem.findMany).not.toHaveBeenCalled();
    expect(tx.clientReminder.findMany).toHaveBeenCalledTimes(2);
    expect(tx.appointment.findMany).not.toHaveBeenCalled();
    expect(tx.phoneNote.findMany).not.toHaveBeenCalled();
  });

  it('behaelt fuer chronologische Ansichten das gemeinsame Standardlimit bei', async () => {
    const notes = Array.from({ length: 25 }, (_, index) => ({
      id: `phone-${index}`,
      subject: `Telefonzettel ${index}`,
      callerName: 'Anrufer',
      client: null,
      createdAt: new Date(Date.UTC(2026, 6, 1, 0, index)),
    }));
    tx.phoneNote.findMany.mockImplementation(async ({ take }: { take: number }) =>
      notes.slice(0, take),
    );
    tx.clientReminder.findMany.mockResolvedValueOnce([
      {
        id: 'newer-reminder',
        subject: 'Neuere Rückfrage',
        dueDate: new Date('2026-08-01T00:00:00Z'),
        client: null,
      },
    ]);

    const result = await loadMyDayEntries(tx as never, 'staff-1');

    expect(result).toHaveLength(20);
    expect(result.map((entry) => entry.id)).toEqual(notes.slice(0, 20).map((note) => note.id));
  });
});
