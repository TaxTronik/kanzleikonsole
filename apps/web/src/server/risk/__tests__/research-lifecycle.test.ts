// Fachkatalog: RISK-ARCHIVE-SNAPSHOT-001
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  withTenantContext: vi.fn(),
  evidenceRecord: vi.fn(),
  requireWritableRiskAnalysisTx: vi.fn(),
}));

vi.mock('@taxtronik/db', () => ({ withTenantContext: mocks.withTenantContext }));
vi.mock('@taxtronik/db/risk-analysis', () => ({
  requireWritableRiskAnalysisTx: mocks.requireWritableRiskAnalysisTx,
}));
vi.mock('@/server/container', () => ({
  evidenceService: { record: mocks.evidenceRecord },
}));

import type { TenantContext, TxClient } from '@taxtronik/db';
import { deleteResearchResult, setResearchResultArchived } from '../research-lifecycle';

const ctx: TenantContext = {
  tenantId: '9b0ae933-a240-495d-8957-4ec48e5373f9',
  actorId: '0df6b74a-7b3d-48f0-8240-3f82e795195a',
  actorType: 'STAFF',
};
const resultId = '86db52b7-84e4-4169-a127-40872a0a35d5';
const target = { resultId, analysisId: 'analysis-1' };

function mockTx() {
  const tx = {
    riskResearchResult: {
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    // ACCESS-NOTIFICATION-RECIPIENT-001: Akteur abfragen, dann die Hinweise aller
    // Beteiligten über die DB-Funktion schließen.
    $queryRaw: vi.fn().mockResolvedValue([{ actorType: 'STAFF', resolvedCount: 1 }]),
  };
  mocks.withTenantContext.mockImplementation(
    (_context: TenantContext, callback: (transaction: TxClient) => Promise<unknown>) =>
      callback(tx as unknown as TxClient),
  );
  return tx;
}

describe('Rechercheergebnis-Lebenszyklus', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['archivieren', () => setResearchResultArchived(ctx, target, true)],
    ['reaktivieren', () => setResearchResultArchived(ctx, target, false)],
    ['löschen', () => deleteResearchResult(ctx, target)],
  ] as const)(
    'prüft vor der Aktion „%s“ den Archivstand in der Schreibtransaktion',
    async (_name, run) => {
      const tx = mockTx();
      mocks.requireWritableRiskAnalysisTx.mockRejectedValueOnce(new Error('Analyse archiviert.'));
      await expect(run()).rejects.toThrow(/archiviert/);
      expect(mocks.requireWritableRiskAnalysisTx).toHaveBeenCalledWith(
        tx,
        ctx.tenantId,
        target.analysisId,
      );
      expect(tx.riskResearchResult.update).not.toHaveBeenCalled();
      expect(tx.riskResearchResult.delete).not.toHaveBeenCalled();
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(mocks.evidenceRecord).not.toHaveBeenCalled();
    },
  );

  it('archiviert ein Ergebnis reversibel und protokolliert den Vorgang', async () => {
    const tx = mockTx();
    tx.riskResearchResult.findUnique.mockResolvedValue({
      id: resultId,
      title: 'Recherche',
      archivedAt: null,
      researchRequestId: 'request-1',
    });

    await setResearchResultArchived(ctx, target, true);

    expect(tx.riskResearchResult.update).toHaveBeenCalledWith({
      where: { id: resultId },
      data: { archivedAt: expect.any(Date) },
    });
    expect(tx.$queryRaw).toHaveBeenLastCalledWith(
      expect.arrayContaining([expect.stringContaining('app.resolve_staff_notifications(')]),
      ctx.tenantId,
      ['risk_research_result'],
      [resultId],
      [],
      [],
      [],
      expect.any(Date),
    );
    expect(mocks.evidenceRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'risk.research.archived', resourceId: resultId }),
    );
  });

  it('holt ein archiviertes Ergebnis zurück, ohne seine Zuordnung zu verändern', async () => {
    const tx = mockTx();
    tx.riskResearchResult.findUnique.mockResolvedValue({
      id: resultId,
      title: 'Recherche',
      archivedAt: new Date('2026-07-17T10:00:00.000Z'),
      researchRequestId: 'request-1',
    });

    await setResearchResultArchived(ctx, target, false);

    expect(tx.riskResearchResult.update).toHaveBeenCalledWith({
      where: { id: resultId },
      data: { archivedAt: null },
    });
    expect(mocks.evidenceRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'risk.research.restored' }),
    );
  });

  it('löscht nur das Rechercheergebnis und lässt das Aktenregal-Dokument unberührt', async () => {
    const tx = mockTx();
    tx.riskResearchResult.findUnique.mockResolvedValue({
      id: resultId,
      title: 'Recherche',
      status: 'NEU',
      archivedAt: null,
      researchRequestId: 'request-1',
      markingId: null,
      shelfDocumentId: 'document-1',
    });

    await deleteResearchResult(ctx, target);

    expect(tx.riskResearchResult.delete).toHaveBeenCalledWith({ where: { id: resultId } });
    expect(mocks.evidenceRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'risk.research.deleted',
        before: expect.objectContaining({ shelfDocumentId: 'document-1' }),
      }),
    );
  });
});
