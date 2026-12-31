// Fachkatalog: MAIL-INBOX-001
// Fachkatalog: ACCESS-STAFF-PERMISSION-001
// Fachkatalog: DOC-PORTAL-SHARING-001
// Fachkatalog: ACCESS-TENANT-RLS-001
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { PrismaClient } from '../prisma-client';
import type { Prisma } from '@prisma/client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { dbAbgewiesen } from '../testing/db-fehler';
const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
});
let tid: string,
  otherTid: string,
  staff: string,
  denied: string,
  mailbox: string,
  message: string,
  attachment: string,
  protectedDocument: string;
async function asActor<T>(
  tenant: string,
  actor: string,
  type: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return app.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_tenant_id',${tenant},true),set_config('app.current_actor_id',${actor},true),set_config('app.current_actor_type',${type},true)`;
    return fn(tx);
  });
}
describe('mailbox storage authorization', () => {
  beforeAll(async () => {
    const seed = Date.now() + '-' + Math.random();
    tid = (await owner.tenant.create({ data: { name: 'Mailbox RLS', slug: 'mailbox-' + seed } }))
      .id;
    otherTid = (
      await owner.tenant.create({
        data: { name: 'Other mailbox RLS', slug: 'mailbox-other-' + seed },
      })
    ).id;
    for (const who of ['staff', 'denied']) {
      const row = await owner.staffUser.create({
        data: {
          tenantId: tid,
          email: who + seed + '@example.test',
          fullName: who,
          passwordHash: 'synthetic',
          roles: { create: { role: 'EMPLOYEE' } },
        },
      });
      if (who === 'staff') staff = row.id;
      else denied = row.id;
    }
    await owner.staffPermission.create({
      data: { staffUserId: staff, permission: 'INBOUND_MAIL_MANAGE', grantedBy: staff },
    });
    mailbox = (
      await owner.inboundMailbox.create({
        data: {
          tenantId: tid,
          name: 'Test',
          host: 'mail.example.test',
          username: 'inbox@example.test',
        },
      })
    ).id;
    message = (
      await owner.inboundMessage.create({ data: { mailboxId: mailbox, uidValidity: '1', uid: 10 } })
    ).id;
    protectedDocument = (
      await owner.document.create({
        data: {
          tenantId: tid,
          ownerStaffId: staff,
          title: 'Private payroll output',
          classification: 'GENERAL',
          mimeType: 'application/pdf',
          requiresPayrollAccess: true,
        },
      })
    ).id;
    attachment = (
      await owner.inboundAttachment.create({
        data: {
          messageId: message,
          part: 0,
          filename: 'synthetic.pdf',
          mimeType: 'application/pdf',
          sha256: 'a'.repeat(64),
          sizeBytes: 100,
          status: 'CLEAN',
        },
      })
    ).id;
  });
  afterAll(async () => {
    if (tid) {
      await owner.document.deleteMany({ where: { id: protectedDocument } });
      await owner.inboundAttachment.deleteMany({ where: { messageId: message } });
      await owner.inboundMessage.deleteMany({ where: { mailboxId: mailbox } });
      await owner.inboundMailbox.deleteMany({ where: { tenantId: tid } });
      await owner.staffPermission.deleteMany({ where: { staffUserId: staff } });
      await owner.staffRole.deleteMany({ where: { staffUserId: { in: [staff, denied] } } });
      await owner.staffUser.deleteMany({ where: { tenantId: tid } });
      await owner.tenant.deleteMany({ where: { id: { in: [tid, otherTid] } } });
    }
    await app.$disconnect();
    await owner.$disconnect();
  });
  it('requires the additional mailbox permission even within the tenant', async () => {
    expect(await asActor(tid, staff, 'STAFF', (tx) => tx.inboundMessage.count())).toBe(1);
    expect(await asActor(tid, denied, 'STAFF', (tx) => tx.inboundMessage.count())).toBe(0);
  });
  // Eine Nachricht verbirgt, wer einen ihrer Anhänge nicht sehen darf: Mandant vertraulich, im
  // Modus RESTRICTED ohne eigene Zuständigkeit, gelöscht oder aus einer anderen Kanzlei.
  it('hides a message as soon as one attachment belongs to a client out of reach', async () => {
    const zurueck = new Error('zurück');
    const gesehen: Record<string, string[]> = {};
    await owner
      .$transaction(
        async (tx) => {
          const mandant = async (name: string, tenantId = tid, vertraulich = false) =>
            (await tx.client.create({ data: { tenantId, kind: 'JURPERS', name, vertraulich } })).id;
          const offen = await mandant('Beispiel GmbH');
          const eigen = await mandant('Muster GmbH', tid, true);
          const fremd = await mandant('Probe GmbH', tid, true);
          const andereKanzlei = await mandant('Beispiel AG', otherTid);
          const leitung = await tx.staffUser.create({
            data: {
              tenantId: tid,
              email: `leitung-${Date.now()}@example.test`,
              fullName: 'leitung',
              passwordHash: 'synthetic',
              roles: { create: { role: 'PARTNER' } },
            },
          });
          await tx.clientResponsibility.createMany({
            data: [
              { tenantId: tid, clientId: eigen, staffId: staff, role: 'HAUPTBEARBEITER' },
              { tenantId: tid, clientId: fremd, staffId: staff, role: 'VERTRETER' },
            ],
          });
          const nachrichten: Record<string, Array<string | null>> = {
            ohneAnhang: [],
            ohneMandant: [null],
            offen: [offen],
            eigen: [eigen, null],
            fremd: [fremd],
            gemischt: [offen, fremd],
            geloescht: ['00000000-0000-4000-8000-000000000001'],
            andereKanzlei: [andereKanzlei],
          };
          let uid = 1000;
          for (const [subject, mandanten] of Object.entries(nachrichten))
            await tx.inboundMessage.create({
              data: {
                mailboxId: mailbox,
                uidValidity: '1',
                uid: uid++,
                subject,
                attachments: {
                  create: mandanten.map((clientId, part) => ({
                    part,
                    filename: 'synthetic.pdf',
                    mimeType: 'application/pdf',
                    sha256: 'a'.repeat(64),
                    sizeBytes: 100,
                    status: 'CLEAN',
                    clientId,
                  })),
                },
              },
            });
          for (const clientAccessMode of ['OPEN', 'RESTRICTED']) {
            await tx.$executeRaw`DELETE FROM tenant_setting WHERE tenant_id = ${tid}::uuid`;
            await tx.tenantSetting.create({
              data: { tenantId: tid, key: 'access', value: { clientAccessMode } },
            });
            for (const [wer, actor, type] of [
              ['mitarbeit', staff, 'STAFF'],
              ['leitung', leitung.id, 'STAFF'],
              ['ohneRecht', denied, 'STAFF'],
              ['kontakt', staff, 'CLIENT_CONTACT'],
              ['system', '', 'SYSTEM'],
            ] as const) {
              await tx.$executeRaw`SELECT set_config('app.current_tenant_id',${tid},true),set_config('app.current_actor_id',${actor},true),set_config('app.current_actor_type',${type},true)`;
              await tx.$executeRawUnsafe('SET LOCAL ROLE taxtronik_app');
              const zeilen = await tx.inboundMessage.findMany({
                where: { uid: { gte: 1000 } },
                select: { subject: true, _count: { select: { attachments: true } } },
                orderBy: { uid: 'asc' },
              });
              await tx.$executeRawUnsafe('RESET ROLE');
              gesehen[`${clientAccessMode} ${wer}`] = zeilen.map((z) => z.subject);
              for (const z of zeilen)
                expect(z._count.attachments, z.subject).toBe(nachrichten[z.subject]!.length);
            }
          }
          throw zurueck;
        },
        { timeout: 60_000 },
      )
      .catch((fehler: unknown) => {
        if (fehler !== zurueck) throw fehler;
      });
    const ohneMandant = ['ohneAnhang', 'ohneMandant'];
    const alle = [
      ...ohneMandant,
      ...['offen', 'eigen', 'fremd', 'gemischt', 'geloescht', 'andereKanzlei'],
    ];
    const leitung = [...ohneMandant, 'offen', 'eigen', 'fremd', 'gemischt'];
    expect(gesehen).toEqual({
      'OPEN mitarbeit': [...ohneMandant, 'offen', 'eigen'],
      'OPEN leitung': leitung,
      'OPEN ohneRecht': [],
      'OPEN kontakt': [],
      'OPEN system': alle,
      'RESTRICTED mitarbeit': [...ohneMandant, 'eigen'],
      'RESTRICTED leitung': leitung,
      'RESTRICTED ohneRecht': [],
      'RESTRICTED kontakt': [],
      'RESTRICTED system': alle,
    });
  }, 60_000);
  it('denies portal identities and foreign tenants including direct attachment lookup', async () => {
    expect(
      await asActor(tid, staff, 'CLIENT_CONTACT', (tx) =>
        tx.inboundAttachment.findUnique({ where: { id: attachment } }),
      ),
    ).toBeNull();
    expect(
      await asActor(otherTid, staff, 'STAFF', (tx) =>
        tx.inboundAttachment.findUnique({ where: { id: attachment } }),
      ),
    ).toBeNull();
  });
  it('cannot claim a scanner verdict or rewrite immutable original hashes', async () => {
    await dbAbgewiesen(
      asActor(tid, staff, 'STAFF', (tx) =>
        tx.inboundAttachment.update({
          where: { id: attachment },
          data: { status: 'CLEAN', sha256: 'b'.repeat(64) },
        }),
      ),
      { sqlState: 'P0001', meldung: 'immutable inbound bytes' },
    );
    await dbAbgewiesen(
      asActor(tid, staff, 'STAFF', (tx) =>
        tx.inboundAttachment.update({ where: { id: attachment }, data: { status: 'BLOCKED' } }),
      ),
      { sqlState: 'P0001', meldung: 'scanner release required' },
    );
  });
  it('binds security-definer helpers to the caller tenant and actor', async () => {
    expect(
      await asActor(
        otherTid,
        staff,
        'STAFF',
        async (tx) =>
          (
            await tx.$queryRaw<
              Array<{ allowed: boolean }>
            >`SELECT app.expansion_staff_permission(${tid}::uuid,${staff}::uuid,'INBOUND_MAIL_MANAGE') AS allowed`
          )[0]?.allowed,
      ),
    ).toBe(false);
    expect(
      await asActor(
        tid,
        denied,
        'STAFF',
        async (tx) =>
          (
            await tx.$queryRaw<
              Array<{ allowed: boolean }>
            >`SELECT app.expansion_staff_permission(${tid}::uuid,${staff}::uuid,'INBOUND_MAIL_MANAGE') AS allowed`
          )[0]?.allowed,
      ),
    ).toBe(false);
    expect(
      await asActor(
        otherTid,
        staff,
        'STAFF',
        async (tx) =>
          (
            await tx.$queryRaw<
              Array<{ allowed: boolean }>
            >`SELECT app.document_payroll_scope_allowed(${tid}::uuid,${protectedDocument}) AS allowed`
          )[0]?.allowed,
      ),
    ).toBe(false);
  });
  it('restricts payroll archives and disallows declassification or generic portal sharing', async () => {
    expect(
      await asActor(tid, staff, 'STAFF', (tx) =>
        tx.document.findUnique({ where: { id: protectedDocument } }),
      ),
    ).toBeNull();
    await owner.staffPermission.create({
      data: { staffUserId: staff, permission: 'PAYROLL_MANAGE', grantedBy: staff },
    });
    expect(
      (
        await asActor(tid, staff, 'STAFF', (tx) =>
          tx.document.findUnique({ where: { id: protectedDocument } }),
        )
      )?.id,
    ).toBe(protectedDocument);
    await dbAbgewiesen(
      asActor(tid, staff, 'STAFF', (tx) =>
        tx.document.update({
          where: { id: protectedDocument },
          data: { requiresPayrollAccess: false },
        }),
      ),
      { sqlState: 'P0001', meldung: 'payroll scope cannot be downgraded' },
    );
    await dbAbgewiesen(
      asActor(tid, staff, 'STAFF', (tx) =>
        tx.document.update({
          where: { id: protectedDocument },
          data: { sharedWithClientAt: new Date() },
        }),
      ),
      { sqlState: 'P0001', meldung: 'payroll archive cannot be shared with the general portal' },
    );
    expect(
      await asActor(tid, staff, 'CLIENT_CONTACT', (tx) =>
        tx.document.findUnique({ where: { id: protectedDocument } }),
      ),
    ).toBeNull();
    await owner.staffPermission.deleteMany({
      where: { staffUserId: staff, permission: 'PAYROLL_MANAGE' },
    });
    expect(
      await asActor(tid, staff, 'STAFF', (tx) =>
        tx.document.findUnique({ where: { id: protectedDocument } }),
      ),
    ).toBeNull();
  });
  it('does not admit duplicate transport receipts', async () => {
    await dbAbgewiesen(
      owner.inboundMessage.create({ data: { mailboxId: mailbox, uidValidity: '1', uid: 10 } }),
      {
        sqlState: '23505',
        meldung:
          'duplicate key value violates unique constraint "inbound_message_mailbox_id_uid_validity_uid_key"',
      },
    );
  });
  it('cannot erase durable receipts through bootstrap default DELETE privileges', async () => {
    await dbAbgewiesen(
      asActor(tid, staff, 'STAFF', (tx) =>
        tx.inboundAttachment.delete({ where: { id: attachment } }),
      ),
      { sqlState: '42501', meldung: 'permission denied for table inbound_attachment' },
    );
    await dbAbgewiesen(
      asActor(tid, staff, 'STAFF', (tx) => tx.inboundMessage.delete({ where: { id: message } })),
      { sqlState: '42501', meldung: 'permission denied for table inbound_message' },
    );
    await dbAbgewiesen(
      asActor(tid, staff, 'STAFF', (tx) => tx.inboundMailbox.delete({ where: { id: mailbox } })),
      { sqlState: '42501', meldung: 'permission denied for table inbound_mailbox' },
    );
    expect(await asActor(tid, staff, 'STAFF', (tx) => tx.inboundMessage.count())).toBe(1);
  });
});
