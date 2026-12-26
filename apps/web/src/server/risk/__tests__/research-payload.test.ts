import { beforeEach, describe, expect, it, vi } from 'vitest';

// =============================================================================
// Payload-Vertrag von sendResearchToN8n: n8n-Workflows bauen auf diese Felder.
// Insbesondere `auftrag` muss die Recherche-Frage SEPARAT (und anonymisiert)
// tragen — vorher steckte sie nur als "Auftrag: …"-Suffix im kombinierten
// anonymizedText und musste in n8n per String-Parsing extrahiert werden.
// =============================================================================

const m = vi.hoisted(() => ({
  withTenantContext: vi.fn(),
  enqueueN8nEvent: vi.fn(),
  evidenceRecord: vi.fn(),
  requireWritableRiskAnalysisTx: vi.fn(),
}));

vi.mock('@taxtronik/db', () => ({
  withTenantContext: m.withTenantContext,
  withSystemContext: vi.fn(),
}));
vi.mock('@/server/db/prisma-owner', () => ({ prismaOwner: {} }));
vi.mock('@taxtronik/db/risk-analysis', () => ({
  requireWritableRiskAnalysisTx: m.requireWritableRiskAnalysisTx,
}));
vi.mock('@/server/n8n/outbox', () => ({ enqueueN8nEvent: m.enqueueN8nEvent }));
vi.mock('@/server/n8n/callback-receipts', () => ({
  claimN8nCallbackReceipt: vi.fn(),
  setN8nCallbackReceiptResult: vi.fn(),
}));
vi.mock('@/server/container', () => ({ evidenceService: { record: m.evidenceRecord } }));
vi.mock('@/server/notifications/service', () => ({ notify: vi.fn() }));

import { previewResearch, sendResearchToN8n } from '../research';
import { deanonymize } from '../anonymize';

const TENANT = { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' as const };

/** Vorschaufelder eines Auftrags ohne Markierung. */
const OHNE_MARKIERUNG = {
  finalRechtsfrage: 'Allgemeine Recherchefrage',
  finalNormAnker: [],
  finalGovernanceTyp: null,
};

/** Unveränderte Übernahme der Vorschau, wie sie der Dialog sendet. */
const ausVorschau = (preview: Awaited<ReturnType<typeof previewResearch>>) => ({
  finalText: preview.anonymizedText,
  finalPrompt: preview.anonymizedPrompt,
  finalRechtsfrage: preview.rechtsfrage,
  finalNormAnker: preview.normAnker,
  finalGovernanceTyp: preview.governanceTyp,
});

function makeTx() {
  return {
    riskAnalysis: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'analysis-1',
        clientId: 'client-1',
        sourceText: 'Sachverhalt: Die Muster GmbH hat Einnahmen nicht erfasst.',
        katalogVersion: 'v1',
      }),
    },
    client: {
      findFirst: vi.fn().mockResolvedValue({
        name: 'Muster GmbH',
        datevNo: null,
        addisonNo: null,
        vatId: null,
        street: null,
        postalCode: null,
        city: null,
        contacts: [],
        taxRegistrations: [],
        gwgChecks: [],
        poas: [],
      }),
    },
    riskMarking: { findFirst: vi.fn() },
    riskResearchRequest: {
      create: vi.fn().mockResolvedValue({ id: 'req-1' }),
      update: vi.fn(),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.enqueueN8nEvent.mockResolvedValue({ status: 'PENDING' });
  m.withTenantContext.mockImplementation(
    async (_ctx: unknown, fn: (tx: ReturnType<typeof makeTx>) => unknown) => fn(makeTx()),
  );
});

describe('sendResearchToN8n — Payload-Vertrag', () => {
  it('RISK-ARCHIVE-SNAPSHOT-001: legt nach paralleler Archivierung keinen Auftrag an', async () => {
    const tx = makeTx();
    m.withTenantContext.mockImplementation(async (_ctx, fn) => fn(tx));
    m.requireWritableRiskAnalysisTx.mockRejectedValueOnce(new Error('Analyse archiviert.'));
    await expect(
      sendResearchToN8n(TENANT, {
        analysisId: 'analysis-1',
        markingId: null,
        sachverhalt: 'full',
        finalText: 'Recherche',
        finalPrompt: null,
        ...OHNE_MARKIERUNG,
      }),
    ).rejects.toThrow(/archiviert/);
    expect(m.requireWritableRiskAnalysisTx).toHaveBeenCalledWith(tx, TENANT.tenantId, 'analysis-1');
    expect(tx.riskResearchRequest.create).not.toHaveBeenCalled();
    expect(m.evidenceRecord).not.toHaveBeenCalled();
    expect(m.enqueueN8nEvent).not.toHaveBeenCalled();
  });

  it('RISK-EXTERNAL-ANONYMIZATION-001: schwärzt auch frei befüllte Norm- und Governance-Felder', async () => {
    const tx = makeTx();
    tx.riskMarking.findFirst.mockResolvedValue({
      id: 'marking-1',
      begriff: 'Frage zur Muster GmbH',
      normAnker: ['§ 8 KStG: Muster GmbH, norm@example.test'],
      governanceTyp: 'Muster GmbH intern',
      start: 0,
      end: 10,
    });
    m.withTenantContext.mockImplementation(async (_ctx, fn) => fn(tx));
    const input = {
      analysisId: 'analysis-1',
      markingId: 'marking-1',
      sachverhalt: 'full' as const,
    };
    const preview = await previewResearch(TENANT, input);
    await sendResearchToN8n(TENANT, {
      ...input,
      ...ausVorschau(preview),
    });
    const payload = m.enqueueN8nEvent.mock.calls[0]![1];
    expect(JSON.stringify(payload)).not.toContain('Muster GmbH');
    expect(JSON.stringify(payload)).not.toContain('norm@example.test');
    expect(payload.normAnker[0]).toContain('§ 8 KStG');
    expect(payload).not.toHaveProperty('mapping');
    for (const field of [preview.rechtsfrage, ...preview.normAnker, preview.governanceTyp]) {
      expect(field).not.toContain('Muster GmbH');
      expect(field).not.toContain('norm@example.test');
    }
  });

  it('RISK-EXTERNAL-ANONYMIZATION-001: erhält verschiedene Originale über Vorschau, Felder und neue Bearbeitung hinweg', async () => {
    const tx = makeTx();
    tx.riskAnalysis.findFirst.mockResolvedValue({
      id: 'analysis-1',
      clientId: 'client-1',
      katalogVersion: 'v1',
      sourceText: 'Sachverhalt: alpha@example.test schuldet 1.000 €.',
    });
    tx.riskMarking.findFirst.mockResolvedValue({
      id: 'marking-1',
      begriff: 'Frage von frage@example.test',
      normAnker: ['§ 8 KStG: norm@example.test'],
      governanceTyp: 'Typ governance@example.test',
      start: 0,
      end: 10,
    });
    m.withTenantContext.mockImplementation(async (_ctx, fn) => fn(tx));
    const input = {
      analysisId: 'analysis-1',
      markingId: 'marking-1',
      sachverhalt: 'full' as const,
      prompt: 'Prüfe beta@example.test und 2.000 €.',
    };
    const preview = await previewResearch(TENANT, input);
    await sendResearchToN8n(TENANT, {
      ...input,
      ...ausVorschau(preview),
      finalText: preview.anonymizedText + ' Ergänzung gamma@example.test und 3.000 €.',
    });
    const payload = m.enqueueN8nEvent.mock.calls[0]![1];
    const mapping = tx.riskResearchRequest.create.mock.calls[0]![0].data.mapping;
    expect(deanonymize(payload.auftrag, mapping)).toBe(input.prompt);
    expect(deanonymize(payload.rechtsfrage, mapping)).toBe('Frage von frage@example.test');
    expect(deanonymize(payload.normAnker[0], mapping)).toBe('§ 8 KStG: norm@example.test');
    expect(deanonymize(payload.governanceTyp, mapping)).toBe('Typ governance@example.test');
    const restoredText = deanonymize(payload.anonymizedText, mapping);
    expect(restoredText).toContain('alpha@example.test schuldet 1.000 €');
    expect(restoredText).toContain('Ergänzung gamma@example.test und 3.000 €');
    for (const original of ['alpha@example.test', 'beta@example.test', 'gamma@example.test']) {
      expect(JSON.stringify(payload)).not.toContain(original);
    }
  });

  it('RISK-EXTERNAL-ANONYMIZATION-001: Schwärzungen der Vorschau gelten in allen gesendeten Feldern', async () => {
    const tx = makeTx();
    tx.riskMarking.findFirst.mockResolvedValue({
      id: 'marking-1',
      begriff: 'Nießbrauch zugunsten Huberta Seltsam',
      normAnker: ['§ 14 BewG (Fall Huberta Seltsam)', '§ 7 ErbStG'],
      governanceTyp: 'Fall Huberta Seltsam',
      start: 0,
      end: 10,
    });
    m.withTenantContext.mockImplementation(async (_ctx, fn) => fn(tx));
    const input = {
      analysisId: 'analysis-1',
      markingId: 'marking-1',
      sachverhalt: 'full' as const,
      prompt: 'Was gilt für Huberta Seltsam?',
    };
    const preview = await previewResearch(TENANT, input);
    // Nicht erfasste Namen erkennt die Automatik nicht; der Berater schwärzt sie.
    expect(preview.rechtsfrage).toContain('Huberta Seltsam');
    const geschwaerzt = JSON.parse(
      JSON.stringify(ausVorschau(preview)).replaceAll('Huberta Seltsam', '[SCHWARZ]'),
    ) as ReturnType<typeof ausVorschau>;
    await sendResearchToN8n(TENANT, {
      ...input,
      ...geschwaerzt,
      // Wieder eingefügter Klartext wird auch in den Zusatzfeldern ersetzt.
      finalNormAnker: [...geschwaerzt.finalNormAnker, '  ', 'neu@example.test'],
      finalGovernanceTyp: `${geschwaerzt.finalGovernanceTyp}, Muster GmbH`,
    });

    const payload = m.enqueueN8nEvent.mock.calls[0]![1];
    expect(payload).toMatchObject({
      rechtsfrage: 'Nießbrauch zugunsten [SCHWARZ]',
      normAnker: ['§ 14 BewG (Fall [SCHWARZ])', '§ 7 ErbStG', '[EMAIL_1]'],
      governanceTyp: 'Fall [SCHWARZ], [MANDANT]',
      auftrag: 'Was gilt für [SCHWARZ]?',
    });
    const { anonymizedPayload, mapping } = tx.riskResearchRequest.create.mock.calls[0]![0].data;
    for (const gesendet of [payload, anonymizedPayload, m.evidenceRecord.mock.calls[0]![1].after]) {
      expect(JSON.stringify(gesendet)).not.toMatch(/Huberta|Seltsam|Muster GmbH|neu@example/);
    }
    expect(mapping).toMatchObject({
      '[EMAIL_1]': 'neu@example.test',
      '[MANDANT]': 'Muster GmbH',
    });
  });

  it('sendet den Auftrag als eigenes, anonymisiertes Feld', async () => {
    await sendResearchToN8n(TENANT, {
      analysisId: 'analysis-1',
      markingId: null,
      sachverhalt: 'full',
      prompt: 'Recherchiere die Schätzungsbefugnis bei der Muster GmbH.',
      finalText: 'Sachverhalt: [MANDANT_1] hat Einnahmen nicht erfasst.',
      finalPrompt: 'Recherchiere die Schätzungsbefugnis bei [MANDANT_1].',
      ...OHNE_MARKIERUNG,
    });

    expect(m.enqueueN8nEvent).toHaveBeenCalledWith(
      'risk.research_requested',
      expect.objectContaining({
        researchRequestId: 'req-1',
        anonymizedText: expect.any(String),
        auftrag: expect.stringContaining('Schätzungsbefugnis'),
      }),
      { tenantId: TENANT.tenantId },
    );
    // Anonymisierung des Auftrags: der Mandantenname darf nicht im Klartext raus.
    const payload = m.enqueueN8nEvent.mock.calls[0]?.[1] as { auftrag: string } | undefined;
    expect(payload?.auftrag).not.toContain('Muster GmbH');
  });

  it('sendet auftrag=null, wenn keine Recherche-Frage erfasst wurde', async () => {
    await sendResearchToN8n(TENANT, {
      analysisId: 'analysis-1',
      markingId: null,
      sachverhalt: 'full',
      prompt: '  ',
      finalText: 'Sachverhalt: [MANDANT_1].',
      finalPrompt: null,
      ...OHNE_MARKIERUNG,
    });

    expect(m.enqueueN8nEvent).toHaveBeenCalledWith(
      'risk.research_requested',
      expect.objectContaining({ auftrag: null }),
      { tenantId: TENANT.tenantId },
    );
  });

  it('verdoppelt das Sachverhalt-Label nicht, wenn der Quelltext bereits damit beginnt', async () => {
    const preview = await import('../research').then((mod) =>
      mod.previewResearch(TENANT, {
        analysisId: 'analysis-1',
        markingId: null,
        sachverhalt: 'full',
        prompt: null,
      }),
    );
    expect(preview.anonymizedText).not.toMatch(/Sachverhalt:\s*\n?\s*Sachverhalt:/);
  });

  it('ersetzt den Hauptsachverhalt durch den eigenen Recherche-Sachverhalt', async () => {
    const preview = await import('../research').then((mod) =>
      mod.previewResearch(TENANT, {
        analysisId: 'analysis-1',
        markingId: null,
        sachverhalt: 'custom',
        snippets: ['Nur die Zahlung vom 15. Mai ist zu beurteilen.'],
        prompt: 'Prüfe die Festsetzungsfrist.',
      }),
    );

    expect(preview.anonymizedText).toContain('Sachverhalt für diese Recherche:');
    expect(preview.anonymizedText).toContain('Nur die Zahlung vom 15. Mai');
    expect(preview.anonymizedText).not.toContain('Einnahmen nicht erfasst');
    expect(preview.anonymizedText).not.toContain('Festsetzungsfrist');
    expect(preview.anonymizedPrompt).toBe('Prüfe die Festsetzungsfrist.');
  });
});
