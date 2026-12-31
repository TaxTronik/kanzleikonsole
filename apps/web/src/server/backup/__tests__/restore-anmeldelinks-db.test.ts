// Fachkatalog: MAIL-OUTBOX-001, ACCESS-TENANT-RLS-001
//
// Von der Kanzlei bestellte Anmeldelinks warten in login_link_request und verfallen dort nicht.
// Nach einem Restore sind sie wieder fällig; ob sie nach der Sicherung hinausgingen, ist unklar.
// Wie bei jedem anderen wartenden Versand darf der Worker sie nicht von selbst senden.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  workflowDbFixture,
  type WorkflowDbFixture,
} from '@/server/workflows/__tests__/workflow-db-fixture';
import { holdWaitingDispatches } from '../restore-outgoing';

dbSuite('beim Sichern wartende Anmeldelinks', () => {
  let f!: WorkflowDbFixture;

  beforeAll(async () => {
    f = await workflowDbFixture();
  });
  afterAll(async () => {
    if (!f) return;
    await f.owner.loginLinkRequest.deleteMany({ where: { tenantId: f.tenantId } });
    await f.close();
  });

  it.each(['QUEUED', 'SENDING'] as const)(
    'ein bestellter Link im Zustand %s ist nach dem Restore nicht mehr fällig',
    async (status) => {
      const email = `muster-${status.toLowerCase()}@example.test`;
      const kontakt = await f.owner.clientContact.create({
        data: { tenantId: f.tenantId, clientId: f.clientId, fullName: 'Kim Muster', email },
        select: { id: true },
      });
      // Die Sicherung ist zwei Tage alt.
      const vor = new Date(Date.now() - 48 * 60 * 60 * 1000);
      const { id } = await f.owner.loginLinkRequest.create({
        data: {
          tenantId: f.tenantId,
          email,
          contactId: kontakt.id,
          status,
          createdAt: vor,
          startedAt: status === 'SENDING' ? vor : null,
        },
        select: { id: true },
      });

      expect(await holdWaitingDispatches(f.owner, { tenantId: f.tenantId })).toMatchObject({
        loginLinks: 1,
      });
      const hinweise = await f.owner.notification.findMany({
        where: { tenantId: f.tenantId, resourceId: kontakt.id, readAt: null },
        select: { kind: true, href: true },
      });
      expect(hinweise).toEqual([
        { kind: 'SYSTEM_MAIL_FAILED', href: `/staff/clients/${f.clientId}` },
      ]);

      // Bedingung, unter der der Worker einen Auftrag beansprucht (jobs/login-link.ts).
      const faellig = await f.owner.$queryRaw<Array<{ id: string }>>`
        SELECT id::text AS id FROM login_link_request
         WHERE id = ${id}::uuid
           AND (status = 'QUEUED'
                OR (status = 'SENDING' AND started_at <= clock_timestamp() - interval '5 minutes'))
           AND (contact_id IS NOT NULL OR created_at > clock_timestamp() - interval '15 minutes')`;
      expect(faellig).toEqual([]);
    },
  );

  it('eine Anforderung aus dem Portal endet ohne Hinweis: Die Person bestellt selbst neu', async () => {
    const vorher = await f.owner.notification.count({ where: { tenantId: f.tenantId } });
    await f.owner.loginLinkRequest.create({
      data: { tenantId: f.tenantId, email: 'muster-portal@example.test' },
    });
    const angehalten = await holdWaitingDispatches(f.owner, { tenantId: f.tenantId });
    expect(angehalten).toMatchObject({ loginLinks: 1 });
    expect(await f.owner.notification.count({ where: { tenantId: f.tenantId } })).toBe(vorher);
  });
});
