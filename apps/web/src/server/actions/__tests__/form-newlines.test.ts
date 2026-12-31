// Vollprüfung 2026-12-21, N64: Formulare außerhalb von `parseFormData` nehmen
// einen Text an der Höchstlänge des Eingabefelds an, auch wenn die Übertragung
// jeden Zeilenumbruch verdoppelt (CRLF), und geben ihn mit LF weiter.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  angenommen: vi.fn(),
  reviewAssistance: vi.fn(),
  returnCampaignSubmissionTx: vi.fn(),
}));

vi.mock('@/server/actions/staff-action', async () => ({
  ActionError: (await import('@/server/actions/action-error')).ActionError,
  staffActionGuard: h.angenommen,
  withStaff: async (run: (tx: object, g: object) => Promise<unknown>) => {
    h.angenommen();
    await run({}, { tenantId: 't' });
    return { ok: true };
  },
  staffAction: async ({ run }: { run: () => Promise<unknown> }) => run(),
}));
vi.mock('@/server/actions/portal-action', async () => ({
  ActionError: (await import('@/server/actions/action-error')).ActionError,
  portalActionGuard: vi.fn(),
  withPortalContext: async () => {
    h.angenommen();
    return { ok: true };
  },
}));
vi.mock('@/server/auth/rbac', async () => ({
  ActionError: (await import('@/server/actions/action-error')).ActionError,
  assertClientAccessTx: vi.fn(),
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));
vi.mock('@/server/settings/modules', () => ({ assertModuleEnabledTx: vi.fn() }));
vi.mock('@/server/workflows/year-end-return', () => ({
  returnCampaignSubmissionTx: h.returnCampaignSubmissionTx,
}));
vi.mock('@/server/client-assistance/service', () => ({
  saveAssistance: vi.fn(),
  reimportAssistance: vi.fn(),
}));
vi.mock('@/server/client-assistance/review', () => ({ reviewAssistance: h.reviewAssistance }));
vi.mock('@/server/client-assistance/outputs', () => ({ archiveAssistance: vi.fn() }));

import { respondInteractionAction } from '@/app/portal/(protected)/interactions/actions';
import { reviewAction } from '@/app/staff/(protected)/client-assistance/actions';
import { inviteNoticeDecisionAction } from '@/app/staff/(protected)/interactions/actions';
import { returnCampaignSubmissionAction } from '@/app/staff/(protected)/year-end/actions';
import { payrollAnswers } from '@/server/payroll/service';
import { recordImmediateRegistration, reviewPayroll } from '@/server/payroll/staff-service';

const ID = '11111111-1111-4111-8111-111111111111';

/** Text der Länge `max` mit einem Zeilenumbruch. */
const text = (max: number) => `${'x'.repeat(max - 11)}\n${'y'.repeat(10)}`;

/** Formular, wie es nach der multipart-Übertragung beim Server ankommt. */
async function empfangen(felder: Record<string, string>): Promise<FormData> {
  const form = new FormData();
  for (const [name, wert] of Object.entries(felder)) form.set(name, wert);
  return (await new Response(form).formData()) as FormData;
}

describe('Zeilenumbrüche in Formularen ohne parseFormData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.angenommen.mockResolvedValue({ ok: false, error: 'Kein Zugriff' });
  });

  it('Service-Rückmeldung im Portal (3000 Zeichen)', async () => {
    const form = await empfangen({ id: ID, response: 'CONTACT', message: text(3000) });
    expect(String(form.get('message'))).toHaveLength(3001);
    await expect(respondInteractionAction(form)).resolves.toEqual({ ok: true });
  });

  it('Erläuterung der Bescheid-Rückfrage (5000 Zeichen)', async () => {
    h.angenommen.mockImplementationOnce(() => {
      throw new Error('Eingabe angenommen');
    });
    const form = await empfangen({
      noticeId: ID,
      contactId: ID,
      explanation: text(5000),
      due: '2099-01-05T10:00',
    });
    await expect(inviteNoticeDecisionAction(form)).rejects.toThrow('Eingabe angenommen');
  });

  it('Rückfrage zur Jahresabschluss-Einreichung (2000 Zeichen)', async () => {
    const form = await empfangen({
      entryId: ID,
      note: text(2000),
      updatedAt: '2026-12-21T10:00:00.000Z',
    });
    await expect(returnCampaignSubmissionAction(form)).resolves.toEqual({ ok: true });
    expect(h.returnCampaignSubmissionTx.mock.calls[0]?.[2]).toMatchObject({ note: text(2000) });
  });

  it('Prüfvermerk der Beratungsaufnahme (5000 Zeichen)', async () => {
    await reviewAction(await empfangen({ confirmed: 'on', id: ID, note: text(5000) }));
    expect(h.reviewAssistance).toHaveBeenCalledWith(expect.objectContaining({ note: text(5000) }));
  });

  it('Lohnaufnahme: Angaben (4000), Prüfvermerk (1500) und Prüfgrund (2000 Zeichen)', async () => {
    const angaben = await empfangen({ hinweis: text(4000) });
    expect(
      payrollAnswers(angaben, [
        { key: 'hinweis', label: 'Hinweis', type: 'textarea', required: false },
      ]),
    ).toEqual({ hinweis: text(4000) });

    // Hinter der Eingabeprüfung endet der Aufruf an der Zugriffsprüfung.
    const vermerk = { id: ID, revision: '1', decision: 'REVIEWED', note: text(1500) };
    await expect(reviewPayroll(await empfangen(vermerk))).rejects.toThrow('Kein Zugriff');
    const nachweis = { id: ID, revision: '1', status: 'NOT_REQUIRED', evidence: text(2000) };
    await expect(recordImmediateRegistration(await empfangen(nachweis))).rejects.toThrow(
      'Kein Zugriff',
    );
  });
});
