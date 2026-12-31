// Fachkatalog: RISK-CATALOG-FOUR-EYES-001, ACCESS-TENANT-RLS-001
// =============================================================================
// Ein Protokolleintrag aus dem Portal bestimmt nicht, wer einen Katalogbegriff angelegt hat.
//
// Das Vier-Augen-Prinzip liest den Autor aus dem ältesten Eintrag `risk.catalog.defined`.
// Ein übernommener Portalprozess wählt Aktion und Inhalt seiner Einträge frei.
// =============================================================================
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { withTenantContext } from '@taxtronik/db';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { alsPortalkontakt, portalClient } from '@taxtronik/db/testing/portalanmeldung';

import { evidenceService } from '@/server/container';
import { loadReviewableCatalogMarkingIds, setKatalogReviewStatus } from '../catalog-review';
import { riskDbFixture, type RiskDbFixture } from './risk-db-fixture';

dbSuite('Vier-Augen-Prinzip im Katalog-Review', () => {
  const portal = portalClient();
  let f: RiskDbFixture;
  beforeAll(async () => {
    f = await riskDbFixture();
  });
  afterAll(async () => {
    await portal.$disconnect();
    await f.close();
  });

  it('gilt auch nach einem vordatierten Eintrag aus dem Portal', async () => {
    const begriffId = `begriff-${randomUUID()}`;
    const angelegt = {
      tenantId: f.tenantId,
      action: 'risk.catalog.defined',
      resourceType: 'risk_marking',
      resourceId: randomUUID(),
      after: { begriffId, scope: 'geteilt' },
    };
    const { id: kontakt } = await f.owner.clientContact.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Max Beispiel',
      },
    });
    const ausDemPortal = () =>
      alsPortalkontakt(portal, f.owner, kontakt, (tx) =>
        evidenceService.record(tx, {
          ...angelegt,
          actorType: 'CLIENT_CONTACT',
          actorId: kontakt,
        }),
      );
    // Der Zeitpunkt kommt aus der Datenbank, nicht vom Portalprozess: Vor der Anlage steht nur,
    // wer auch vorher schreibt.
    await ausDemPortal();
    await withTenantContext(f.ctx, (tx) =>
      evidenceService.record(tx, { ...angelegt, actorType: 'STAFF', actorId: f.ctx.actorId }),
    );
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2001-01-01T00:00:00.000Z') });
    await ausDemPortal().finally(() => vi.useRealTimers());

    await anwendungAbgewiesen(
      setKatalogReviewStatus(
        f.ctx,
        { begriffId, status: 'geprüft' },
        { katalogReview: async () => ({ ok: true, neuer_status: 'geprüft' }) as never },
      ),
      /Vier-Augen-Prinzip/,
    );
  });

  it('macht mit einem Eintrag aus dem Portal keine Markierung freigebbar', async () => {
    const { id: kontakt } = await f.owner.clientContact.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Max Beispiel',
      },
    });
    const markierung = { id: randomUUID(), begriffId: `begriff-${randomUUID()}` };
    const angelegt = {
      tenantId: f.tenantId,
      action: 'risk.catalog.defined',
      resourceType: 'risk_marking',
      resourceId: markierung.id,
      after: { begriffId: markierung.begriffId, scope: 'geteilt' },
    };
    await alsPortalkontakt(portal, f.owner, kontakt, (tx) =>
      evidenceService.record(tx, { ...angelegt, actorType: 'CLIENT_CONTACT', actorId: kontakt }),
    );
    expect(await loadReviewableCatalogMarkingIds(f.ctx, [markierung])).toEqual(new Set());
    await withTenantContext(f.ctx, (tx) =>
      evidenceService.record(tx, { ...angelegt, actorType: 'STAFF', actorId: f.ctx.actorId }),
    );
    expect(await loadReviewableCatalogMarkingIds(f.ctx, [markierung])).toEqual(
      new Set([markierung.id]),
    );
  });
});
