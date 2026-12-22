// Fachkatalog: REQ-LIFECYCLE-001, CLIENT-FEEDBACK-001, TAX-NOTICE-DECISION-001,
// ACCESS-NOTIFICATION-RECIPIENT-001
//
// Antworten per eingehender Mail gegen PostgreSQL mit der App-Rolle im
// Systemkontext: Persönliche Anfragen nimmt nur das Portal an, eine Anforderung
// mit offenem Formular bleibt offen, und eine angenommene Antwort meldet sich wie
// im Portal bei der Kanzlei und bei n8n.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';

const m = vi.hoisted(() => ({ emit: vi.fn(async () => ({ ok: true })) }));

vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: m.emit }));

import { handleInboundRequestEmail } from '../operations';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../packages/db/src/__tests__/gwg-test-fixture';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Antwort per eingehender Mail', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let clientId = '';
  let staffId = '';
  let eingeladen = { id: '', email: '' };
  let andere = { id: '', email: '' };

  const createRequest = (formSubmissionId?: string) =>
    owner.request.create({
      data: {
        tenantId,
        clientId,
        title: 'Belege',
        description: 'Bitte senden',
        createdByStaff: staffId,
        ...(formSubmissionId ? { formSubmissionId } : {}),
      },
    });
  const stand = (id: string) =>
    owner.request.findUniqueOrThrow({
      where: { id },
      select: { status: true, _count: { select: { responses: true } } },
    });

  beforeAll(async () => {
    ({ prismaOwner: owner, prisma: app } = await import('@taxtronik/db'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `mail-${suffix}`, name: 'Kanzlei Beispiel' } })
    ).id;
    await owner.tenantSetting.create({
      data: { tenantId, key: 'modules', value: { inboundMail: true, feedbackSurveys: true } },
    });
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `leitung-${suffix}@example.test`,
          fullName: 'Person Leitung',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId,
      verifiedBy: staffId,
      registerNumber: `HRB-MAIL-${suffix}`,
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    const kontakt = async (name: string) => {
      const email = `${name}-${suffix}@example.test`;
      const { id } = await owner.clientContact.create({
        data: { tenantId, clientId, fullName: `${name} Muster`, email },
      });
      return { id, email };
    };
    eingeladen = await kontakt('anna');
    andere = await kontakt('max');
  });

  beforeEach(() => m.emit.mockClear());

  afterAll(async () => {
    // Append-only Nachweise: Der synthetische Tenant bleibt in der Wegwerf-DB.
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  it('lehnt eine persönliche Anfrage ab, auch von der eingeladenen Person', async () => {
    const workflow = await owner.workflowInstance.create({
      data: {
        tenantId,
        clientId,
        name: 'Jahresabschluss',
        status: 'COMPLETED',
        completedAt: new Date(),
        startedByStaff: staffId,
      },
    });
    const { id: requestId } = await createRequest();
    await owner.clientInteraction.create({
      data: {
        tenantId,
        clientId,
        contactId: eingeladen.id,
        kind: 'FEEDBACK',
        sourceId: workflow.id,
        requestId,
        snapshot: { version: 1, title: 'Jahresabschluss' },
        expiresAt: new Date(Date.now() + 86_400_000),
        createdByStaff: staffId,
      },
    });
    for (const { email } of [andere, eingeladen]) {
      expect(
        await handleInboundRequestEmail(tenantId, {
          requestId,
          fromEmail: email,
          message: 'Alles bestens.',
        }),
      ).toEqual({ status: 422, error: 'personal_request_portal_only' });
    }
    expect(await stand(requestId)).toEqual({ status: 'OPEN', _count: { responses: 0 } });
    expect(m.emit).not.toHaveBeenCalled();
  });

  it('löst nach der Übernahme request.responded aus wie das Portal', async () => {
    const { id: requestId } = await createRequest();
    expect(
      await handleInboundRequestEmail(tenantId, {
        requestId,
        fromEmail: andere.email,
        message: 'Anbei die Belege.',
      }),
    ).toEqual({ status: 200, duplicate: false });
    expect(await stand(requestId)).toEqual({ status: 'RESPONDED', _count: { responses: 1 } });
    expect(m.emit.mock.calls).toEqual([
      ['request.responded', { tenantId, requestId, by: 'CLIENT_CONTACT' }, { tenantId }],
    ]);
  });

  it('hält die Anforderung mit offenem Formular offen', async () => {
    const template = await owner.formTemplate.create({
      data: {
        tenantId,
        name: `Fragebogen ${randomUUID()}`,
        createdByStaff: staffId,
        fields: { create: { position: 0, key: 'name', label: 'Name', type: 'TEXT' } },
      },
    });
    const form = await owner.formSubmission.create({
      data: {
        tenantId,
        clientId,
        templateId: template.id,
        name: 'Fragebogen',
        createdByStaff: staffId,
      },
    });
    const { id: requestId } = await createRequest(form.id);
    expect(
      await handleInboundRequestEmail(tenantId, {
        requestId,
        fromEmail: andere.email,
        message: 'Welches Jahr ist gemeint?',
      }),
    ).toEqual({ status: 200, duplicate: false });
    expect(await stand(requestId)).toEqual({ status: 'OPEN', _count: { responses: 1 } });
    expect(m.emit).not.toHaveBeenCalled();
  });

  it('meldet die Antwort an eine aktive Person', async () => {
    const ehemals = await owner.staffUser.create({
      data: {
        tenantId,
        email: `ehemals-${randomUUID()}@example.test`,
        fullName: 'Person ehemals',
        passwordHash: 'x',
        active: false,
      },
    });
    const { id: requestId } = await createRequest();
    await owner.request.update({ where: { id: requestId }, data: { createdByStaff: ehemals.id } });
    await handleInboundRequestEmail(tenantId, {
      requestId,
      fromEmail: andere.email,
      message: 'Anbei die Belege.',
    });
    expect(
      await owner.notification.findMany({
        where: { tenantId, resourceType: 'request', resourceId: requestId },
        select: { staffId: true, kind: true },
      }),
    ).toEqual([{ staffId, kind: 'REQUEST_RESPONDED' }]);
  });
});
