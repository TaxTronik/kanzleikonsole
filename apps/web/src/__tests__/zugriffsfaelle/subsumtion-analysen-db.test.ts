// Fachkatalog: ACCESS-CLIENT-MODE-001
import { createHash, randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { fall, formular, nenntDenMandanten, pruefeZugriff } from './pruefe';
import {
  addManualMarkingAction,
  analyzeAction,
  archiveAnalysisAction,
  delegateAction,
  deleteMarkingAction,
  importClientDocAction,
  importDocTextAction,
  llmStatusAction,
  reanalyzeAction,
  reformatAnalysisAction,
  requestLlmAction,
  setAnalysisVertraulichAction,
  updateAnalysisAction,
  updateMarkingAction,
} from '@/app/staff/(protected)/clients/[id]/subsumtion/actions';
import { sourceDocRevision } from '@/server/risk/reformat';
import { GEHEIM, type Kanzlei } from './kanzlei';
import { welt } from './welt';

vi.stubEnv('RISK_LAYER_URL', 'http://signal-engine:8000');
vi.stubEnv('RISK_LAYER_TOKEN', 'synthetisch-'.repeat(4));

const SACHVERHALT = `Die ${GEHEIM} GmbH zahlt eine verdeckte Gewinnausschüttung.`;
const STELLE = 'verdeckte Gewinnausschüttung';
const DOC = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: SACHVERHALT }] }],
};

const analyse = async (k: Kanzlei) => {
  const { id: analysisId } = await k.owner.riskAnalysis.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      title: `Ausschüttung ${GEHEIM}`,
      sourceText: SACHVERHALT,
      textHash: createHash('sha256').update(SACHVERHALT).digest('hex'),
      katalogVersion: 'test',
      engineVersion: 'test',
      llmEnrichedAt: new Date(),
      createdById: k.personen.zustaendig,
    },
  });
  const start = SACHVERHALT.indexOf(STELLE);
  const { id: markingId } = await k.owner.riskMarking.create({
    data: {
      tenantId: k.tenantId,
      analysisId,
      start,
      end: start + STELLE.length,
      matchedText: STELLE,
      herkunft: 'BERATER',
      begriff: 'Verdeckte Gewinnausschüttung',
      normAnker: ['§ 8 KStG'],
    },
  });
  return { analysisId, markingId };
};

const archivierteAnalyse = async (k: Kanzlei) => {
  const ids = await analyse(k);
  await k.owner.riskAnalysis.update({
    where: { id: ids.analysisId },
    data: {
      archivedAt: new Date(),
      archiveBucket: 'gobd',
      archiveKey: `tenants/${k.tenantId}/gobd/test`,
    },
  });
  return ids;
};
/** Archiviertes lehnt die Action auch für Berechtigte ab: Gegenprobe an einer offenen Analyse. */
const naechsteAnalyse = async (k: Kanzlei, ids: Awaited<ReturnType<typeof analyse>>) => {
  Object.assign(ids, await analyse(k));
};

/** Antworten der Engine: betriebsbereites Modell, ein Treffer je Analyse. */
const engine = (url: string) =>
  Response.json(
    new URL(url).pathname === '/v1/llm/status'
      ? { verfuegbar: true, binary_vorhanden: true, modell_geladen: true }
      : {
          text_hash: 'test',
          karten: [{ start: 0, end: 3, matched_text: 'Die', begriff: 'Gesellschaft' }],
        },
  );
const analyseMitEngine = (k: Kanzlei) => {
  welt.http = engine;
  return analyse(k);
};

/** Dokument mit auslesbarem Text; `dokument()` aus bausteine.ts legt nur ein leeres PDF an. */
const textdokument = async ({ owner, tenantId, vertraulich, personen }: Kanzlei) => {
  const bytes = Buffer.from(SACHVERHALT);
  const storageKey = `tenants/${tenantId}/none/${randomUUID()}`;
  welt.objekte.set(`general/${storageKey}`, bytes);
  const { id } = await owner.document.create({
    data: {
      tenantId,
      clientId: vertraulich.id,
      title: `Vermerk ${GEHEIM}`,
      classification: 'GENERAL',
      mimeType: 'text/plain',
      versions: {
        create: {
          versionNo: 1,
          storageBucket: 'general',
          storageKey,
          storageVersionId: 'v1',
          sha256: createHash('sha256').update(bytes).digest(),
          sizeBytes: BigInt(bytes.byteLength),
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          mimeType: 'text/plain',
          createdById: personen.zustaendig,
        },
      },
    },
  });
  return id;
};

pruefeZugriff('Subsumtion: Analysen und Markierungen', [
  fall(analyzeAction)({
    vorbereiten: async () => {
      welt.http = engine;
    },
    angaben: (_k, _v, clientId) => [{ clientId, text: SACHVERHALT }],
  }),
  fall(updateAnalysisAction)({
    vorbereiten: analyse,
    fremderMandant: true,
    angaben: (_k, { analysisId }, clientId) => [{ clientId, analysisId, title: 'Neuer Titel' }],
  }),
  fall(updateAnalysisAction)({
    variante: 'archivierte Analyse',
    vorbereiten: archivierteAnalyse,
    vorGegenprobe: naechsteAnalyse,
    angaben: (_k, { analysisId }, clientId) => [{ clientId, analysisId, title: 'Neuer Titel' }],
  }),
  fall(reformatAnalysisAction)({
    vorbereiten: analyse,
    fremderMandant: true,
    angaben: (_k, { analysisId }, clientId) => [
      { clientId, analysisId, doc: DOC, expectedRevision: sourceDocRevision(null) },
    ],
  }),
  fall(archiveAnalysisAction)({
    vorbereiten: analyse,
    fremderMandant: true,
    angaben: (_k, { analysisId }, clientId) => [{ clientId, analysisId }],
  }),
  fall(setAnalysisVertraulichAction)({
    vorbereiten: analyse,
    angaben: (_k, { analysisId }) => [{ analysisId, vertraulich: true }],
  }),
  fall(reanalyzeAction)({
    vorbereiten: analyseMitEngine,
    fremderMandant: true,
    angaben: (_k, { analysisId }, clientId) => [{ clientId, analysisId }],
  }),
  fall(requestLlmAction)({
    vorbereiten: analyseMitEngine,
    fremderMandant: true,
    angaben: (_k, { analysisId }, clientId) => [{ clientId, analysisId }],
  }),
  fall(llmStatusAction)({
    vorbereiten: analyseMitEngine,
    angaben: (_k, { analysisId }, clientId) => [{ clientId, analysisId }],
    liest: (antwort) => {
      expect(antwort).toMatchObject({
        status: { verfuegbar: true },
        enrichedAt: expect.any(String),
      });
    },
  }),
  // Der Engine-Status gehört zu keinem Mandanten: Mit der ID des offenen Mandanten
  // antwortet die Action, darf aber nichts über die fremde Analyse sagen. Ohne
  // Engine-Adresse, weil der Rahmen sonst die erlaubte Statusabfrage als Wirkung zählt.
  fall(llmStatusAction)({
    variante: 'Analyse eines anderen Mandanten',
    vorbereiten: (k) => {
      vi.stubEnv('RISK_LAYER_URL', '');
      return analyse(k);
    },
    fremderMandant: true,
    angaben: (_k, { analysisId }, clientId) => [{ clientId, analysisId }],
    abweisung: (antwort) => {
      const { ok } = antwort as { ok: boolean };
      expect(antwort).toMatchObject(
        ok
          ? { enrichedAt: null, jobRunning: false, jobState: null, jobError: null }
          : { error: 'Kein Zugriff auf diesen Mandanten.' },
      );
    },
    vorGegenprobe: async () => {
      vi.stubEnv('RISK_LAYER_URL', 'http://signal-engine:8000');
    },
    liest: (antwort) => {
      expect(antwort).toMatchObject({ enrichedAt: expect.any(String) });
    },
  }),
  fall(addManualMarkingAction)({
    vorbereiten: analyse,
    fremderMandant: true,
    angaben: (_k, { analysisId }, clientId) => [
      { clientId, analysisId, start: 0, end: 3, begriff: 'Gesellschaft' },
    ],
  }),
  fall(updateMarkingAction)({
    vorbereiten: analyse,
    fremderMandant: true,
    angaben: (_k, ids, clientId) => [{ ...ids, clientId, loaded: {}, notiz: 'Geprüft' }],
  }),
  fall(updateMarkingAction)({
    variante: 'archivierte Analyse',
    vorbereiten: archivierteAnalyse,
    vorGegenprobe: naechsteAnalyse,
    angaben: (_k, ids, clientId) => [{ ...ids, clientId, loaded: {}, notiz: 'Geprüft' }],
  }),
  fall(deleteMarkingAction)({
    vorbereiten: analyse,
    fremderMandant: true,
    angaben: (_k, ids, clientId) => [{ ...ids, clientId }],
  }),
  fall(delegateAction)({
    vorbereiten: analyse,
    fremderMandant: true,
    angaben: (k, ids, clientId) => [
      { ...ids, clientId, assigneeStaffId: k.personen.zustaendig, notes: 'Bitte prüfen' },
    ],
  }),
  // Das Dokument wird über Mandant und Kennung gesucht; mit Schreibrecht am offenen
  // Mandanten hängt die Abweisung in Schritt 2 allein an dieser Bindung.
  fall(importClientDocAction)({
    vorbereiten: async (k) => {
      await k.owner.clientResponsibility.create({
        data: {
          tenantId: k.tenantId,
          clientId: k.offen.id,
          staffId: k.personen.fremd,
          role: 'BERUFSTRAEGER',
        },
      });
      return textdokument(k);
    },
    fremderMandant: true,
    angaben: (_k, documentId, clientId) => [{ clientId, documentId }],
    liest: nenntDenMandanten,
  }),
  fall(importDocTextAction)({
    angaben: (_k, _v, clientId) => [
      formular({
        clientId,
        file: new File([SACHVERHALT], 'sachverhalt.txt', { type: 'text/plain' }),
      }),
    ],
    liest: nenntDenMandanten,
  }),
]);
