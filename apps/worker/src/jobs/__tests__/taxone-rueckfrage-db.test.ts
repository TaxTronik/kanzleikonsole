// Fachkatalog: FIBU-PORTAL-001, MAIL-OUTBOX-001, ACCESS-NOTIFICATION-RECIPIENT-001
//
// Rückfrage der Mandantin gegen PostgreSQL: Aus dem Auftrag des Portals ohne Empfänger werden
// Aufträge je Person der Betreuung, die derselbe Lauf der Mail-Outbox zustellt. Die Auswahl
// im Einzelnen prüft taxone-rueckfrage.test.ts. Ersetzt sind Mailversand und Logger.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { withTenantContext } from '@taxtronik/db';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';

const h = vi.hoisted(() => ({
  sendTemplateMail: vi.fn(),
  env: {} as { NEXTAUTH_URL?: string },
}));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../env', async (original) => {
  const { env } = await original<typeof import('../../env')>();
  return { env: Object.assign(h.env, env) };
});

import {
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
  deleteTenantFixtures,
} from '../../__tests__/app-role-db';
import { notify } from '../../notify';
import { prismaOwner as owner } from '../../prisma-owner';
import { withWorkerTenantContext } from '../../tenant-context';
import { TenantRun } from '../../tenant-run';
import { processMailOutbox } from '../mail-outbox';
import { rueckfragenVerteilen } from '../taxone-rueckfrage';

dbSuite('taxone-Rückfrage: Hinweis an die Betreuung', () => {
  let tenantId = '';
  let clientId = '';
  let leitung = '';
  let bearbeiter = '';
  let contactId = '';

  beforeAll(async () => {
    tenantId = await createTenantFixture(owner, 'rueckfrage');
    leitung = await createStaffFixture(owner, tenantId, { name: 'Leitung', role: 'ADMIN' });
    bearbeiter = await createStaffFixture(owner, tenantId, { name: 'Bearbeiter' });
    clientId = await createActiveClientFixture(owner, tenantId, leitung, 'Alpha');
    await owner.clientResponsibility.create({
      data: { tenantId, clientId, staffId: bearbeiter, role: 'HAUPTBEARBEITER' },
    });
    contactId = (
      await owner.clientContact.create({
        data: {
          tenantId,
          clientId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
        },
      })
    ).id;
    await owner.tenantSetting.create({
      data: { tenantId, key: 'portal.features', value: { clientInbox: true } },
    });
  });

  beforeEach(async () => {
    h.env.NEXTAUTH_URL = 'https://kanzlei.example.test';
    h.sendTemplateMail.mockReset().mockResolvedValue({ ok: true });
    await owner.mailOutbox.deleteMany({ where: { tenantId } });
    await owner.staffPermission.deleteMany({ where: { staffUserId: bearbeiter } });
    await owner.staffPermission.create({
      data: { staffUserId: bearbeiter, permission: 'PORTAL_INBOX_MANAGE' },
    });
    await owner.staffUser.updateMany({ where: { tenantId }, data: { active: true } });
  });

  afterAll(async () => {
    await owner.mailOutbox.deleteMany({ where: { tenantId } });
    await deleteTenantFixtures(owner, [tenantId]);
    await owner.$disconnect();
  });

  /** Offene Frage im Postfach, gemeldet wie aus dem Portal. */
  async function gefragt(): Promise<string> {
    const { id } = await owner.portalInboxThread.create({
      data: {
        tenantId,
        clientId,
        subject: 'Frage: Futter',
        topic: 'GENERAL',
        createdByContactId: contactId,
        attention: 'STAFF',
      } as never,
    });
    await withTenantContext(
      { tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
      (tx) => tx.$executeRaw`SELECT app.portal_inbox_question_mail(${id}::uuid)`,
    );
    return id;
  }
  const auftraege = (threadId: string) =>
    owner.mailOutbox.findMany({
      where: { resourceId: threadId },
      select: { id: true, kind: true, status: true, payload: true, lastError: true },
    });
  const lauf = async () => {
    const run = new TenantRun('mail-outbox-deliver');
    await rueckfragenVerteilen(run);
    await processMailOutbox(
      {
        db: owner,
        runAtomic: (id, fn) => withWorkerTenantContext(id, fn),
        sendTemplateMail: h.sendTemplateMail,
        notifyClientContacts: vi.fn(),
        loadAttachment: vi.fn(),
        notifyStaff: (tx, input) => notify(tx, input),
        log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      },
      { run, tenantId },
    );
    return run;
  };
  const adresse = async (id: string) =>
    (await owner.staffUser.findUniqueOrThrow({ where: { id } })).email;
  const verschickt = () =>
    h.sendTemplateMail.mock.calls.map(([mail]) => (mail as { to: string }).to).sort();

  it('ersetzt den Auftrag durch einen je Person und stellt ihn im selben Lauf zu', async () => {
    const threadId = await gefragt();
    expect(await auftraege(threadId)).toMatchObject([{ kind: 'CLIENT_STAFF', payload: {} }]);
    (await lauf()).throwIfFailed();
    expect(verschickt()).toEqual([await adresse(bearbeiter)]);
    expect(h.sendTemplateMail).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: 'taxone-rueckfrage-betreuung',
        subjectSuffix: '',
        vars: {
          staff: { fullName: 'Synthetic Bearbeiter' },
          link: `https://kanzlei.example.test/staff/clients/${clientId}/taxone/fragen`,
        },
      }),
    );
    expect(JSON.stringify(h.sendTemplateMail.mock.calls)).not.toContain('Futter');
    expect(await auftraege(threadId)).toMatchObject([
      { kind: 'DIRECT', status: 'PROVIDER_ACCEPTED' },
    ]);
  });

  it('erreicht ohne Recht „Mandantenpost“ in der Betreuung auch die Leitung', async () => {
    await owner.staffPermission.deleteMany({ where: { staffUserId: bearbeiter } });
    await gefragt();
    (await lauf()).throwIfFailed();
    expect(verschickt()).toEqual([await adresse(bearbeiter), await adresse(leitung)].sort());
  });

  it('verteilt bei parallelen Läufen nur einmal', async () => {
    const threadId = await gefragt();
    await Promise.all(
      [1, 2, 3].map(() => rueckfragenVerteilen(new TenantRun('mail-outbox-deliver'))),
    );
    expect(await auftraege(threadId)).toMatchObject([{ kind: 'DIRECT', status: 'QUEUED' }]);
  });

  it('hält ohne erreichbare Person fest, dass niemand eine E-Mail bekommt', async () => {
    const threadId = await gefragt();
    await owner.staffUser.updateMany({ where: { tenantId }, data: { active: false } });
    (await lauf()).throwIfFailed();
    expect(verschickt()).toEqual([]);
    expect(await auftraege(threadId)).toMatchObject([
      {
        kind: 'CLIENT_STAFF',
        status: 'NO_RECIPIENT',
        lastError: expect.stringContaining('Keine Person der Kanzlei'),
      },
    ]);
  });

  it('lässt den Auftrag liegen und meldet den Lauf als gescheitert, wenn die Verteilung scheitert', async () => {
    const threadId = await gefragt();
    h.env.NEXTAUTH_URL = undefined;
    const run = await lauf();
    await anwendungAbgewiesen(async () => run.throwIfFailed(), /NEXTAUTH_URL fehlt/);
    expect(await auftraege(threadId)).toMatchObject([{ kind: 'CLIENT_STAFF', status: 'QUEUED' }]);

    h.env.NEXTAUTH_URL = 'https://kanzlei.example.test';
    (await lauf()).throwIfFailed();
    expect(verschickt()).toHaveLength(1);
  });
});
