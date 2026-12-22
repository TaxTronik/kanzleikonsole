// Fachkatalog: ACCESS-TENANT-RLS-001, REQ-LIFECYCLE-001
// S-01: the callback reads run in the authenticated tenant's SYSTEM context
// (operations-db.test.ts proves the app role against PostgreSQL).
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  withSystemContext: vi.fn(),
  requestFindMany: vi.fn(),
  gwgCheckFindMany: vi.fn(),
  readModules: vi.fn(),
  evidenceRecord: vi.fn(),
  notifyMany: vi.fn(),
  recipients: vi.fn(),
  emit: vi.fn(),
  queryRaw: vi.fn(),
  receiveResearchResult: vi.fn(),
  claimReceipt: vi.fn(),
  txRequestFindFirst: vi.fn(),
  contactFindFirst: vi.fn(),
  responseCreate: vi.fn(),
  requestUpdateMany: vi.fn(),
}));

vi.mock('@taxtronik/db', () => ({ withSystemContext: h.withSystemContext }));
vi.mock('@/server/settings/modules', () => ({ readModules: h.readModules }));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.evidenceRecord } }));
vi.mock('@/server/notifications/service', () => ({ notifyMany: h.notifyMany }));
vi.mock('@/server/notifications/client-recipients', () => ({
  BETREUENDE_ROLLEN: ['BERUFSTRAEGER', 'HAUPTBEARBEITER'],
  resolveClientEventRecipientsTx: h.recipients,
}));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: h.emit }));
vi.mock('@/server/risk', () => ({ receiveTenantResearchResult: h.receiveResearchResult }));
vi.mock('@/server/n8n/callback-receipts', () => ({
  claimN8nCallbackReceipt: h.claimReceipt,
  N8N_CALLBACK_OPERATIONS: {
    inboundMail: 'request-inbound',
    researchResult: 'research-result',
  },
}));

import {
  getExpiringGwgChecks,
  getOverdueRequestsForTenant,
  getRequestDetailForTenant,
  handleInboundRequestEmail,
  receiveResearchResultForTenant,
} from '../operations';

const TENANT_ID = randomUUID();
const CONNECTION_ID = randomUUID();
const REQUEST_ID = randomUUID();
const CONTACT_ID = randomUUID();
const callbackReceipt = {
  tenantId: TENANT_ID,
  connectionId: CONNECTION_ID,
  requestId: 'delivery-42',
  operation: 'request-inbound' as const,
};
const CLIENT_ID = randomUUID();
const STAFF_ID = randomUUID();
const tx = {
  $queryRaw: h.queryRaw,
  formSubmission: { findFirst: vi.fn().mockResolvedValue(null) },
  request: {
    findMany: h.requestFindMany,
    findFirst: h.txRequestFindFirst,
    findFirstOrThrow: async () => ({
      title: 'Unterlagen',
      createdByStaff: STAFF_ID,
      taxDeadlineId: null,
      linkedGwgIdDocumentId: null,
    }),
    updateMany: h.requestUpdateMany,
  },
  gwgCheck: { findMany: h.gwgCheckFindMany },
  clientContact: { findFirst: h.contactFindFirst },
  requestResponse: { create: h.responseCreate },
};

beforeEach(() => {
  vi.clearAllMocks();
  h.withSystemContext.mockImplementation(
    async (_tenantId: string, callback: (transaction: typeof tx) => Promise<unknown>) =>
      callback(tx),
  );
  h.readModules.mockResolvedValue({ inboundMail: true });
  h.txRequestFindFirst.mockResolvedValue({
    id: REQUEST_ID,
    clientId: CLIENT_ID,
  });
  // Zeilensperre der offenen Anforderung; die Auskunft über persönliche
  // Anfragen prüft inbound-mail-db.test.ts gegen PostgreSQL.
  h.queryRaw.mockImplementation(async (sql: TemplateStringsArray) =>
    sql.join('').includes('interaction_request') ? [{ managed: false }] : [{ id: REQUEST_ID }],
  );
  h.recipients.mockResolvedValue([STAFF_ID]);
  h.contactFindFirst.mockResolvedValue({ id: CONTACT_ID });
  h.claimReceipt.mockResolvedValue({ duplicate: false });
  h.responseCreate.mockResolvedValue({ id: randomUUID() });
  h.requestUpdateMany.mockResolvedValue({ count: 1 });
  h.evidenceRecord.mockResolvedValue({ id: randomUUID() });
});

describe('n8n operations privacy', () => {
  it('liefert Reminder-Ziele nur aus dem Opt-in-Filter', async () => {
    const now = new Date('2026-07-14T12:00:00.000Z');
    h.requestFindMany.mockResolvedValue([
      {
        id: REQUEST_ID,
        tenantId: TENANT_ID,
        title: 'Unterlagen',
        dueAt: new Date('2026-07-12T12:00:00.000Z'),
        client: {
          name: 'Beispiel GmbH',
          contacts: [{ email: 'opt-in@example.test', fullName: 'Opt In' }],
        },
      },
    ]);

    const result = await getOverdueRequestsForTenant(TENANT_ID, now);

    expect(h.withSystemContext).toHaveBeenCalledWith(TENANT_ID, expect.any(Function));
    expect(h.requestFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          client: {
            include: {
              contacts: {
                where: { active: true, notificationsEnabled: true, email: { not: '' } },
                take: 1,
                orderBy: { fullName: 'asc' },
              },
            },
          },
        },
      }),
    );
    expect(result.requests).toHaveLength(1);
    expect(result.requests[0]).toMatchObject({ signerEmail: 'opt-in@example.test' });
  });

  it('liefert ohne freigegebenen Kontakt kein Reminder-Mailziel', async () => {
    h.requestFindMany.mockResolvedValue([
      {
        id: REQUEST_ID,
        tenantId: TENANT_ID,
        title: 'Unterlagen',
        dueAt: new Date('2026-07-12T12:00:00.000Z'),
        client: { name: 'Beispiel GmbH', contacts: [] },
      },
    ]);

    await expect(
      getOverdueRequestsForTenant(TENANT_ID, new Date('2026-07-14T12:00:00.000Z')),
    ).resolves.toEqual({ count: 0, requests: [] });
  });

  it('gibt in Request-Details nur explizit notifizierbare Kontakte aus', async () => {
    h.txRequestFindFirst.mockResolvedValue({
      id: REQUEST_ID,
      tenantId: TENANT_ID,
      title: 'Unterlagen',
      description: null,
      priority: 'NORMAL',
      status: 'OPEN',
      dueAt: null,
      client: {
        name: 'Beispiel GmbH',
        contacts: [{ id: CONTACT_ID, fullName: 'Opt In', email: 'opt-in@example.test' }],
      },
    });

    const result = await getRequestDetailForTenant(TENANT_ID, REQUEST_ID);

    expect(h.withSystemContext).toHaveBeenCalledWith(TENANT_ID, expect.any(Function));
    expect(h.txRequestFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: REQUEST_ID, tenantId: TENANT_ID },
        include: {
          client: {
            include: {
              contacts: {
                where: {
                  active: true,
                  notificationsEnabled: true,
                  email: { not: '' },
                  client: { allowActive: true, anonymizedAt: null, mandateEndedAt: null },
                },
                orderBy: { fullName: 'asc' },
              },
            },
          },
        },
      }),
    );
    expect(result).toMatchObject({
      notifiableContacts: [{ id: CONTACT_ID, fullName: 'Opt In', email: 'opt-in@example.test' }],
    });
    expect(result).not.toHaveProperty('contactName');
    expect(result).not.toHaveProperty('contactEmail');
  });

  it('liest ablaufende GwG-Prüfungen im SYSTEM-Kontext des Tenants', async () => {
    const validUntil = new Date('2026-07-20T00:00:00.000Z');
    h.gwgCheckFindMany.mockResolvedValue([
      {
        id: 'check-1',
        tenantId: TENANT_ID,
        clientId: 'client-1',
        client: { name: 'Beispiel GmbH' },
        validUntil,
        riskLevel: 'NORMAL',
      },
    ]);

    await expect(
      getExpiringGwgChecks(TENANT_ID, 30, new Date('2026-07-14T12:00:00.000Z')),
    ).resolves.toEqual({
      count: 1,
      checks: [
        {
          id: 'check-1',
          tenantId: TENANT_ID,
          clientId: 'client-1',
          clientName: 'Beispiel GmbH',
          validUntil,
          riskLevel: 'NORMAL',
        },
      ],
    });
    expect(h.withSystemContext).toHaveBeenCalledWith(TENANT_ID, expect.any(Function));
    expect(h.gwgCheckFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenantId: TENANT_ID, status: 'VERIFIED' }),
      }),
    );
  });
});

describe('inbound callback transaction idempotency', () => {
  it('lehnt den direkten Callback vor jeder Mutation ab, wenn Inbound-Mail deaktiviert ist', async () => {
    h.readModules.mockResolvedValue({ inboundMail: false });

    await expect(
      handleInboundRequestEmail(TENANT_ID, {
        requestId: REQUEST_ID,
        fromEmail: 'client@example.test',
        message: 'Antwort',
      }),
    ).resolves.toEqual({ status: 403, error: 'inbound_mail_disabled' });

    expect(h.withSystemContext).not.toHaveBeenCalled();
    expect(h.responseCreate).not.toHaveBeenCalled();
  });

  it('claimed den Receipt unmittelbar vor dem ersten Side Effect in derselben Transaktion', async () => {
    const result = await handleInboundRequestEmail(
      TENANT_ID,
      { requestId: REQUEST_ID, fromEmail: 'CLIENT@EXAMPLE.TEST', message: 'Antwort' },
      callbackReceipt,
    );

    expect(result).toEqual({ status: 200, duplicate: false });
    expect(h.claimReceipt).toHaveBeenCalledWith(tx, {
      ...callbackReceipt,
      operation: 'request-inbound',
    });
    expect(h.claimReceipt.mock.invocationCallOrder[0]).toBeLessThan(
      h.requestUpdateMany.mock.invocationCallOrder[0]!,
    );
    expect(h.requestUpdateMany.mock.invocationCallOrder[0]).toBeLessThan(
      h.responseCreate.mock.invocationCallOrder[0]!,
    );
    expect(h.evidenceRecord).toHaveBeenCalledWith(tx, expect.any(Object));
    expect(h.notifyMany).toHaveBeenCalledWith(
      tx,
      [STAFF_ID],
      expect.objectContaining({ title: 'Unterlagen — Antwort per E-Mail' }),
    );
    expect(h.emit).toHaveBeenCalledOnce();
  });

  it('bestätigt einen vorhandenen Receipt ohne erneute Mutation', async () => {
    h.claimReceipt.mockResolvedValue({ duplicate: true, resultId: null });

    await expect(
      handleInboundRequestEmail(
        TENANT_ID,
        { requestId: REQUEST_ID, fromEmail: 'client@example.test', message: 'Antwort' },
        callbackReceipt,
      ),
    ).resolves.toEqual({ status: 200, duplicate: true });

    expect(h.responseCreate).not.toHaveBeenCalled();
    expect(h.requestUpdateMany).not.toHaveBeenCalled();
    expect(h.notifyMany).not.toHaveBeenCalled();
    expect(h.emit).not.toHaveBeenCalled();
    expect(h.evidenceRecord).not.toHaveBeenCalled();
  });

  it('akzeptiert nur OPEN/IN_PROGRESS und lehnt RESPONDED vor jeder Fachmutation ab', async () => {
    h.txRequestFindFirst.mockResolvedValue(null);

    await expect(
      handleInboundRequestEmail(TENANT_ID, {
        requestId: REQUEST_ID,
        fromEmail: 'client@example.test',
        message: 'Spaetere Folgeantwort',
      }),
    ).resolves.toEqual({ status: 404, error: 'request_not_found_or_closed' });

    expect(h.txRequestFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: { in: ['OPEN', 'IN_PROGRESS'] } }),
      }),
    );
    expect(h.requestUpdateMany).not.toHaveBeenCalled();
    expect(h.responseCreate).not.toHaveBeenCalled();
  });

  it('verliert die Race gegen einen parallelen Abschluss per Status-CAS', async () => {
    h.requestUpdateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      handleInboundRequestEmail(TENANT_ID, {
        requestId: REQUEST_ID,
        fromEmail: 'client@example.test',
        message: 'Parallele Antwort',
      }),
    ).resolves.toEqual({ status: 404, error: 'request_not_found_or_closed' });

    expect(h.requestUpdateMany).toHaveBeenCalledWith({
      where: {
        id: REQUEST_ID,
        tenantId: TENANT_ID,
        clientId: CLIENT_ID,
        status: { in: ['OPEN', 'IN_PROGRESS'] },
      },
      data: { status: 'RESPONDED' },
    });
    expect(h.responseCreate).not.toHaveBeenCalled();
    expect(h.notifyMany).not.toHaveBeenCalled();
    expect(h.emit).not.toHaveBeenCalled();
    expect(h.evidenceRecord).not.toHaveBeenCalled();
  });
});

describe('research callback tenant binding', () => {
  it('übergibt den authentifizierten Tenant und die Research-Operation des Receipts', async () => {
    h.receiveResearchResult.mockResolvedValue({ resultId: 'result-1', duplicate: false });
    const input = { researchRequestId: randomUUID(), body: 'Ergebnis' };

    await expect(
      receiveResearchResultForTenant(TENANT_ID, input, {
        ...callbackReceipt,
        operation: 'request-inbound',
      }),
    ).resolves.toEqual({ resultId: 'result-1', duplicate: false });

    expect(h.receiveResearchResult).toHaveBeenCalledWith(TENANT_ID, input, {
      ...callbackReceipt,
      tenantId: TENANT_ID,
      operation: 'research-result',
    });
  });
});
