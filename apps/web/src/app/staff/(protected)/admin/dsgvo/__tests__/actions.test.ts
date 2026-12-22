// Fachkatalog: DSGVO-REQUEST-DEADLINE-001, DSGVO-REQUEST-EVIDENCE-001, DSGVO-CONTACT-EXPORT-001
//
// Review-Befund F-01: DSGVO-Antrag erfassen, Status fortschreiben und Kontakt
// anonymisieren melden Validierungs- und Workflowfehler als `{ ok: false, error }`
// an das Formular (vorher Wurf → error.tsx bzw. stilles Abbrechen). Geprüft wird
// der Rückkanal und dass bei einem Fehler nichts geschrieben wird.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  staffActionGuard: vi.fn(),
  isStaffAdmin: vi.fn(),
  withTenantContext: vi.fn(),
  evidenceRecord: vi.fn(),
  revokeAllSessions: vi.fn(),
  anonymizeContactInTx: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  revalidatePath: vi.fn(),
  enqueueDsgvoExport: vi.fn(),
}));

vi.mock('next/navigation', () => ({ redirect: h.redirect }));
vi.mock('next/cache', () => ({ revalidatePath: h.revalidatePath }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: h.withTenantContext }));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.evidenceRecord } }));
vi.mock('@/server/auth/revocation', () => ({ revokeAllSessions: h.revokeAllSessions }));
vi.mock('@/server/dsgvo/anonymize-contact', () => ({
  anonymizeContactInTx: h.anonymizeContactInTx,
}));
vi.mock('@/server/jobs/dsgvo-export-queue', () => ({ enqueueDsgvoExport: h.enqueueDsgvoExport }));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/actions/staff-action', async () => {
  const { ActionError } = await vi.importActual<typeof import('@/server/actions/action-error')>(
    '@/server/actions/action-error',
  );
  // K-02: der echte mehrphasige Ablauf (inkl. toActionError) über dem Gate-Mock.
  const { createActionRunner } = await vi.importActual<
    typeof import('@/server/actions/action-runner')
  >('@/server/actions/action-runner');
  return {
    ActionError,
    staffActionGuard: h.staffActionGuard,
    staffAction: createActionRunner(h.staffActionGuard),
  };
});

import {
  anonymizeContactAction,
  createDsgvoRequestAction,
  requestContactExportAction,
  updateStatusAction,
} from '../actions';

const REQUEST_ID = '7e6f0d2c-9c1a-4f5b-8d3e-2a1b3c4d5e6f';
const CONTACT_ID = '8d6f0d2c-9c1a-4f5b-8d3e-2a1b3c4d5e7a';
const UPDATED_AT = new Date('2026-01-06T08:00:00.000Z');

function form(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return formData;
}

function requestForm(overrides: Record<string, string> = {}): FormData {
  return form({
    type: 'ACCESS',
    subjectType: 'EXTERNAL',
    subjectRefId: '',
    subjectEmail: 'betroffen@example.de',
    subjectName: 'Erika Musterfrau',
    description: 'Auskunft über alle gespeicherten Daten',
    receivedAt: '2026-01-05',
    ...overrides,
  });
}

describe('DSGVO-Actions — Rückkanal statt Wurf', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Gate-Mock mit der Rollenentscheidung des echten staffActionGuard
    // (requireAdmin + deniedMessage; Wahrheitstabelle: staff-action.test.ts).
    h.staffActionGuard.mockImplementation(
      async (opts: { requireAdmin?: boolean; deniedMessage?: string } = {}) =>
        opts.requireAdmin && !h.isStaffAdmin()
          ? { ok: false, error: opts.deniedMessage ?? 'Nur ADMIN/PARTNER.' }
          : {
              ok: true,
              tenantId: 'tenant-1',
              staffId: 'staff-1',
              ctx: { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
              session: { user: { id: 'staff-1' } },
            },
    );
    h.isStaffAdmin.mockReturnValue(true);
  });

  it('meldet Eingabefehler des Antrags mit Feldzuordnung und schreibt nichts', async () => {
    const result = await createDsgvoRequestAction(null, requestForm({ subjectEmail: 'kein-mail' }));

    expect(result).toMatchObject({
      ok: false,
      error: 'Validierungsfehler.',
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: { subjectEmail: [expect.any(String)] },
    });
    expect(h.withTenantContext).not.toHaveBeenCalled();
    expect(h.redirect).not.toHaveBeenCalled();
  });

  it('lehnt einen Eingangstag in der Zukunft ab, ohne zu schreiben', async () => {
    await expect(
      createDsgvoRequestAction(null, requestForm({ receivedAt: '2999-01-04' })),
    ).resolves.toEqual({ ok: false, error: 'Der Eingangstag darf nicht in der Zukunft liegen.' });
    expect(h.withTenantContext).not.toHaveBeenCalled();
  });

  it('meldet die fehlende Rolle statt zu werfen', async () => {
    h.isStaffAdmin.mockReturnValue(false);

    await expect(createDsgvoRequestAction(null, requestForm())).resolves.toEqual({
      ok: false,
      error: 'Nur ADMIN/PARTNER darf DSGVO-Anträge bearbeiten.',
    });
    expect(h.staffActionGuard).toHaveBeenCalledWith({
      requireAdmin: true,
      deniedMessage: 'Nur ADMIN/PARTNER darf DSGVO-Anträge bearbeiten.',
    });
    expect(h.withTenantContext).not.toHaveBeenCalled();
  });

  it('meldet einen Fehler aus der Transaktion (unbekannte Referenz) ohne Redirect', async () => {
    const tx = {
      clientContact: { findUnique: vi.fn().mockResolvedValue(null) },
      dsgvoRequest: { create: vi.fn() },
    };
    h.withTenantContext.mockImplementation(async (_ctx, fn: (txArg: unknown) => unknown) => fn(tx));

    await expect(
      createDsgvoRequestAction(
        null,
        requestForm({ subjectType: 'CLIENT_CONTACT', subjectRefId: CONTACT_ID }),
      ),
    ).resolves.toEqual({ ok: false, error: 'Referenzierter Mandantenkontakt nicht gefunden.' });
    expect(tx.dsgvoRequest.create).not.toHaveBeenCalled();
    expect(h.evidenceRecord).not.toHaveBeenCalled();
    expect(h.redirect).not.toHaveBeenCalled();
  });

  it('legt einen gültigen Antrag an und leitet wie bisher weiter', async () => {
    const tx = { dsgvoRequest: { create: vi.fn().mockResolvedValue({ id: REQUEST_ID }) } };
    h.withTenantContext.mockImplementation(async (_ctx, fn: (txArg: unknown) => unknown) => fn(tx));

    await expect(createDsgvoRequestAction(null, requestForm())).rejects.toThrow(
      `NEXT_REDIRECT:/staff/admin/dsgvo/${REQUEST_ID}`,
    );
    expect(tx.dsgvoRequest.create).toHaveBeenCalledOnce();
    expect(h.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'dsgvo.request.create', resourceId: REQUEST_ID }),
    );
  });

  it('meldet fehlende Abschlussnachweise und schreibt weder Status noch Audit', async () => {
    const tx = {
      $queryRaw: vi.fn(),
      dsgvoRequest: {
        findUnique: vi.fn().mockResolvedValue({
          id: REQUEST_ID,
          updatedAt: UPDATED_AT,
          status: 'IN_PROGRESS',
          type: 'ERASURE',
          notes: null,
          receivedAt: new Date('2026-01-05T00:00:00.000Z'),
          resultDocumentId: null,
          resultSha256: null,
          resultReviewedAt: null,
        }),
        update: vi.fn(),
      },
    };
    h.withTenantContext.mockImplementation(async (_ctx, fn: (txArg: unknown) => unknown) => fn(tx));

    const result = await updateStatusAction(
      null,
      form({
        requestId: REQUEST_ID,
        expectedUpdatedAt: UPDATED_AT.toISOString(),
        status: 'COMPLETED',
        notes: 'kurz',
      }),
    );

    expect(result).toEqual({
      ok: false,
      error: 'Für den Abschluss müssen die durchgeführten Maßnahmen dokumentiert werden.',
    });
    expect(tx.dsgvoRequest.update).not.toHaveBeenCalled();
    expect(h.evidenceRecord).not.toHaveBeenCalled();
    expect(h.revalidatePath).not.toHaveBeenCalled();
  });

  it('meldet ungültige Statusdaten mit Feldzuordnung', async () => {
    const result = await updateStatusAction(
      null,
      form({ requestId: REQUEST_ID, status: 'IN_PROGRESS', resultDocumentId: 'keine-uuid' }),
    );

    expect(result).toMatchObject({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: { resultDocumentId: [expect.any(String)] },
    });
    expect(h.withTenantContext).not.toHaveBeenCalled();
  });

  it('bestätigt einen zulässigen Statuswechsel', async () => {
    const before = {
      id: REQUEST_ID,
      updatedAt: UPDATED_AT,
      status: 'RECEIVED',
      type: 'ERASURE',
      notes: 'Bereits notiert',
      receivedAt: new Date('2026-01-05T00:00:00.000Z'),
      responseSentAt: null,
      responseMethod: null,
      rejectionReason: null,
      resultDocumentId: null,
      resultSha256: null,
      resultReviewedAt: null,
      resultReviewedBy: null,
    };
    const tx = {
      $queryRaw: vi.fn(),
      dsgvoRequest: {
        findUnique: vi.fn().mockResolvedValue(before),
        update: vi.fn().mockResolvedValue({ ...before, status: 'IN_PROGRESS' }),
      },
    };
    h.withTenantContext.mockImplementation(async (_ctx, fn: (txArg: unknown) => unknown) => fn(tx));

    await expect(
      updateStatusAction(
        null,
        form({
          requestId: REQUEST_ID,
          expectedUpdatedAt: UPDATED_AT.toISOString(),
          status: 'IN_PROGRESS',
        }),
      ),
    ).resolves.toEqual({ ok: true });
    // Nicht gesendete Felder bleiben, wie sie sind; nur geleerte werden geleert.
    expect(tx.dsgvoRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ notes: 'Bereits notiert' }) }),
    );
    expect(h.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'dsgvo.request.in_progress' }),
    );
  });

  it('meldet eine ungültige Kontakt-ID beim Anonymisieren, statt still abzubrechen', async () => {
    // R-12: dieselbe Meldung, zusätzlich mit Feldzuordnung (parseFormData).
    await expect(anonymizeContactAction(null, form({ contactId: 'keine-uuid' }))).resolves.toEqual({
      ok: false,
      error: 'Ungültige Kontakt-ID.',
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: { contactId: ['Ungültige Auswahl.'] },
    });
    expect(h.withTenantContext).not.toHaveBeenCalled();
    expect(h.revokeAllSessions).not.toHaveBeenCalled();
  });

  it('meldet einen unbekannten Kontakt beim Anonymisieren ohne Seiteneffekte', async () => {
    const tx = { clientContact: { findUnique: vi.fn().mockResolvedValue(null) } };
    h.withTenantContext.mockImplementation(async (_ctx, fn: (txArg: unknown) => unknown) => fn(tx));

    await expect(anonymizeContactAction(null, form({ contactId: CONTACT_ID }))).resolves.toEqual({
      ok: false,
      error: 'Ansprechpartner nicht gefunden.',
    });
    expect(h.revokeAllSessions).not.toHaveBeenCalled();
    expect(h.anonymizeContactInTx).not.toHaveBeenCalled();
  });
});

// Welle 15 (Folgepunkt P-11): Die Action erzeugt das Paket nicht mehr selbst,
// sondern legt den Auftrag an und stößt den Worker dsgvo-export an.
describe('DSGVO-Auskunft — Auftrag an den Worker', () => {
  const EXPORT_ID = '9d6f0d2c-9c1a-4f5b-8d3e-2a1b3c4d5e7b';

  function exportTx(options: { request?: object | null; active?: object | null } = {}) {
    return {
      dsgvoRequest: {
        findFirst: vi
          .fn()
          .mockResolvedValue(options.request === undefined ? { id: REQUEST_ID } : options.request),
      },
      clientContact: { findUnique: vi.fn().mockResolvedValue({ id: CONTACT_ID }) },
      dsgvoExport: {
        findFirst: vi.fn().mockResolvedValue(options.active ?? null),
        create: vi.fn().mockResolvedValue({ id: EXPORT_ID }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    h.staffActionGuard.mockResolvedValue({
      ok: true,
      tenantId: 'tenant-1',
      staffId: 'staff-1',
      ctx: { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
      session: { user: { id: 'staff-1' } },
    });
    h.enqueueDsgvoExport.mockResolvedValue(undefined);
  });

  it('legt einen Auftrag an, auditiert die Anforderung und stößt genau diesen Job an', async () => {
    const tx = exportTx();
    h.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (t: unknown) => unknown) =>
      fn(tx),
    );
    await expect(requestContactExportAction(REQUEST_ID, CONTACT_ID)).resolves.toEqual({
      ok: true,
      exportId: EXPORT_ID,
      alreadyActive: false,
    });
    // Nur ein offener Auskunfts-/Portabilitätsantrag über genau diesen Kontakt.
    expect(tx.dsgvoRequest.findFirst).toHaveBeenCalledWith({
      where: {
        id: REQUEST_ID,
        tenantId: 'tenant-1',
        subjectType: 'CLIENT_CONTACT',
        subjectRefId: CONTACT_ID,
        type: { in: ['ACCESS', 'PORTABILITY'] },
        status: { in: ['RECEIVED', 'IN_PROGRESS'] },
      },
      select: { id: true },
    });
    expect(tx.dsgvoExport.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant-1',
        requestId: REQUEST_ID,
        contactId: CONTACT_ID,
        requestedBy: 'staff-1',
      },
      select: { id: true },
    });
    expect(h.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'dsgvo.export.requested',
        resourceType: 'dsgvo_request',
        resourceId: REQUEST_ID,
        after: { exportId: EXPORT_ID, contactId: CONTACT_ID },
      }),
    );
    expect(h.enqueueDsgvoExport).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      exportId: EXPORT_ID,
    });
  });

  it('legt neben einem laufenden Auftrag keinen zweiten an', async () => {
    const tx = exportTx({
      active: { id: EXPORT_ID, status: 'RUNNING', requestedAt: new Date(), startedAt: new Date() },
    });
    h.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (t: unknown) => unknown) =>
      fn(tx),
    );
    await expect(requestContactExportAction(REQUEST_ID, CONTACT_ID)).resolves.toEqual({
      ok: true,
      exportId: EXPORT_ID,
      alreadyActive: true,
    });
    expect(tx.dsgvoExport.create).not.toHaveBeenCalled();
    expect(h.enqueueDsgvoExport).not.toHaveBeenCalled();
  });

  it('markiert den Auftrag als fehlgeschlagen, wenn die Warteschlange nicht antwortet', async () => {
    const tx = exportTx();
    h.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (t: unknown) => unknown) =>
      fn(tx),
    );
    h.enqueueDsgvoExport.mockRejectedValueOnce(new Error('redis timeout'));
    const result = await requestContactExportAction(REQUEST_ID, CONTACT_ID);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('Hintergrundverarbeitung');
    expect(tx.dsgvoExport.updateMany).toHaveBeenCalledWith({
      where: { id: EXPORT_ID, status: 'REQUESTED' },
      data: expect.objectContaining({ status: 'FAILED', error: result.error }),
    });
  });

  it('lehnt einen geschlossenen oder fremden Antrag ab, ohne Auftrag und Job', async () => {
    const tx = exportTx({ request: null });
    h.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (t: unknown) => unknown) =>
      fn(tx),
    );
    await expect(requestContactExportAction(REQUEST_ID, CONTACT_ID)).resolves.toEqual({
      ok: false,
      error: 'Passender offener DSGVO-Antrag nicht gefunden.',
    });
    expect(tx.dsgvoExport.create).not.toHaveBeenCalled();
    expect(h.enqueueDsgvoExport).not.toHaveBeenCalled();
  });

  it('ersetzt einen hängengebliebenen Auftrag: FAILED, neuer Auftrag, Job', async () => {
    const STALE_ID = '9d6f0d2c-9c1a-4f5b-8d3e-2a1b3c4d5e70';
    const longAgo = new Date(Date.now() - 16 * 60_000);
    const tx = exportTx({
      active: { id: STALE_ID, status: 'REQUESTED', requestedAt: longAgo, startedAt: null },
    });
    h.withTenantContext.mockImplementation(async (_ctx: unknown, fn: (t: unknown) => unknown) =>
      fn(tx),
    );
    await expect(requestContactExportAction(REQUEST_ID, CONTACT_ID)).resolves.toEqual({
      ok: true,
      exportId: EXPORT_ID,
      alreadyActive: false,
    });
    expect(tx.dsgvoExport.updateMany).toHaveBeenCalledWith({
      where: { id: STALE_ID, status: { in: ['REQUESTED', 'RUNNING'] } },
      data: expect.objectContaining({
        status: 'FAILED',
        error: expect.stringContaining('15 Minuten'),
      }),
    });
    expect(tx.dsgvoExport.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.dsgvoExport.create.mock.invocationCallOrder[0]!,
    );
    expect(h.evidenceRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'dsgvo.export.requested',
        after: { exportId: EXPORT_ID, contactId: CONTACT_ID, replacedStaleExportId: STALE_ID },
      }),
    );
    expect(h.enqueueDsgvoExport).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      exportId: EXPORT_ID,
    });
  });
});
