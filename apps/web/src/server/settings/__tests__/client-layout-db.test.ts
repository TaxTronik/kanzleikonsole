// Cockpit-Layout der Mandantenakte gegen PostgreSQL (Rolle taxtronik_app): was
// die Einstellungsseite speichert, liest die Mandantenakte unverändert. Ersetzt
// sind Sitzung, next/cache und Logger. Vollprüfung 2026-12-21 (M95).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';

const m = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import {
  resetClientLayoutAction,
  saveClientLayoutAction,
} from '@/app/staff/(protected)/admin/settings/modules-actions';
import { formRevision } from '@/server/actions/form-revision';
import {
  ALL_CLIENT_BLOCKS,
  DEFAULT_CLIENT_LAYOUT,
  readClientLayout,
  type ClientBlockKey,
  type ClientGridItem,
} from '../client-layout';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Cockpit-Layout (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let staffId = '';

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({
        data: { slug: `layout-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'unused',
          roles: { create: [{ role: 'ADMIN' }] },
        },
      })
    ).id;
    m.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
  });

  beforeEach(async () => {
    await owner.tenantSetting.deleteMany({ where: { tenantId } });
  });

  afterAll(async () => {
    if (!db) return;
    if (tenantId) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([tenantId]);
    }
    await Promise.all([db.prisma.$disconnect(), owner.$disconnect()]);
  });

  const lesen = async () =>
    (await readClientLayout({ tenantId, actorId: staffId, actorType: 'STAFF' })).items;
  const speichern = async (items: ClientGridItem[]) =>
    saveClientLayoutAction({
      items,
      expectedRevision: formRevision({ items: await lesen() }),
    });
  const altbestand = (items: unknown) =>
    owner.tenantSetting.create({
      data: { tenantId, key: 'client_detail.layout', value: { items } as object },
    });
  const inReihenfolge = (keys: ClientBlockKey[]) =>
    ALL_CLIENT_BLOCKS.filter((key) => keys.includes(key));
  /** Angepasstes Layout ohne die genannten Blöcke; `documents` steht oben. */
  const ohne = (...entfernt: ClientBlockKey[]) =>
    DEFAULT_CLIENT_LAYOUT.items
      .filter((item) => !entfernt.includes(item.id))
      .map((item) => (item.id === 'documents' ? { ...item, y: 0, h: 20 } : item));

  it.each<[number, ClientBlockKey[]]>([
    [12, []],
    [11, ['requests']],
    [10, ['requests', 'phone_notes']],
    [9, ['requests', 'phone_notes', 'binders']],
    [1, ALL_CLIENT_BLOCKS.filter((key) => key !== 'documents')],
  ])('liest ein Layout mit %i Blöcken so, wie es gespeichert wurde', async (anzahl, entfernt) => {
    const items = ohne(...entfernt);
    expect(items).toHaveLength(anzahl);
    expect(await speichern(items)).toMatchObject({ ok: true });
    expect(await lesen()).toEqual(items);
    const ereignis = await owner.auditLog.findFirstOrThrow({
      where: { tenantId, action: 'tenant.settings.client_layout.update' },
      orderBy: { id: 'desc' },
    });
    expect(ereignis.after).toEqual({ itemCount: anzahl, hidden: inReihenfolge(entfernt) });
  });

  it('zeigt nach dem Zurücksetzen wieder alle Blöcke', async () => {
    await speichern(ohne('requests', 'phone_notes', 'binders'));
    expect(await resetClientLayoutAction()).toMatchObject({ ok: true });
    expect(await lesen()).toEqual(DEFAULT_CLIENT_LAYOUT.items);
  });

  it('ergänzt nur Blöcke, die weder angezeigt noch entfernt sind', async () => {
    // Stand vor der Einführung von „requests“ und „documents“.
    const items = ohne('requests', 'documents', 'phone_notes');
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: 'client_detail.layout',
        value: { items: items.map((item) => ({ ...item })), hidden: ['phone_notes'] },
      },
    });
    expect(inReihenfolge((await lesen()).map((item) => item.id))).toEqual(
      ALL_CLIENT_BLOCKS.filter((key) => key !== 'phone_notes'),
    );
  });

  it('ergänzt ältere Layouts ohne diese Angabe wie bisher', async () => {
    await altbestand(ohne('requests'));
    expect(await lesen()).toHaveLength(ALL_CLIENT_BLOCKS.length);
    await owner.tenantSetting.deleteMany({ where: { tenantId } });
    await altbestand(ohne('requests', 'phone_notes', 'binders'));
    expect(await lesen()).toEqual(DEFAULT_CLIENT_LAYOUT.items);
  });
});
