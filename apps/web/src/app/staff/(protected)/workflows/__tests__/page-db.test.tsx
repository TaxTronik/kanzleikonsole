// Fachkatalog: WORKFLOW-LIFECYCLE-001, ACCESS-CLIENT-MODE-001
//
// Globale Workflow-Übersicht gegen PostgreSQL mit der App-Rolle: Kennzahlen
// zählen alle sichtbaren Vorgänge, auch jenseits einer Listenseite, und
// Fälligkeiten gelten nach dem Berliner Kalendertag.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: vi.fn() }));
vi.mock('@/components/ui/client-combobox', () => ({ ClientCombobox: () => null }));

import ActiveWorkflowsPage from '../page';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const tag = (value: string) => new Date(`${value}T00:00:00.000Z`);
const GEHEIM = 'Vertraulicher Vorgang';

(enabled ? describe : describe.skip)('Workflow-Übersicht gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;

  beforeAll(async () => {
    f = await workflowDbFixture();
    m.session = {
      user: { ...f.session.user, staffId: f.kollegeId, roles: ['EMPLOYEE'] },
    };
    const vorgaenge = Array.from({ length: 205 }, (_, i) => ({
      id: crypto.randomUUID(),
      tenantId: f.tenantId,
      clientId: f.clientId,
      name: `Vorgang ${String(i + 1).padStart(3, '0')}`,
      startedByStaff: f.staffId,
      startedAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
    }));
    await f.owner.workflowInstance.createMany({ data: vorgaenge });
    await f.owner.workflowItem.createMany({
      data: vorgaenge.map(({ id }, i) => ({
        instanceId: id,
        position: 1,
        title: 'Prüfen',
        assigneeStaffId: f.kollegeId,
        // Die drei ältesten Vorgänge: gestern, heute und morgen fällig.
        dueDate: [tag('2026-12-20'), tag('2026-12-21'), tag('2026-12-22')][i] ?? null,
      })),
    });
    const geheim = await f.owner.client.create({
      data: {
        tenantId: f.tenantId,
        kind: 'JURPERS',
        name: 'Vertraulich Beispiel GmbH',
        vertraulich: true,
      },
    });
    const { createVerifiedLegalEntityGwgFixture } =
      await import('../../../../../../../../packages/db/src/__tests__/gwg-test-fixture');
    await createVerifiedLegalEntityGwgFixture(f.owner, {
      tenantId: f.tenantId,
      clientId: geheim.id,
      verifiedBy: f.staffId,
    });
    await f.owner.client.update({ where: { id: geheim.id }, data: { allowActive: true } });
    await f.owner.workflowInstance.create({
      data: {
        tenantId: f.tenantId,
        clientId: geheim.id,
        name: GEHEIM,
        startedByStaff: f.staffId,
        items: {
          create: { position: 1, title: 'Prüfen', dueDate: tag('2026-01-01') },
        },
      },
    });
  });
  afterAll(async () => f?.close());
  afterEach(() => {
    vi.useRealTimers();
  });

  const zeige = async (jetzt: string, params: Record<string, string> = {}) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(jetzt) });
    const html = renderToStaticMarkup(
      await ActiveWorkflowsPage({ searchParams: Promise.resolve(params) }),
    );
    return {
      html,
      vorgaenge: html.match(/Vorgang \d{3}/g) ?? [],
      kennzahl: (label: string) => html.split(`>${label}</p>`)[1]!.match(/>(\d+)<\/p>/)![1],
      ueberfaellig: (name: string) =>
        html
          .split('<a ')
          .find((karte) => karte.includes(name))!
          .includes('überfällig'),
    };
  };

  it('zählt alle sichtbaren Vorgänge und blättert durch die Liste', async () => {
    const erste = await zeige('2026-12-21T12:00:00.000Z');
    expect(erste.kennzahl('Laufende Workflows')).toBe('205');
    expect(erste.kennzahl('Mir zugewiesen, offen')).toBe('205');
    expect(erste.kennzahl('Überfällig')).toBe('1');
    expect(erste.vorgaenge).toHaveLength(50);
    expect(erste.vorgaenge[0]).toBe('Vorgang 205');
    expect(erste.html).not.toContain(GEHEIM);
    expect(erste.html).toContain('href="/staff/workflows?page=2"');
    expect(erste.html).toContain('1–50 von 205');

    const letzte = await zeige('2026-12-21T12:00:00.000Z', { page: '5', filter: 'mine' });
    expect(letzte.vorgaenge).toEqual([
      'Vorgang 005',
      'Vorgang 004',
      'Vorgang 003',
      'Vorgang 002',
      'Vorgang 001',
    ]);
    expect(letzte.kennzahl('Laufende Workflows')).toBe('205');
    expect(letzte.html).toContain('href="/staff/workflows?filter=mine&amp;page=4"');
  });

  it('nennt eine inzwischen deaktivierte Person weiter beim Namen', async () => {
    await f.owner.staffUser.update({ where: { id: f.staffId }, data: { active: false } });
    try {
      expect((await zeige('2026-12-21T12:00:00.000Z')).html).toContain('Anna Muster');
    } finally {
      await f.owner.staffUser.update({ where: { id: f.staffId }, data: { active: true } });
    }
  });

  // Um 23:30 Uhr UTC am 20.12. ist in Berlin bereits der 21.12.
  it.each(['2026-12-20T23:30:00.000Z', '2026-12-21T12:00:00.000Z'])(
    'zeigt um %s nur gestern Fälliges als überfällig',
    async (jetzt) => {
      const seite = await zeige(jetzt, { page: '5' });
      expect(seite.ueberfaellig('Vorgang 001')).toBe(true);
      expect(seite.ueberfaellig('Vorgang 002')).toBe(false);
      expect(seite.ueberfaellig('Vorgang 003')).toBe(false);
      expect(seite.kennzahl('Überfällig')).toBe('1');
    },
  );
});
