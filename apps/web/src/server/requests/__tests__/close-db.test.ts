// Fachkatalog: REQ-LIFECYCLE-001, CLIENT-FEEDBACK-001, TAX-NOTICE-DECISION-001
//
// Abschluss einer Anforderung gegen PostgreSQL: Weder die Sichtung einer
// Rückmeldung noch ein Sammelabschluss überschreibt einen früheren Abschluss.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown, emit: vi.fn(async () => undefined) }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: m.emit }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import type { TxClient } from '@taxtronik/db';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { reviewInteractionAction } from '@/app/staff/(protected)/interactions/actions';
import { bulkCloseRequestsAction } from '@/app/staff/(protected)/requests/bulk-actions';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const FRUEHER = new Date('2026-11-02T09:00:00Z');

(enabled ? describe : describe.skip)('Abschluss von Anforderungen gegen PostgreSQL', () => {
  let f!: WorkflowDbFixture;
  let contactId = '';
  let kollegin = '';

  const anlegen = async (request: object = {}, interaction: object = {}) => {
    const { id: requestId } = await f.owner.request.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title: 'Rückmeldung',
        description: 'Bitte antworten.',
        createdByStaff: f.staffId,
        ...request,
      },
    });
    const { id } = await ohneSchutztrigger((tx) =>
      tx.clientInteraction.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          contactId,
          requestId,
          kind: 'FEEDBACK',
          sourceId: randomUUID(),
          snapshot: {},
          expiresAt: new Date('2099-01-01'),
          createdByStaff: f.staffId,
          ...interaction,
        },
        select: { id: true },
      }),
    );
    return { id, requestId };
  };
  const beantwortet = { status: 'RESPONDED', response: '4', respondedAt: FRUEHER };
  const sichten = (id: string, revoke = false) => {
    const daten = new FormData();
    daten.set('id', id);
    if (revoke) daten.set('revoke', '1');
    return reviewInteractionAction(daten);
  };
  const anforderung = (id: string) =>
    f.owner.request.findUniqueOrThrow({
      where: { id },
      select: { status: true, closedAt: true, closedByStaff: true },
    });
  const rueckmeldung = (id: string) =>
    f.owner.clientInteraction.findUniqueOrThrow({ where: { id } });
  const protokoll = async (resourceId: string) =>
    (
      await f.owner.auditLog.findMany({
        where: { tenantId: f.tenantId, resourceId },
        select: { action: true },
      })
    ).map((entry) => entry.action);

  /** Startet `aufruf` erst nach `sperre` und gibt den Commit frei, sobald er darauf wartet. */
  const danach = async <T>(
    sperre: (tx: TxClient) => Promise<unknown>,
    aufruf: () => Promise<T>,
  ): Promise<T> => {
    let wartend!: Promise<T>;
    await f.owner.$transaction(async (tx) => {
      const [eigene] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await sperre(tx);
      wartend = aufruf();
      await vi.waitFor(
        async () => {
          const [blockiert] = await f.owner.$queryRaw<Array<{ count: number }>>`
            SELECT count(*)::int AS count FROM pg_stat_activity
             WHERE ${eigene!.pid}::int = ANY (pg_blocking_pids(pid))`;
          expect(blockiert?.count).toBeGreaterThan(0);
        },
        { timeout: 4_000, interval: 25 },
      );
    });
    return wartend;
  };

  beforeAll(async () => {
    f = await workflowDbFixture();
    m.session = f.session;
    await f.owner.tenantSetting.updateMany({
      where: { tenantId: f.tenantId, key: 'modules' },
      data: { value: { workflows: true, noticeDecisions: true, feedbackSurveys: true } },
    });
    contactId = (await f.owner.clientContact.findFirstOrThrow({ where: { clientId: f.clientId } }))
      .id;
    kollegin = (
      await f.owner.staffUser.create({
        data: {
          tenantId: f.tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
        },
      })
    ).id;
  });
  afterAll(async () => f?.close());

  it('schließt mit der Sichtung die Anforderung, protokolliert es und erledigt den Hinweis', async () => {
    const { id, requestId } = await anlegen({ status: 'RESPONDED' }, beantwortet);
    const { id: hinweis } = await f.owner.notification.create({
      data: {
        tenantId: f.tenantId,
        kind: 'REQUEST_RESPONDED',
        title: 'Rückmeldung eingegangen',
        href: '/staff/interactions',
        resourceType: 'request',
        resourceId: requestId,
      },
    });

    expect(await sichten(id)).toMatchObject({ ok: true });
    expect(await rueckmeldung(id)).toMatchObject({
      reviewedAt: expect.any(Date),
      reviewedByStaff: f.staffId,
    });
    expect(await anforderung(requestId)).toEqual({
      status: 'CLOSED',
      closedAt: expect.any(Date),
      closedByStaff: f.staffId,
    });
    expect(await protokoll(requestId)).toEqual(['request.close']);
    expect(
      (await f.owner.notification.findUniqueOrThrow({ where: { id: hinweis } })).readAt,
    ).not.toBeNull();
  });

  it.each([
    ['geschlossenen', { status: 'CLOSED', closedAt: FRUEHER }],
    ['abgebrochenen', { status: 'CANCELLED' }],
  ])('lässt den Stand einer früher %s Anforderung stehen', async (_fall, stand) => {
    const frueher = stand.status === 'CLOSED' ? { ...stand, closedByStaff: kollegin } : stand;
    const offen = await anlegen(frueher);
    const geantwortet = await anlegen(frueher, beantwortet);
    const vorher = await anforderung(offen.requestId);

    expect(await sichten(offen.id, true)).toMatchObject({ ok: true });
    expect(await sichten(geantwortet.id)).toMatchObject({ ok: true });
    expect((await rueckmeldung(offen.id)).status).toBe('REVOKED');
    expect((await rueckmeldung(geantwortet.id)).reviewedByStaff).toBe(f.staffId);
    for (const { requestId } of [offen, geantwortet]) {
      expect(await anforderung(requestId)).toEqual(vorher);
      expect(await protokoll(requestId)).toEqual([]);
    }
  });

  it('behält Person und Zeitpunkt der ersten Sichtung', async () => {
    const erste = { reviewedAt: FRUEHER, reviewedByStaff: kollegin };
    const { id } = await anlegen({ status: 'CLOSED' }, { ...beantwortet, ...erste });
    expect(await sichten(id)).toMatchObject({
      ok: false,
      error: 'Die Prüfung dieser Antwort ist bereits dokumentiert.',
    });
    expect(await rueckmeldung(id)).toMatchObject(erste);
  });

  it('zieht eine Anfrage nicht zurück, die der Mandant zeitgleich beantwortet', async () => {
    const { id, requestId } = await anlegen();
    const ergebnis = await danach(
      async (tx) => {
        // Antworten schreibt die Datenbank nur im Kontext des Kontakts.
        await tx.$queryRaw`SELECT set_config('app.current_actor_type', 'CLIENT_CONTACT', true)`;
        await tx.clientInteraction.update({ where: { id }, data: beantwortet });
        await tx.request.update({ where: { id: requestId }, data: { status: 'RESPONDED' } });
      },
      () => sichten(id, true),
    );
    expect(ergebnis).toMatchObject({
      ok: false,
      error: 'Nur offene Anfragen können zurückgezogen werden.',
    });
    expect(await rueckmeldung(id)).toMatchObject({ status: 'RESPONDED', response: '4' });
    expect((await anforderung(requestId)).status).toBe('RESPONDED');
  });

  it('überschreibt beim Sammelabschluss keinen zeitgleichen Einzelabschluss', async () => {
    const { requestId } = await anlegen();
    const { requestId: offen } = await anlegen();
    const abschluss = { status: 'CLOSED', closedAt: FRUEHER, closedByStaff: kollegin } as const;
    const ergebnis = await danach(
      (tx) => tx.request.update({ where: { id: requestId }, data: abschluss }),
      () => bulkCloseRequestsAction({ ids: [requestId, offen] }),
    );
    expect(ergebnis).toEqual({ ok: true, affected: 1 });
    expect(await anforderung(requestId)).toEqual(abschluss);
    expect(await protokoll(requestId)).toEqual([]);
    expect(await protokoll(offen)).toEqual(['request.close']);
    expect(m.emit.mock.calls).toEqual([
      ['request.closed', { tenantId: f.tenantId, requestId: offen }, { tenantId: f.tenantId }],
    ]);
  });
});
