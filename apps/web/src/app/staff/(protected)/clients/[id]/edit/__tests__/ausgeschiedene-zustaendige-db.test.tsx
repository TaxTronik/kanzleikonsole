// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Zuständigkeiten in den Stammdaten gegen PostgreSQL mit der App-Rolle, nachdem
// die zuständige Person deaktiviert wurde. Die Benutzerverwaltung schickt zum
// Umverteilen hierher; die Karte muss die Person deshalb nennen.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderServerMarkup } from '@/__tests__/render-helpers';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => m.session,
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import ClientEditPage from '../page';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const HINWEIS = 'Bisher zuständig, nicht mehr wählbar:';

describe.skipIf(!enabled)('Stammdaten mit ausgeschiedener zuständiger Person', () => {
  let f!: WorkflowDbFixture;
  beforeAll(async () => {
    f = await workflowDbFixture();
    m.session = f.session;
  });
  afterAll(async () => f?.close());

  const zuordnen = (role: 'BERUFSTRAEGER' | 'HAUPTBEARBEITER') =>
    f.owner.clientResponsibility.create({
      data: { tenantId: f.tenantId, clientId: f.clientId, staffId: f.kollegeId, role },
    });
  const aktiv = (active: boolean) =>
    f.owner.staffUser.update({ where: { id: f.kollegeId }, data: { active } });
  const seite = async () =>
    renderServerMarkup(ClientEditPage({ params: Promise.resolve({ id: f.clientId }) }));

  beforeEach(async () => {
    await f.owner.clientResponsibility.deleteMany({ where: { tenantId: f.tenantId } });
    await aktiv(true);
  });

  it.each(['BERUFSTRAEGER', 'HAUPTBEARBEITER'] as const)(
    'nennt sie als %s beim Namen, solange die Zuordnung besteht',
    async (role) => {
      await zuordnen(role);
      expect(await seite()).not.toContain(HINWEIS);
      await aktiv(false);
      expect(await seite()).toContain(`${HINWEIS} Max Beispiel`);
      await f.owner.clientResponsibility.deleteMany({ where: { tenantId: f.tenantId } });
      expect(await seite()).not.toContain(HINWEIS);
    },
  );
});
