// Fachkatalog: TAX-CONTROL-STATUS-001, TAX-DEADLINE-AUTOREQUEST-001
// =============================================================================
// Erledigen eines Steuertermins, während der Tageslauf oder eine Umplanung
// denselben Termin ändert: echte Actions gegen PostgreSQL (App-Rolle, RLS).
// Ersetzt werden nur Session, Next-Cache und die Warteschlange des Workers.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}
if (enabled) {
  for (const name of ['DATABASE_URL', 'DATABASE_APP_URL']) {
    const url = new URL(process.env[name] ?? '');
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.pathname.length < 2 ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    ) {
      throw new Error(`Die Suite verlangt ein lokales PostgreSQL-Ziel in ${name}.`);
    }
  }
}

const h = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/jobs/tax-deadline-materialize-queue', () => ({
  enqueueTaxDeadlineMaterialize: vi.fn(async () => undefined),
}));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } =
    await vi.importActual<typeof import('@taxtronik/evidence')>('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import { prismaOwner as owner } from '@taxtronik/db';
import type { ActionResult } from '@/server/actions/types';
import { markDeadlineDoneAction, markDeadlinesDoneAction } from '../actions';

(enabled ? describe : describe.skip)('Erledigen neben Tageslauf und Umplanung', () => {
  let tenantId: string;
  let staffId: string;
  let clientId: string;

  beforeAll(async () => {
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `erledigen-${suffix}`, name: 'Musterkanzlei' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `erledigen-${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    h.session = {
      user: { tenantId, staffId, roles: ['ADMIN'], permissions: [], email: 'a@example.test' },
    };
  });

  const geplant = async (period: string) =>
    (
      await owner.taxDeadline.create({
        data: {
          tenantId,
          clientId,
          kind: 'USTA_MONATLICH',
          period,
          dueDate: new Date('2027-04-12T00:00:00.000Z'),
        },
      })
    ).id;

  /** Der Termin wird überfällig, während das Erledigen schon auf ihn wartet. */
  async function erledigeWaehrendAenderung(
    id: string,
    erledigen: () => Promise<ActionResult>,
  ): Promise<ActionResult> {
    let ergebnis: Promise<ActionResult> | undefined;
    await owner.$transaction(async (tx) => {
      await tx.taxDeadline.update({
        where: { id },
        data: { status: 'OVERDUE', dueDate: new Date('2027-03-10T00:00:00.000Z') },
      });
      const [eigene] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      ergebnis = erledigen();
      await vi.waitFor(
        async () => {
          const [wartend] = await owner.$queryRaw<Array<{ anzahl: number }>>`
            SELECT count(*)::int AS anzahl FROM pg_stat_activity
             WHERE ${eigene!.pid}::int = ANY (pg_blocking_pids(pid))`;
          expect(wartend?.anzahl).toBe(1);
        },
        { timeout: 4_000, interval: 25 },
      );
    });
    return ergebnis!;
  }

  const stand = async (id: string) => ({
    termin: await owner.taxDeadline.findUniqueOrThrow({
      where: { id },
      select: { status: true, completedByStaff: true, dueDate: true },
    }),
    audit: await owner.auditLog.findMany({
      where: { tenantId, resourceId: id, action: 'tax_deadline.complete' },
      select: { before: true, after: true },
    }),
  });

  it.each([
    [
      'einzeln',
      '2027-01',
      (id: string) => {
        const form = new FormData();
        form.set('id', id);
        return markDeadlineDoneAction(null, form);
      },
    ],
    [
      'als Sammelaktion',
      '2027-02',
      (id: string) => {
        const form = new FormData();
        form.append('ids', id);
        return markDeadlinesDoneAction(null, form);
      },
    ],
  ])('%s: der gerade überfällig gewordene Termin wird erledigt', async (_weg, period, action) => {
    const id = await geplant(period);

    const ergebnis = await erledigeWaehrendAenderung(id, () => action(id));

    expect(ergebnis).toMatchObject({ ok: true });
    expect(await stand(id)).toEqual({
      termin: {
        status: 'DONE',
        completedByStaff: staffId,
        dueDate: new Date('2027-03-10T00:00:00.000Z'),
      },
      audit: [{ before: { status: 'OVERDUE' }, after: { status: 'DONE' } }],
    });
  });
});
