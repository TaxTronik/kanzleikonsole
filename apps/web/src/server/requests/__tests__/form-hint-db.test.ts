// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001, REQ-LIFECYCLE-001
//
// Hinweise zu einer beantworteten Anforderung hängen an ihr oder an ihrem Formular. Wer die
// Anforderung schließt oder wieder öffnet, erledigt sie, und die nächste Antwort meldet sich
// neu. Was nur auf die Anforderung verweist, bleibt; gegen PostgreSQL mit der App-Rolle.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { NotificationKind } from '@prisma/client';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));

import { withTenantContext } from '@taxtronik/db';
import {
  closeRequestAction,
  reopenRequestAction,
} from '@/app/staff/(protected)/clients/[id]/requests/actions';
import { bulkCloseRequestsAction } from '@/app/staff/(protected)/requests/bulk-actions';
import { notifyClientResponseTx } from '@/server/requests/client-response';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

dbSuite('Hinweise zu einer beantworteten Anforderung', () => {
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
    const { id: terminId } = await f.owner.taxDeadline.create({
      data: {
        tenantId,
        clientId,
        kind: 'USTA_MONATLICH',
        period: `Probe ${randomUUID()}`,
        dueDate: new Date('2027-03-10T00:00:00Z'),
      },
    });
    const href = `/staff/requests/${request.id}`;
    const hint = (kind: NotificationKind, resourceType: string, resourceId: string) => ({
      tenantId,
      clientId,
      staffId,
      kind,
      title: 'Belege',
      href,
      resourceType,
      resourceId,
    });
    await f.owner.notification.createMany({
      data: [
        hint('REQUEST_RESPONDED', 'request', request.id),
        hint('REQUEST_RESPONDED', 'form_submission', form.id),
        // Wie meldeAbweisungTx im Worker.
        hint('UPLOAD_REJECTED', 'request', request.id),
        hint('UPLOAD_REJECTED', 'form_submission', form.id),
        hint('SYSTEM_MAIL_FAILED', 'request', request.id),
        // Meldet der Worker nur einmal; er gehört zum Termin.
        hint('TAX_DEADLINE_NOTIFICATION_FAILED', 'tax_deadline', terminId),
      ],
    });
    return {
      id: request.id,
      openHints: async () =>
        (
          await f.owner.notification.findMany({
            where: { tenantId, readAt: null, href },
            select: { kind: true },
            orderBy: { kind: 'asc' },
          })
        ).map(({ kind }) => kind),
    };
  }

  const formular = (id: string) => {
    const data = new FormData();
    data.set('requestId', id);
    return data;
  };

  it.each([
    { weg: 'einzeln', close: (id: string) => closeRequestAction(null, formular(id)) },
    { weg: 'gesammelt', close: (id: string) => bulkCloseRequestsAction({ ids: [id] }) },
  ])('sind erledigt, wenn die Anforderung $weg geschlossen wird', async ({ close }) => {
    const andere = await submittedRequest();
    const request = await submittedRequest();
    expect(await request.openHints()).toHaveLength(6);
    expect(await close(request.id)).toMatchObject({ ok: true });
    expect(await request.openHints()).toEqual(['TAX_DEADLINE_NOTIFICATION_FAILED']);
    expect(await andere.openHints()).toHaveLength(6);
  });

  it('sind erledigt, wenn sie wieder geöffnet wird, und die nächste Antwort meldet sich', async () => {
    const andere = await submittedRequest();
    const request = await submittedRequest();
    expect(await reopenRequestAction(null, formular(request.id))).toMatchObject({ ok: true });
    // Dass eine Mail den Mandanten nicht erreicht hat, ist damit nicht erledigt.
    expect((await request.openHints()).sort()).toEqual([
      'SYSTEM_MAIL_FAILED',
      'TAX_DEADLINE_NOTIFICATION_FAILED',
    ]);
    expect(await andere.openHints()).toHaveLength(6);

    const { id: actorId } = await f.owner.clientContact.findFirstOrThrow({
      where: { clientId: f.clientId },
    });
    await withTenantContext({ tenantId: f.tenantId, actorId, actorType: 'CLIENT_CONTACT' }, (tx) =>
      notifyClientResponseTx(tx, {
        tenantId: f.tenantId,
        clientId: f.clientId,
        requestId: request.id,
        event: 'Mandant hat geantwortet',
        body: 'Anbei die Datei noch einmal.',
      }),
    );
    expect(await request.openHints()).toContain('REQUEST_RESPONDED');
  });
});
