// Fachkatalog: TAX-DEADLINE-AUTOREQUEST-001, AUDIT-HASH-CHAIN-001
//
// Eine Umplanung nimmt nur zurück, was laut Protokoll eine frühere Umplanung überfällig gemacht
// hat. Ein übernommener Portalprozess wählt Aktion und Inhalt seiner Einträge frei; eine
// versäumte Frist darf davon nicht verschwinden.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { alsPortalkontakt, portalClient } from '@taxtronik/db/testing/portalanmeldung';
import { withTenantContext } from '@taxtronik/db';
import { evidenceService } from '@/server/container';
import { riskDbFixture, type RiskDbFixture } from '@/server/risk/__tests__/risk-db-fixture';
import { planeOffeneTermineUmTx } from '../umplanung';

dbSuite('Rücknahme einer Umplanung', () => {
  const portal = portalClient();
  let f: RiskDbFixture;
  beforeAll(async () => {
    f = await riskDbFixture();
  });
  afterAll(async () => {
    await portal.$disconnect();
    await f.close();
  });

  it('holt eine versäumte Frist nur mit einem Eintrag der Kanzlei zurück', async () => {
    const { id: kontakt } = await f.owner.clientContact.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Max Beispiel',
      },
    });
    const config = await f.owner.taxScheduleConfig.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        kind: 'USTA_MONATLICH',
        active: false,
        createdByStaff: f.staffId,
      },
    });
    const { id: termin } = await f.owner.taxDeadline.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        configId: config.id,
        kind: config.kind,
        period: '2026-01',
        dueDate: new Date('2026-02-10'),
        status: 'OVERDUE',
      },
    });
    const nachweis = {
      tenantId: f.tenantId,
      action: 'tax_schedule.update',
      resourceType: 'tax_schedule_config',
      resourceId: config.id,
      after: {
        rescheduled: [{ period: '2026-01', from: '2026-03-10', to: '2026-02-10', overdue: true }],
      },
    };
    const umplanen = () =>
      withTenantContext(f.ctx, (tx) =>
        planeOffeneTermineUmTx(tx, {
          tenantId: f.tenantId,
          clientId: f.clientId,
          config,
          neu: { hasDauerfrist: true, advised: false },
          now: new Date('2026-03-05T12:00:00Z'),
        }),
      );
    const stand = () =>
      f.owner.taxDeadline.findUniqueOrThrow({
        where: { id: termin },
        select: { status: true, dueDate: true },
      });

    await alsPortalkontakt(portal, f.owner, kontakt, (tx) =>
      evidenceService.record(tx, { ...nachweis, actorType: 'CLIENT_CONTACT', actorId: kontakt }),
    );
    expect(await umplanen()).toMatchObject({ umdatiert: 0 });
    expect(await stand()).toEqual({ status: 'OVERDUE', dueDate: new Date('2026-02-10') });

    await withTenantContext(f.ctx, (tx) =>
      evidenceService.record(tx, { ...nachweis, actorType: 'STAFF', actorId: f.staffId }),
    );
    expect(await umplanen()).toMatchObject({ umdatiert: 1 });
    expect(await stand()).toEqual({ status: 'PLANNED', dueDate: new Date('2026-03-10') });
  });
});
