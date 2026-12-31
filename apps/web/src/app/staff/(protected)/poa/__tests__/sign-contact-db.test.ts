// Fachkatalog: POA-SIGNING-CONFIRMATION-001, POA-LIFECYCLE-001,
// ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-TENANT-RLS-001
//
// Der ganze Signaturweg gegen PostgreSQL mit der App-Rolle: anlegen, versenden,
// Code anfordern, unterschreiben. Mit ausgewähltem Ansprechpartner schreibt die
// Signatur im Kontext CLIENT_CONTACT; Status, Nachweis und der Hinweis an die
// Kanzlei liegen in einer Transaktion. Ersetzt sind nur Session, Modulschalter,
// Ratenbegrenzung, Mailversand und Object Store. Die Probe lässt dem
// Ansprechpartner nur seine Vollmacht, ohne deren Dokument und Kanzleidaten.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PrismaClient } from '@taxtronik/db';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import type { CommitDocumentResult, PreparedBytesCommit } from '@taxtronik/storage';
import type { StaffCtx } from '@/server/actions/staff-action';
import type { StaffSession } from '@/server/auth/staff';

const m = vi.hoisted(() => ({
  mails: [] as Array<{ slug: string; to: string; vars: Record<string, unknown> }>,
  otpMail: { ok: true, uncertainFailure: false },
  /** Verbrauch der Obergrenze je Link; das Kurzzeitlimit bleibt hier außen vor. */
  linkCap: new Map<string, number>(),
  poaMode: 'MARKDOWN_OTP' as 'MARKDOWN_OTP' | 'PDF_TEMPLATE',
  logError: vi.fn(),
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'user-agent': 'Testbrowser' }),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/logger', () => ({ log: { error: m.logError, warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});
vi.mock('@/server/settings/modules', () => ({ readModules: async () => ({ poaMode: m.poaMode }) }));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: async (key: string, { max }: { max: number }) => {
    if (!key.startsWith('poa-otp-cap:')) return { ok: true };
    m.linkCap.set(key, (m.linkCap.get(key) ?? 0) + 1);
    return { ok: m.linkCap.get(key)! <= max };
  },
  releaseRateLimit: async (key: string) => {
    m.linkCap.set(key, m.linkCap.get(key)! - 1);
  },
  checkIpOrGlobalLimit: async () => ({ ok: true }),
  getClientIp: () => '198.51.100.70',
}));
vi.mock('@/server/mail/dispatch', () => ({
  sendTemplateMail: async (mail: (typeof m.mails)[number]) => {
    m.mails.push(mail);
    return mail.slug === 'poa-otp'
      ? { sentViaTemplate: false, ...m.otpMail }
      : { ok: true, sentViaTemplate: false, uncertainFailure: false };
  },
}));
vi.mock('@taxtronik/storage', async () => {
  const { createHash, randomUUID: uuid } = await import('node:crypto');
  return {
    MAX_UPLOAD_BYTES: 25 * 1024 * 1024,
    prepareBytesCommitWithTier: async (input: {
      fileData: Buffer;
      tier: 'NONE' | 'GWG' | 'GOBD';
      tenantId: string;
    }): Promise<PreparedBytesCommit> => ({
      tier: input.tier,
      tenantId: input.tenantId,
      targetBucket: 'gobd',
      targetKey: `tenants/${input.tenantId}/gobd/poa-${uuid()}.bin`,
      sha256: createHash('sha256').update(input.fileData).digest(),
      sizeBytes: BigInt(input.fileData.length),
      immutable: true,
      retentionUntil: new Date(Date.UTC(2033, 0, 1)),
      detectedMime: 'application/pdf',
    }),
    commitPreparedBytes: async ({
      prepared,
    }: {
      prepared: PreparedBytesCommit;
    }): Promise<CommitDocumentResult> => ({
      ...prepared,
      sha256: Buffer.from(prepared.sha256),
      storageVersionId: `object-version-${uuid()}`,
    }),
    recoverPreparedBytesCommit: async () => null,
  };
});

import { withTenantContext } from '@taxtronik/db';
import { notify } from '@/server/notifications/service';
import { createPoaRecord, preparePoaCreate, type PoaCreateInput } from '@/server/poa/create-poa';
import { revokePoaTx } from '@/server/poa/revoke-poa';
import { sendPoaForSignature } from '@/server/poa/send-for-signature';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';
import { portalprobeAn, portalprobeAus } from '@taxtronik/db/testing/portalrechte';
import { requestSigningOtpAction, signPoaAction } from '../sign-actions';

dbSuite('Signaturweg der Vollmacht gegen PostgreSQL', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let staffId = '';
  let clientId = '';
  let contactId = '';
  let staff!: StaffCtx;

  beforeAll(async () => {
    ({ prismaOwner: owner, prisma: app } = await import('@taxtronik/db'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `poa-signatur-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `poa-signatur-${suffix}@example.test`,
          fullName: 'Person Berufsträger',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    clientId = (
      await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH', allowActive: false },
      })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId,
      verifiedBy: staffId,
      registerNumber: `HRB-POA-${suffix}`,
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    staff = {
      session: {
        user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] },
      } as unknown as StaffSession,
      ctx: { tenantId, actorId: staffId, actorType: 'STAFF' },
      tenantId,
      staffId,
    };
    // Ein Prüferkonto erhält auch als erste zuständige Person nie einen Hinweis.
    const pruefer = await owner.staffUser.create({
      data: {
        tenantId,
        email: `poa-pruefer-${suffix}@example.test`,
        fullName: 'Person Prüfung',
        passwordHash: 'x',
        accountKind: 'FIBU_AUDITOR',
      },
    });
    await owner.clientResponsibility.create({
      data: { tenantId, clientId, staffId: pruefer.id, role: 'HAUPTBEARBEITER' },
    });
    await portalprobeAn();
  });

  beforeEach(async () => {
    m.mails = [];
    m.linkCap.clear();
    m.otpMail = { ok: true, uncertainFailure: false };
    m.poaMode = 'MARKDOWN_OTP';
    m.logError.mockReset();
    contactId = (
      await owner.clientContact.create({
        data: {
          tenantId,
          clientId,
          fullName: 'Anna Muster',
          email: `anna-${randomUUID()}@example.test`,
        },
      })
    ).id;
  });

  afterAll(async () => {
    // Append-only Nachweise: Der synthetische Tenant bleibt in der Wegwerf-DB.
    await portalprobeAus();
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  /** Legt die Vollmacht an, versendet sie und liefert Kennung und Linktoken. */
  async function sentPoa(patch: Partial<PoaCreateInput> = {}, pdf?: Buffer) {
    const input: PoaCreateInput = {
      clientId,
      signerContactId: contactId,
      signerEmail: 'anna.muster@example.test',
      signerName: 'Anna Muster',
      subject: `Vollmacht Finanzamt ${randomUUID().slice(0, 8)}`,
      scope: 'Vertretung gegenüber dem Finanzamt',
      validFrom: '2026-10-01',
      validUntil: '2099-12-31',
      pendingDocumentId: '',
      uploadIntentId: '',
      ...patch,
    };
    const preparation = await preparePoaCreate(staff, input, async () => {
      if (!pdf) throw new Error('Im In-App-Modus wird kein PDF gelesen.');
      return pdf;
    });
    if (!preparation.ok || !preparation.prepared) throw new Error(JSON.stringify(preparation));
    const id = await createPoaRecord(staff, input, preparation.prepared);
    const { updatedAt } = await owner.powerOfAttorney.findUniqueOrThrow({ where: { id } });
    expect(await sendPoaForSignature(staff, { poaId: id, expectedUpdatedAt: updatedAt })).toEqual({
      ok: true,
    });
    const link = String(m.mails.filter((mail) => mail.slug === 'poa-sign').at(-1)!.vars.link);
    return { id, rawToken: new URL(link).searchParams.get('token')!, subject: input.subject };
  }

  const lastOtp = () => String(m.mails.filter((mail) => mail.slug === 'poa-otp').at(-1)!.vars.otp);

  async function sign(rawToken: string) {
    expect(await requestSigningOtpAction({ rawToken, consentAccepted: true })).toEqual({
      ok: true,
    });
    return signPoaAction({ rawToken, otp: lastOtp(), consentAccepted: true });
  }

  const hints = (poaId: string) =>
    owner.notification.findMany({
      where: { tenantId, resourceType: 'power_of_attorney', resourceId: poaId },
      select: { kind: true, staffId: true, clientId: true, href: true, title: true, readAt: true },
    });

  const poaHint = (actorId: string, resourceId: string, recipient: string | null) =>
    withTenantContext({ tenantId, actorType: 'CLIENT_CONTACT', actorId }, (tx) =>
      notify(tx, {
        tenantId,
        staffId: recipient,
        kind: 'POA_SIGNED',
        title: 'Vollmacht unterschrieben',
        resourceType: 'power_of_attorney',
        resourceId,
      }),
    );

  async function expectSigned(poaId: string, subject: string, signer: string | null) {
    expect(m.logError.mock.calls).toEqual([]);
    expect(
      await owner.powerOfAttorney.findUniqueOrThrow({
        where: { id: poaId },
        select: { status: true, signedAt: true, signingTokenHash: true, signingOtpHash: true },
      }),
    ).toEqual({
      status: 'SIGNED',
      signedAt: expect.any(Date),
      signingTokenHash: null,
      signingOtpHash: null,
    });
    expect(
      await owner.auditLog.findMany({
        where: { tenantId, resourceId: poaId, action: 'poa.sign' },
        select: { actorType: true, actorId: true },
      }),
    ).toEqual([{ actorType: signer ? 'CLIENT_CONTACT' : 'SYSTEM', actorId: signer }]);
    expect(await hints(poaId)).toEqual([
      {
        kind: 'POA_SIGNED',
        staffId,
        clientId,
        href: `/staff/poa/${poaId}`,
        title: `Vollmacht „${subject}" wurde unterschrieben`,
        readAt: null,
      },
    ]);
    // Die Kanzlei sieht den Hinweis, der Ansprechpartner nicht.
    const count = (actorType: 'STAFF' | 'CLIENT_CONTACT', actorId: string) =>
      withTenantContext({ tenantId, actorType, actorId }, (tx) =>
        tx.notification.count({ where: { resourceId: poaId } }),
      );
    expect(await count('STAFF', staffId)).toBe(1);
    expect(await count('CLIENT_CONTACT', contactId)).toBe(0);
  }

  it('führt eine Vollmacht mit ausgewähltem Ansprechpartner bis SIGNED', async () => {
    const poa = await sentPoa();
    expect(await sign(poa.rawToken)).toEqual({ ok: true });
    await expectSigned(poa.id, poa.subject, contactId);
  });

  it('führt auch eine Vollmacht mit PDF und Ansprechpartner bis SIGNED', async () => {
    m.poaMode = 'PDF_TEMPLATE';
    const poa = await sentPoa(
      { uploadIntentId: randomUUID(), scope: '' },
      Buffer.from('%PDF-1.7\nVollmacht\n'),
    );
    expect(await sign(poa.rawToken)).toEqual({ ok: true });
    await expectSigned(poa.id, poa.subject, contactId);
  });

  it('führt eine Vollmacht ohne ausgewählten Ansprechpartner bis SIGNED', async () => {
    const poa = await sentPoa({ signerContactId: '' });
    expect(await sign(poa.rawToken)).toEqual({ ok: true });
    await expectSigned(poa.id, poa.subject, null);
  });

  it('lässt die Signatur zu, wenn der Portalzugang nach dem Versand deaktiviert wurde', async () => {
    const poa = await sentPoa();
    await owner.clientContact.update({ where: { id: contactId }, data: { active: false } });
    expect(await sign(poa.rawToken)).toEqual({ ok: true });
    await expectSigned(poa.id, poa.subject, contactId);
  });

  it('führt die Vollmacht eines vertraulichen Mandanten bis SIGNED', async () => {
    await owner.client.update({ where: { id: clientId }, data: { vertraulich: true } });
    try {
      const poa = await sentPoa();
      expect(await sign(poa.rawToken)).toEqual({ ok: true });
      await expectSigned(poa.id, poa.subject, contactId);
    } finally {
      await owner.client.update({ where: { id: clientId }, data: { vertraulich: false } });
    }
  });

  // ACCESS-NOTIFICATION-RECIPIENT-001: kein Ereignis ohne Empfänger.
  it.each([
    ['Ansprechpartner', true],
    ['freier Unterzeichnerin', false],
  ])(
    'meldet die Unterschrift mit %s der Leitung, wenn die anlegende Person ausgeschieden ist',
    async (_label, withContact) => {
      const patch = withContact ? {} : { signerContactId: '' };
      const poas = [await sentPoa(patch), await sentPoa(patch), await sentPoa(patch)];
      const person = async (role: 'PARTNER' | 'EMPLOYEE') =>
        (
          await owner.staffUser.create({
            data: {
              tenantId,
              email: `${randomUUID()}@example.test`,
              fullName: 'Person Beispiel',
              passwordHash: 'x',
              roles: { create: { role } },
            },
          })
        ).id;
      const [leitung, kollegium] = [await person('PARTNER'), await person('EMPLOYEE')];
      const setActive = (id: string, active: boolean) =>
        owner.staffUser.update({ where: { id }, data: { active } });
      const recipients = async ({ id }: { id: string }) => (await hints(id)).map((h) => h.staffId);
      await setActive(staffId, false);
      await owner.client.update({ where: { id: clientId }, data: { vertraulich: true } });
      try {
        expect(await sign(poas[0]!.rawToken)).toEqual({ ok: true });
        expect(await recipients(poas[0]!)).toEqual([leitung]);
        if (withContact) {
          // Ohne Zugriff auf den vertraulichen Mandanten kein Ersatzempfänger.
          await dbAbgewiesen(poaHint(contactId, poas[0]!.id, kollegium), { sqlState: '42501' });
        }

        await setActive(leitung, false);
        expect(await sign(poas[1]!.rawToken)).toEqual({ ok: true });
        expect(await recipients(poas[1]!)).toEqual([null]);
      } finally {
        await setActive(staffId, true);
        await owner.client.update({ where: { id: clientId }, data: { vertraulich: false } });
        await setActive(leitung, false);
        await setActive(kollegium, false);
      }
      expect(await sign(poas[2]!.rawToken)).toEqual({ ok: true });
      expect(await recipients(poas[2]!)).toEqual([staffId]);
    },
  );

  // Mit und ohne Ansprechpartner: Beide Kontexte müssen den Modus lesen können.
  it.each([
    ['Ansprechpartner', true],
    ['freier Unterzeichnerin', false],
  ])(
    'schreibt bei ausgeschaltetem Vollmachtsmodul mit %s nur Status und Nachweis',
    async (_label, withContact) => {
      const poa = await sentPoa(withContact ? {} : { signerContactId: '' });
      const setting = { tenantId_key: { tenantId, key: 'modules' } };
      await owner.tenantSetting.create({
        data: { tenantId, key: 'modules', value: { poaMode: 'OFF' } },
      });
      try {
        expect(await sign(poa.rawToken)).toEqual({ ok: true });
      } finally {
        await owner.tenantSetting.delete({ where: setting });
      }
      expect(
        await owner.powerOfAttorney.findUniqueOrThrow({
          where: { id: poa.id },
          select: { status: true },
        }),
      ).toEqual({ status: 'SIGNED' });
      expect(
        await owner.auditLog.count({
          where: { tenantId, resourceId: poa.id, action: 'poa.sign' },
        }),
      ).toBe(1);
      expect(await hints(poa.id)).toEqual([]);
    },
  );

  it('lässt nach einem Widerruf keine Signatur mehr zu', async () => {
    const poa = await sentPoa();
    await requestSigningOtpAction({ rawToken: poa.rawToken, consentAccepted: true });
    await withTenantContext(staff.ctx, (tx) =>
      revokePoaTx(tx, staff, { poaId: poa.id, reason: 'Mandat umgestellt' }),
    );
    expect(
      await signPoaAction({ rawToken: poa.rawToken, otp: lastOtp(), consentAccepted: true }),
    ).toMatchObject({ ok: false });
    expect(await hints(poa.id)).toEqual([]);
  });

  it('nimmt den Hinweis nur zur eigenen, unterschriebenen Vollmacht an', async () => {
    const open = await sentPoa();
    // Noch nicht unterschrieben.
    await dbAbgewiesen(poaHint(contactId, open.id, staffId), { sqlState: '42501' });
    expect(await sign(open.rawToken)).toEqual({ ok: true });
    // Ein anderer Ansprechpartner desselben Mandanten und ein anderer Empfänger.
    const other = await owner.clientContact.create({
      data: {
        tenantId,
        clientId,
        fullName: 'Max Beispiel',
        email: `max-${randomUUID()}@example.test`,
      },
    });
    await dbAbgewiesen(poaHint(other.id, open.id, staffId), { sqlState: '42501' });
    await dbAbgewiesen(poaHint(contactId, open.id, null), { sqlState: '42501' });
    // Für alle anderen Ereignisse bleibt ein aktiver Portalzugang Pflicht.
    await owner.clientContact.update({ where: { id: contactId }, data: { active: false } });
    await dbAbgewiesen(
      withTenantContext({ tenantId, actorType: 'CLIENT_CONTACT', actorId: contactId }, (tx) =>
        notify(tx, {
          tenantId,
          kind: 'REQUEST_RESPONDED',
          title: 'Antwort',
          resourceType: 'power_of_attorney',
          resourceId: open.id,
        }),
      ),
      { sqlState: '42501' },
    );
    expect(await hints(open.id)).toHaveLength(1);
  });

  it('meldet einen gescheiterten Codeversand und verbraucht damit den Link nicht', async () => {
    const poa = await sentPoa();
    m.otpMail = { ok: false, uncertainFailure: false };
    for (let attempt = 0; attempt < 12; attempt += 1) {
      expect(
        await requestSigningOtpAction({ rawToken: poa.rawToken, consentAccepted: true }),
      ).toEqual({
        ok: false,
        error:
          'Der Bestätigungscode konnte nicht versendet werden. Bitte versuchen Sie es später erneut oder wenden Sie sich an Ihre Kanzlei.',
      });
    }
    // Ein Code, den niemand erhalten hat, gilt nicht.
    expect(
      await signPoaAction({ rawToken: poa.rawToken, otp: lastOtp(), consentAccepted: true }),
    ).toMatchObject({ ok: false });
    m.otpMail = { ok: true, uncertainFailure: false };
    expect(await sign(poa.rawToken)).toEqual({ ok: true });
    await expectSigned(poa.id, poa.subject, contactId);
  });

  it('behauptet bei ungewissem Versand weder Erfolg noch Misserfolg', async () => {
    const poa = await sentPoa();
    m.otpMail = { ok: false, uncertainFailure: true };
    const result = await requestSigningOtpAction({ rawToken: poa.rawToken, consentAccepted: true });
    expect(result).toEqual({
      ok: false,
      versandUngewiss: true,
      error:
        'Es ließ sich nicht feststellen, ob der Bestätigungscode angekommen ist. Bitte prüfen Sie Ihr Postfach oder fordern Sie einen neuen Code an.',
    });
    // Die Anforderung zählt; kam die E-Mail doch an, gilt ihr Code.
    expect([...m.linkCap.values()]).toEqual([1]);
    expect(
      await signPoaAction({ rawToken: poa.rawToken, otp: lastOtp(), consentAccepted: true }),
    ).toEqual({ ok: true });
  });
});
