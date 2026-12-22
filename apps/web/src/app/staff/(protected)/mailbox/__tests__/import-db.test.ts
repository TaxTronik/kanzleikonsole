// Fachkatalog: MAIL-INBOX-001, DOC-UPLOAD-JOURNAL-001, DOC-RETENTION-CLASS-001
//
// Übernahme eines Postfachanhangs ins Mandantenarchiv gegen echtes PostgreSQL als
// taxtronik_app: Action, Rechte, Journal-Upload und Audit sind echt. Ersetzt
// werden Sitzung, Cache, Log und der Object Store, der wie das Speicherpaket
// individuelle Aufbewahrungsjahre nur für GoBD annimmt.
import { createHash, randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabase,
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';
import { memoryStorage } from '@/server/inbox/__tests__/inbox-memory-storage';

const enabled = process.env.MAILBOX_IMPORT_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'MAILBOX_IMPORT_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) assertLoopbackDatabase('MAILBOX_IMPORT_DB_TEST');

type Prepare = (typeof import('@taxtronik/storage'))['prepareBytesCommitWithTier'];
const h = vi.hoisted(() => ({
  session: null as unknown,
  prepared: [] as Array<Record<string, unknown>>,
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@taxtronik/storage', async (importOriginal) => {
  const memory = await import('@/server/inbox/__tests__/inbox-memory-storage');
  const prepareBytesCommitWithTier: Prepare = (input) => {
    h.prepared.push({ ...input, fileData: undefined });
    return memory.prepareBytesCommitWithTier(input);
  };
  return {
    ...(await importOriginal<typeof import('@taxtronik/storage')>()),
    ...memory,
    getBucketForTier: (tier: string) => `memory-${tier.toLowerCase()}`,
    prepareBytesCommitWithTier,
  };
});

import { prisma, prismaOwner as owner } from '@taxtronik/db';
import { importAttachment } from '../actions';

(enabled ? describe : describe.skip)('Postfachanhang ins Mandantenarchiv (PostgreSQL)', () => {
  let f: InboxDbFixture;
  let messageId: string;
  let part = 0;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    await owner.tenantSetting.create({
      data: { tenantId: f.tenantId, key: 'modules', value: { smartMailbox: true } },
    });
    const mailbox = await owner.inboundMailbox.create({
      data: {
        tenantId: f.tenantId,
        name: 'Posteingang',
        host: 'imap.example.test',
        username: 'kanzlei@example.test',
      },
    });
    messageId = (
      await owner.inboundMessage.create({
        data: { mailboxId: mailbox.id, uidValidity: '1', uid: 1, status: 'COMPLETE' },
      })
    ).id;
  });

  beforeEach(() => {
    h.session = staffSessionOf(f.tenantId, f.adminId, 'ADMIN', ['INBOUND_MAIL_MANAGE']);
    h.prepared = [];
  });

  async function importAs(type: {
    tier: 'NONE' | 'GWG' | 'GOBD';
    classificationKey: string | null;
    retentionYears: number | null;
    speicherGestoert?: boolean;
  }) {
    const { speicherGestoert, ...typeData } = type;
    const bytes = Buffer.from(`%PDF-1.7 ${randomUUID()}`);
    const storageKey = `tenants/${f.tenantId}/inbound/${randomUUID()}`;
    if (!speicherGestoert)
      memoryStorage.objects.set(`memory-none/${storageKey}`, { bytes, versionId: null });
    const attachment = await owner.inboundAttachment.create({
      data: {
        messageId,
        part: ++part,
        filename: 'beleg.pdf',
        mimeType: 'application/pdf',
        sha256: createHash('sha256').update(bytes).digest('hex'),
        sizeBytes: bytes.length,
        status: 'CLEAN',
        storageKey,
      },
    });
    const documentType = await owner.documentType.create({
      data: { tenantId: f.tenantId, name: `Ablagetyp ${randomUUID()}`, ...typeData },
    });
    const form = new FormData();
    form.set('id', attachment.id);
    form.set('clientId', f.clientId);
    form.set('documentTypeId', documentType.id);
    const result = await importAttachment(null, form);
    const after = await owner.inboundAttachment.findUniqueOrThrow({ where: { id: attachment.id } });
    const document = after.documentId
      ? await owner.document.findUniqueOrThrow({
          where: { id: after.documentId },
          include: { versions: true },
        })
      : null;
    return { result, status: after.status, document, documentTypeId: documentType.id, form };
  }

  it.each([
    [
      'GoBD mit der Frist des Typs',
      { tier: 'GOBD', classificationKey: 'GOBD_INVOICE', retentionYears: 8 },
      { classification: 'GOBD_INVOICE', immutable: true, bucket: 'memory-gobd', years: 8 },
    ],
    [
      'ungeschützt ohne eigene Frist',
      { tier: 'NONE', classificationKey: 'GENERAL', retentionYears: null },
      { classification: 'GENERAL', immutable: false, bucket: 'memory-none', years: undefined },
    ],
  ] as const)('archiviert %s', async (_name, type, expected) => {
    const { result, status, document, documentTypeId } = await importAs(type);

    expect(result).toEqual({ ok: true });
    expect(status).toBe('IMPORTED');
    expect(h.prepared).toHaveLength(1);
    expect(h.prepared[0]).toMatchObject({ tier: type.tier, tenantId: f.tenantId });
    expect(h.prepared[0]!.retentionYears).toBe(expected.years);
    expect(document).toMatchObject({
      title: 'beleg.pdf',
      clientId: f.clientId,
      documentTypeId,
      classification: expected.classification,
      sharedWithClientAt: null,
    });
    expect(document!.versions).toEqual([
      expect.objectContaining({
        versionNo: 1,
        scanStatus: 'CLEAN',
        mimeType: 'application/pdf',
        immutable: expected.immutable,
        storageBucket: expected.bucket,
      }),
    ]);
  });

  it('weist einen GwG-Ablagetyp ab, ohne etwas zu schreiben', async () => {
    const { result, status, document } = await importAs({
      tier: 'GWG',
      classificationKey: 'GWG_EVIDENCE',
      retentionYears: 5,
    });

    expect(result).toEqual({
      ok: false,
      error: 'Anhang oder zulässiger Ablagetyp nicht verfügbar.',
    });
    expect(status).toBe('CLEAN');
    expect(document).toBeNull();
    expect(h.prepared).toEqual([]);
  });

  it('meldet einen gestörten Speicher verständlich und lässt den Anhang offen', async () => {
    const { result, status, document } = await importAs({
      tier: 'NONE',
      classificationKey: 'GENERAL',
      retentionYears: null,
      speicherGestoert: true,
    });

    expect(result).toEqual({
      ok: false,
      error: 'Die Datei ist derzeit nicht abrufbar. Bitte versuchen Sie es später erneut.',
    });
    expect(status).toBe('CLEAN');
    expect(document).toBeNull();
  });

  it('nennt eine unterbrochene Übernahme fortsetzbar und setzt sie fort', async () => {
    memoryStorage.failCommits = 1;
    const unterbrochen = await importAs({
      tier: 'NONE',
      classificationKey: 'GENERAL',
      retentionYears: null,
    });
    expect(unterbrochen.result).toEqual({
      ok: false,
      error: 'Die Übernahme wurde unterbrochen. Bitte mit derselben Auswahl erneut versuchen.',
    });
    expect(unterbrochen.status).toBe('IMPORTING');

    expect(await importAttachment(null, unterbrochen.form)).toEqual({ ok: true });
    expect(
      await owner.document.findUniqueOrThrow({
        where: { id: unterbrochen.document!.id },
        include: { versions: true },
      }),
    ).toMatchObject({ versions: [{ scanStatus: 'CLEAN' }] });
  });
});
