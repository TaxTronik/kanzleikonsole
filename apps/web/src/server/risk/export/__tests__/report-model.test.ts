import { beforeEach, describe, expect, it, vi } from 'vitest';

// =============================================================================
// Farben im Subsumtions-Export: Marker im Sachverhalt und Nummer in der Tabelle
// tragen dieselbe Farbe wie im Dokument (eigene Farbe, „streitig“ vorrangig).
// =============================================================================

const m = vi.hoisted(() => ({ findUnique: vi.fn() }));

vi.mock('@taxtronik/db', () => ({
  withTenantContext: (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({ riskAnalysis: { findUnique: m.findUnique } }),
}));

import { buildReportModel } from '../report-model';

const CTX = { tenantId: 't', actorId: 's', actorType: 'STAFF' as const };

function marking(id: string, start: number, end: number, extra: object) {
  return {
    id,
    start,
    end,
    matchedText: 'Beispiel',
    begriff: 'Begriff',
    herkunft: 'BERATER',
    engineStatus: null,
    streitig: false,
    normAnker: [],
    governanceTyp: null,
    schadensintensitaet: null,
    wahrscheinlichkeit: null,
    status: 'OFFEN',
    kontrolle: null,
    notiz: null,
    farbe: null,
    ...extra,
  };
}

beforeEach(() => vi.clearAllMocks());

describe('buildReportModel', () => {
  it('übernimmt die Farbe der Markierung in Text und Tabelle', async () => {
    m.findUnique.mockResolvedValue({
      title: 'Beispiel',
      sourceText: 'eins zwei drei vier',
      createdAt: new Date('2026-07-14T10:00:00Z'),
      textHash: 'hash',
      katalogVersion: 'v1',
      engineVersion: 'e1',
      llmEnrichedAt: null,
      client: { name: 'Max Beispiel GmbH' },
      markings: [
        marking('a', 0, 4, { farbe: '#a855f7' }),
        marking('b', 5, 9, {}),
        marking('c', 10, 14, { farbe: '#a855f7', streitig: true }),
        marking('d', 15, 19, { herkunft: 'TRIGGER', farbe: '#a855f7' }),
      ],
    });

    const model = await buildReportModel(CTX, 'analysis');

    const erwartet = ['#a855f7', '#14b8a6', '#ef4444', '#0ea5e9'];
    expect(model!.tokens.filter((t) => t.kind === 'marker').map((t) => t.color)).toEqual(erwartet);
    expect(model!.markings.map((x) => x.color)).toEqual(erwartet);
  });
});
