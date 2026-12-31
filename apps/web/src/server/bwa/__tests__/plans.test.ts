import { beforeEach, describe, expect, it, vi } from 'vitest';

const { record } = vi.hoisted(() => ({ record: vi.fn() }));
vi.mock('@/server/container', () => ({ evidenceService: { record } }));

import type { TxClient } from '@taxtronik/db';
import { formRevision } from '@/server/actions/form-revision';
import { bwaPlanState } from '@/server/actions/record-states';

import {
  assertBwaBasePeriodForClientTx,
  createBwaPlanTx,
  deleteBwaPlanTx,
  uniqueBwaPlanLines,
  updateBwaPlanTx,
} from '../plans';

function mockTx() {
  const tx = {
    $queryRaw: vi.fn(async () => [{ gefunden: true }]),
    bwaPeriod: { findFirst: vi.fn() },
    bwaPlan: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    bwaPlanLine: { deleteMany: vi.fn(), createMany: vi.fn() },
  };
  return tx as unknown as TxClient & typeof tx;
}

describe('BWA plan domain service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps only the first line for each axis', () => {
    expect(
      uniqueBwaPlanLines([
        { axis: 'REVENUE', amount: 10 },
        { axis: 'REVENUE', amount: 20 },
        { axis: 'TAXES', amount: 5 },
      ]),
    ).toEqual([
      { axis: 'REVENUE', amount: 10 },
      { axis: 'TAXES', amount: 5 },
    ]);
  });

  it('rejects a base period that does not belong to the selected client', async () => {
    const tx = mockTx();
    tx.bwaPeriod.findFirst.mockResolvedValue(null);

    await expect(assertBwaBasePeriodForClientTx(tx, 'client-a', 'period-b')).rejects.toThrow(
      'BWA-Periode nicht gefunden.',
    );
    expect(tx.bwaPeriod.findFirst).toHaveBeenCalledWith({
      where: { id: 'period-b', clientId: 'client-a' },
      select: { periodKey: true, fromDate: true, toDate: true },
    });
  });

  // Fachkatalog: BWA-PROJECTION-001
  it.each([
    ['2026-Q3', '2026-07-01', '2026-09-30', false],
    ['2026-09', '2026-09-01', '2026-09-30', false],
    ['2026-01-2026-09', '2026-01-01', '2026-09-30', false],
    ['2025', '2025-01-01', '2025-12-31', true],
    ['2024-07-2025-06', '2024-07-01', '2025-06-30', true],
  ])('nimmt %s nur als volles Jahr zur Planbasis', async (periodKey, from, to, erlaubt) => {
    const tx = mockTx();
    tx.bwaPeriod.findFirst.mockResolvedValue({
      periodKey,
      fromDate: new Date(from),
      toDate: new Date(to),
    });
    const pruefung = assertBwaBasePeriodForClientTx(tx, 'client-a', 'periode');
    if (erlaubt) await expect(pruefung).resolves.toBeUndefined();
    else {
      await expect(pruefung).rejects.toThrow(
        `Als Planbasis dienen nur volle Jahre; ${periodKey} ist kein volles Jahr.`,
      );
    }
  });

  it('applies the same base-period guard before a staff or portal create', async () => {
    const tx = mockTx();
    tx.bwaPeriod.findFirst.mockResolvedValue(null);

    await expect(
      createBwaPlanTx(tx, {
        tenantId: 'tenant',
        clientId: 'client-a',
        actor: { id: 'actor', type: 'STAFF' },
        data: {
          name: 'Plan',
          year: 2026,
          basePeriodId: 'period-b',
          status: 'FINAL',
          lines: [],
        },
      }),
    ).rejects.toThrow('BWA-Periode nicht gefunden.');
    expect(tx.bwaPlan.create).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  // Fachkatalog: BWA-PROJECTION-001
  describe.each([
    ['CLIENT_CONTACT', 'STAFF', false],
    ['CLIENT_CONTACT', 'CLIENT_CONTACT', true],
    ['STAFF', 'STAFF', true],
    ['STAFF', 'CLIENT_CONTACT', true],
  ] as const)('Akteur %s, Planung von %s', (type, createdByType, erlaubt) => {
    const basis = {
      tenantId: 'tenant',
      clientId: 'client-a',
      actor: { id: 'actor', type },
    };
    const gespeichert = { name: 'Plan', notes: null, status: 'DRAFT' as const, lines: [] };

    it.each([
      [
        'ändern',
        (tx: TxClient) =>
          updateBwaPlanTx(tx, {
            ...basis,
            data: {
              planId: 'plan',
              expectedRevision: formRevision(bwaPlanState(gespeichert)),
              name: 'Plan',
              status: 'FINAL',
              lines: [],
            },
          }),
      ],
      ['löschen', (tx: TxClient) => deleteBwaPlanTx(tx, { ...basis, planId: 'plan' })],
    ] as const)('%s', async (_name, lauf) => {
      const tx = mockTx();
      const plan = {
        ...gespeichert,
        id: 'plan',
        clientId: 'client-a',
        createdByType,
        year: 2026,
      };
      tx.bwaPlan.findUnique.mockResolvedValue(plan);
      tx.bwaPlan.findUniqueOrThrow.mockResolvedValue({ ...plan, status: 'FINAL' });

      const amTabelle = [tx.bwaPlan.delete, tx.bwaPlanLine.deleteMany];
      if (erlaubt) {
        await lauf(tx);
        expect(record).toHaveBeenCalledOnce();
        // Das Portal löscht über die Datenbankfunktion, die Kanzlei an der Tabelle.
        const ueberFunktion = tx.$queryRaw.mock.calls
          .flat()
          .join()
          .includes('portal_bwa_plan_delete');
        expect(ueberFunktion).toBe(type === 'CLIENT_CONTACT');
        expect(amTabelle.flatMap((f) => f.mock.calls)).toHaveLength(type === 'STAFF' ? 1 : 0);
        return;
      }
      await expect(lauf(tx)).rejects.toThrow('Diese Planung können Sie nur ansehen.');
      expect(tx.bwaPlan.update).not.toHaveBeenCalled();
      expect(tx.bwaPlan.delete).not.toHaveBeenCalled();
      expect(record).not.toHaveBeenCalled();
    });
  });
});
