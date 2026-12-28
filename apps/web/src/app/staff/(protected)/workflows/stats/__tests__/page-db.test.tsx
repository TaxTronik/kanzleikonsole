// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Workflow-Auswertung gegen PostgreSQL mit der App-Rolle: Anzahl, Durchlaufzeit
// und Engpass zählen nur Vorgänge zugänglicher Mandanten. Der Engpass nennt den
// Titel eines Schritts, und „Schritt hinzufügen“ nimmt dort freien Text an.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: vi.fn() }));

import WorkflowStatsPage from '../page';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const OFFEN = 'Unterlagen prüfen';
const GEHEIM = 'Vertraulicher Einzelschritt';
const tag = (n: number) => new Date(Date.UTC(2026, 0, n));

(enabled ? describe : describe.skip)('Workflow-Auswertung gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;

  beforeAll(async () => {
    f = await workflowDbFixture();
    const { createVerifiedLegalEntityGwgFixture } =
      await import('../../../../../../../../../packages/db/src/__tests__/gwg-test-fixture');
    const geheim = await f.owner.client.create({
      data: {
        tenantId: f.tenantId,
        kind: 'JURPERS',
        name: 'Vertraulich Beispiel GmbH',
        vertraulich: true,
      },
    });
    await createVerifiedLegalEntityGwgFixture(f.owner, {
      tenantId: f.tenantId,
      clientId: geheim.id,
      verifiedBy: f.staffId,
    });
    await f.owner.client.update({ where: { id: geheim.id }, data: { allowActive: true } });
    const vorlage = await f.owner.workflowTemplate.create({
      data: { tenantId: f.tenantId, name: 'Jahresabschluss', createdByStaff: f.staffId },
    });
    // Offener Mandant: 2 Tage. Vertraulicher Mandant: 20 Tage, also der Engpass.
    for (const [clientId, title, position, tage] of [
      [f.clientId, OFFEN, 0, 2],
      [geheim.id, GEHEIM, 1, 20],
    ] as const) {
      await f.owner.workflowInstance.create({
        data: {
          tenantId: f.tenantId,
          clientId,
          templateId: vorlage.id,
          name: 'Vorgang',
          startedByStaff: f.staffId,
          status: 'COMPLETED',
          startedAt: tag(1),
          completedAt: tag(1 + tage),
          items: { create: { position, title, createdAt: tag(1), doneAt: tag(1 + tage) } },
        },
      });
    }
  });
  afterAll(async () => f?.close());

  const zeige = async (mode: 'OPEN' | 'RESTRICTED', rolle: 'ADMIN' | 'EMPLOYEE') => {
    await f.owner.tenantSetting.upsert({
      where: { tenantId_key: { tenantId: f.tenantId, key: 'access' } },
      create: { tenantId: f.tenantId, key: 'access', value: { clientAccessMode: mode } },
      update: { value: { clientAccessMode: mode } },
    });
    const staffId = rolle === 'ADMIN' ? f.staffId : f.kollegeId;
    m.session = { user: { ...f.session.user, staffId, roles: [rolle] } };
    const html = renderToStaticMarkup(await WorkflowStatsPage());
    const zellen = [...html.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((z) =>
      z[1]!
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
    return { html, abgeschlossen: zellen[2], durchlauf: zellen[4], engpass: zellen[5] };
  };

  it('zeigt der Leitung alle Vorgänge', async () => {
    const seite = await zeige('OPEN', 'ADMIN');
    expect(seite).toMatchObject({ abgeschlossen: '2', durchlauf: '11 Tage' });
    expect(seite.engpass).toContain(GEHEIM);
  });

  it('lässt vertrauliche Mandanten für Unzuständige weg', async () => {
    const seite = await zeige('OPEN', 'EMPLOYEE');
    expect(seite.html).not.toContain(GEHEIM);
    expect(seite).toMatchObject({ abgeschlossen: '1', durchlauf: '2 Tage' });
    expect(seite.engpass).toContain(OFFEN);
  });

  it('zeigt im Modus RESTRICTED ohne Zuständigkeit nur die Vorlage', async () => {
    const seite = await zeige('RESTRICTED', 'EMPLOYEE');
    expect(seite.html).toContain('Jahresabschluss');
    expect(seite.html).not.toContain(GEHEIM);
    expect(seite.html).not.toContain(OFFEN);
    expect(seite).toMatchObject({ abgeschlossen: '0', durchlauf: '—', engpass: '— keine Daten' });
  });
});
