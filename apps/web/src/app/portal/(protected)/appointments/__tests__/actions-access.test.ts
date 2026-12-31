import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  return {
    portalActionGuard: vi.fn(),
    withTenantContext: vi.fn(),
    assertPortalFeature: vi.fn(),
    checkRateLimit: vi.fn(),
    staffOptions: vi.fn(),
    evidenceRecord: vi.fn(),
    recipients: vi.fn(),
    notifyMany: vi.fn(),
    revalidatePath: vi.fn(),
  };
});

vi.mock('next/cache', () => ({ revalidatePath: h.revalidatePath }));
vi.mock('@taxtronik/db', () => ({ withTenantContext: h.withTenantContext }));
vi.mock('@taxtronik/db/notification', () => ({ resolveNotificationsTx: vi.fn() }));
vi.mock('@/server/container', () => ({ evidenceService: { record: h.evidenceRecord } }));
vi.mock('@/server/notifications/service', () => ({ notifyMany: h.notifyMany }));
// ACCESS-NOTIFICATION-RECIPIENT-001: Auswahl und Rückfall belegt portal-producers-db.test.ts.
vi.mock('@/server/notifications/client-recipients', () => ({
  BETREUENDE_ROLLEN: ['BERUFSTRAEGER', 'HAUPTBEARBEITER'],
  resolveClientEventRecipientsTx: h.recipients,
}));
vi.mock('@/server/settings/portal-features', () => ({
  assertPortalFeature: h.assertPortalFeature,
}));
vi.mock('@/server/rate-limit', () => ({ checkRateLimit: h.checkRateLimit }));
vi.mock('@/server/auth/rbac', async () => ({
  // F-03: echtes Fehler-Mapping statt Nachbau (toActionError, Fehlerklassen).
  ...(await import('@/server/actions/to-action-error')),
}));
// ACCESS-CLIENT-MODE-001: Wer wählbar ist, belegt portal/__tests__/enge-funktionen-db.test.ts.
vi.mock('@/server/portal/staff', () => ({ portalStaffOptionsTx: h.staffOptions }));
vi.mock('@/server/actions/portal-action', async () => ({
  ActionError: (await import('@/server/actions/action-error')).ActionError,
  portalActionGuard: h.portalActionGuard,
  // K-02: echter mehrphasiger Ablauf über dem Gate-Mock.
  portalAction: (
    await vi.importActual<typeof import('@/server/actions/action-runner')>(
      '@/server/actions/action-runner',
    )
  ).createActionRunner(h.portalActionGuard),
  withPortalModule: () => vi.fn(),
}));

import { createAppointmentRequestAction } from '../actions';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const CLIENT_ID = '22222222-2222-4222-8222-222222222222';
const CONTACT_ID = '33333333-3333-4333-8333-333333333333';
const STAFF_ID = '44444444-4444-4444-8444-444444444444';

function formData(): FormData {
  const value = new FormData();
  value.set('subject', 'Nicht vertrauliche Rückfrage');
  value.set('preferredStaffId', STAFF_ID);
  value.set('slot0_starts', '2099-08-25T10:00');
  value.set('slot0_ends', '2099-08-25T11:00');
  return value;
}

describe('Portal-Terminanfrage: serverseitige Zielprüfung', () => {
  const tx = {
    appointmentRequest: { create: vi.fn() },
    clientResponsibility: { findMany: vi.fn() },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    h.portalActionGuard.mockResolvedValue({
      ok: true,
      tenantId: TENANT_ID,
      contactId: CONTACT_ID,
      clientId: CLIENT_ID,
      ctx: { tenantId: TENANT_ID, actorId: CONTACT_ID, actorType: 'CLIENT_CONTACT' },
    });
    h.checkRateLimit.mockResolvedValue({ ok: true });
    h.withTenantContext.mockImplementation(
      async (_ctx: unknown, run: (transaction: typeof tx) => unknown) => run(tx),
    );
    h.assertPortalFeature.mockResolvedValue(undefined);
    h.evidenceRecord.mockResolvedValue(undefined);
    h.notifyMany.mockResolvedValue(undefined);
    tx.appointmentRequest.create.mockResolvedValue({ id: 'request-1' });
  });

  it('lehnt eine manipulierte Person ohne Mandantenzugriff vor Persistenz und Notification ab', async () => {
    h.staffOptions.mockResolvedValue([{ id: CONTACT_ID, fullName: 'Person Beispiel' }]);

    await expect(createAppointmentRequestAction(null, formData())).resolves.toEqual({
      ok: false,
      error: 'Die ausgewählte Person ist für diesen Mandanten nicht verfügbar.',
    });

    expect(h.staffOptions).toHaveBeenCalledWith(tx);
    expect(tx.appointmentRequest.create).not.toHaveBeenCalled();
    expect(h.notifyMany).not.toHaveBeenCalled();
  });

  it('erlaubt eine von der OPEN-Policy freigegebene aktive Person ohne Zuständigkeitsrelation', async () => {
    h.staffOptions.mockResolvedValue([{ id: STAFF_ID, fullName: 'Person Beispiel' }]);
    h.recipients.mockResolvedValue([STAFF_ID]);

    await expect(createAppointmentRequestAction(null, formData())).resolves.toEqual({
      ok: true,
      id: 'request-1',
    });

    expect(tx.appointmentRequest.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId: TENANT_ID,
        clientId: CLIENT_ID,
        preferredStaffId: STAFF_ID,
      }),
      select: { id: true },
    });
    expect(h.recipients).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ clientId: CLIENT_ID, preferredStaffId: STAFF_ID }),
    );
    expect(h.notifyMany).toHaveBeenCalledWith(
      tx,
      [STAFF_ID],
      expect.objectContaining({ kind: 'APPOINTMENT_REQUESTED', resourceId: 'request-1' }),
    );
  });

  it('nimmt eine Notiz an der Höchstlänge mit Zeilenumbrüchen an (über die Leitung CRLF)', async () => {
    h.staffOptions.mockResolvedValue([{ id: STAFF_ID, fullName: 'Person Beispiel' }]);
    h.recipients.mockResolvedValue([STAFF_ID]);
    const notes = `${'x'.repeat(999)}\n${'y'.repeat(1000)}`;
    const form = formData();
    form.set('notes', notes);
    const received = (await new Response(form).formData()) as FormData;

    await expect(createAppointmentRequestAction(null, received)).resolves.toMatchObject({
      ok: true,
    });

    expect(tx.appointmentRequest.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ notes }),
      select: { id: true },
    });
  });

  it('liefert Feldfehler im zentralen ActionResult-Vertrag vor jedem DB-Zugriff', async () => {
    const invalid = formData();
    invalid.set('subject', '');

    await expect(createAppointmentRequestAction(null, invalid)).resolves.toMatchObject({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: { subject: expect.arrayContaining([expect.any(String)]) },
    });
    expect(h.withTenantContext).not.toHaveBeenCalled();
  });
});
