// =============================================================================
// F-08: Zustandsautomat der Mail-Outbox (Worker-Kern, ohne Infrastruktur).
//
// Die Aufträge entstehen über den echten Enqueue-Pfad von @taxtronik/mail
// (inkl. Secret-Box-Bindung des Einladungslinks); geprüft wird, dass der
// Worker daraus exakt die bisherigen Versandoptionen erzeugt, eindeutige
// Fehlschläge mit Backoff wiederholt, unklare und Teilzustellungen nie
// wiederholt und die Kanzlei bei jedem endgültigen Fehlschlag benachrichtigt.
//
// Fachkatalog: MAIL-OUTBOX-001
// =============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  enqueueClientContactsMailTx,
  enqueueDirectMailTx,
  MAIL_OUTBOX_PURPOSES,
  type MailOutboxPurpose,
  type MailOutboxResourceType,
  type MailOutboxTarget,
} from '@taxtronik/mail/outbox';
import { enqueueSecretMailTx } from '@taxtronik/mail/outbox-secrets';
import { istTcmsMailAnlass, type TcmsMailAnlass } from '@taxtronik/mail/tcms-vorlagen';
import {
  AnhangNichtFreigegeben,
  MAIL_OUTBOX_MAX_ATTEMPTS,
  MAIL_OUTBOX_RESEND_WINDOW_DAYS,
  processMailOutbox,
  type MailOutboxDeliveryDeps,
} from '../mail-outbox';

const NOW = new Date('2026-10-06T10:00:00.000Z');
const TENANT = '11111111-1111-4111-8111-111111111111';
const CLIENT = '22222222-2222-4222-8222-222222222222';
const INVITE = '33333333-3333-4333-8333-333333333333';
const HANDOVER = '44444444-4444-4444-8444-444444444444';
const REQUEST = '55555555-5555-4555-8555-555555555555';
const VERSION = '66666666-6666-4666-8666-666666666666';
/** taxone (F6): Empfänger in der Kanzlei eines Hinweises zur Rückfrage. */
const BETREUUNG = '99999999-9999-4999-8999-999999999999';

type Row = Record<string, unknown> & { id: string; status: string; attemptCount: number };

async function enqueued(
  enqueue: (tx: {
    mailOutbox: { create: (args: { data: Row }) => Promise<unknown> };
  }) => Promise<string>,
  overrides: Partial<Row> = {},
): Promise<Row> {
  let data: Row | undefined;
  await enqueue({
    mailOutbox: {
      create: async (args) => {
        data = args.data;
        return args.data;
      },
    },
  });
  // Status, Versuchszähler und Anlagezeit setzt die Datenbank per Default.
  return { ...data!, status: 'QUEUED', attemptCount: 0, scanWaitMinutes: 0, ...overrides };
}

const inviteTarget: MailOutboxTarget = {
  tenantId: TENANT,
  clientId: CLIENT,
  purpose: 'gwg-invite',
  resource: { type: 'gwg_onboarding_invite', id: INVITE },
  staffHref: `/staff/clients/${CLIENT}/gwg`,
};

function inviteRow(overrides: Partial<Row> = {}) {
  return enqueued(
    (tx) =>
      enqueueSecretMailTx(tx as unknown as Prisma.TransactionClient, inviteTarget, {
        slug: 'gwg-onboarding',
        to: 'max@example.test',
        vars: { inviteName: 'Max', inviteEmail: 'max@example.test', clientId: CLIENT },
        secretVars: { link: 'https://portal.example.test/gwg-onboarding?token=geheim' },
        fallback: { subject: 'Identifizierung', bodyMd: 'Bitte: {{link}}' },
      }),
    overrides,
  );
}

function handoverRow(overrides: Partial<Row> = {}) {
  return enqueued(
    (tx) =>
      enqueueDirectMailTx(
        tx as unknown as Prisma.TransactionClient,
        {
          tenantId: TENANT,
          clientId: CLIENT,
          purpose: 'handover-ready',
          resource: { type: 'client_handover', id: HANDOVER },
          staffHref: `/staff/clients/${CLIENT}`,
        },
        {
          slug: 'handover-ready',
          to: 'max@example.test',
          vars: { label: 'Belege 2025' },
          n8nEvent: 'client.handover.ready',
          n8nPayload: { tenantId: TENANT, handoverId: HANDOVER },
          fallback: { subject: 'Abholbereit', bodyMd: '{{label}}' },
          attachments: [
            { documentVersionId: VERSION, filename: 'R.pdf', contentType: 'application/pdf' },
          ],
        },
      ),
    overrides,
  );
}

function requestRow(overrides: Partial<Row> = {}) {
  return enqueued(
    (tx) =>
      enqueueClientContactsMailTx(
        tx as unknown as Prisma.TransactionClient,
        {
          tenantId: TENANT,
          clientId: CLIENT,
          purpose: 'request-opened',
          resource: { type: 'request', id: REQUEST },
          staffHref: `/staff/requests/${REQUEST}`,
        },
        {
          slug: 'request-opened',
          vars: { request: { id: REQUEST, title: 'Belege' }, portalUrl: 'https://p/x' },
          n8nEvent: 'request.opened',
          n8nPayload: { tenantId: TENANT, requestId: REQUEST },
          fallback: { subject: 'Neu', bodyMd: '{{request.title}}' },
        },
      ),
    overrides,
  );
}

/** Zustand der Vorgänge, in dem jede Mail noch gewollt ist (Folgebefund F-08). */
function activeResources() {
  return {
    // `vertraulich` liest die Zugriffsregel der taxone-Rückfrage (filterStaffAccessClientTx).
    client: { findFirst: vi.fn().mockResolvedValue({ anonymizedAt: null, vertraulich: false }) },
    invoice: { findFirst: vi.fn().mockResolvedValue({ status: 'SENT', sentAt: NOW }) },
    clientHandover: { findFirst: vi.fn().mockResolvedValue({ status: 'READY' }) },
    request: { findFirst: vi.fn().mockResolvedValue({ status: 'OPEN' }) },
    gwgCheck: {
      findFirst: vi.fn().mockResolvedValue({ status: 'VERIFIED', client: { allowActive: true } }),
    },
    gwgOnboardingInvite: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ status: 'PENDING', expiresAt: new Date('2026-10-20T00:00:00Z') }),
    },
    appointmentRequest: {
      findFirst: vi.fn().mockResolvedValue({
        status: 'ACCEPTED',
        acceptedSlot: { startsAt: '2026-10-20T10:00', endsAt: '2026-10-20T11:00' },
        acceptedAppointment: {
          kind: 'CLIENT_MEETING',
          status: 'CONFIRMED',
          startsAt: new Date('2026-10-20T08:00:00Z'),
        },
      }),
    },
    formSubmission: { findFirst: vi.fn().mockResolvedValue({ status: 'PENDING' }) },
    appointment: {
      findFirst: vi.fn().mockResolvedValue({
        kind: 'CLIENT_MEETING',
        status: 'CONFIRMED',
        startsAt: new Date('2026-10-20T08:00:00Z'),
        endsAt: new Date('2026-10-20T09:00:00Z'),
        title: 'Jahresgespräch',
        location: null,
      }),
    },
    // taxone (F6): offene Rückfrage, aktive Betreuung mit Zugriff ($queryRaw unten).
    portalInboxThread: {
      findFirst: vi.fn().mockResolvedValue({
        status: 'OPEN',
        client: { allowActive: true, anonymizedAt: null, mandateEndedAt: null },
      }),
    },
    staffUser: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ active: true, accountKind: 'STAFF', email: 'max@example.test' }),
    },
  };
}

function harness(rows: Row[], stranded: Row[] = []) {
  const findMany = vi
    .fn()
    .mockImplementation(async (args: { where: { status: unknown } }) =>
      args.where.status === 'SENDING' ? stranded : rows,
    );
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const dbUpdateMany = vi.fn().mockResolvedValue({ count: 0 });
  const resources = activeResources();
  const tx = {
    mailOutbox: { updateMany, findFirst: vi.fn().mockResolvedValue(null) },
    notification: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    $queryRaw: vi.fn(async (sql: TemplateStringsArray) =>
      sql.join('?').includes('app.staff_client_access_pairs(')
        ? [{ clientId: CLIENT, staffId: BETREUUNG }]
        : [{ actorType: 'SYSTEM' }],
    ),
    ...resources,
  };
  const sendTemplateMail = vi
    .fn()
    .mockResolvedValue({ ok: true, sentViaTemplate: false, uncertainFailure: false });
  const notifyClientContacts = vi.fn().mockResolvedValue({
    ok: true,
    recipients: 2,
    attempted: 2,
    externalSideEffectOccurred: false,
    uncertainFailure: false,
  });
  const loadAttachment = vi.fn().mockResolvedValue({
    filename: 'R.pdf',
    content: Buffer.from('%PDF-1.7'),
    contentType: 'application/pdf',
  });
  const notifyStaff = vi.fn().mockResolvedValue(undefined);
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const deps = {
    db: { mailOutbox: { findMany, updateMany: dbUpdateMany } },
    runAtomic: vi.fn(async (_tenantId: string, fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
    sendTemplateMail,
    notifyClientContacts,
    loadAttachment,
    notifyStaff,
    log,
  } as unknown as MailOutboxDeliveryDeps;
  return {
    deps,
    findMany,
    updateMany,
    dbUpdateMany,
    tx,
    resources,
    runAtomic: deps.runAtomic as unknown as ReturnType<typeof vi.fn>,
    sendTemplateMail,
    notifyClientContacts,
    loadAttachment,
    notifyStaff,
    log,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Mail-Outbox: Versand mit unveränderten Optionen', () => {
  it('legt den Einladungslink nur verschlüsselt ab und setzt ihn erst beim Versand ein', async () => {
    const row = await inviteRow();
    expect(JSON.stringify(row.payload)).not.toContain('geheim');
    expect(row.secretVarsEnc).toEqual(expect.any(String));
    expect(String(row.secretVarsEnc)).not.toContain('geheim');

    const h = harness([row]);
    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(h.findMany.mock.calls[1]![0].where).toEqual({
      kind: { not: 'CLIENT_STAFF' },
      status: { in: ['QUEUED', 'RETRY_PENDING'] },
      nextAttemptAt: { lte: NOW },
    });
    // Claim vor dem externen I/O, gebunden an Status und Versuchszähler.
    expect(h.updateMany.mock.calls[0]![0]).toEqual({
      where: { id: row.id, status: 'QUEUED', attemptCount: 0 },
      data: expect.objectContaining({
        status: 'SENDING',
        attemptCount: { increment: 1 },
        lastAttemptAt: NOW,
        nextAttemptAt: null,
      }),
    });
    expect(h.sendTemplateMail).toHaveBeenCalledWith({
      tenantId: TENANT,
      clientId: CLIENT,
      slug: 'gwg-onboarding',
      to: 'max@example.test',
      vars: {
        inviteName: 'Max',
        inviteEmail: 'max@example.test',
        clientId: CLIENT,
        link: 'https://portal.example.test/gwg-onboarding?token=geheim',
      },
      fallback: { subject: 'Identifizierung', bodyMd: 'Bitte: {{link}}' },
    });
    // Terminal: Inhalt und Secret verlassen den Auftrag.
    expect(h.updateMany.mock.calls[1]![0]).toEqual({
      where: { id: row.id, status: 'SENDING', attemptCount: 1, lastAttemptAt: NOW },
      data: expect.objectContaining({
        status: 'PROVIDER_ACCEPTED',
        acceptedAt: NOW,
        payload: {},
        secretVarsEnc: null,
        nextAttemptAt: null,
        recipientsAttempted: 1,
        recipientsAccepted: 1,
        escalatedAt: null,
      }),
    });
    expect(h.notifyStaff).not.toHaveBeenCalled();
    expect(stats).toEqual({
      processed: 1,
      providerAccepted: 1,
      retryPending: 0,
      noRecipient: 0,
      escalated: 0,
      skipped: 0,
      resendContentCleared: 0,
    });
  });

  it('lädt Anhänge aus der gebundenen Fassung und gibt n8n einen Dedupe-Schlüssel je Auftrag', async () => {
    const row = await handoverRow();
    const h = harness([row]);

    await processMailOutbox(h.deps, { now: NOW });

    expect(h.loadAttachment).toHaveBeenCalledWith({
      tenantId: TENANT,
      clientId: row.clientId,
      ref: { documentVersionId: VERSION, filename: 'R.pdf', contentType: 'application/pdf' },
    });
    expect(h.sendTemplateMail).toHaveBeenCalledWith(
      expect.objectContaining({
        n8nEvent: 'client.handover.ready',
        n8nPayload: { tenantId: TENANT, handoverId: HANDOVER },
        n8nDedupeKey: `mail-outbox:${row.id}`,
        attachments: [
          { filename: 'R.pdf', content: Buffer.from('%PDF-1.7'), contentType: 'application/pdf' },
        ],
      }),
    );
  });

  it('löst Kontakte erst beim Versand über notifyClientContacts auf', async () => {
    const row = await requestRow();
    const h = harness([row]);

    await processMailOutbox(h.deps, { now: NOW });

    expect(h.notifyClientContacts).toHaveBeenCalledWith({
      tenantId: TENANT,
      clientId: CLIENT,
      slug: 'request-opened',
      vars: { request: { id: REQUEST, title: 'Belege' }, portalUrl: 'https://p/x' },
      fallback: { subject: 'Neu', bodyMd: '{{request.title}}' },
      n8nEvent: 'request.opened',
      n8nPayload: { tenantId: TENANT, requestId: REQUEST },
      n8nDedupeKey: `mail-outbox:${row.id}`,
    });
    expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({
      status: 'PROVIDER_ACCEPTED',
      recipientsAttempted: 2,
      recipientsAccepted: 2,
    });
  });

  it('versendet nichts, wenn ein paralleler Lauf den Auftrag bereits beansprucht hat', async () => {
    const h = harness([await inviteRow()]);
    h.updateMany.mockResolvedValueOnce({ count: 0 });

    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(h.sendTemplateMail).not.toHaveBeenCalled();
    expect(stats.processed).toBe(0);
  });
});

describe('Mail-Outbox: Retry, Terminalstatus und Kanzlei-Hinweis', () => {
  it('wiederholt eine ausdrückliche Provider-Ablehnung mit exponentiellem Backoff', async () => {
    const row = await inviteRow({ status: 'RETRY_PENDING', attemptCount: 2 });
    const h = harness([row]);
    h.sendTemplateMail.mockResolvedValue({
      ok: false,
      sentViaTemplate: true,
      uncertainFailure: false,
    });

    const stats = await processMailOutbox(h.deps, { now: NOW });

    const retry = h.updateMany.mock.calls[1]![0];
    expect(retry.where).toEqual({
      id: row.id,
      status: 'SENDING',
      attemptCount: 3,
      lastAttemptAt: NOW,
    });
    expect(retry.data).toMatchObject({
      status: 'RETRY_PENDING',
      // dritter Versuch gescheitert → 4 Minuten (1, 2, 4, 8, 16 min)
      nextAttemptAt: new Date('2026-10-06T10:04:00.000Z'),
      recipientsAttempted: 1,
      recipientsAccepted: 0,
    });
    // Payload und Secret bleiben für den nächsten Versuch erhalten.
    expect(retry.data).not.toHaveProperty('payload');
    expect(retry.data).not.toHaveProperty('secretVarsEnc');
    expect(h.notifyStaff).not.toHaveBeenCalled();
    expect(stats.retryPending).toBe(1);
  });

  it('beendet nach dem letzten Versuch mit FAILED und benachrichtigt die Kanzlei am Mandanten', async () => {
    const row = await handoverRow({
      status: 'RETRY_PENDING',
      attemptCount: MAIL_OUTBOX_MAX_ATTEMPTS - 1,
    });
    const h = harness([row]);
    h.sendTemplateMail.mockResolvedValue({
      ok: false,
      sentViaTemplate: false,
      uncertainFailure: false,
    });

    const stats = await processMailOutbox(h.deps, { now: NOW });

    const failed = h.updateMany.mock.calls[1]![0].data;
    expect(failed).toMatchObject({
      status: 'FAILED',
      nextAttemptAt: null,
      escalatedAt: NOW,
    });
    // C4: Inhalt und Secret bleiben für „Erneut senden" erhalten.
    expect(failed).not.toHaveProperty('payload');
    expect(failed).not.toHaveProperty('secretVarsEnc');
    // client_handover kennt der Benachrichtigungs-Scope nicht → Mandant.
    expect(h.notifyStaff).toHaveBeenCalledWith(expect.anything(), {
      tenantId: TENANT,
      clientId: CLIENT,
      staffId: null,
      kind: 'SYSTEM_MAIL_FAILED',
      title: 'E-Mail an Mandanten fehlgeschlagen',
      body: expect.stringContaining(
        'Abholbenachrichtigung: Nach 6 eindeutig gescheiterten Versuchen',
      ),
      href: `/staff/clients/${CLIENT}`,
      resourceType: 'client',
      resourceId: CLIENT,
    });
    expect(stats.escalated).toBe(1);
  });

  it('wartet auf die Virenprüfung des Anhangs, ohne einen Versuch zu verbrauchen', async () => {
    const h = harness([
      await handoverRow({
        status: 'RETRY_PENDING',
        attemptCount: MAIL_OUTBOX_MAX_ATTEMPTS - 1,
        scanWaitMinutes: 24 * 60 - 1,
      }),
    ]);
    h.loadAttachment.mockRejectedValue(new AnhangNichtFreigegeben('scan_pending'));

    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(h.sendTemplateMail).not.toHaveBeenCalled();
    expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({
      status: 'RETRY_PENDING',
      attemptCount: MAIL_OUTBOX_MAX_ATTEMPTS - 1,
      nextAttemptAt: new Date(NOW.getTime() + 15 * 60_000),
      scanWaitMinutes: { increment: 15 },
    });
    expect(h.notifyStaff).not.toHaveBeenCalled();
    expect(stats.retryPending).toBe(1);
  });

  it('gibt nach 24 Stunden ohne Ergebnis der Virenprüfung auf und nennt den Grund', async () => {
    const h = harness([await handoverRow({ scanWaitMinutes: 24 * 60 })]);
    h.loadAttachment.mockRejectedValue(new AnhangNichtFreigegeben('scan_pending'));

    await processMailOutbox(h.deps, { now: NOW });

    expect(h.sendTemplateMail).not.toHaveBeenCalled();
    expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({ status: 'FAILED' });
    expect(h.notifyStaff).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        body: expect.stringContaining(
          'Die Virenprüfung des Anhangs war nach 24 Stunden nicht abgeschlossen; die Mail ist nicht versendet.',
        ),
      }),
    );
  });

  it('wiederholt einen unklaren SMTP-Ausgang nie, sondern eskaliert am Vorgang', async () => {
    const row = await inviteRow();
    const h = harness([row]);
    h.sendTemplateMail.mockResolvedValue({
      ok: false,
      sentViaTemplate: true,
      uncertainFailure: true,
    });

    await processMailOutbox(h.deps, { now: NOW });

    const unknown = h.updateMany.mock.calls[1]![0].data;
    expect(unknown).toMatchObject({ status: 'UNKNOWN', nextAttemptAt: null });
    // C4: Inhalt und Secret bleiben für „Erneut senden" erhalten.
    expect(unknown).not.toHaveProperty('payload');
    expect(unknown).not.toHaveProperty('secretVarsEnc');
    expect(h.notifyStaff).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        title: 'Versandstatus einer Mandanten-E-Mail unklar',
        resourceType: 'gwg_onboarding_invite',
        resourceId: INVITE,
        href: `/staff/clients/${CLIENT}/gwg`,
      }),
    );
  });

  it('behandelt eine Exception des Versands als unklaren Ausgang', async () => {
    const h = harness([await requestRow()]);
    h.notifyClientContacts.mockRejectedValue(new Error('socket hang up'));

    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({ status: 'UNKNOWN' });
    expect(stats.escalated).toBe(1);
  });

  it('meldet Teilzustellung ohne Neuversand und zählt die Empfänger', async () => {
    const h = harness([await requestRow()]);
    h.notifyClientContacts.mockResolvedValue({
      ok: true,
      recipients: 1,
      attempted: 3,
      externalSideEffectOccurred: true,
      uncertainFailure: false,
    });

    await processMailOutbox(h.deps, { now: NOW });

    expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({
      status: 'PARTIAL_FAILURE',
      recipientsAttempted: 3,
      recipientsAccepted: 1,
    });
    expect(h.notifyStaff).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        title: 'Mandanten-E-Mail nur teilweise zugestellt',
        resourceType: 'request',
        resourceId: REQUEST,
      }),
    );
  });

  it('wiederholt einen eindeutigen Totalausfall aller Kontakte', async () => {
    const h = harness([await requestRow()]);
    h.notifyClientContacts.mockResolvedValue({
      ok: false,
      recipients: 0,
      attempted: 2,
      externalSideEffectOccurred: true,
      uncertainFailure: false,
    });

    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({
      status: 'RETRY_PENDING',
      nextAttemptAt: new Date('2026-10-06T10:01:00.000Z'),
      recipientsAttempted: 2,
      recipientsAccepted: 0,
    });
    expect(stats.retryPending).toBe(1);
  });

  it('bleibt ohne bestätigten Kontakt still (NO_RECIPIENT, kein Hinweis)', async () => {
    const h = harness([await requestRow()]);
    h.notifyClientContacts.mockResolvedValue({
      ok: true,
      recipients: 0,
      attempted: 0,
      externalSideEffectOccurred: false,
      uncertainFailure: false,
    });

    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({
      status: 'NO_RECIPIENT',
      recipientsAttempted: 0,
      payload: {},
    });
    expect(h.notifyStaff).not.toHaveBeenCalled();
    expect(stats.noRecipient).toBe(1);
  });

  it('wiederholt ein nicht ladbares Attachment ohne SMTP-Kontakt', async () => {
    const h = harness([await handoverRow()]);
    h.loadAttachment.mockRejectedValue(new Error('HASH_MISMATCH'));

    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(h.sendTemplateMail).not.toHaveBeenCalled();
    expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({ status: 'RETRY_PENDING' });
    expect(stats.retryPending).toBe(1);
  });

  describe('A7: nicht lesbare SMTP-Konfiguration (vor jedem SMTP-Kontakt)', () => {
    const configFailure = {
      ok: false,
      sentViaTemplate: true,
      uncertainFailure: false,
      smtpConfigUnavailable: true,
    };

    it('wiederholt eine Einzelmail mit Backoff statt UNKNOWN', async () => {
      const row = await inviteRow();
      const h = harness([row]);
      h.sendTemplateMail.mockResolvedValue(configFailure);

      const stats = await processMailOutbox(h.deps, { now: NOW });

      const retry = h.updateMany.mock.calls[1]![0];
      expect(retry.data).toMatchObject({
        status: 'RETRY_PENDING',
        nextAttemptAt: new Date('2026-10-06T10:01:00.000Z'),
        lastError:
          'Die SMTP-Konfiguration war nicht lesbar oder ungültig; der Versand wurde vor jedem SMTP-Kontakt abgebrochen. Versuch 1 von 6; erneuter Versuch geplant.',
      });
      // Inhalt und Secret bleiben für den nächsten Versuch erhalten.
      expect(retry.data).not.toHaveProperty('payload');
      expect(h.notifyStaff).not.toHaveBeenCalled();
      expect(stats.retryPending).toBe(1);
    });

    it('wiederholt eine Kontaktmail ohne übergebenen Empfänger', async () => {
      const h = harness([await requestRow()]);
      h.notifyClientContacts.mockResolvedValue({
        ok: false,
        recipients: 0,
        attempted: 2,
        externalSideEffectOccurred: false,
        uncertainFailure: false,
        smtpConfigUnavailable: true,
      });

      const stats = await processMailOutbox(h.deps, { now: NOW });

      expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({
        status: 'RETRY_PENDING',
        recipientsAttempted: 2,
        recipientsAccepted: 0,
        lastError: expect.stringContaining(
          'Keiner von 2 Mail-Einzelversuchen wurde an den Mail-Provider übergeben.',
        ),
      });
      expect(stats.retryPending).toBe(1);
    });

    it('beendet nach dem letzten Versuch mit FAILED und Hinweis auf die SMTP-Einstellungen', async () => {
      const h = harness([
        await handoverRow({ status: 'RETRY_PENDING', attemptCount: MAIL_OUTBOX_MAX_ATTEMPTS - 1 }),
      ]);
      h.sendTemplateMail.mockResolvedValue(configFailure);

      const stats = await processMailOutbox(h.deps, { now: NOW });

      expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({ status: 'FAILED' });
      expect(h.notifyStaff).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          title: 'E-Mail an Mandanten fehlgeschlagen',
          body: expect.stringContaining('Bitte die SMTP-Einstellungen prüfen.'),
        }),
      );
      expect(stats.escalated).toBe(1);
    });

    it('bleibt bei einem Fehler nach Beginn der SMTP-Verbindung UNKNOWN', async () => {
      const h = harness([await inviteRow()]);
      // Verbindungsabbruch ohne Provider-Antwort: sendTemplateMail meldet unklar.
      h.sendTemplateMail.mockResolvedValue({
        ok: false,
        sentViaTemplate: true,
        uncertainFailure: true,
      });

      const stats = await processMailOutbox(h.deps, { now: NOW });

      expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({ status: 'UNKNOWN' });
      expect(stats.retryPending).toBe(0);
      expect(stats.escalated).toBe(1);
    });
  });

  it('eskaliert einen hängenden Versandversuch nach 30 Minuten ohne Neuversand', async () => {
    const lastAttemptAt = new Date('2026-10-06T09:20:00.000Z');
    const stuck = {
      ...(await inviteRow({ status: 'SENDING', attemptCount: 1 })),
      lastAttemptAt,
    };
    const h = harness([], [stuck]);

    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(h.findMany.mock.calls[0]![0].where).toEqual({
      status: 'SENDING',
      lastAttemptAt: { lte: new Date('2026-10-06T09:30:00.000Z') },
    });
    expect(h.updateMany.mock.calls[0]![0]).toEqual({
      where: { id: stuck.id, status: 'SENDING', lastAttemptAt },
      data: expect.objectContaining({
        status: 'UNKNOWN',
        escalatedAt: NOW,
        nextAttemptAt: null,
      }),
    });
    expect(h.updateMany.mock.calls[0]![0].data).not.toHaveProperty('payload');
    expect(h.notifyStaff).toHaveBeenCalledTimes(1);
    expect(h.sendTemplateMail).not.toHaveBeenCalled();
    expect(stats.escalated).toBe(1);
  });
});

// -----------------------------------------------------------------------------
// Folgebefund F-08: Vor jedem (erneuten) Versand prüft der Claim, ob die Mail
// noch gewollt ist. Je Anlass: aktiver Vorgang → Versand; Vorgang erledigt,
// zurückgezogen oder abgesagt → SKIPPED ohne SMTP-Kontakt.
// -----------------------------------------------------------------------------

type Resources = ReturnType<typeof activeResources>;
/** Modelle mit Vorgangsabfrage (findFirst); ohne die übrigen Tabellen der Zugriffsregel. */
type ResourceModel = {
  [K in keyof Resources]: Resources[K] extends { findFirst: unknown } ? K : never;
}[keyof Resources];

const RESOURCE_ID = '77777777-7777-4777-8777-777777777777';
/** Anlässe mit Vorgangsprüfung; Mitteilungen des Tax-CMS prüft ein eigener Block unten. */
type VorgangsAnlass = Exclude<MailOutboxPurpose, TcmsMailAnlass>;
const VORGANG_ANLAESSE = MAIL_OUTBOX_PURPOSES.filter(
  (purpose): purpose is VorgangsAnlass => !istTcmsMailAnlass(purpose),
);
const PURPOSE_RESOURCE: Record<
  VorgangsAnlass,
  { type: MailOutboxResourceType; model: ResourceModel; direct: boolean }
> = {
  'invoice-sent': { type: 'invoice', model: 'invoice', direct: true },
  'invoice-external': { type: 'invoice', model: 'invoice', direct: true },
  'handover-ready': { type: 'client_handover', model: 'clientHandover', direct: true },
  'request-opened': { type: 'request', model: 'request', direct: false },
  'request-staff-replied': { type: 'request', model: 'request', direct: false },
  'gwg-activated': { type: 'gwg_check', model: 'gwgCheck', direct: false },
  'gwg-invite': { type: 'gwg_onboarding_invite', model: 'gwgOnboardingInvite', direct: true },
  'appointment-confirmed': {
    type: 'appointment_request',
    model: 'appointmentRequest',
    direct: true,
  },
  'appointment-rejected': {
    type: 'appointment_request',
    model: 'appointmentRequest',
    direct: true,
  },
  'form-sent': { type: 'form_submission', model: 'formSubmission', direct: false },
  'appointment-changed': { type: 'appointment', model: 'appointment', direct: true },
  'appointment-cancelled': { type: 'appointment', model: 'appointment', direct: true },
  // taxone (F6): Hinweis an eine Person der Kanzlei, nicht an Mandantenkontakte.
  'taxone-rueckfrage': {
    type: 'portal_inbox_thread',
    model: 'portalInboxThread',
    direct: true,
  },
};

/** Je Anlass ein Zustand, in dem die Mail nicht mehr gewollt ist. */
const OBSOLETE_STATE: Record<VorgangsAnlass, { state: unknown; reason: string }> = {
  'invoice-sent': { state: null, reason: 'Die Rechnung existiert nicht mehr.' },
  'invoice-external': {
    state: { status: 'CANCELLED', sentAt: null },
    reason: 'Die Rechnung ist im Mandantenportal nicht sichtbar.',
  },
  'handover-ready': {
    state: { status: 'PICKED_UP' },
    reason: 'Die Unterlagen wurden bereits abgeholt.',
  },
  'request-opened': {
    state: { status: 'CLOSED' },
    reason: 'Die Anforderung ist bereits abgeschlossen.',
  },
  'request-staff-replied': {
    state: { status: 'CANCELLED' },
    reason: 'Die Anforderung wurde storniert.',
  },
  'gwg-activated': {
    state: { status: 'VERIFIED', client: { allowActive: false } },
    reason: 'Die Freischaltung wurde zurückgenommen.',
  },
  'gwg-invite': {
    state: { status: 'CANCELLED', expiresAt: new Date('2026-10-20T00:00:00Z') },
    reason: 'Die GwG-Einladung wurde zurückgezogen.',
  },
  'appointment-confirmed': {
    state: {
      status: 'ACCEPTED',
      acceptedSlot: { startsAt: '2026-10-20T10:00' },
      acceptedAppointment: { status: 'CANCELLED', startsAt: new Date('2026-10-20T08:00:00Z') },
    },
    reason: 'Der Termin wurde abgesagt.',
  },
  'appointment-rejected': { state: null, reason: 'Die Terminanfrage existiert nicht mehr.' },
  'form-sent': {
    state: { status: 'SUBMITTED' },
    reason: 'Das Formular wurde bereits eingereicht.',
  },
  'appointment-changed': {
    state: { status: 'CANCELLED', startsAt: new Date('2026-10-20T08:00:00Z') },
    reason: 'Der Termin wurde inzwischen abgesagt.',
  },
  'appointment-cancelled': {
    state: { status: 'CONFIRMED', startsAt: new Date('2026-10-20T08:00:00Z') },
    reason: 'Der Termin ist nicht abgesagt.',
  },
  'taxone-rueckfrage': {
    state: {
      status: 'RESOLVED',
      client: { allowActive: true, anonymizedAt: null, mandateEndedAt: null },
    },
    reason: 'Die Rückfrage ist bereits erledigt.',
  },
};

function purposeRow(purpose: VorgangsAnlass, overrides: Partial<Row> = {}) {
  const resource = PURPOSE_RESOURCE[purpose];
  const target: MailOutboxTarget = {
    tenantId: TENANT,
    clientId: CLIENT,
    purpose,
    resource: { type: resource.type, id: RESOURCE_ID },
    staffHref: `/staff/clients/${CLIENT}`,
  };
  const mail = {
    slug: purpose,
    vars: { label: 'Vorgang' },
    fallback: { subject: 'S', bodyMd: 'B' },
  };
  const direct = {
    ...mail,
    to: 'max@example.test',
    // taxone (F6): ohne Empfänger in der Kanzlei verwirft die Prüfung (fail-closed).
    ...(purpose === 'taxone-rueckfrage' ? { relevance: { staffId: BETREUUNG } } : {}),
  };
  return enqueued((writer) => {
    const tx = writer as unknown as Prisma.TransactionClient;
    if (!resource.direct) return enqueueClientContactsMailTx(tx, target, mail);
    return purpose === 'gwg-invite'
      ? enqueueSecretMailTx(tx, target, {
          ...direct,
          secretVars: { link: 'https://p/x?token=geheim' },
        })
      : enqueueDirectMailTx(tx, target, direct);
  }, overrides);
}

describe('Mail-Outbox: Zustand des Vorgangs vor jedem Versand', () => {
  it('kennt für jeden Anlass einen Vorgang', () => {
    expect(Object.keys(PURPOSE_RESOURCE).sort()).toEqual([...VORGANG_ANLAESSE].sort());
  });

  it.each(VORGANG_ANLAESSE)('versendet %s, solange der Vorgang aktiv ist', async (purpose) => {
    const row = await purposeRow(purpose);
    const h = harness([row]);
    // Der Standardzustand der Terminanfrage ist „angenommen“ (Bestätigung).
    if (purpose === 'appointment-rejected') {
      h.resources.appointmentRequest.findFirst.mockResolvedValue({ status: 'REJECTED' });
    }
    // Der Standardzustand des Termins ist „aktiv“ (Änderung); die Absage braucht CANCELLED.
    if (purpose === 'appointment-cancelled') {
      h.resources.appointment.findFirst.mockResolvedValue({
        kind: 'CLIENT_MEETING',
        status: 'CANCELLED',
        startsAt: new Date('2026-10-20T08:00:00Z'),
      });
    }

    const stats = await processMailOutbox(h.deps, { now: NOW });

    const resource = PURPOSE_RESOURCE[purpose];
    expect(h.resources[resource.model].findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: RESOURCE_ID, tenantId: TENANT, clientId: CLIENT } }),
    );
    const send = resource.direct ? h.sendTemplateMail : h.notifyClientContacts;
    expect(send).toHaveBeenCalledOnce();
    expect(h.updateMany.mock.calls[0]![0].data).toMatchObject({ status: 'SENDING' });
    expect(stats).toMatchObject({ processed: 1, providerAccepted: 1, skipped: 0 });
  });

  it.each(VORGANG_ANLAESSE)(
    'verwirft %s ohne SMTP-Kontakt, wenn der Vorgang nicht mehr aktuell ist',
    async (purpose) => {
      const row = await purposeRow(purpose);
      const h = harness([row]);
      const { state, reason } = OBSOLETE_STATE[purpose];
      h.resources[PURPOSE_RESOURCE[purpose].model].findFirst.mockResolvedValue(state);

      const stats = await processMailOutbox(h.deps, { now: NOW });

      expect(h.sendTemplateMail).not.toHaveBeenCalled();
      expect(h.notifyClientContacts).not.toHaveBeenCalled();
      expect(h.loadAttachment).not.toHaveBeenCalled();
      expect(h.updateMany).toHaveBeenCalledOnce();
      expect(h.updateMany.mock.calls[0]![0]).toEqual({
        where: { id: row.id, status: 'QUEUED', attemptCount: 0 },
        data: {
          status: 'SKIPPED',
          lastError: `Nicht versendet: ${reason}`,
          payload: {},
          secretVarsEnc: null,
          nextAttemptAt: null,
        },
      });
      // Gewolltes Ergebnis, kein Fehlschlag: keine Kanzlei-Benachrichtigung.
      expect(h.notifyStaff).not.toHaveBeenCalled();
      expect(h.log.info).toHaveBeenCalledWith(
        { outboxId: row.id, tenantId: TENANT, purpose, reason },
        'mail-outbox: Versandauftrag verworfen, Vorgang nicht mehr aktuell',
      );
      expect(stats).toMatchObject({ processed: 0, skipped: 1, escalated: 0 });
    },
  );

  it('Welle 15: meldet eine endgültig gescheiterte Terminmitteilung am Termin', async () => {
    const row = await purposeRow('appointment-changed', {
      status: 'RETRY_PENDING',
      attemptCount: MAIL_OUTBOX_MAX_ATTEMPTS - 1,
    });
    const h = harness([row]);
    h.sendTemplateMail.mockResolvedValue({
      ok: false,
      sentViaTemplate: true,
      uncertainFailure: false,
    });

    await processMailOutbox(h.deps, { now: NOW });

    expect(h.notifyStaff).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        kind: 'SYSTEM_MAIL_FAILED',
        body: expect.stringContaining('Terminänderung: Nach 6 eindeutig gescheiterten Versuchen'),
        resourceType: 'appointment',
        resourceId: RESOURCE_ID,
        clientId: CLIENT,
      }),
    );
  });

  it('prüft auch vor einem Retry und verwirft eine inzwischen zurückgezogene Einladung', async () => {
    const row = await inviteRow({ status: 'RETRY_PENDING', attemptCount: 2 });
    const h = harness([row]);
    h.resources.gwgOnboardingInvite.findFirst.mockResolvedValue({
      status: 'CANCELLED',
      expiresAt: new Date('2026-10-20T00:00:00Z'),
    });

    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(h.updateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: row.id, status: 'RETRY_PENDING', attemptCount: 2 },
      data: { status: 'SKIPPED', secretVarsEnc: null },
    });
    expect(h.sendTemplateMail).not.toHaveBeenCalled();
    expect(stats.skipped).toBe(1);
  });

  it('prüft und beansprucht in derselben Tenant-Transaktion', async () => {
    const h = harness([await handoverRow()]);

    await processMailOutbox(h.deps, { now: NOW });

    // Claim-Transaktion = erste runAtomic: Vorgang lesen, dann CAS nach SENDING.
    expect(h.runAtomic.mock.calls[0]![0]).toBe(TENANT);
    const readOrder = h.resources.clientHandover.findFirst.mock.invocationCallOrder[0]!;
    const claimOrder = h.updateMany.mock.invocationCallOrder[0]!;
    expect(readOrder).toBeLessThan(claimOrder);
    expect(h.runAtomic.mock.invocationCallOrder[0]!).toBeLessThan(readOrder);
  });

  it('zählt einen parallel geänderten Auftrag weder als verworfen noch als versendet', async () => {
    const h = harness([await purposeRow('form-sent')]);
    h.resources.formSubmission.findFirst.mockResolvedValue({ status: 'SUBMITTED' });
    h.updateMany.mockResolvedValueOnce({ count: 0 });

    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(stats).toMatchObject({ processed: 0, skipped: 0 });
    expect(h.log.info).not.toHaveBeenCalled();
  });
});

describe('Mail-Outbox: Inhalt für „Erneut senden" (C4)', () => {
  it('entfernt den erhaltenen Inhalt nach dem Neuversandfenster oder bei Anonymisierung', async () => {
    const h = harness([]);
    h.dbUpdateMany.mockResolvedValue({ count: 2 });

    const stats = await processMailOutbox(h.deps, { now: NOW, tenantId: TENANT });

    expect(MAIL_OUTBOX_RESEND_WINDOW_DAYS).toBe(30);
    expect(h.dbUpdateMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT,
        status: { in: ['FAILED', 'UNKNOWN'] },
        NOT: { payload: { equals: {} } },
        OR: [
          { escalatedAt: { lte: new Date('2026-09-06T10:00:00.000Z') } },
          { client: { anonymizedAt: { not: null } } },
        ],
      },
      data: { payload: {}, secretVarsEnc: null },
    });
    expect(stats.resendContentCleared).toBe(2);
  });

  it('entfernt den Inhalt bei Annahme, Teilzustellung und fehlendem Empfänger weiterhin', async () => {
    const h = harness([await requestRow()]);
    h.notifyClientContacts.mockResolvedValue({
      ok: true,
      recipients: 1,
      attempted: 2,
      externalSideEffectOccurred: false,
      uncertainFailure: false,
    });

    await processMailOutbox(h.deps, { now: NOW });

    expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({
      status: 'PARTIAL_FAILURE',
      payload: {},
      secretVarsEnc: null,
    });
  });
});

// -----------------------------------------------------------------------------
// TCMS Stufe 4: Mitteilungen des Tax-CMS. Der Bestätigungscode liegt nur als
// geheime Variable im Auftrag und verlässt ihn mit JEDEM Endstatus – auch bei
// FAILED/UNKNOWN (kein „Erneut senden“); vor jedem Versuch gelten
// Gültigkeitsende und bestätigter Empfänger.
// -----------------------------------------------------------------------------

const KONTAKT = '88888888-8888-4888-8888-888888888888';
const CODE = '482913';

function tcmsCodeRow(overrides: Partial<Row> = {}) {
  return enqueued(
    (tx) =>
      enqueueSecretMailTx(
        tx as unknown as Prisma.TransactionClient,
        {
          tenantId: TENANT,
          clientId: CLIENT,
          purpose: 'tcms-freigabe-code',
          resource: { type: 'tcms_nachricht', id: RESOURCE_ID },
          staffHref: `/staff/clients/${CLIENT}/tcms`,
        },
        {
          slug: 'tcms-freigabe-code',
          to: 'jana@example.test',
          vars: { freigabe: { titel: 'CMS-Beschreibung v1.2' } },
          secretVars: { code: CODE },
          fallback: { subject: 'Code', bodyMd: 'Ihr Code: {{code}}' },
          relevance: { bis: '2026-10-08T10:00:00.000Z', kontaktId: KONTAKT },
        },
      ),
    overrides,
  );
}

function tcmsHarness(rows: Row[]) {
  const h = harness(rows);
  const clientContact = {
    findFirst: vi.fn().mockResolvedValue({
      active: true,
      email: 'jana@example.test',
      lastLoginAt: new Date('2026-10-01T08:00:00Z'),
      client: { allowActive: true, mandateEndedAt: null },
    }),
  };
  const tx = { ...h.tx, clientContact };
  h.runAtomic.mockImplementation(async (_t: string, fn: (c: typeof tx) => Promise<unknown>) =>
    fn(tx),
  );
  return { ...h, clientContact };
}

describe('Mail-Outbox: Mitteilungen des Tax-CMS (TCMS Stufe 4)', () => {
  it('speichert den Code nur verschlüsselt und setzt ihn erst beim Versand ein', async () => {
    const row = await tcmsCodeRow();
    expect(JSON.stringify(row.payload)).not.toContain(CODE);
    expect(String(row.secretVarsEnc)).not.toContain(CODE);
    const h = tcmsHarness([row]);

    await processMailOutbox(h.deps, { now: NOW });

    expect(h.sendTemplateMail).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: 'tcms-freigabe-code',
        to: 'jana@example.test',
        vars: expect.objectContaining({ code: CODE }),
      }),
    );
    expect(h.updateMany.mock.calls[1]![0].data).toMatchObject({
      status: 'PROVIDER_ACCEPTED',
      payload: {},
      secretVarsEnc: null,
    });
    for (const call of [...h.log.info.mock.calls, ...h.log.warn.mock.calls]) {
      expect(JSON.stringify(call)).not.toContain(CODE);
    }
  });

  it.each([
    [
      'FAILED nach dem letzten Versuch',
      { ok: false, sentViaTemplate: true, uncertainFailure: false },
      'FAILED',
    ],
    [
      'UNKNOWN bei unklarem Ausgang',
      { ok: false, sentViaTemplate: true, uncertainFailure: true },
      'UNKNOWN',
    ],
  ])('entfernt Inhalt und Code auch bei %s (kein Neuversand)', async (_label, result, status) => {
    const row = await tcmsCodeRow({
      status: 'RETRY_PENDING',
      attemptCount: MAIL_OUTBOX_MAX_ATTEMPTS - 1,
    });
    const h = tcmsHarness([row]);
    h.sendTemplateMail.mockResolvedValue(result);

    await processMailOutbox(h.deps, { now: NOW });

    const terminal = h.updateMany.mock.calls[1]![0].data;
    expect(terminal).toMatchObject({ status, payload: {}, secretVarsEnc: null });
    // Der Kanzlei-Hinweis nennt den Anlass, nie den Code.
    expect(h.notifyStaff).toHaveBeenCalledOnce();
    expect(JSON.stringify(h.notifyStaff.mock.calls[0])).not.toContain(CODE);
  });

  it('eskaliert einen hängenden Versuch als UNKNOWN ohne Inhalt und Code', async () => {
    const lastAttemptAt = new Date(NOW.getTime() - 31 * 60_000);
    const stuck = await tcmsCodeRow({ status: 'SENDING', attemptCount: 1, lastAttemptAt });
    const h = tcmsHarness([]);
    h.findMany.mockImplementation(async (args: { where: { status: unknown } }) =>
      args.where.status === 'SENDING' ? [stuck] : [],
    );

    await processMailOutbox(h.deps, { now: NOW });

    expect(h.updateMany.mock.calls[0]![0].data).toMatchObject({
      status: 'UNKNOWN',
      payload: {},
      secretVarsEnc: null,
    });
  });

  it('verwirft den Code nach seinem Gültigkeitsende oder bei geänderter Adresse ohne Versand', async () => {
    const abgelaufen = await tcmsCodeRow();
    const h = tcmsHarness([abgelaufen]);
    vi.setSystemTime(new Date('2026-10-08T10:00:00.000Z'));
    await processMailOutbox(h.deps);
    expect(h.sendTemplateMail).not.toHaveBeenCalled();
    expect(h.updateMany.mock.calls[0]![0].data).toMatchObject({
      status: 'SKIPPED',
      lastError: 'Nicht versendet: Die Mitteilung des Tax-CMS ist abgelaufen.',
      payload: {},
      secretVarsEnc: null,
    });

    vi.setSystemTime(NOW);
    const umgezogen = tcmsHarness([await tcmsCodeRow()]);
    umgezogen.clientContact.findFirst.mockResolvedValue({
      active: true,
      email: 'neu@example.test',
      lastLoginAt: new Date('2026-10-01T08:00:00Z'),
      client: { allowActive: true, mandateEndedAt: null },
    });
    await processMailOutbox(umgezogen.deps, { now: NOW });
    expect(umgezogen.sendTemplateMail).not.toHaveBeenCalled();
    expect(umgezogen.updateMany.mock.calls[0]![0].data).toMatchObject({
      status: 'SKIPPED',
      lastError: 'Nicht versendet: Die E-Mail-Adresse des Empfängers hat sich geändert.',
    });
  });

  it('verwirft den Code, dessen Gültigkeit während des Stapels endet', async () => {
    const zweiter = await tcmsCodeRow();
    const h = tcmsHarness([await tcmsCodeRow(), zweiter]);
    h.sendTemplateMail.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date('2026-10-08T10:00:00.000Z'));
      return { ok: true, sentViaTemplate: false, uncertainFailure: false };
    });

    expect(await processMailOutbox(h.deps)).toMatchObject({ providerAccepted: 1, skipped: 1 });

    expect(h.sendTemplateMail).toHaveBeenCalledOnce();
    expect(h.updateMany.mock.calls.at(-1)![0]).toMatchObject({
      where: { id: zweiter.id },
      data: {
        status: 'SKIPPED',
        lastError: 'Nicht versendet: Die Mitteilung des Tax-CMS ist abgelaufen.',
        payload: {},
        secretVarsEnc: null,
      },
    });
  });
});

// -----------------------------------------------------------------------------
// taxone (F6): Hinweis an die Betreuung zur Rückfrage der Mandantin. Versand an
// die Person der Kanzlei ohne Namenszusatz im Betreff; vor jedem Versuch gelten
// offene Rückfrage und aktive Person mit Zugriff (fail-closed).
// -----------------------------------------------------------------------------

function rueckfrageRow(overrides: Partial<Row> = {}) {
  return enqueued(
    (tx) =>
      enqueueDirectMailTx(
        tx as unknown as Prisma.TransactionClient,
        {
          tenantId: TENANT,
          clientId: CLIENT,
          purpose: 'taxone-rueckfrage',
          resource: { type: 'portal_inbox_thread', id: RESOURCE_ID },
          staffHref: `/staff/clients/${CLIENT}/taxone/fragen`,
        },
        {
          slug: 'taxone-rueckfrage-betreuung',
          to: 'max@example.test',
          vars: { staff: { fullName: 'Max Mustermann' }, link: 'https://k/staff/x' },
          fallback: { subject: 'Neue Rückfrage im Mandantenportal', bodyMd: '{{link}}' },
          subjectSuffix: '',
          relevance: { staffId: BETREUUNG },
        },
      ),
    overrides,
  );
}

describe('Mail-Outbox: Hinweis an die Betreuung zur taxone-Rückfrage', () => {
  it('versendet an die Person der Kanzlei mit leerem Betreffzusatz', async () => {
    const h = harness([await rueckfrageRow()]);

    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(h.sendTemplateMail).toHaveBeenCalledWith({
      tenantId: TENANT,
      clientId: CLIENT,
      slug: 'taxone-rueckfrage-betreuung',
      to: 'max@example.test',
      vars: { staff: { fullName: 'Max Mustermann' }, link: 'https://k/staff/x' },
      fallback: { subject: 'Neue Rückfrage im Mandantenportal', bodyMd: '{{link}}' },
      // Ohne Zusatz ergänzte der Versand bei mehrfach belegter Adresse den Mandantennamen.
      subjectSuffix: '',
    });
    expect(h.resources.staffUser.findFirst).toHaveBeenCalledWith({
      where: { id: BETREUUNG, tenantId: TENANT },
      select: { active: true, accountKind: true, email: true },
    });
    expect(stats).toMatchObject({ processed: 1, providerAccepted: 1, skipped: 0 });
  });

  it('verwirft den Hinweis ohne Versand, wenn die Person nicht mehr aktiv ist', async () => {
    const row = await rueckfrageRow();
    const h = harness([row]);
    h.resources.staffUser.findFirst.mockResolvedValue({
      active: false,
      accountKind: 'STAFF',
      email: 'max@example.test',
    });

    const stats = await processMailOutbox(h.deps, { now: NOW });

    expect(h.sendTemplateMail).not.toHaveBeenCalled();
    expect(h.updateMany.mock.calls[0]![0]).toEqual({
      where: { id: row.id, status: 'QUEUED', attemptCount: 0 },
      data: {
        status: 'SKIPPED',
        lastError: 'Nicht versendet: Der Empfänger in der Kanzlei ist nicht mehr aktiv.',
        payload: {},
        secretVarsEnc: null,
        nextAttemptAt: null,
      },
    });
    expect(h.notifyStaff).not.toHaveBeenCalled();
    expect(stats).toMatchObject({ processed: 0, skipped: 1 });
  });
});
