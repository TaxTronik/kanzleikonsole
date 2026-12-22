// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001, REQ-LIFECYCLE-001
//
// Der Hinweis auf ein abgegebenes Formular hängt am Formular. Wer die zugehörige
// Anforderung schließt, erledigt ihn mit; gegen PostgreSQL mit der App-Rolle.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));

import { closeRequestAction } from '@/app/staff/(protected)/clients/[id]/requests/actions';
import { bulkCloseRequestsAction } from '@/app/staff/(protected)/requests/bulk-actions';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Hinweis auf ein abgegebenes Formular', () => {
  let f!: WorkflowDbFixture;

  beforeAll(async () => {
    f = await workflowDbFixture();
    m.session = f.session;
  });
  afterAll(async () => f?.close());

  async function submittedRequest() {
    const { tenantId, clientId, staffId } = f;
    const template = await f.owner.formTemplate.create({
      data: { tenantId, name: `Fragebogen ${randomUUID()}`, createdByStaff: staffId },
    });
    const form = await f.owner.formSubmission.create({
      data: {
        tenantId,
        clientId,
        templateId: template.id,
        name: 'Fragebogen',
        status: 'SUBMITTED',
        submittedAt: new Date(),
        createdByStaff: staffId,
      },
    });
    const request = await f.owner.request.create({
      data: {
        tenantId,
        clientId,
        title: 'Belege',
        description: 'Bitte senden',
        status: 'RESPONDED',
        formSubmissionId: form.id,
        createdByStaff: staffId,
      },
    });
    const hints = [
      { resourceType: 'request', resourceId: request.id },
      { resourceType: 'form_submission', resourceId: form.id },
    ];
    await f.owner.notification.createMany({
      data: hints.map((hint) => ({
        ...hint,
        tenantId,
        staffId,
        kind: 'REQUEST_RESPONDED' as const,
        title: 'Belege',
      })),
    });
    return {
      id: request.id,
      openHints: () =>
        f.owner.notification.count({
          where: { tenantId, readAt: null, resourceId: { in: hints.map((h) => h.resourceId) } },
        }),
    };
  }

  it.each([
    {
      weg: 'einzeln',
      close: (id: string) => {
        const data = new FormData();
        data.set('requestId', id);
        return closeRequestAction(null, data);
      },
    },
    { weg: 'gesammelt', close: (id: string) => bulkCloseRequestsAction({ ids: [id] }) },
  ])('ist erledigt, wenn die Anforderung $weg geschlossen wird', async ({ close }) => {
    const request = await submittedRequest();
    expect(await request.openHints()).toBe(2);
    expect(await close(request.id)).toMatchObject({ ok: true });
    expect(await request.openHints()).toBe(0);
  });
});
