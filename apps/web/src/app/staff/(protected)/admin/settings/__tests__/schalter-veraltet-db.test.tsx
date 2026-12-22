// @vitest-environment jsdom
// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Modul- und Portalschalter sowie das Cockpit-Layout gegen PostgreSQL als Rolle taxtronik_app: echte
// Seiten, echte Formularwerte, echte Actions. Ein Formular, das vor der Änderung
// einer anderen Person geöffnet wurde, schaltet deren Einstellung nicht zurück.
// Ersetzt sind Sitzung, next/cache, Router und Logger.
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';

const m = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  return { session: null as unknown, layout: null as { revision: string } | null };
});

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
// Die Rasterbearbeitung prüft client-layout-form.test.tsx; hier zählt der Stand,
// den die Seite ihr mitgibt.
vi.mock('../client-layout-form', () => ({
  ClientLayoutForm: (props: { revision: string }) => ((m.layout = props), null),
}));

import { DEFAULT_CLIENT_LAYOUT } from '@/server/settings/client-layout';
import {
  saveClientLayoutAction,
  saveModulesAction,
  savePortalFeaturesAction,
} from '../modules-actions';
import ModulesSettingsPage from '../modules/page';
import PortalSettingsPage from '../portal/page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const VERALTET = { ok: false, errorCode: 'CONFLICT', error: expect.stringMatching(/neu laden/) };

(enabled ? describe : describe.skip)('Veraltete Modul- und Portalschalter (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({
        data: { slug: `schalter-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    const { id: staffId } = await owner.staffUser.create({
      data: {
        tenantId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'unused',
        roles: { create: { role: 'ADMIN' } },
      },
    });
    m.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
  });

  afterEach(cleanup);

  afterAll(async () => {
    if (!db) return;
    if (tenantId) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([tenantId]);
    }
    await Promise.all([db.prisma.$disconnect(), owner.$disconnect()]);
  });

  /** Formularwerte, wie der Browser sie nach dem Öffnen der Seite absendet. */
  async function geoeffnet(seite: () => Promise<ReactElement>, feld: string) {
    const { container, unmount } = render(await seite());
    const daten = new FormData(
      container.querySelector<HTMLInputElement>(`[name="${feld}"]`)!.form!,
    );
    unmount();
    return daten;
  }

  const einstellung = async (key: string) =>
    (await owner.tenantSetting.findUnique({ where: { tenantId_key: { tenantId, key } } }))?.value;

  // Vollprüfung 2026-12-21 (M9), Nebenstelle Module.
  it('schaltet ein inzwischen aktiviertes Modul nicht wieder ab', async () => {
    const seite = () => geoeffnet(ModulesSettingsPage, 'enabled.risk');
    const alt = await seite();
    alt.set('enabled.binders', 'on');
    const neu = await seite();
    neu.set('enabled.risk', 'on');

    const gespeichert = await saveModulesAction(null, neu);
    expect(gespeichert).toMatchObject({ ok: true });
    expect(await saveModulesAction(null, alt)).toMatchObject(VERALTET);
    expect(await einstellung('modules')).toMatchObject({ risk: true });

    // Der zurückgegebene und der neu geladene Stand gelten beide weiter.
    neu.set('expectedRevision', gespeichert.revision!);
    expect(await saveModulesAction(null, neu)).toMatchObject({ ok: true });
    const frisch = await seite();
    frisch.delete('enabled.risk');
    expect(await saveModulesAction(null, frisch)).toMatchObject({ ok: true });
    expect(await einstellung('modules')).toMatchObject({ risk: false });
  });

  it('ersetzt ein inzwischen geändertes Cockpit-Layout nicht', async () => {
    const seite = async () => {
      render(await ModulesSettingsPage());
      return m.layout!.revision;
    };
    const ohne = (id: string) => DEFAULT_CLIENT_LAYOUT.items.filter((item) => item.id !== id);
    const [alt, neu] = [await seite(), await seite()];

    const gespeichert = await saveClientLayoutAction({
      items: ohne('requests'),
      expectedRevision: neu,
    });
    expect(gespeichert).toMatchObject({ ok: true });
    expect(
      await saveClientLayoutAction({ items: ohne('documents'), expectedRevision: alt }),
    ).toMatchObject(VERALTET);
    expect(await einstellung('client_detail.layout')).toMatchObject({ hidden: ['requests'] });

    // Der zurückgegebene Stand ist der neu geladene und gilt für die nächste Änderung.
    expect(gespeichert.revision).toBe(await seite());
    expect(
      await saveClientLayoutAction({
        items: ohne('contacts'),
        expectedRevision: gespeichert.revision!,
      }),
    ).toMatchObject({ ok: true });
  });

  it('gibt eine inzwischen gesperrte Portalfunktion nicht wieder frei', async () => {
    const seite = () => geoeffnet(PortalSettingsPage, 'documentUpload');
    const alt = await seite();
    const neu = await seite();
    neu.delete('documentUpload');
    neu.set('messageRetentionDays', '90');

    expect(await savePortalFeaturesAction(null, neu)).toMatchObject({ ok: true });
    expect(await savePortalFeaturesAction(null, alt)).toMatchObject(VERALTET);
    expect(await einstellung('portal.features')).toMatchObject({ documentUpload: false });
    expect(await einstellung('portal_inbox.retention')).toMatchObject({
      messageRetentionDays: 90,
    });
    expect(await savePortalFeaturesAction(null, await seite())).toMatchObject({ ok: true });
  });

  it('lässt von zwei gleichzeitigen ersten Speicherungen nur eine zu', async () => {
    await owner.tenantSetting.deleteMany({ where: { tenantId } });
    const [risk, tcms] = [
      await geoeffnet(ModulesSettingsPage, 'enabled.risk'),
      await geoeffnet(ModulesSettingsPage, 'enabled.tcms'),
    ];
    risk.set('enabled.risk', 'on');
    tcms.set('enabled.tcms', 'on');
    const ergebnisse = await Promise.all([
      saveModulesAction(null, risk),
      saveModulesAction(null, tcms),
    ]);
    expect(ergebnisse.filter((ergebnis) => ergebnis.ok)).toHaveLength(1);
    const { risk: r, tcms: t } = (await einstellung('modules')) as Record<string, boolean>;
    expect(r).not.toBe(t);
  });
});
