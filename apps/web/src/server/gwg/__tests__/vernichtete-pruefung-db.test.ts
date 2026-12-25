// Fachkatalog: GWG-RETENTION-DESTRUCTION-001
// Fachkatalog: GWG-REVERIFICATION-VALIDITY-001
// Fachkatalog: GWG-SELF-ONBOARDING-001
// Eine vernichtete Prüfung behält ihren Status, auch DRAFT und IN_REVIEW, und ist in der
// Datenbank unveränderlich. Jeder Weg zu einer neuen Prüfung muss an ihr vorbeikommen;
// früher scheiterte er am Schutztrigger, und der Mandant kam nie wieder zu einer Prüfung.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { StaffSession } from '@/server/auth/staff';

const audit = vi.hoisted(() => ({ record: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/container', () => ({ evidenceService: { record: audit.record } }));

import {
  prisma,
  prismaOwner as owner,
  withTenantContext,
  type TenantContext,
  type TxClient,
} from '@taxtronik/db';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { toActionError } from '@/server/actions/to-action-error';
import { startManualGwgCaptureTx } from '@/server/gwg-onboarding/manual-capture';
import { saveRiskAnswersTx, startGwgCheckCycleTx } from '../check-cycle';
import { rejectCheckTx, submitCheckForReviewTx, verifyCheckTx } from '../check-decisions';
import { requireGwgReverificationTx, startFreshGwgReviewTx } from '../reverification';
import { gwgRiskRevision } from '../revisions';
import { DEFAULT_FACTORS } from '../risk-score';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const enabled = process.env.GWG_DESTROYED_CHECK_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'GWG_DESTROYED_CHECK_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}
if (enabled) {
  for (const name of ['DATABASE_URL', 'DATABASE_APP_URL']) {
    const { hostname } = new URL(process.env[name] ?? '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
      throw new Error(`GWG_DESTROYED_CHECK_DB_TEST verlangt eine lokale Adresse in ${name}.`);
    }
  }
}

const OLD = new Date('2010-03-01T12:00:00.000Z');

(enabled ? describe : describe.skip)('GWG-RETENTION-DESTRUCTION-001: vernichtete Prüfung', () => {
  let tenantId = '';
  let staffId = '';
  let session: StaffSession;
  const actor = () => ({ tenantId, staffId, session });
  const ctx = (): TenantContext => ({ tenantId, actorId: staffId, actorType: 'STAFF' });
  const inTx = <T>(run: (tx: TxClient) => Promise<T>) => withTenantContext(ctx(), run);

  beforeAll(async () => {
    const suffix = randomUUID().slice(0, 8);
    tenantId = (
      await owner.tenant.create({ data: { slug: `gwg-vernichtet-${suffix}`, name: 'Testkanzlei' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `gwg-vernichtet-${suffix}@example.com`,
          fullName: 'Max Mustermann',
          passwordHash: 'x',
          active: true,
          isProfessional: true,
          roles: { create: { role: 'PARTNER' } },
        },
      })
    ).id;
    session = { user: { tenantId, staffId, roles: ['PARTNER'] } } as unknown as StaffSession;
  });

  afterAll(async () => {
    if (tenantId) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([tenantId]);
    }
    await prisma.$disconnect();
    await owner.$disconnect();
  });

  /** Nie zustande gekommenes Mandat, dessen fällige Prüfung über die Vernichtungsfunktion lief. */
  async function vernichtet(status: 'DRAFT' | 'IN_REVIEW' | 'VERIFIED') {
    const { id: clientId } = await owner.client.create({
      data: {
        tenantId,
        kind: 'NATPERS',
        name: 'Anna Muster',
        createdAt: OLD,
        responsibilities: { create: { tenantId, staffId, role: 'BERUFSTRAEGER' } },
      },
      select: { id: true },
    });
    const { id: checkId } = await owner.gwgCheck.create({
      data: {
        tenantId,
        clientId,
        status: status === 'VERIFIED' ? 'DRAFT' : status,
        createdAt: OLD,
        updatedAt: OLD,
      },
      select: { id: true },
    });
    if (status === 'VERIFIED') {
      // Altbestand mit Freigabe; der tägliche Lauf hat den Ablauf nie nachgetragen.
      await ohneSchutztrigger(async (tx) => {
        await tx.gwgCheck.update({
          where: { id: checkId },
          data: { status, verifiedAt: OLD, verifiedBy: staffId, validUntil: OLD, updatedAt: OLD },
        });
        await tx.client.update({ where: { id: clientId }, data: { mandateEndedAt: OLD } });
      });
    }
    await inTx((tx) => tx.$queryRaw`SELECT app.destroy_gwg_check(${checkId}::uuid)::text`);
    const zeile = await owner.gwgCheck.findUniqueOrThrow({ where: { id: checkId } });
    expect(zeile).toMatchObject({ status, destroyedAt: expect.any(Date) });
    return { clientId, checkId, zeile };
  }

  type Ziel = { clientId: string; checkId: string };
  type Vorgang = (tx: TxClient, ziel: Ziel) => Promise<unknown>;

  const WEGE: Record<string, Vorgang> = {
    'Neue Prüfung': (tx, { clientId, checkId }) =>
      startGwgCheckCycleTx(
        tx,
        { clientId, expectedLatestCheckId: checkId, changeScope: 'ROUTINE' },
        actor(),
      ),
    'Selbst erfassen': (tx, { clientId }) =>
      startManualGwgCaptureTx(tx, { tenantId, clientId, staffId }),
    Stammdatenänderung: (tx, { clientId }) =>
      requireGwgReverificationTx(tx, { tenantId, clientId }),
    'Selbstauskunft des Mandanten': (tx, { clientId, checkId }) =>
      startFreshGwgReviewTx(tx, {
        tenantId,
        clientId,
        predecessorCheckId: checkId,
        changeScope: 'ROUTINE',
      }),
  };

  it.each(
    (['DRAFT', 'IN_REVIEW', 'VERIFIED'] as const).flatMap((status) =>
      Object.keys(WEGE).map((weg) => [status, weg] as const),
    ),
  )('%s: „%s“ beginnt eine neue Prüfung', async (status, weg) => {
    const alt = await vernichtet(status);

    await inTx((tx) => WEGE[weg]!(tx, alt));

    const pruefungen = await owner.gwgCheck.findMany({
      where: { clientId: alt.clientId },
      orderBy: { createdAt: 'asc' },
    });
    expect(pruefungen).toHaveLength(2);
    expect(pruefungen[0]).toEqual(alt.zeile);
    expect(pruefungen[1]).toMatchObject({
      status: 'DRAFT',
      destroyedAt: null,
      predecessorCheckId: alt.checkId,
    });
  });

  it('eine zweite Stammdatenänderung verwendet die neue Prüfung weiter', async () => {
    const alt = await vernichtet('IN_REVIEW');
    const erste = await inTx((tx) =>
      requireGwgReverificationTx(tx, { tenantId, clientId: alt.clientId }),
    );
    const zweite = await inTx((tx) =>
      requireGwgReverificationTx(tx, { tenantId, clientId: alt.clientId }),
    );
    expect(zweite.reviewCheckId).toBe(erste.reviewCheckId);
    expect(await owner.gwgCheck.count({ where: { clientId: alt.clientId } })).toBe(2);
  });

  it.each<[string, 'DRAFT' | 'IN_REVIEW', Vorgang]>([
    [
      'Risikobewertung',
      'DRAFT',
      (tx, ziel) =>
        saveRiskAnswersTx(
          tx,
          {
            ...ziel,
            answers: Object.fromEntries(
              DEFAULT_FACTORS.map((factor) => [factor.key, factor.options[0]!.value]),
            ),
            expectedRevision: gwgRiskRevision({
              riskAnswers: null,
              riskScore: null,
              riskLevel: null,
            }),
          },
          actor(),
        ),
    ],
    ['Übergabe', 'DRAFT', (tx, ziel) => submitCheckForReviewTx(tx, ziel, actor())],
    [
      'Freigabe',
      'IN_REVIEW',
      (tx, ziel) => verifyCheckTx(tx, { ...ziel, reviewSnapshotHash: '0'.repeat(64) }, actor()),
    ],
    [
      'Ablehnung',
      'IN_REVIEW',
      (tx, ziel) => rejectCheckTx(tx, { ...ziel, reason: 'Unterlagen fehlen' }, actor()),
    ],
  ])('%s: eine noch offene Seite lädt nach', async (_fall, status, vorgang) => {
    const { zeile, ...ziel } = await vernichtet(status);
    const ergebnis = await inTx((tx) =>
      vorgang(tx, { clientId: ziel.clientId, checkId: ziel.checkId }),
    ).then(
      () => null,
      (error: unknown) => toActionError(error),
    );
    expect(ergebnis).toMatchObject({ ok: false, errorCode: 'CONFLICT' });
    expect(ergebnis!.error).toContain('Diese Prüfaufzeichnung wurde vernichtet');
    expect(await owner.gwgCheck.findUniqueOrThrow({ where: { id: ziel.checkId } })).toEqual(zeile);
  });
});
