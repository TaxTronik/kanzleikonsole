// @vitest-environment jsdom
// Fachkatalog: REQ-LIFECYCLE-001, DSGVO-OPERATIONAL-RETENTION-001
//
// Ein nie abgegebenes Formular zu einer geschlossenen Anforderung ist für den
// Mandanten zu. Löscht die Aufbewahrung die Anforderung, bleibt es zu (dsgvo-retention.ts).
import '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => {
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  return { portal: null as unknown };
});
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.portal }));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: async () => ({ ok: true }),
  checkPortalWriteLimit: async () => ({ ok: true }),
}));
vi.mock('@/server/n8n/portal-events', () => ({ meldePortalEreignis: async () => undefined }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import { submitSubmissionAction } from '../[id]/actions';

dbSuite('Formular nach gelöschter Anforderung (PostgreSQL)', () => {
  let f!: WorkflowDbFixture;
  let profil!: { clientId: string; contactId: string };
  beforeAll(async () => {
    f = await workflowDbFixture();
    const kontakt = await f.owner.clientContact.findFirstOrThrow({
      where: { clientId: f.clientId },
    });
    profil = { clientId: f.clientId, contactId: kontakt.id };
    m.portal = {
      user: { ...profil, tenantId: f.tenantId, name: kontakt.fullName, email: kontakt.email },
    };
  });
  afterEach(cleanup);
  afterAll(async () => {
    await f?.close();
  });

  async function geschlossen() {
    const { id: templateId } = await f.owner.formTemplate.create({
      data: {
        tenantId: f.tenantId,
        name: `Checkliste ${randomUUID()}`,
        createdByStaff: f.staffId,
        fields: { create: [{ position: 0, key: 'adresse', label: 'Adresse', type: 'TEXT' }] },
      },
    });
    const { id } = await f.owner.formSubmission.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        templateId,
        name: 'Checkliste 2019',
        createdByStaff: f.staffId,
      },
    });
    const { id: requestId } = await f.owner.request.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title: 'Checkliste 2019',
        description: '',
        status: 'CLOSED',
        closedAt: new Date('2019-05-01'),
        createdByStaff: f.staffId,
        formSubmissionId: id,
      },
    });
    await f.owner.formSubmission.update({ where: { id }, data: { requestId } });
    return { id, requestId };
  }
  const abgeben = (id: string) =>
    submitSubmissionAction({ submissionId: id, answers: { adresse: 'Musterstraße 1' } });
  const stand = (id: string) =>
    f.owner.formSubmission.findUniqueOrThrow({
      where: { id },
      select: { status: true, requestId: true },
    });

  it('ist vor und nach dem Löschen der Anforderung gesperrt', async () => {
    const { id, requestId } = await geschlossen();
    const vorher = await abgeben(id);
    expect(vorher).toMatchObject({ ok: false });
    expect(JSON.stringify(vorher)).toMatch(/abgeschlossen/);
    await f.owner.request.delete({ where: { id: requestId } });
    const nachher = await abgeben(id);
    expect({ nachher, stand: await stand(id) }).toMatchObject({
      nachher: { ok: false },
      stand: { status: 'PENDING', requestId },
    });
  });
});
