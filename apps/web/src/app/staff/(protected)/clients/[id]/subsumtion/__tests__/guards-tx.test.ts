// Fachkatalog: RISK-ARCHIVE-SNAPSHOT-001
import { beforeEach, describe, expect, it, vi } from 'vitest';

// =============================================================================
// Guard-Konsolidierung: EIN withTenantContext pro Guard.
//
// Vorher oeffnete jeder Guard-Schritt (Ressource laden, Zugriff, Rechtestufe,
// Ziel-Check) seine eigene Tenant-Transaktion — eine Write-Action kam auf
// drei bis vier, die Ergebnis-Pruefung auf fuenf. Diese Tests zaehlen die
// Transaktionen und pruefen, dass die Entscheidungen dabei identisch blieben.
// =============================================================================

const m = vi.hoisted(() => {
  class ForbiddenError extends Error {}
  return {
    withTenantContext: vi.fn(),
    canAccessClientTx: vi.fn(),
    loadSubsumtionRights: vi.fn(),
    lockRiskAnalysisTx: vi.fn(),
    requireStaffSession: vi.fn(),
    ForbiddenError,
  };
});

vi.mock('@/server/auth/staff-gate', () => ({ requireStaffSession: m.requireStaffSession }));
vi.mock('@/server/auth/rbac', () => ({
  ForbiddenError: m.ForbiddenError,
  assertClientAccessTx: async (...args: unknown[]) => {
    if (!(await m.canAccessClientTx(...args)))
      throw new m.ForbiddenError('Kein Zugriff auf diesen Mandanten.');
  },
}));
vi.mock('@taxtronik/db', () => ({ withTenantContext: m.withTenantContext }));
vi.mock('@taxtronik/db/risk-analysis', () => ({ lockRiskAnalysisTx: m.lockRiskAnalysisTx }));
vi.mock('@/server/settings/modules', () => ({
  readModules: vi.fn().mockResolvedValue({ risk: true }),
}));
vi.mock('@taxtronik/risk-layer', () => ({ isRiskLayerConfigured: () => true }));
vi.mock('@/server/risk/rights', async () => {
  // Entscheidungsregeln ECHT (reines lib-Modul), nur der DB-Loader gemockt —
  // der Test soll die Regel-Auswertung mitpruefen, nicht ersetzen.
  const pure =
    await vi.importActual<typeof import('@/lib/subsumtion-rights')>('@/lib/subsumtion-rights');
  return { ...pure, loadSubsumtionRights: m.loadSubsumtionRights };
});

import {
  guardWrite,
  guardMarkingWrite,
  guardResultWrite,
  guardResultReview,
  guardResearch,
  guardAnalysisVertraulich,
} from '../_guards';

const SESSION = {
  user: { tenantId: 't1', staffId: 's1', fullName: 'Test', email: 't@t' },
};

const ANALYSIS = { id: 'an1', clientId: 'c1', archivedAt: null };

function mockTx(over: Record<string, unknown> = {}) {
  return {
    riskAnalysis: {
      findUnique: vi.fn().mockResolvedValue({ clientId: 'c1', archivedAt: null, ...over }),
    },
    riskMarking: {
      findUnique: vi.fn().mockResolvedValue({ analysis: ANALYSIS, analysisId: 'an1' }),
    },
    riskResearchResult: {
      findUnique: vi.fn().mockResolvedValue({
        markingId: 'm1',
        request: null,
        marking: { analysisId: ANALYSIS.id, analysis: ANALYSIS },
      }),
    },
    ...over,
  };
}

let tx: ReturnType<typeof mockTx>;
const applyReview = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  tx = mockTx();
  m.lockRiskAnalysisTx.mockResolvedValue(ANALYSIS);
  m.requireStaffSession.mockResolvedValue(SESSION);
  m.canAccessClientTx.mockResolvedValue(true);
  m.loadSubsumtionRights.mockResolvedValue({ canWrite: true, assignedMarkingIds: [] });
  m.withTenantContext.mockImplementation((_ctx: unknown, cb: (t: unknown) => unknown) => cb(tx));
});

describe('Guards oeffnen genau EINE Tenant-Transaktion', () => {
  it('guardWrite: Zugriff + Schreibrecht in einer Tx', async () => {
    await guardWrite('c1');
    expect(m.withTenantContext).toHaveBeenCalledTimes(1);
    expect(m.canAccessClientTx).toHaveBeenCalledWith(tx, SESSION, 'c1');
    expect(m.loadSubsumtionRights).toHaveBeenCalledTimes(1);
  });

  it('guardMarkingWrite: Ressource + Zugriff + Recht in einer Tx', async () => {
    const r = await guardMarkingWrite('m1');
    expect(m.withTenantContext).toHaveBeenCalledTimes(1);
    expect(r.clientId).toBe('c1');
    expect(r.analysisId).toBe('an1');
  });

  it('guardResultReview: komplette Pruefkette in einer Tx', async () => {
    const r = await guardResultReview('r1', 'm1', 'verwerfen', applyReview);
    expect(m.withTenantContext).toHaveBeenCalledTimes(1);
    expect(r.analysisId).toBe('an1');
    // Ziel-Check lief mit (Markierung derselben Analyse).
    expect(tx.riskMarking.findUnique).toHaveBeenCalled();
    expect(applyReview).toHaveBeenCalledWith(tx, r.ctx, 'r1', 'm1');
  });

  it('prüft die neue Ergebniszuordnung nach einer konkurrierenden Mitarbeiterentscheidung', async () => {
    m.loadSubsumtionRights.mockResolvedValue({ canWrite: false, assignedMarkingIds: ['m1'] });
    m.lockRiskAnalysisTx.mockImplementationOnce(async () => {
      tx.riskResearchResult.findUnique.mockResolvedValue({
        markingId: 'm2',
        request: null,
        marking: { analysisId: 'an1', analysis: ANALYSIS },
      });
      return ANALYSIS;
    });
    await expect(guardResultReview('r1', 'm1', 'verwerfen', applyReview)).rejects.toThrow(
      /gehört nicht zu deiner Markierung/,
    );
    expect(applyReview).not.toHaveBeenCalled();
  });

  it('guardAnalysisVertraulich: laesst archivierte Analysen zu (eigene Regel)', async () => {
    tx.riskAnalysis.findUnique.mockResolvedValue({
      clientId: 'c1',
      vertraulich: true,
      archivedAt: new Date(),
    });
    const r = await guardAnalysisVertraulich('an1');
    expect(r.vertraulich).toBe(true);
    expect(m.withTenantContext).toHaveBeenCalledTimes(1);
  });
});

describe('Entscheidungen unveraendert', () => {
  it.each(['request', 'marking'] as const)(
    'RISK-ARCHIVE-SNAPSHOT-001: Ergebnisse einer archivierten Analyse über %s bleiben unverändert',
    async (relation) => {
      tx.riskResearchResult.findUnique.mockResolvedValue({
        markingId: 'm1',
        [relation]: { analysisId: ANALYSIS.id, analysis: { ...ANALYSIS, archivedAt: new Date() } },
      });
      await expect(guardResultWrite('r1')).rejects.toThrow(/archiviert/);
      await expect(guardResultReview('r1', 'm1', 'uebernehmen', applyReview)).rejects.toThrow(
        /archiviert/,
      );
      await expect(guardResultReview('r1', 'm1', 'verwerfen', applyReview)).rejects.toThrow(
        /archiviert/,
      );
    },
  );

  it('ohne Schreibrecht: guardMarkingWrite lehnt auch die zugewiesene Markierung ab', async () => {
    m.loadSubsumtionRights.mockResolvedValue({ canWrite: false, assignedMarkingIds: ['m1'] });
    await expect(guardMarkingWrite('m1')).rejects.toThrow(/Berufsträger/);
  });

  it('guardResultReview bindet ans Ergebnis: fremdes Ergebnis wird abgelehnt', async () => {
    m.loadSubsumtionRights.mockResolvedValue({ canWrite: false, assignedMarkingIds: ['m1'] });
    // Ergebnis haengt an FREMDER Markierung — eigene markingId als Feigenblatt.
    tx.riskResearchResult.findUnique.mockResolvedValue({
      markingId: 'fremd',
      request: null,
      marking: { analysisId: ANALYSIS.id, analysis: ANALYSIS },
    });
    await expect(guardResultReview('r1', 'm1', 'verwerfen', applyReview)).rejects.toThrow(
      /gehört nicht zu deiner Markierung/,
    );
  });

  it('guardResultReview: Ziel-Markierung fremder Analyse wird abgelehnt', async () => {
    tx.riskMarking.findUnique.mockResolvedValue({ analysisId: 'andere-analyse' });
    await expect(guardResultReview('r1', 'm1', 'uebernehmen', applyReview)).rejects.toThrow(
      /gehört nicht zu dieser Analyse/,
    );
  });

  it('guardResearch: full-Sachverhalt bleibt der vollen Stufe vorbehalten', async () => {
    m.loadSubsumtionRights.mockResolvedValue({ canWrite: false, assignedMarkingIds: ['m1'] });
    await expect(
      guardResearch({ analysisId: 'an1', markingId: 'm1', sachverhalt: 'full' }),
    ).rejects.toThrow(/gesamte Sachverhalt/);
    await expect(
      guardResearch({ analysisId: 'an1', markingId: 'm1', sachverhalt: 'excerpt' }),
    ).resolves.toMatchObject({ scope: { volleAkteneinsicht: false } });
    expect(m.withTenantContext).toHaveBeenCalledTimes(2); // je Aufruf eine
  });

  it('kein Mandantenzugriff → Ablehnung vor jeder Rechte-Query', async () => {
    m.canAccessClientTx.mockResolvedValue(false);
    await expect(guardMarkingWrite('m1')).rejects.toThrow(/Kein Zugriff/);
    expect(m.loadSubsumtionRights).not.toHaveBeenCalled();
  });
});
