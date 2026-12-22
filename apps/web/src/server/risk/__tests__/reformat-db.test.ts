import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// =============================================================================
// Fachkatalog: RISK-AI-SUGGESTION-001
//
// Formatierung einer Subsumtion gegen PostgreSQL: JSONB ordnet Schlüssel um.
// Ein unverändertes Dokument darf trotzdem weder gespeichert noch protokolliert
// werden; eine echte Formatänderung erzeugt genau einen Eintrag. Haben zwei
// Personen dieselbe Subsumtion offen, setzt das automatische Speichern die
// Formatierung der anderen nicht zurück (Vollprüfung 2026-12-21, S2).
// =============================================================================

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 ist in der Datenbank-CI verpflichtend.');
}

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/settings/modules', async (original) => ({
  ...(await original<typeof import('@/server/settings/modules')>()),
  readModules: async () => ({ risk: true }),
}));

import { formRevision } from '@/server/actions/form-revision';
import { reformatAnalysisAction } from '@/app/staff/(protected)/clients/[id]/subsumtion/actions';
import { riskDbFixture, SACHVERHALT, type RiskDbFixture } from './risk-db-fixture';

const dokument = (marks?: Array<{ type: string }>) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      attrs: { textAlign: null },
      content: [{ type: 'text', ...(marks && { marks }), text: SACHVERHALT }],
    },
  ],
});

describe.skipIf(!enabled)('reformatSourceDoc', () => {
  let f: RiskDbFixture;
  beforeAll(async () => {
    f = await riskDbFixture();
    h.session = f.session;
  });
  afterAll(() => f?.close());

  const speichern = (analysisId: string, doc: unknown, geladen: unknown) =>
    reformatAnalysisAction({
      clientId: f.clientId,
      analysisId,
      doc,
      expectedRevision: formRevision({ doc: geladen }),
    });
  const gespeichert = async (id: string) =>
    (await f.owner.riskAnalysis.findUniqueOrThrow({ where: { id } })).sourceDoc;

  it('schreibt für ein unverändertes Dokument keinen Audit-Eintrag', async () => {
    const { id } = await f.analyse({ sourceDoc: dokument() });
    const fett = dokument([{ type: 'bold' }]);

    await speichern(id, dokument(), dokument());
    expect(await f.audits(id)).toEqual([]);

    expect(await speichern(id, fett, dokument())).toEqual({
      ok: true,
      revision: formRevision({ doc: fett }),
    });
    // Wiederholung nach verlorener Antwort: derselbe Inhalt ist kein Konflikt.
    expect(await speichern(id, fett, dokument())).toMatchObject({ ok: true });
    expect((await f.audits(id)).map((a) => a.action)).toEqual(['risk.analysis.reformatted']);
    expect(await gespeichert(id)).toEqual(fett);
  });

  it('setzt eine inzwischen gespeicherte Formatierung nicht zurück', async () => {
    const { id } = await f.analyse({ sourceDoc: dokument() });
    const fremd = dokument([{ type: 'bold' }]);
    const eigen = dokument([{ type: 'italic' }]);
    expect(await speichern(id, fremd, dokument())).toMatchObject({ ok: true });

    expect(await speichern(id, eigen, dokument())).toMatchObject({
      ok: false,
      errorCode: 'CONFLICT',
      error: expect.stringMatching(/inzwischen geändert.*neu laden/),
    });
    expect(await gespeichert(id)).toEqual(fremd);

    // Nach dem Neuladen gilt der fremde Stand als geladen.
    expect(await speichern(id, eigen, fremd)).toMatchObject({ ok: true });
    expect(await gespeichert(id)).toEqual(eigen);
  });

  it('lässt von zwei gleichzeitigen Formatierungen eine gelten und meldet die andere', async () => {
    const { id } = await f.analyse();
    const fassungen = ['bold', 'italic'].map((type) => dokument([{ type }]));
    const ergebnisse = await Promise.all(fassungen.map((doc) => speichern(id, doc, null)));
    expect(ergebnisse.map((r) => r.ok).sort()).toEqual([false, true]);
    const gewonnen = ergebnisse.findIndex((r) => r.ok);
    expect(await gespeichert(id)).toEqual(fassungen[gewonnen]);
  });
});
