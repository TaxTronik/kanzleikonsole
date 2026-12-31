// Fachkatalog: PAYROLL-INTAKE-001
// Fachkatalog: DOC-UPLOAD-JOURNAL-001
//
// Trennung der Teile eines Personalvorgangs in der Datenbank, geprüft als
// taxtronik_app mit den Kontexten von Kanzlei, Arbeitgeberkontakt und Gast:
//   - Ersatzlinks: Der Arbeitgeberkontakt stellt nur aus, solange nichts von der
//     arbeitnehmenden Person gespeichert ist; verbrauchte Links bleiben zu.
//   - Offene Kanzleianlagen halten nur die Kanzleiprüfung auf.
//   - Anlagen im nicht versionierten Bucket `general` tragen keine Objektversion.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { dbAbgewiesen } from '../testing/db-fehler';
import { createVerifiedLegalEntityGwgFixture } from '../testing/gwg-fixture';

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
});

const EMPTY_TENANT = '00000000-0000-0000-0000-000000000000';
const EMPLOYER_LOCKED = 'Employee part started: only payroll staff may replace the link';
const token = () => randomBytes(32).toString('hex');
const inOneDay = () => new Date(Date.now() + 86_400_000);

describe('PAYROLL-INTAKE-001 getrennte Teile in der Datenbank', () => {
  let tenantId: string;
  let clientId: string;
  let staffId: string;
  let employerId: string;

  function context<T>(
    tenant: string,
    actorId: string | null,
    type: 'STAFF' | 'CLIENT_CONTACT' | 'SYSTEM',
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenant},true),set_config('app.current_actor_id',${actorId ?? ''},true),set_config('app.current_actor_type',${type},true)`;
      return fn(tx);
    });
  }
  const asStaff = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
    context(tenantId, staffId, 'STAFF', fn);
  const asEmployer = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
    context(tenantId, employerId, 'CLIENT_CONTACT', fn);
  const asGuest = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
    context(EMPTY_TENANT, null, 'STAFF', fn);
  const asWorker = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
    context(tenantId, null, 'SYSTEM', fn);

  async function intake(): Promise<string> {
    const { id } = await owner.payrollIntake.create({
      data: {
        tenantId,
        clientId,
        employeeLabel: 'Anna Muster',
        schemaSnapshot: {
          employee: [{ key: 'iban', label: 'IBAN', required: true, type: 'text' }],
          employer: [],
        },
        expiresAt: inOneDay(),
        createdByStaff: staffId,
      },
    });
    await owner.payrollEmployeeData.create({ data: { tenantId, intakeId: id } });
    await owner.payrollEmployerGrant.create({
      data: { tenantId, intakeId: id, contactId: employerId },
    });
    return id;
  }

  const inviteData = (intakeId: string, tokenHash = token()) => ({
    tenantId,
    intakeId,
    tokenHash,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  const issue = (tx: Prisma.TransactionClient, intakeId: string) =>
    tx.payrollEmployeeInvite.create({ data: inviteData(intakeId) });

  /** Gastsitzung über einen von der Kanzlei ausgestellten Link. */
  async function guestSession(intakeId: string): Promise<string> {
    const invite = token();
    const session = token();
    await asStaff((tx) => tx.payrollEmployeeInvite.create({ data: inviteData(intakeId, invite) }));
    const [row] = await asGuest(
      (tx) =>
        tx.$queryRaw<
          Array<{ expiry: Date | null }>
        >`SELECT app.payroll_guest_exchange(${invite},${session}) AS expiry`,
    );
    expect(row?.expiry).toBeInstanceOf(Date);
    return session;
  }
  async function guestSave(session: string, revision: number, submit: boolean): Promise<boolean> {
    const [row] = await asGuest(
      (tx) =>
        tx.$queryRaw<
          Array<{ saved: boolean }>
        >`SELECT app.payroll_guest_save(${session},${revision},'{"iban":"DE02120300000000202051"}'::jsonb,${submit}) AS saved`,
    );
    return row?.saved ?? false;
  }
  const attachmentData = (intakeId: string, audience: string, revision = 0) => ({
    tenantId,
    intakeId,
    audience,
    uploadedBy: staffId,
    revision,
    filename: 'nachweis.pdf',
    mimeType: 'application/pdf',
    storageBucket: 'general',
    storageKey: `tenants/${tenantId}/none/${randomUUID()}.bin`,
    sha256: 'ab'.repeat(32),
    sizeBytes: 12n,
  });

  beforeAll(async () => {
    const suffix = `${Date.now()}-${randomBytes(4).toString('hex')}`;
    tenantId = (
      await owner.tenant.create({ data: { slug: `payroll-parts-${suffix}`, name: 'Lohnteile' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `lohn-${suffix}@example.test`,
          fullName: 'Lohn Bearbeitung',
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
      registerNumber: `HRB-${suffix}`,
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    employerId = (
      await owner.clientContact.create({
        data: {
          tenantId,
          clientId,
          email: `arbeitgeber-${suffix}@example.test`,
          fullName: 'Max Beispiel',
        },
      })
    ).id;
    await owner.tenantSetting.create({
      data: { tenantId, key: 'modules', value: { payrollIntake: true } },
    });
  });

  afterAll(async () => {
    if (tenantId) {
      await owner.payrollGuestSession.deleteMany({ where: { tenantId } });
      await owner.payrollEmployeeInvite.deleteMany({ where: { tenantId } });
      await owner.payrollEmployerGrant.deleteMany({ where: { tenantId } });
      await owner.payrollExport.deleteMany({ where: { tenantId } });
      await owner.payrollAttachment.deleteMany({ where: { tenantId } });
      await owner.payrollRevision.deleteMany({ where: { tenantId } });
      await owner.payrollEmployeeData.deleteMany({ where: { tenantId } });
      await owner.payrollIntake.deleteMany({ where: { tenantId } });
      await owner.tenant.delete({ where: { id: tenantId } });
    }
    await app.$disconnect();
    await owner.$disconnect();
  });

  describe('Angaben der beschäftigten Person (SP-09)', () => {
    const LOCKED = { meldung: 'Submitted employee answers are immutable' };
    const answers = { iban: 'DE89370400440532013000' };
    const store = (intakeId: string) =>
      owner.payrollEmployeeData.update({ where: { intakeId }, data: { answers } });

    it('ändert und löscht die Kanzlei nie selbst, auch nicht vor der Abgabe', async () => {
      const id = await intake();
      await dbAbgewiesen(
        asStaff((tx) =>
          tx.payrollEmployeeData.update({ where: { intakeId: id }, data: { answers } }),
        ),
        /permission denied/,
      );
      await dbAbgewiesen(
        asStaff((tx) => tx.payrollEmployeeData.deleteMany({ where: { intakeId: id } })),
        /permission denied/,
      );
    });

    it('stehen ab der Abgabe fest und sind erst nach der Rückgabe wieder offen', async () => {
      const id = await intake();
      const session = await guestSession(id);
      expect(await guestSave(session, 0, true)).toBe(true);
      // Der Arbeitgeber hat noch nicht bestätigt; der Fall steht deshalb weiter auf DRAFT.
      expect((await owner.payrollIntake.findUniqueOrThrow({ where: { id } })).status).toBe('DRAFT');
      await dbAbgewiesen(store(id), LOCKED);

      await asStaff((tx) =>
        tx.payrollIntake.update({
          where: { id },
          data: { revision: 2, status: 'RETURNED', employeeSubmittedAt: null },
        }),
      );
      expect(await guestSave(session, 2, true)).toBe(true);
      await dbAbgewiesen(store(id), LOCKED);
    });

    it('lassen sich nach der Abgabe auch nicht neu anlegen; die leere Zeile ist erlaubt', async () => {
      const id = await intake();
      expect(await guestSave(await guestSession(id), 0, true)).toBe(true);
      await owner.payrollEmployeeData.delete({ where: { intakeId: id } });
      const create = (data?: Prisma.InputJsonObject) =>
        asStaff((tx) =>
          tx.payrollEmployeeData.create({ data: { tenantId, intakeId: id, answers: data } }),
        );
      await dbAbgewiesen(create(answers), LOCKED);
      await expect(create()).resolves.toMatchObject({ answers: {} });
    });
  });

  describe('Ersatzlinks', () => {
    it('lässt den Arbeitgeberkontakt ausstellen, solange nichts gespeichert ist', async () => {
      const id = await intake();
      await asEmployer(async (tx) => {
        await issue(tx, id);
        await tx.payrollEmployeeInvite.updateMany({
          where: { intakeId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await issue(tx, id);
      });
      expect(await owner.payrollEmployeeInvite.count({ where: { intakeId: id } })).toBe(2);
    });

    it('sperrt den Arbeitgeberkontakt nach einem Zwischenstand; die Kanzlei stellt weiter aus', async () => {
      const id = await intake();
      const session = await guestSession(id);
      expect(await guestSave(session, 0, false)).toBe(true);

      await dbAbgewiesen(
        asEmployer((tx) => issue(tx, id)),
        { meldung: EMPLOYER_LOCKED },
      );
      // Auch die Sitzung der arbeitnehmenden Person beendet er nicht mehr.
      await dbAbgewiesen(
        asEmployer((tx) =>
          tx.payrollEmployeeInvite.updateMany({
            where: { intakeId: id, revokedAt: null },
            data: { revokedAt: new Date() },
          }),
        ),
        { meldung: EMPLOYER_LOCKED },
      );
      await asStaff((tx) => issue(tx, id));
    });

    it('bleibt nach der Rückgabe durch die Kanzlei gesperrt', async () => {
      const id = await intake();
      const session = await guestSession(id);
      expect(await guestSave(session, 0, true)).toBe(true);
      await asStaff((tx) =>
        tx.payrollIntake.update({
          where: { id },
          data: { revision: 2, status: 'RETURNED', employeeSubmittedAt: null },
        }),
      );
      await dbAbgewiesen(
        asEmployer((tx) => issue(tx, id)),
        { meldung: EMPLOYER_LOCKED },
      );
    });

    it('sperrt schon bei einer persönlichen Anlage ohne gespeicherte Angaben', async () => {
      const id = await intake();
      await owner.payrollAttachment.create({ data: attachmentData(id, 'EMPLOYEE') });
      await dbAbgewiesen(
        asEmployer((tx) => issue(tx, id)),
        { meldung: EMPLOYER_LOCKED },
      );
    });

    it('nennt nur Berechtigten, ob der Teil begonnen ist', async () => {
      const id = await intake();
      const started = (tx: Prisma.TransactionClient) =>
        tx.$queryRaw<
          Array<{ started: boolean }>
        >`SELECT app.payroll_employee_part_started(${id}::uuid) AS started`;
      expect(await asEmployer(started)).toEqual([{ started: false }]);
      const session = await guestSession(id);
      expect(await guestSave(session, 0, false)).toBe(true);
      expect(await asEmployer(started)).toEqual([{ started: true }]);
      expect(await asStaff(started)).toEqual([{ started: true }]);
      await dbAbgewiesen(asGuest(started), { meldung: 'Payroll access denied' });
    });

    it('öffnet verbrauchte und widerrufene Links nicht wieder und löscht keine Nachweise', async () => {
      const id = await intake();
      await guestSession(id);
      const reopen = (data: Prisma.PayrollEmployeeInviteUpdateManyMutationInput) =>
        asEmployer((tx) => tx.payrollEmployeeInvite.updateMany({ where: { intakeId: id }, data }));
      await dbAbgewiesen(reopen({ redeemedAt: new Date() }), {
        sqlState: '42501',
        meldung: 'Ein Kontakt ändert in payroll_employee_invite nicht: redeemed_at',
      });
      await dbAbgewiesen(reopen({ redeemedAt: null }), {
        sqlState: '42501',
        meldung: 'Ein Kontakt setzt payroll_employee_invite.redeemed_at nur auf die aktuelle Zeit.',
      });
      await dbAbgewiesen(
        asStaff((tx) =>
          tx.payrollEmployeeInvite.updateMany({
            where: { intakeId: id },
            data: { redeemedAt: null },
          }),
        ),
        { meldung: 'Used or revoked payroll link cannot be reopened' },
      );
      await reopen({ revokedAt: new Date() });
      await dbAbgewiesen(reopen({ revokedAt: null }), {
        sqlState: '42501',
        meldung: 'Ein Kontakt setzt payroll_employee_invite.revoked_at nur auf die aktuelle Zeit.',
      });
      await dbAbgewiesen(
        asStaff((tx) =>
          tx.payrollEmployeeInvite.updateMany({
            where: { intakeId: id },
            data: { revokedAt: null },
          }),
        ),
        { meldung: 'Used or revoked payroll link cannot be reopened' },
      );
      const unused = await asEmployer((tx) => issue(tx, id));
      expect(
        await asEmployer((tx) => tx.payrollEmployeeInvite.deleteMany({ where: { id: unused.id } })),
      ).toEqual({ count: 0 });
    });
  });

  describe('offene Kanzleianlagen', () => {
    const openStaffUpload = (intakeId: string) =>
      asStaff((tx) => tx.payrollAttachment.create({ data: attachmentData(intakeId, 'STAFF') }));
    const review = (intakeId: string, revision: number) =>
      asStaff((tx) =>
        tx.payrollIntake.update({
          where: { id: intakeId },
          data: {
            revision,
            status: 'REVIEWED',
            reviewedAt: new Date(),
            reviewedByStaff: staffId,
          },
        }),
      );
    const complete = (id: string) =>
      asStaff((tx) => tx.payrollAttachment.update({ where: { id }, data: { status: 'COMPLETE' } }));

    it('halten die Abgabe des Arbeitgebers nicht auf, erst die Kanzleiprüfung', async () => {
      const id = await intake();
      const session = await guestSession(id);
      const upload = await openStaffUpload(id);
      expect(await guestSave(session, 0, true)).toBe(true);
      await asEmployer((tx) =>
        tx.payrollIntake.update({
          where: { id },
          data: { revision: 2, status: 'SUBMITTED', employerConfirmedAt: new Date() },
        }),
      );
      await dbAbgewiesen(review(id, 3), {
        meldung: 'Finish pending payroll source uploads before submission',
      });
      // Neue Anlagen bleiben nach der Abgabe gesperrt; nur die begonnene wird fertig.
      await dbAbgewiesen(openStaffUpload(id), { meldung: 'Payroll part not open for upload' });
      await complete(upload.id);
      await review(id, 3);
    });

    it('halten die Abgabe der arbeitnehmenden Person nicht auf', async () => {
      const id = await intake();
      const session = await guestSession(id);
      const upload = await openStaffUpload(id);
      await asEmployer((tx) =>
        tx.payrollIntake.update({
          where: { id },
          data: { revision: 1, employerConfirmedAt: new Date() },
        }),
      );
      expect(await guestSave(session, 1, true)).toBe(true);
      expect((await owner.payrollIntake.findUniqueOrThrow({ where: { id } })).status).toBe(
        'SUBMITTED',
      );
      // Nach dem Zugriffsende prüft nur noch die Kanzlei; ihr Upload bleibt abschließbar.
      await owner.payrollIntake.update({
        where: { id },
        data: { revision: 3, expiresAt: new Date(Date.now() - 1_000) },
      });
      await complete(upload.id);
      await review(id, 4);
    });

    it('halten offene Arbeitgeberanlagen die Abgabe weiterhin auf', async () => {
      const id = await intake();
      await owner.payrollAttachment.create({
        data: { ...attachmentData(id, 'EMPLOYER'), uploadedBy: employerId },
      });
      await dbAbgewiesen(
        asEmployer((tx) =>
          tx.payrollIntake.update({
            where: { id },
            data: { revision: 1, status: 'SUBMITTED', employerConfirmedAt: new Date() },
          }),
        ),
        { meldung: 'Finish pending payroll source uploads before submission' },
      );
    });

    it('schließt einen Prüfexport nach geändertem Stand nicht als Kanzleianlage ab', async () => {
      const id = await intake();
      const upload = await openStaffUpload(id);
      await owner.payrollExport.create({
        data: {
          tenantId,
          intakeId: id,
          revision: 0,
          kind: 'PDF',
          status: 'PENDING',
          explanation: 'Prüfexport',
          createdByStaff: staffId,
          attachmentId: upload.id,
        },
      });
      await owner.payrollIntake.update({
        where: { id },
        data: {
          revision: 1,
          status: 'SUBMITTED',
          employerConfirmedAt: new Date(),
          employeeSubmittedAt: new Date(),
        },
      });
      await dbAbgewiesen(complete(upload.id), { meldung: 'Payroll part not open for upload' });
    });

    it('verwirft nur die Kanzlei, und nur begonnene Anlagen ohne Prüfexport', async () => {
      const id = await intake();
      const open = [
        await openStaffUpload(id),
        await owner.payrollAttachment.create({
          data: { ...attachmentData(id, 'EMPLOYER'), uploadedBy: employerId },
        }),
        await owner.payrollAttachment.create({ data: attachmentData(id, 'EMPLOYEE') }),
      ].map((upload) => upload.id);
      const done = await openStaffUpload(id);
      await complete(done.id);
      const exported = await openStaffUpload(id);
      await owner.payrollExport.create({
        data: {
          tenantId,
          intakeId: id,
          revision: 0,
          kind: 'PDF',
          status: 'PENDING',
          explanation: 'Prüfexport',
          createdByStaff: staffId,
          attachmentId: exported.id,
        },
      });
      const remove = (ids: string[]) => (tx: Prisma.TransactionClient) =>
        tx.payrollAttachment.deleteMany({ where: { id: { in: ids } } });
      expect(await asEmployer(remove(open))).toEqual({ count: 0 });
      expect(await asStaff(remove(open))).toEqual({ count: 3 });
      const rejected = { meldung: 'Only open payroll uploads can be discarded' };
      await dbAbgewiesen(asStaff(remove([done.id])), rejected);
      await dbAbgewiesen(asStaff(remove([exported.id])), rejected);
    });
  });

  describe('nicht versionierter Bucket', () => {
    it.each([
      ['die Kanzlei ihre Anlage', 'STAFF', asStaff],
      ['der Worker eine aus dem Portal', 'EMPLOYEE', asWorker],
    ] as const)('schließt %s ohne Objektversion ab', async (_wer, audience, als) => {
      const id = await intake();
      const { id: fileId } = await owner.payrollAttachment.create({
        data: attachmentData(id, audience),
      });
      await als((tx) =>
        tx.payrollAttachment.update({
          where: { id: fileId },
          data: { status: 'COMPLETE', storageVersionId: null },
        }),
      );
      expect(
        await owner.payrollAttachment.findUniqueOrThrow({ where: { id: fileId } }),
      ).toMatchObject({ status: 'COMPLETE', storageVersionId: null });
    });

    it('nimmt weder leere Kennungen noch eine Version vor dem Abschluss an', async () => {
      const id = await intake();
      const { id: fileId } = await owner.payrollAttachment.create({
        data: attachmentData(id, 'STAFF'),
      });
      const constraint = 'payroll_attachment_storage_version_check';
      for (const data of [
        { status: 'COMPLETE', storageVersionId: ' ' },
        { status: 'PENDING', storageVersionId: 'v1' },
      ])
        await dbAbgewiesen(
          asStaff((tx) => tx.payrollAttachment.update({ where: { id: fileId }, data })),
          { sqlState: '23514', meldung: constraint },
        );
    });
  });
});
