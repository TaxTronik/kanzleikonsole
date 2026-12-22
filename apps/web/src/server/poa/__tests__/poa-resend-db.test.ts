// Fachkatalog: POA-SIGNING-SNAPSHOT-001
// Fachkatalog: POA-LIFECYCLE-001
// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
// Erneuter Versand einer PDF-Vollmacht gegen echtes PostgreSQL: echter Upload,
// echte Umklassierung (neue Dokumentfassung) und echter Versand als
// taxtronik_app. Ersetzt sind nur Sitzung, Mail, Logger und der Object Store.
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabase,
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => ({ mails: [] as Array<{ vars: { link: string } }>, mailOk: true }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/mail/dispatch', () => ({
  sendTemplateMail: async (input: { vars: { link: string } }) => {
    h.mails.push(input);
    return { ok: h.mailOk };
  },
}));
vi.mock('@taxtronik/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/storage')>()),
  ...(await import('@/server/inbox/__tests__/inbox-memory-storage')),
}));

import { prisma, prismaOwner as owner } from '@taxtronik/db';
import type { StaffCtx } from '@/server/actions/staff-action';
import { retagEinzeln } from '@/server/documents/__tests__/retag-einzeln';
import { createPoaRecord, preparePoaCreate, type PoaCreateInput } from '../create-poa';
import { sendPoaForSignature } from '../send-for-signature';
import { hashToken } from '@/server/auth/token-hash';

// B-02: lokal per POA_RESEND_DB_TEST=1, im db-CI-Job per DB_TESTS=1.
const enabled = process.env.POA_RESEND_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'POA_RESEND_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabase('POA_RESEND_DB_TEST');

(enabled ? describe : describe.skip)('POA-SIGNING-SNAPSHOT-001 erneuter Versand', () => {
  let f: InboxDbFixture;
  let staff: StaffCtx;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    staff = {
      session: staffSessionOf(f.tenantId, f.adminId, 'ADMIN'),
      ctx: { tenantId: f.tenantId, actorId: f.adminId, actorType: 'STAFF' },
      tenantId: f.tenantId,
      staffId: f.adminId,
    };
  });
  beforeEach(() => {
    h.mails = [];
    h.mailOk = true;
  });

  async function pdfPoa(): Promise<string> {
    const data: PoaCreateInput = {
      clientId: f.clientId,
      signerContactId: f.contactId,
      signerEmail: 'max.beispiel@example.test',
      signerName: 'Max Beispiel',
      subject: `Vollmacht ${randomUUID().slice(0, 8)}`,
      scope: '',
      validFrom: '2026-10-01',
      validUntil: '2099-12-31',
      pendingDocumentId: '',
      uploadIntentId: randomUUID(),
    };
    const prepared = await preparePoaCreate(staff, data, async () =>
      Buffer.from(`%PDF-1.7 ${data.subject}`),
    );
    if (!prepared.ok || !prepared.prepared) throw new Error('Vollmacht nicht vorbereitet.');
    return createPoaRecord(staff, data, prepared.prepared);
  }
  const read = (id: string) => owner.powerOfAttorney.findUniqueOrThrow({ where: { id } });
  const send = async (id: string) =>
    sendPoaForSignature(staff, { poaId: id, expectedUpdatedAt: (await read(id)).updatedAt });
  async function retag(id: string): Promise<string[]> {
    const { documentId } = await read(id);
    expect(await retagEinzeln(staff, documentId!, { classification: 'GOBD_TAX' })).toMatchObject({
      ok: true,
    });
    const versions = await owner.documentVersion.findMany({
      where: { documentId: documentId! },
      orderBy: { versionNo: 'asc' },
    });
    expect(versions.map((v) => v.versionNo)).toEqual([1, 2]);
    return versions.map((v) => v.id);
  }

  it.each([
    ['nach zugestellter Einladung', true],
    ['nach fehlgeschlagener Zustellung', false],
  ])('bindet nach einer Umklassierung weiter die versandte Fassung (%s)', async (_name, ok) => {
    const id = await pdfPoa();
    h.mailOk = ok;
    expect((await send(id)).ok).toBe(ok);
    const first = await read(id);
    const [bound] = await retag(id);
    expect(first.signingDocumentVersionId).toBe(bound);

    h.mailOk = true;
    expect(await send(id)).toEqual({ ok: true });
    const second = await read(id);
    expect(second).toMatchObject({
      status: 'SENT',
      signingDocumentVersionId: bound,
      signingContentSnapshot: first.signingContentSnapshot,
      sentAt: first.sentAt,
    });
    // Der neue Link gilt, der frühere nicht mehr.
    const token = new URL(h.mails.at(-1)!.vars.link).searchParams.get('token')!;
    expect(second.signingTokenHash).toBe(hashToken(token));
    expect(second.signingTokenHash).not.toBe(first.signingTokenHash);
    const audit = await owner.auditLog.findMany({
      where: { tenantId: f.tenantId, resourceId: id, action: 'poa.send' },
      select: { after: true },
    });
    expect(
      audit.map((row) => (row.after as { documentVersionId: string }).documentVersionId),
    ).toEqual([bound, bound]);
  });

  it('bindet beim ersten Versand die neueste Fassung', async () => {
    const id = await pdfPoa();
    const [, newest] = await retag(id);
    expect(await send(id)).toEqual({ ok: true });
    expect((await read(id)).signingDocumentVersionId).toBe(newest);
  });
});
