import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MANAGED_DOC_SELECT } from '@/server/documents/managed-docs';

const h = vi.hoisted(() => {
  const tx = {
    client: { findUnique: vi.fn() },
    clientContact: { findMany: vi.fn() },
    gwgOnboardingInvite: { count: vi.fn() },
    clientReminderAssignee: { findMany: vi.fn() },
    riskMarking: { findMany: vi.fn() },
    riskAnalysis: { findMany: vi.fn() },
    phoneNote: { findMany: vi.fn() },
    taxDeadline: { findMany: vi.fn() },
    clientCustomFieldDef: { findMany: vi.fn() },
    clientCustomFieldValue: { findMany: vi.fn() },
    staffUser: { findMany: vi.fn() },
    workflowInstance: { findMany: vi.fn() },
    clientReminder: { findMany: vi.fn() },
    pendingBinder: { findMany: vi.fn() },
    appointment: { findMany: vi.fn() },
    appointmentRequest: { findMany: vi.fn() },
    clientHandover: { findMany: vi.fn() },
    request: { count: vi.fn(), findMany: vi.fn() },
    documentFolder: { findMany: vi.fn() },
    document: { count: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
  };
  const canViewClientTx = vi.fn();
  const loadMailDeliveryTx = vi.fn(async () => new Map());
  return { tx, canViewClientTx, loadMailDeliveryTx };
});

vi.mock('@taxtronik/db', () => ({
  withTenantContext: vi.fn(async (_ctx: unknown, callback: (tx: typeof h.tx) => unknown) =>
    callback(h.tx),
  ),
}));

vi.mock('@/server/auth/rbac', () => ({
  canViewClientTx: h.canViewClientTx,
}));

vi.mock('@/server/mail/delivery-status', () => ({
  loadMailDeliveryTx: h.loadMailDeliveryTx,
}));

import { withTenantContext } from '@taxtronik/db';
import {
  CLIENT_DOCUMENTS_PAGE_SIZE,
  CLIENT_REQUESTS_CAP,
  loadClientCockpitHeader,
  loadClientDocumentsPage,
  loadHandoversBlockTx,
  loadPhoneNotesBlockTx,
  loadRemindersBlockTx,
  loadRequestsBlockTx,
  loadUpcomingBlockTx,
  parseClientDocumentsDeleted,
  parseClientDocumentsFolder,
  parseClientDocumentsPage,
  parseClientDocumentsSearch,
  startClientCockpitBlocks,
  type ClientDocumentsQuery,
  type CockpitModules,
} from '../_data';

const ctx = {
  tenantId: 'tenant-1',
  actorId: 'staff-1',
  actorType: 'STAFF' as const,
};
const session = {} as never;

function managedDocumentRow(id: string) {
  return {
    id,
    title: `Dokument ${id}`,
    mimeType: 'application/pdf',
    classification: 'GENERAL',
    documentTypeId: null,
    documentType: null,
    createdAt: new Date('2026-07-16T10:00:00.000Z'),
    folderId: null,
    deletedAt: null,
    sharedWithClientAt: null,
    versions: [{ sizeBytes: 123n }],
  };
}

/** Wiedervorlage ohne Rechercheauftrag, wie sie die Tabelle liefert. */
const ticketRow = { id: 'rem-1', doneAt: null, archivedAt: null, createdByStaff: 'staff-1' };
const ticketAssignee = { reminderId: 'rem-1', staffId: 'staff-1' };
/** Dieselbe Wiedervorlage im Block. */
const ticket = { ...ticketRow, assignees: [{ staffId: 'staff-1' }], riskMarkings: [] };
const ALL_MODULES: CockpitModules = {
  taxNotices: true,
  appointments: true,
  workflows: true,
  reminders: true,
  binders: true,
  handovers: true,
  phoneNotes: true,
};
const NO_MODULES: CockpitModules = {
  taxNotices: false,
  appointments: false,
  workflows: false,
  reminders: false,
  binders: false,
  handovers: false,
  phoneNotes: false,
};
const BLOCK_QUERIES = [
  h.tx.phoneNote.findMany,
  h.tx.taxDeadline.findMany,
  h.tx.staffUser.findMany,
  h.tx.workflowInstance.findMany,
  h.tx.clientReminder.findMany,
  h.tx.pendingBinder.findMany,
  h.tx.appointment.findMany,
  h.tx.appointmentRequest.findMany,
  h.tx.clientHandover.findMany,
  h.tx.request.findMany,
];

function prepareHeaderRows(onboardingCompletedAt: Date | null = null) {
  h.tx.client.findUnique.mockResolvedValue({
    id: 'client-1',
    onboardingCompletedAt,
    contacts: [],
    gwgChecks: [],
    responsibilities: [],
    _count: { poas: 0, masterChangeRequests: 2 },
  });
  h.tx.gwgOnboardingInvite.count.mockResolvedValue(1);
  h.tx.request.count.mockResolvedValue(3);
  h.tx.clientCustomFieldDef.findMany.mockResolvedValue([]);
  h.tx.clientCustomFieldValue.findMany.mockResolvedValue([]);
}

function prepareBlockRows() {
  for (const query of [
    ...BLOCK_QUERIES,
    h.tx.clientReminderAssignee.findMany,
    h.tx.riskMarking.findMany,
  ])
    query.mockResolvedValue([]);
}

beforeEach(() => {
  vi.resetAllMocks();
  h.canViewClientTx.mockResolvedValue(true);
  h.loadMailDeliveryTx.mockResolvedValue(new Map());
  vi.mocked(withTenantContext).mockImplementation(async (_ctx, callback) =>
    callback(h.tx as never),
  );
});

describe('loadClientCockpitHeader', () => {
  it('behält den Tenant-Backstop und startet nach einem Miss keine Folgeabfragen', async () => {
    h.tx.client.findUnique.mockResolvedValue(null);

    const result = await loadClientCockpitHeader(ctx, session, 'client-foreign');

    expect(result).toEqual({ status: 'not_found' });
    expect(h.tx.client.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'client-foreign', tenantId: 'tenant-1' } }),
    );
    expect(h.tx.clientCustomFieldDef.findMany).not.toHaveBeenCalled();
  });

  it('liefert bei RESTRICTED-Verweigerung fail-closed keine Cockpit-Daten', async () => {
    h.canViewClientTx.mockResolvedValue(false);

    const result = await loadClientCockpitHeader(ctx, session, 'client-restricted');

    expect(result).toEqual({ status: 'forbidden' });
    expect(h.canViewClientTx).toHaveBeenCalledWith(h.tx, session, 'client-restricted');
    expect(h.tx.client.findUnique).not.toHaveBeenCalled();
  });

  it('lädt nur Kopfdaten: keine Blocklisten, Dokumente oder Anforderungszeilen', async () => {
    prepareHeaderRows();

    const result = await loadClientCockpitHeader(ctx, session, 'client-1');

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Kopf wurde nicht geladen.');
    // Onboarding zählt Anforderungen statt eine gekappte Liste zu laden.
    expect(result.data).toMatchObject({
      pendingChangeRequests: 2,
      onboardingCounts: { gwgInvites: 1, requests: 3 },
    });
    const clientArgs = h.tx.client.findUnique.mock.calls[0]![0];
    expect(clientArgs.include).not.toHaveProperty('requests');
    expect(clientArgs.include).not.toHaveProperty('documentFolders');
    expect(clientArgs.include._count.select).toEqual({
      poas: true,
      masterChangeRequests: { where: { status: 'PENDING' } },
    });
    for (const query of BLOCK_QUERIES) expect(query).not.toHaveBeenCalled();
    expect(h.tx.document.findMany).not.toHaveBeenCalled();
    expect(h.tx.document.count).not.toHaveBeenCalled();
  });

  it('zählt nach abgeschlossenem Onboarding nichts dafür', async () => {
    prepareHeaderRows(new Date('2026-07-01T00:00:00.000Z'));

    const result = await loadClientCockpitHeader(ctx, session, 'client-1');

    expect(result).toMatchObject({ status: 'ok', data: { onboardingCounts: null } });
    for (const model of ['gwgOnboardingInvite', 'request'] as const)
      expect(h.tx[model].count).not.toHaveBeenCalled();
  });

  it('liest eigene Werte nur, wenn es Felder dafür gibt', async () => {
    prepareHeaderRows();
    await loadClientCockpitHeader(ctx, session, 'client-1');
    expect(h.tx.clientCustomFieldValue.findMany).not.toHaveBeenCalled();

    h.tx.clientCustomFieldDef.findMany.mockResolvedValue([{ id: 'feld-1' }]);
    h.tx.clientCustomFieldValue.findMany.mockResolvedValue([{ id: 'wert-1' }]);
    await expect(loadClientCockpitHeader(ctx, session, 'client-1')).resolves.toMatchObject({
      data: { customValues: [{ id: 'wert-1' }] },
    });
    expect(h.tx.clientCustomFieldValue.findMany).toHaveBeenCalledWith({
      where: { clientId: 'client-1' },
    });
  });
});

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Ergebnis der (gemockten) Tenant-Transaktion des letzten startClientCockpitBlocks-Aufrufs. */
function lastTransaction(): Promise<unknown> {
  const results = vi.mocked(withTenantContext).mock.results;
  return results.at(-1)!.value as Promise<unknown>;
}

const NO_UPCOMING = {
  taxDeadlines: [],
  moreTaxDeadlines: false,
  upcomingAppointments: [],
  moreAppointments: false,
  pendingAppointmentRequests: [],
  pendingAppointmentRequestCount: 0,
};

describe('Loader je Cockpit-Block', () => {
  it('lädt Anforderungen mit Cap und schmalem Select', async () => {
    h.tx.request.findMany.mockResolvedValue([{ id: 'r1' }]);

    await expect(loadRequestsBlockTx(h.tx as never, 'client-1')).resolves.toEqual([{ id: 'r1' }]);
    expect(h.tx.request.findMany).toHaveBeenCalledWith({
      where: { clientId: 'client-1' },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: CLIENT_REQUESTS_CAP,
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        dueAt: true,
        responses: { take: 1, orderBy: { createdAt: 'desc' }, select: { createdAt: true } },
      },
    });
  });

  it('fragt Steuertermine und Termine nur für aktive Module ab', async () => {
    const now = new Date('2026-07-16T10:00:00.000Z');
    for (const query of BLOCK_QUERIES) query.mockResolvedValue([]);

    await expect(
      loadUpcomingBlockTx(
        h.tx as never,
        'client-1',
        { taxNotices: true, appointments: false },
        now,
      ),
    ).resolves.toEqual(NO_UPCOMING);
    expect(h.tx.taxDeadline.findMany).toHaveBeenCalledWith({
      where: {
        clientId: 'client-1',
        status: { in: ['PLANNED', 'REMINDED', 'IN_PROGRESS', 'OVERDUE'] },
      },
      orderBy: { dueDate: 'asc' },
      // Eine über der Anzeige: Sie sagt, ob es weitere gibt.
      take: 13,
    });
    expect(h.tx.appointment.findMany).not.toHaveBeenCalled();
    expect(h.tx.appointmentRequest.findMany).not.toHaveBeenCalled();

    await loadUpcomingBlockTx(
      h.tx as never,
      'client-1',
      { taxNotices: false, appointments: true },
      now,
    );
    expect(h.tx.taxDeadline.findMany).toHaveBeenCalledTimes(1);
    expect(h.tx.appointment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: 'client-1', status: { not: 'CANCELLED' }, endsAt: { gte: now } },
        take: 6,
      }),
    );
    const [requests] = h.tx.appointmentRequest.findMany.mock.calls[0]!;
    expect(requests).toMatchObject({
      where: { clientId: 'client-1', status: 'PENDING' },
      take: 100,
    });
    expect(h.tx.clientContact.findMany).not.toHaveBeenCalled();
  });

  it('nennt zu jeder Terminanfrage den anfragenden Kontakt', async () => {
    h.tx.appointment.findMany.mockResolvedValue([]);
    h.tx.appointmentRequest.findMany.mockResolvedValue([
      { id: 'a1', createdByContact: 'kontakt-1' },
      { id: 'a2', createdByContact: null },
      { id: 'a3', createdByContact: 'kontakt-1' },
    ]);
    h.tx.clientContact.findMany.mockResolvedValue([{ id: 'kontakt-1', fullName: 'Max Muster' }]);

    const { pendingAppointmentRequests } = await loadUpcomingBlockTx(
      h.tx as never,
      'client-1',
      { taxNotices: false, appointments: true },
      new Date('2026-07-16T10:00:00.000Z'),
    );

    expect(pendingAppointmentRequests.map(({ id, contactName }) => [id, contactName])).toEqual([
      ['a1', 'Max Muster'],
      ['a2', null],
      ['a3', 'Max Muster'],
    ]);
    expect(h.tx.clientContact.findMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ['kontakt-1'] } },
      select: { id: true, fullName: true },
    });
  });

  // Fachkatalog: REMINDER-TICKET-001
  it('zeigt nicht archivierte Wiedervorlagen: alle offenen, dann die zuletzt erledigten', async () => {
    const doneAt = new Date('2026-07-15T10:00:00.000Z');
    h.tx.clientReminder.findMany.mockResolvedValue([
      { id: 'offen', doneAt: null },
      { id: 'erledigt', doneAt },
    ]);

    h.tx.clientReminderAssignee.findMany.mockResolvedValue([
      { reminderId: 'offen', staffId: 'staff-1' },
      { reminderId: 'offen', staffId: 'staff-2' },
    ]);
    const markierung = { id: 'm1', analysisId: 'a1', verantwortlichId: 'staff-1' };
    h.tx.riskMarking.findMany.mockResolvedValue([{ ...markierung, reminderId: 'erledigt' }]);
    h.tx.riskAnalysis.findMany.mockResolvedValue([{ id: 'a1', archivedAt: null }]);

    // Zuständige und Rechercheaufträge für beide Teile in je einer Abfrage.
    await expect(loadRemindersBlockTx(h.tx as never, 'client-1')).resolves.toEqual([
      {
        id: 'offen',
        doneAt: null,
        assignees: [{ staffId: 'staff-1' }, { staffId: 'staff-2' }],
        riskMarkings: [],
      },
      {
        id: 'erledigt',
        doneAt,
        assignees: [],
        riskMarkings: [{ ...markierung, analysis: { archivedAt: null } }],
      },
    ]);
    for (const { findMany } of [h.tx.clientReminderAssignee, h.tx.riskMarking])
      expect(findMany).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ where: { reminderId: { in: ['offen', 'erledigt'] } } }),
      );

    // Offene (NULL) stehen nach Fälligkeit vorn; eine Abfrage liefert beide Teile.
    expect(h.tx.clientReminder.findMany).toHaveBeenCalledExactlyOnceWith({
      where: { clientId: 'client-1', archivedAt: null },
      orderBy: [{ doneAt: { sort: 'desc', nulls: 'first' } }, { dueDate: 'asc' }],
      take: 150,
    });
  });

  // Fachkatalog: REMINDER-TICKET-001
  it.each([
    { offen: 100, erledigt: 60, abfragen: 1 },
    { offen: 101, erledigt: 60, abfragen: 3 },
    { offen: 149, erledigt: 1, abfragen: 3 },
    { offen: 149, erledigt: 0, abfragen: 1 },
    { offen: 230, erledigt: 0, abfragen: 3 },
    { offen: 3, erledigt: 200, abfragen: 1 },
  ])(
    'kürzt nie offene Wiedervorlagen: $offen offen, $erledigt erledigt',
    async ({ offen, erledigt, abfragen }) => {
      const bestand = [
        ...Array.from({ length: offen }, (_, i) => ({ id: `o${i}`, doneAt: null })),
        ...Array.from({ length: erledigt }, (_, i) => ({ id: `e${i}`, doneAt: new Date(i) })),
      ];
      h.tx.clientReminder.findMany.mockImplementation(
        async ({ where, take }: { where: { doneAt?: unknown }; take?: number }) =>
          bestand
            .filter((row) => !('doneAt' in where) || (where.doneAt === null) === !row.doneAt)
            .slice(0, take),
      );
      h.tx.clientReminderAssignee.findMany.mockResolvedValue([]);
      h.tx.riskMarking.findMany.mockResolvedValue([]);

      const rows = await loadRemindersBlockTx(h.tx as never, 'client-1');

      expect(rows.map((row) => row.id)).toEqual([
        ...bestand.slice(0, offen).map((row) => row.id),
        ...bestand.slice(offen, offen + 50).map((row) => row.id),
      ]);
      expect(h.tx.clientReminder.findMany).toHaveBeenCalledTimes(abfragen);
    },
  );

  it('lädt Telefonnotizen mit ihren Wiedervorlagen', async () => {
    const doneAt = new Date('2026-07-15T10:00:00.000Z');
    h.tx.phoneNote.findMany.mockResolvedValue([
      { id: 'n1', doneAt: null },
      { id: 'n2', doneAt },
    ]);
    const reminder = { id: 'rem-1', subject: 'Rückruf', dueDate: null, doneAt: null };
    h.tx.clientReminder.findMany.mockResolvedValue([{ ...reminder, phoneNoteId: 'n1' }]);

    await expect(loadPhoneNotesBlockTx(h.tx as never, 'client-1')).resolves.toEqual([
      { id: 'n1', doneAt: null, reminders: [reminder] },
      { id: 'n2', doneAt, reminders: [] },
    ]);

    // Offene (NULL) stehen vorn; eine Abfrage liefert beide Teile.
    expect(h.tx.phoneNote.findMany).toHaveBeenCalledExactlyOnceWith({
      where: { clientId: 'client-1' },
      orderBy: [{ doneAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
      take: 120,
    });
    expect(h.tx.clientReminder.findMany).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: { phoneNoteId: { in: ['n1', 'n2'] } },
        orderBy: [{ doneAt: { sort: 'asc', nulls: 'first' } }, { dueDate: 'asc' }],
      }),
    );
  });

  it('hängt jeder Anlieferung den Zustellstatus ihrer Abhol-Mail an (F-08)', async () => {
    h.tx.clientHandover.findMany.mockResolvedValue([{ id: 'ho-1' }, { id: 'ho-2' }]);
    const delivered = [{ purpose: 'pickup', status: 'SENT' }];
    h.loadMailDeliveryTx.mockResolvedValue(new Map([['ho-1', delivered]]));

    await expect(loadHandoversBlockTx(h.tx as never, 'client-1')).resolves.toEqual([
      { id: 'ho-1', mailDelivery: delivered },
      { id: 'ho-2', mailDelivery: [] },
    ]);
    expect(h.loadMailDeliveryTx).toHaveBeenCalledWith(h.tx, {
      resourceType: 'client_handover',
      resourceIds: ['ho-1', 'ho-2'],
    });
  });
});

describe('startClientCockpitBlocks', () => {
  it('prüft den Zugriff in der eigenen Transaktion und lädt ohne Zugriff nichts', async () => {
    h.canViewClientTx.mockResolvedValue(false);

    const loads = startClientCockpitBlocks(ctx, session, 'client-restricted', ALL_MODULES);

    for (const load of Object.values(loads)) await expect(load).resolves.toBeNull();
    expect(h.canViewClientTx).toHaveBeenCalledExactlyOnceWith(h.tx, session, 'client-restricted');
    for (const query of BLOCK_QUERIES) expect(query).not.toHaveBeenCalled();
    await expect(lastTransaction()).resolves.toBeUndefined();
  });

  it('liefert jedem Block seine eigenen Daten und lädt die Mitarbeiterauswahl einmal', async () => {
    prepareBlockRows();
    const staff = [{ id: 'staff-1', fullName: 'Anna' }];
    h.tx.request.findMany.mockResolvedValue([{ id: 'r1' }]);
    // Deaktivierte Personen stehen nicht zur Auswahl; genannt wird, wer irgendwo steht.
    h.tx.staffUser.findMany.mockResolvedValue([
      { ...staff[0], active: true },
      { id: 'staff-2', fullName: 'Max Beispiel', active: false },
      { id: 'staff-3', fullName: 'Petra Probe', active: false },
    ]);
    h.tx.clientReminder.findMany.mockResolvedValueOnce([ticketRow]);
    h.tx.clientReminderAssignee.findMany.mockResolvedValue([ticketAssignee]);
    h.tx.phoneNote.findMany.mockResolvedValueOnce([
      { id: 'note-1', forwardToStaff: 'staff-1' },
      { id: 'note-2', forwardToStaff: 'staff-2' },
    ]);
    h.tx.workflowInstance.findMany.mockResolvedValue([{ id: 'wf-1' }]);
    h.tx.pendingBinder.findMany.mockResolvedValue([{ id: 'binder-1' }]);
    h.tx.taxDeadline.findMany.mockResolvedValue([{ id: 'deadline-1' }]);

    const loads = startClientCockpitBlocks(
      ctx,
      session,
      'client-1',
      ALL_MODULES,
      new Date('2026-07-16T10:00:00.000Z'),
    );

    await expect(loads.requests).resolves.toEqual([{ id: 'r1' }]);
    await expect(loads.upcoming).resolves.toEqual({
      ...NO_UPCOMING,
      taxDeadlines: [{ id: 'deadline-1' }],
      formerStaff: [],
      staffList: staff,
    });
    await expect(loads.workflows).resolves.toEqual({
      workflows: [{ id: 'wf-1' }],
      moreWorkflows: false,
    });
    await expect(loads.reminders).resolves.toEqual({
      reminders: [ticket],
      submittableResearch: new Set(),
      formerStaff: [],
      staffList: staff,
    });
    await expect(loads.phoneNotes).resolves.toEqual({
      phoneNotes: [
        { id: 'note-1', forwardToStaff: 'staff-1', reminders: [] },
        { id: 'note-2', forwardToStaff: 'staff-2', reminders: [] },
      ],
      formerStaff: [{ id: 'staff-2', fullName: 'Max Beispiel' }],
      staffList: staff,
    });
    await expect(loads.binders).resolves.toEqual([{ id: 'binder-1' }]);
    await expect(loads.handovers).resolves.toEqual([]);
    // Zu den Wiedervorlagen des Mandanten kommen die der Telefonnotizen.
    const calls = new Map([[h.tx.clientReminder.findMany, 2]]);
    for (const query of BLOCK_QUERIES) expect(query).toHaveBeenCalledTimes(calls.get(query) ?? 1);
    expect(h.tx.document.findMany).not.toHaveBeenCalled();
    await expect(lastTransaction()).resolves.toBeUndefined();
  });

  it('stellt die Abfragen in fester Reihenfolge an (Anforderungen zuerst, Anlieferungen zuletzt)', async () => {
    prepareBlockRows();

    const loads = startClientCockpitBlocks(ctx, session, 'client-1', ALL_MODULES);
    await Promise.all(Object.values(loads));

    const order = [
      h.tx.request.findMany,
      h.tx.taxDeadline.findMany,
      h.tx.appointment.findMany,
      h.tx.appointmentRequest.findMany,
      h.tx.staffUser.findMany,
      h.tx.workflowInstance.findMany,
      h.tx.clientReminder.findMany,
      h.tx.phoneNote.findMany,
      h.tx.pendingBinder.findMany,
      h.tx.clientHandover.findMany,
    ].map((query) => query.mock.invocationCallOrder[0]!);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('fragt abgeschaltete Module nicht ab (Anforderungen immer)', async () => {
    prepareBlockRows();

    const loads = startClientCockpitBlocks(ctx, session, 'client-1', NO_MODULES);

    await expect(loads.requests).resolves.toEqual([]);
    await expect(loads.reminders).resolves.toEqual({
      reminders: [],
      submittableResearch: new Set(),
      formerStaff: [],
      staffList: [],
    });
    await expect(loads.upcoming).resolves.toEqual({
      ...NO_UPCOMING,
      formerStaff: [],
      staffList: [],
    });
    expect(h.tx.request.findMany).toHaveBeenCalledTimes(1);
    for (const query of BLOCK_QUERIES.filter((q) => q !== h.tx.request.findMany)) {
      expect(query).not.toHaveBeenCalled();
    }
  });

  it('streamt einen Block, sobald SEINE Daten da sind, auch wenn andere noch laden', async () => {
    prepareBlockRows();
    const reminders = deferred<unknown[]>();
    h.tx.clientReminder.findMany.mockReturnValueOnce(reminders.promise);
    h.tx.request.findMany.mockResolvedValue([{ id: 'r1' }]);

    const loads = startClientCockpitBlocks(ctx, session, 'client-1', ALL_MODULES);
    let remindersDone = false;
    void loads.reminders.then(() => {
      remindersDone = true;
    });

    await expect(loads.requests).resolves.toEqual([{ id: 'r1' }]);
    await expect(loads.workflows).resolves.toEqual({ workflows: [], moreWorkflows: false });
    expect(remindersDone).toBe(false);

    h.tx.clientReminderAssignee.findMany.mockResolvedValue([ticketAssignee]);
    reminders.resolve([ticketRow]);
    await expect(loads.reminders).resolves.toEqual({
      reminders: [ticket],
      submittableResearch: new Set(),
      formerStaff: [],
      staffList: [],
    });
    await expect(lastTransaction()).resolves.toBeUndefined();
  });

  it('meldet einen Abfragefehler nur dem betroffenen Block und rollt die Transaktion zurück', async () => {
    prepareBlockRows();
    const failure = new Error('Abfrage fehlgeschlagen');
    h.tx.clientReminder.findMany.mockRejectedValue(failure);

    const loads = startClientCockpitBlocks(ctx, session, 'client-1', ALL_MODULES);

    await expect(loads.reminders).rejects.toBe(failure);
    await expect(loads.requests).resolves.toEqual([]);
    await expect(loads.binders).resolves.toEqual([]);
    // Der Callback wirft den Fehler weiter, damit withTenantContext zurückrollt.
    await expect(lastTransaction()).rejects.toBe(failure);
  });

  it('lässt alle Blöcke scheitern, wenn schon die Zugriffsprüfung scheitert', async () => {
    const failure = new Error('Verbindung verloren');
    h.canViewClientTx.mockRejectedValue(failure);

    const loads = startClientCockpitBlocks(ctx, session, 'client-1', ALL_MODULES);

    for (const load of Object.values(loads)) await expect(load).rejects.toBe(failure);
    for (const query of BLOCK_QUERIES) expect(query).not.toHaveBeenCalled();
  });
});

function query(overrides: Partial<ClientDocumentsQuery> = {}): ClientDocumentsQuery {
  return { page: 1, deleted: false, folder: 'all', q: '', ...overrides };
}

function counted(folderId: string | null, count: number, classification = 'GENERAL') {
  return { folderId, classification, _count: { _all: count } };
}

describe('loadClientDocumentsPage', () => {
  it('begrenzt den Payload auf 50 und liefert Count sowie Seitennavigation', async () => {
    h.tx.documentFolder.findMany.mockResolvedValue([
      { id: 'folder-1', name: 'Belege', parentId: null },
    ]);
    h.tx.document.groupBy.mockResolvedValue([
      counted(null, 100),
      counted(null, 23, 'GOBD_INVOICE'),
    ]);
    h.tx.document.findMany.mockResolvedValue(
      Array.from({ length: 23 }, (_, index) => managedDocumentRow(`doc-${index + 101}`)),
    );

    const result = await loadClientDocumentsPage(ctx, session, 'client-1', query({ page: 3 }));

    expect(h.tx.document.findMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', clientId: 'client-1', deletedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 100,
      take: CLIENT_DOCUMENTS_PAGE_SIZE,
      select: MANAGED_DOC_SELECT,
    });
    expect(result).toMatchObject({
      totalCount: 123,
      totalPages: 3,
      page: 3,
      from: 101,
      to: 123,
      hasDatevDocuments: true,
      deleted: false,
    });
    expect(result?.documents).toHaveLength(23);
    // Gesamtzahl und DATEV-Frage stehen schon in den Zählern.
    expect(h.tx.document.count).not.toHaveBeenCalled();
    expect(h.tx.document.findFirst).not.toHaveBeenCalled();
  });

  it.each([
    ['ohne Belege', false, null, false],
    ['mit Belegen neben dem Papierkorb', true, { id: 'datev-1' }, true],
    ['nur gelöschte Belege', true, null, false],
  ])('bietet den DATEV-Export an: %s', async (_fall, deleted, datev, expected) => {
    h.tx.documentFolder.findMany.mockResolvedValue([]);
    h.tx.document.groupBy.mockResolvedValue([
      counted(null, 2, deleted ? 'GOBD_INVOICE' : 'GENERAL'),
    ]);
    h.tx.document.findFirst.mockResolvedValue(datev);
    h.tx.document.findMany.mockResolvedValue([]);

    const result = await loadClientDocumentsPage(ctx, session, 'client-1', query({ deleted }));

    expect(result?.hasDatevDocuments).toBe(expected);
    // Im Papierkorb zählen die Zähler nur Gelöschtes; exportiert wird das Übrige.
    if (deleted)
      expect(h.tx.document.findFirst).toHaveBeenCalledWith({
        where: {
          tenantId: 'tenant-1',
          clientId: 'client-1',
          deletedAt: null,
          classification: { in: ['GOBD_INVOICE', 'GOBD_CONTRACT', 'GOBD_TAX'] },
        },
        select: { id: true },
      });
  });

  it.each([
    [0, 0],
    [CLIENT_DOCUMENTS_PAGE_SIZE - 1, 0],
    [CLIENT_DOCUMENTS_PAGE_SIZE, 1],
  ])('zählt beim Öffnen nur, wenn die Seite voll ist: %i Dokumente', async (anzahl, zaehlungen) => {
    const FOLDER = '11111111-1111-4111-8111-111111111111';
    h.tx.documentFolder.findMany.mockResolvedValue([
      { id: FOLDER, name: 'Belege', parentId: null },
    ]);
    h.tx.document.findMany.mockResolvedValue(
      Array.from({ length: anzahl }, (_, index) => ({
        ...managedDocumentRow(`doc-${index}`),
        ...(index < 2 ? { folderId: FOLDER, classification: 'GOBD_TAX' } : {}),
      })),
    );
    h.tx.document.groupBy.mockResolvedValue([counted(null, 70), counted(FOLDER, 2, 'GOBD_TAX')]);

    const result = await loadClientDocumentsPage(ctx, session, 'client-1', query());

    expect(h.tx.document.groupBy).toHaveBeenCalledTimes(zaehlungen);
    expect(h.tx.document.findMany).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', clientId: 'client-1', deletedAt: null },
        skip: 0,
      }),
    );
    const gesamt = zaehlungen ? 72 : anzahl;
    const imOrdner = Math.min(gesamt, 2);
    expect(result).toMatchObject({
      totalCount: gesamt,
      totalPages: Math.max(1, Math.ceil(gesamt / CLIENT_DOCUMENTS_PAGE_SIZE)),
      from: Math.min(gesamt, 1),
      to: anzahl,
      hasDatevDocuments: gesamt > 0,
      folderCounts: {
        all: gesamt,
        none: gesamt - imOrdner,
        byId: gesamt ? { [FOLDER]: imOrdner } : {},
      },
    });
  });

  it('klemmt manipulierte Seitenwerte an die letzte vorhandene Seite', async () => {
    h.tx.documentFolder.findMany.mockResolvedValue([]);
    h.tx.document.groupBy.mockResolvedValue([counted(null, 51)]);
    h.tx.document.findFirst.mockResolvedValue(null);
    h.tx.document.findMany.mockResolvedValue([managedDocumentRow('doc-51')]);

    const result = await loadClientDocumentsPage(
      ctx,
      session,
      'client-1',
      query({ page: 999, deleted: true }),
    );

    expect(result?.page).toBe(2);
    expect(h.tx.document.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          clientId: 'client-1',
          deletedAt: { not: null },
        },
        skip: 50,
        take: CLIENT_DOCUMENTS_PAGE_SIZE,
      }),
    );
  });

  it('führt bei verweigertem Zugriff keine Dokumentabfragen aus', async () => {
    h.canViewClientTx.mockResolvedValue(false);

    const result = await loadClientDocumentsPage(ctx, session, 'client-restricted', query());

    expect(result).toBeNull();
    expect(h.tx.document.count).not.toHaveBeenCalled();
    expect(h.tx.document.findMany).not.toHaveBeenCalled();
    expect(h.tx.document.groupBy).not.toHaveBeenCalled();
    expect(h.tx.documentFolder.findMany).not.toHaveBeenCalled();
  });

  describe('Ordner und Suche filtern serverseitig über alle Dokumente', () => {
    const FOLDERS = [
      { id: '11111111-1111-4111-8111-111111111111', name: 'Belege', parentId: null },
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: '2026',
        parentId: '11111111-1111-4111-8111-111111111111',
      },
      { id: '33333333-3333-4333-8333-333333333333', name: 'Verträge', parentId: null },
    ];
    const [BELEGE, BELEGE_2026, VERTRAEGE] = FOLDERS.map((folder) => folder.id) as [
      string,
      string,
      string,
    ];

    function prepare(found = 0) {
      h.tx.documentFolder.findMany.mockResolvedValue(FOLDERS);
      h.tx.document.groupBy.mockResolvedValue([
        counted(null, 40),
        counted(BELEGE, 10),
        counted(BELEGE, 20, 'GOBD_INVOICE'),
        counted(BELEGE_2026, 70),
        counted(VERTRAEGE, 5),
      ]);
      // Gezählt wird nur mit Suchbegriff; sonst reichen die Ordnerzähler.
      h.tx.document.count.mockResolvedValue(found);
      h.tx.document.findFirst.mockResolvedValue(null);
      h.tx.document.findMany.mockResolvedValue([managedDocumentRow('doc-1')]);
    }

    it('schränkt Count und Seite auf den Ordner samt Unterordnern ein', async () => {
      prepare();

      const result = await loadClientDocumentsPage(
        ctx,
        session,
        'client-1',
        query({ folder: BELEGE, page: 2 }),
      );

      const where = {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        deletedAt: null,
        folderId: { in: [BELEGE, BELEGE_2026] },
      };
      expect(h.tx.document.count).not.toHaveBeenCalled();
      expect(h.tx.document.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where, skip: 50, take: CLIENT_DOCUMENTS_PAGE_SIZE }),
      );
      expect(result).toMatchObject({ folder: BELEGE, totalCount: 100, totalPages: 2, page: 2 });
    });

    it('filtert „ohne Ordner“ und die Titelsuche über den ganzen Bestand', async () => {
      prepare(3);

      const result = await loadClientDocumentsPage(
        ctx,
        session,
        'client-1',
        query({ folder: 'none', q: '  Rechnung  ', deleted: true }),
      );

      const where = {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        deletedAt: { not: null },
        folderId: null,
        title: { contains: 'Rechnung', mode: 'insensitive' },
      };
      expect(h.tx.document.count).toHaveBeenCalledWith({ where });
      expect(h.tx.document.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
      expect(result).toMatchObject({
        folder: 'none',
        q: 'Rechnung',
        deleted: true,
        totalCount: 3,
      });
    });

    it('zählt „ohne Ordner“ aus den Ordnerzählern', async () => {
      prepare();

      const result = await loadClientDocumentsPage(
        ctx,
        session,
        'client-1',
        query({ folder: 'none' }),
      );

      expect(result).toMatchObject({ folder: 'none', totalCount: 40 });
      expect(h.tx.document.count).not.toHaveBeenCalled();
    });

    it('behandelt fremde Ordner-IDs wie „Alle“', async () => {
      prepare();

      const result = await loadClientDocumentsPage(
        ctx,
        session,
        'client-1',
        query({ folder: '44444444-4444-4444-8444-444444444444' }),
      );

      expect(h.tx.document.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenantId: 'tenant-1', clientId: 'client-1', deletedAt: null },
        }),
      );
      expect(result).toMatchObject({ folder: 'all', totalCount: 145 });
    });

    it('zählt Ordner über alle Dokumente des Zustands (inkl. Unterordner), nicht über die Seite', async () => {
      prepare(145);

      const result = await loadClientDocumentsPage(ctx, session, 'client-1', query({ q: 'x' }));

      expect(h.tx.document.groupBy).toHaveBeenCalledWith({
        by: ['folderId', 'classification'],
        where: { tenantId: 'tenant-1', clientId: 'client-1', deletedAt: null },
        _count: { _all: true },
      });
      expect(result?.folderCounts).toEqual({
        all: 145,
        none: 40,
        byId: { [BELEGE]: 100, [BELEGE_2026]: 70, [VERTRAEGE]: 5 },
      });
      expect(result?.documents[0]).toMatchObject({ id: 'doc-1', mimeType: 'application/pdf' });
    });
  });
});

describe('parseClientDocumentsFolder / parseClientDocumentsSearch', () => {
  it('akzeptiert nur „none“ oder eine UUID als Ordner', () => {
    expect(parseClientDocumentsFolder(undefined)).toBe('all');
    expect(parseClientDocumentsFolder('none')).toBe('none');
    expect(parseClientDocumentsFolder('../etc')).toBe('all');
    expect(parseClientDocumentsFolder(['11111111-1111-4111-8111-111111111111', 'x'])).toBe(
      '11111111-1111-4111-8111-111111111111',
    );
  });

  it('kürzt und begrenzt den Suchbegriff', () => {
    expect(parseClientDocumentsSearch(undefined)).toBe('');
    expect(parseClientDocumentsSearch('  Beleg  ')).toBe('Beleg');
    expect(parseClientDocumentsSearch('x'.repeat(500))).toHaveLength(200);
  });
});

describe('parseClientDocumentsPage', () => {
  it.each([
    [undefined, 1],
    ['', 1],
    ['0', 1],
    ['-1', 1],
    ['1.5', 1],
    ['abc', 1],
    [['3', '4'], 3],
    ['7', 7],
  ])('normalisiert %j zu %i', (value, expected) => {
    expect(parseClientDocumentsPage(value)).toBe(expected);
  });
});

describe('parseClientDocumentsDeleted', () => {
  it('akzeptiert ausschließlich den kanonischen Wert 1', () => {
    expect(parseClientDocumentsDeleted('1')).toBe(true);
    expect(parseClientDocumentsDeleted(['1', '0'])).toBe(true);
    expect(parseClientDocumentsDeleted('true')).toBe(false);
    expect(parseClientDocumentsDeleted(undefined)).toBe(false);
  });
});
