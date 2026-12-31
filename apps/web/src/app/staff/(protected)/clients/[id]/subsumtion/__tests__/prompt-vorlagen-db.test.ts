// Fachkatalog: ACCESS-STAFF-PERMISSION-001
//
// Prompt-Vorlagen über die echten Actions: Ob jemand eine Vorlage löschen darf,
// entscheiden Urheberschaft und Rolle der Sitzung, nicht das Schreibrecht am gerade
// geöffneten Mandanten. Ersetzt werden nur Sitzung, Cache und Modulschalter.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { StaffSession } from '@/server/auth/staff';
import type { RiskDbFixture } from '@/server/risk/__tests__/risk-db-fixture';

const h = vi.hoisted(() => ({ session: null as StaffSession | null }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/settings/modules', async (original) => ({
  ...(await original<typeof import('@/server/settings/modules')>()),
  readModules: async () => ({ risk: true }),
}));

import { riskDbFixture } from '@/server/risk/__tests__/risk-db-fixture';
import { deletePromptTemplateAction, listPromptTemplatesAction } from '../research-actions';

dbSuite('Prompt-Vorlagen im Recherche-Dialog', () => {
  let f!: RiskDbFixture;
  beforeAll(async () => {
    f = await riskDbFixture();
  });
  afterAll(async () => f?.close());

  /** Max Beispiel mit dieser Rolle; ohne Leitungsrolle darf er am Mandanten nur lesen. */
  const max = async (role: 'ADMIN' | 'PARTNER' | 'EMPLOYEE') => {
    await f.owner.staffRole.deleteMany({ where: { staffUserId: f.kollegeId } });
    await f.owner.staffRole.create({ data: { staffUserId: f.kollegeId, role } });
    const { user } = f.kollegeSession;
    h.session = { user: { ...user, roles: [role] } } as StaffSession;
  };
  const vorlage = async (createdById: string) =>
    (
      await f.owner.riskPromptTemplate.create({
        data: { tenantId: f.tenantId, title: 'Prüfung', body: 'Prüfe.', createdById },
        select: { id: true },
      })
    ).id;
  const loeschbar = async (id: string) => {
    const liste = await listPromptTemplatesAction({ clientId: f.clientId });
    return liste.ok && liste.templates.find((t) => t.id === id)?.canDelete;
  };
  const loeschen = (id: string) => deletePromptTemplateAction({ clientId: f.clientId, id });
  const vorhanden = async (id: string) =>
    (await f.owner.riskPromptTemplate.count({ where: { id } })) === 1;
  const zustaendig = () =>
    f.owner.clientResponsibility.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        staffId: f.kollegeId,
        role: 'BERUFSTRAEGER',
      },
    });

  it('löscht die eigene Vorlage auch ohne Schreibrecht am geöffneten Mandanten', async () => {
    await max('EMPLOYEE');
    const id = await vorlage(f.kollegeId);
    expect(await loeschbar(id)).toBe(true);
    expect(await loeschen(id)).toEqual({ ok: true });
    expect(await vorhanden(id)).toBe(false);
  });

  it.each(['ADMIN', 'PARTNER'] as const)(
    'löscht als %s auch eine fremde Vorlage',
    async (rolle) => {
      await max(rolle);
      const id = await vorlage(f.staffId);
      expect(await loeschbar(id)).toBe(true);
      expect(await loeschen(id)).toEqual({ ok: true });
      expect(await vorhanden(id)).toBe(false);
    },
  );

  it('löscht eine fremde Vorlage auch mit Schreibrecht am Mandanten nicht', async () => {
    await zustaendig();
    await max('EMPLOYEE');
    const id = await vorlage(f.staffId);
    expect(await loeschbar(id)).toBe(false);
    expect(await loeschen(id)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Löschen können sie nur Admin oder Partner.'),
    });
    expect(await vorhanden(id)).toBe(true);
  });
});
