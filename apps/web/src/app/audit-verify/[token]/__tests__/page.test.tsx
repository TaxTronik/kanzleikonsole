// Fachkatalog: AUDIT-VERIFY-ALERT-001
//
// Öffentliche Prüfseite /audit-verify/[token]: Eine am Ende gekürzte Kette ist
// in sich schlüssig und besteht die Nachrechnung. Die Seite darf trotzdem nicht
// „intakt" melden, wenn die aktuelle Spitze hinter einer vom Worker-Prüflauf
// persistierten Spitze liegt oder das persistierte Ergebnis eine Abweichung
// meldet (Code-Sweep 2026-12-01).
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIT_RECOVERY_CHECKPOINT_SETTING_KEY,
  AUDIT_VERIFY_RESULT_SETTING_KEY,
  type PersistedRecoveryCheckpoint,
  type PersistedVerifyResult,
  type VerificationResult,
} from '@taxtronik/evidence';

const mocks = vi.hoisted(() => ({
  withSystemContext: vi.fn(),
  readSetting: vi.fn(),
  verifyChain: vi.fn(),
  tenantExists: vi.fn(),
  verifyAuditToken: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@taxtronik/db', () => ({ withSystemContext: mocks.withSystemContext }));
vi.mock('@taxtronik/db/tenant-context', () => ({ withSystemContext: mocks.withSystemContext }));
vi.mock('@taxtronik/db/instanz-name', () => ({
  leseInstanzNameTx: async () => 'Kanzlei Beispiel',
}));
vi.mock('@taxtronik/db/tenant-settings', () => ({ readTenantSettingValue: mocks.readSetting }));
vi.mock('@/server/audit-access/chain-service', () => ({ chainService: {} }));
// Die Prüfung in Abschnitten selbst prüft page-db.test.tsx gegen PostgreSQL.
vi.mock('@taxtronik/evidence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/evidence')>()),
  verifyChainStepwise: async function* () {
    yield { checked: 0, anchorsChecked: 0 };
    return await mocks.verifyChain();
  },
}));
vi.mock('@/server/audit-access/token', () => ({ verifyAuditToken: mocks.verifyAuditToken }));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => '203.0.113.7',
  checkIpOrGlobalLimit: async () => ({ ok: true }),
  checkRateLimit: async () => ({ ok: true }),
}));

import AuditVerifyPage from '../page';

const tenantId = '11111111-1111-4111-8111-111111111111';

/** Ergebnis der Nachrechnung für eine in sich schlüssige Kette bis `lastAuditId`. */
function chain(lastAuditId: bigint | null, lastAnchorId: bigint | null = null): VerificationResult {
  return {
    ok: true,
    checked: lastAuditId === null ? 0 : Number(lastAuditId),
    lastAuditId,
    sealsChecked: 0,
    sealBreaks: [],
    sealsTrustAnchored: 0,
    anchorsChecked: lastAnchorId === null ? 0 : Number(lastAnchorId),
    anchorBreaks: [],
    anchorsTrustAnchored: lastAnchorId === null ? 0 : Number(lastAnchorId),
    lastAnchorId,
    lastAnchoredAuditId: null,
    unanchoredEntries: 0,
    oldestUnanchoredAt: null,
    policyBreaks: [],
    tsaMode: 'rfc3161' as const,
  };
}

function persistedResult(overrides: Partial<PersistedVerifyResult> = {}): PersistedVerifyResult {
  return {
    checkedAt: '2026-11-30T03:00:00.000Z',
    ok: true,
    checked: 120,
    lastAuditId: '120',
    sealsChecked: 0,
    sealBreaks: 0,
    policyBreaks: [],
    firstBreak: null,
    error: null,
    recovered: false,
    lastAnchorId: null,
    ...overrides,
  };
}

const CHECKPOINT: PersistedRecoveryCheckpoint = {
  auditId: '90',
  createdAt: '2026-11-29T10:00:00.000Z',
  createdBy: 'staff-1',
  reason: null,
  firstBreak: { auditId: '50', occurredAt: '2026-11-01T00:00:00.000Z' },
  trustedPrevHash: 'aa',
  trustedThisHash: 'bb',
};

async function render(input: {
  current: ReturnType<typeof chain>;
  persisted?: PersistedVerifyResult | null;
  checkpoint?: PersistedRecoveryCheckpoint | null;
}): Promise<string> {
  mocks.verifyChain.mockResolvedValue(input.current);
  mocks.readSetting.mockImplementation(async (_tx: unknown, tenant: string, key: string) => {
    expect(tenant).toBe(tenantId);
    if (key === AUDIT_VERIFY_RESULT_SETTING_KEY) return input.persisted ?? undefined;
    if (key === AUDIT_RECOVERY_CHECKPOINT_SETTING_KEY) return input.checkpoint ?? undefined;
    return undefined;
  });
  return renderToStaticMarkup(await AuditVerifyPage({ params: Promise.resolve({ token: 't' }) }));
}

const INTACT = 'Manipulationsevidenz intakt';
const DEVIATION = 'Abweichung festgestellt';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyAuditToken.mockReturnValue({
    tenantId,
    expiresAt: new Date('2026-12-31T00:00:00Z'),
  });
  mocks.tenantExists.mockResolvedValue(1);
  mocks.withSystemContext.mockImplementation(
    async (tenant: string, work: (tx: unknown) => unknown) => {
      expect(tenant).toBe(tenantId);
      return work({ tenant: { count: mocks.tenantExists } });
    },
  );
});

describe('AUDIT-VERIFY-ALERT-001: öffentliche Prüfseite gleicht mit dem persistierten Prüfergebnis ab', () => {
  it('Kanzlei des Links gibt es nicht mehr → kein Prüflauf', async () => {
    mocks.tenantExists.mockResolvedValue(0);
    const html = await render({ current: chain(100n) });
    expect(html).toContain('Ausstellende Stelle nicht gefunden');
    expect(mocks.verifyChain).not.toHaveBeenCalled();
  });

  it('persistierte lastAuditId höher als die aktuelle Kette → keine Intakt-Meldung', async () => {
    const html = await render({
      current: chain(100n),
      persisted: persistedResult({ lastAuditId: '120' }),
    });
    expect(html).not.toContain(INTACT);
    expect(html).toContain(DEVIATION);
    expect(html).toContain('verkürzt (Audit-Kette)');
  });

  it('Kette leer, obwohl zuvor eine Spitze beobachtet wurde → keine Intakt-Meldung', async () => {
    const html = await render({ current: chain(null), persisted: persistedResult() });
    expect(html).not.toContain(INTACT);
    expect(html).toContain('verkürzt (Audit-Kette)');
  });

  it('persistierte lastAnchorId höher als die aktuelle Anchor-Kette → keine Intakt-Meldung', async () => {
    const html = await render({
      current: chain(130n, 4n),
      persisted: persistedResult({ lastAnchorId: '6' }),
    });
    expect(html).not.toContain(INTACT);
    expect(html).toContain('verkürzt (Anchor-Kette)');
  });

  it('weniger Tagesversiegelungen als im letzten Prüflauf → keine Intakt-Meldung', async () => {
    const persisted = persistedResult({ sealsChecked: 4 });
    const html = await render({ current: { ...chain(125n), sealsChecked: 3 }, persisted });
    expect(html).not.toContain(INTACT);
    expect(html).toContain(DEVIATION);
    expect(html).toContain('verkürzt (Tagesversiegelungen)');
    expect(await render({ current: { ...chain(125n), sealsChecked: 4 }, persisted })).toContain(
      INTACT,
    );
  });

  it('spät ausgestellte Zeitstempel sind ausgewiesen, ohne sie als Abweichung zu werten', async () => {
    const LABEL = 'Zeitstempel erst nach über 48 Stunden';
    const html = await render({
      current: {
        ...chain(125n, 7n),
        lateTimestamps: {
          count: 1234,
          largest: {
            occurredAt: new Date('2026-03-02T10:00:00Z'),
            genTime: new Date('2026-11-30T09:00:00Z'),
          },
        },
      },
      persisted: persistedResult(),
    });
    expect(html).toContain(INTACT);
    expect(html).toContain(LABEL);
    expect(html).toContain('1.234');
    expect(html).toMatch(/Eintrag vom 02\.03\.2026.*bestätigt am 30\.11\.2026/);
    expect(await render({ current: chain(125n, 7n), persisted: persistedResult() })).not.toContain(
      LABEL,
    );
  });

  it('persistiertes Ergebnis meldet eine Kürzung → keine Intakt-Meldung, auch wenn die Kette wieder länger ist', async () => {
    const html = await render({
      current: chain(125n),
      persisted: persistedResult({
        ok: false,
        policyBreaks: ['Höchste Audit-ID von 120 auf 100 gesunken (Tail-Truncation).'],
      }),
    });
    expect(html).not.toContain(INTACT);
    expect(html).toContain(DEVIATION);
    expect(html).toContain('meldet Abweichung');
  });

  it('fehlgeschlagener Prüflauf → weder intakt noch Abweichung', async () => {
    const html = await render({
      current: chain(125n),
      persisted: persistedResult({ ok: false, error: 'P2028 timeout' }),
    });
    expect(html).not.toContain(INTACT);
    expect(html).not.toContain(DEVIATION);
    expect(html).toContain('Prüfung nicht bestätigt');
    expect(html).not.toContain('P2028');
  });

  it('nicht lesbare persistierte Spitze → keine Intakt-Meldung', async () => {
    const html = await render({
      current: chain(125n),
      persisted: persistedResult({ lastAuditId: 'x' }),
    });
    expect(html).not.toContain(INTACT);
  });

  it('gleiche oder gewachsene Spitze und Prüflauf ohne Befund → intakt', async () => {
    for (const current of [chain(120n, 3n), chain(121n, 4n)]) {
      const html = await render({ current, persisted: persistedResult({ lastAnchorId: '3' }) });
      expect(html).toContain(INTACT);
      expect(html).toContain('nicht verkürzt');
      expect(html).toContain('ohne Befund');
    }
  });

  it('noch kein Prüfergebnis → Urteil allein aus der nachgerechneten Kette', async () => {
    const html = await render({ current: chain(10n), persisted: null });
    expect(html).toContain(INTACT);
    expect(html).toContain('kein Vergleichswert');
    expect(html).toContain('noch kein Ergebnis');
  });

  it('abgegrenzter historischer Befund (Recovery-Checkpoint) blockiert die Intakt-Meldung nicht', async () => {
    const html = await render({
      current: chain(130n),
      persisted: persistedResult({ ok: false, recovered: true, lastAuditId: '125' }),
      checkpoint: CHECKPOINT,
    });
    expect(html).toContain(INTACT);
    expect(html).toContain('historischer Befund abgegrenzt');
  });

  it('nachgerechnete Kette gebrochen → Abweichung (unverändert)', async () => {
    const html = await render({
      current: {
        ...chain(60n),
        ok: false,
        firstBreak: { auditId: 61n, occurredAt: new Date('2026-11-01T00:00:00Z') },
      } as ReturnType<typeof chain>,
      persisted: persistedResult(),
    });
    expect(html).toContain(DEVIATION);
    expect(html).toContain('gebrochen');
    // Wie im Worker: bei einem Bruch ist lastAuditId nur die letzte gute ID.
    expect(html).not.toContain('verkürzt (');
  });

  it('liest das persistierte Ergebnis vor dem Nachrechnen der Kette', async () => {
    await render({ current: chain(120n), persisted: persistedResult() });
    const lastRead = Math.max(...mocks.readSetting.mock.invocationCallOrder);
    expect(lastRead).toBeLessThan(mocks.verifyChain.mock.invocationCallOrder[0]!);
  });
});
