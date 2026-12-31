// Fachkatalog: ACCESS-CLIENT-MODE-001
import { expect } from 'vitest';
import { fall, nenntDenMandanten, pruefeZugriff } from './pruefe';
import {
  archiveResultAction,
  assignResultAction,
  createPromptTemplateAction,
  deletePromptTemplateAction,
  deleteResultAction,
  listPromptTemplatesAction,
  previewResearchAction,
  saveResultToShelfAction,
  sendResearchAction,
  setResultVerworfenAction,
} from '@/app/staff/(protected)/clients/[id]/subsumtion/research-actions';
import { GEHEIM, type Kanzlei } from './kanzlei';

const STELLE = 'verdeckte Gewinnausschüttung';

/** Analyse mit Markierung und einem noch ungeprüften Rechercheergebnis. */
const recherche = async ({ owner, tenantId, personen }: Kanzlei, clientId: string) => {
  const { id: analysisId } = await owner.riskAnalysis.create({
    data: {
      tenantId,
      clientId,
      title: 'Ausschüttung',
      sourceText: `Eine ${STELLE}.`,
      textHash: 'a'.repeat(64),
      katalogVersion: 'test',
      engineVersion: 'test',
      createdById: personen.zustaendig,
    },
  });
  const { id: markingId } = await owner.riskMarking.create({
    data: {
      tenantId,
      analysisId,
      start: 5,
      end: 5 + STELLE.length,
      matchedText: STELLE,
      herkunft: 'WOERTLICH',
      begriff: STELLE,
      normAnker: ['§ 8 KStG'],
    },
  });
  const { id: researchRequestId } = await owner.riskResearchRequest.create({
    data: {
      tenantId,
      analysisId,
      markingId,
      anonymizedPayload: {},
      mapping: {},
      createdById: personen.zustaendig,
    },
  });
  const { id: resultId } = await owner.riskResearchResult.create({
    data: {
      tenantId,
      researchRequestId,
      markingId,
      title: `Ergebnis ${GEHEIM}`,
      body: 'Rechtsprechung zur Ausschüttung.',
    },
  });
  return { analysisId, markingId, resultId };
};
const amVertraulichen = (k: Kanzlei) => recherche(k, k.vertraulich.id);

/**
 * Je ein Vorgang an beiden Mandanten. `fremd` darf am offenen schreiben; so scheitert
 * Schritt 2 erst an der Markierung des vertraulichen Mandanten.
 */
const anBeiden = async (k: Kanzlei) => {
  const zuordnung = {
    clientId: k.offen.id,
    staffId: k.personen.fremd,
    role: 'BERUFSTRAEGER' as const,
  };
  await k.owner.clientResponsibility.upsert({
    where: { clientId_staffId_role: zuordnung },
    create: { tenantId: k.tenantId, ...zuordnung },
    update: {},
  });
  return { vertraulich: await amVertraulichen(k), offen: await recherche(k, k.offen.id) };
};
type AnBeiden = Awaited<ReturnType<typeof anBeiden>>;
/** Vorgang des übergebenen Mandanten mit der Markierung des vertraulichen. */
const fremdeMarkierung = (k: Kanzlei, v: AnBeiden, clientId: string) => ({
  ...(clientId === k.offen.id ? v.offen : v.vertraulich),
  clientId,
  markingId: v.vertraulich.markingId,
});
const FREMDE_MARKIERUNG = /Ergebnis nicht gefunden|Markierung gehört nicht zu dieser Analyse/;

/** Eigene Vorlage der zuständigen Person; eine andere dürfte nur die Leitung löschen. */
const vorlage = async ({ owner, tenantId, personen }: Kanzlei) =>
  (
    await owner.riskPromptTemplate.create({
      data: { tenantId, title: 'Prüfung', body: 'Prüfe.', createdById: personen.zustaendig },
    })
  ).id;

/** Aktive n8n-Route; ohne sie meldet der Versand auch Berechtigten einen Fehler. */
const n8nRoute = async ({ owner, tenantId }: Kanzlei) => {
  const { id: connectionId } = await owner.n8nConnection.upsert({
    where: { tenantId },
    create: {
      tenantId,
      name: 'n8n',
      kind: 'SELF_HOSTED',
      routingMode: 'EXPLICIT',
      enabled: true,
      signingSecretEncrypted: 'v3:synthetisch',
    },
    update: {},
  });
  await owner.n8nWebhookEndpoint.deleteMany({ where: { connectionId } });
  await owner.n8nWebhookEndpoint.create({
    data: {
      tenantId,
      connectionId,
      name: 'Recherche',
      productionUrl: 'https://n8n.example.com/webhook/recherche',
      testUrl: 'https://n8n.example.com/webhook-test/recherche',
      enabled: true,
      subscriptions: { create: { event: 'risk.research_requested' } },
    },
  });
};
const ENTWURF = {
  finalText: 'Sachverhalt ohne Namen',
  finalPrompt: null,
  finalRechtsfrage: 'Liegt eine Ausschüttung vor?',
  finalNormAnker: [],
  finalGovernanceTyp: null,
};

pruefeZugriff('Subsumtion: Recherche', [
  fall(previewResearchAction)({
    vorbereiten: amVertraulichen,
    fremderMandant: true,
    angaben: (_k, { analysisId, markingId }, clientId) => [
      { clientId, analysisId, markingId, sachverhalt: 'full' },
    ],
    liest: (antwort) => {
      expect(antwort).toMatchObject({ anonymizedText: expect.stringContaining(STELLE) });
    },
  }),
  fall(previewResearchAction)({
    variante: 'Markierung eines anderen Mandanten',
    vorbereiten: anBeiden,
    fremderMandant: true,
    angaben: (k, v, clientId) => [{ ...fremdeMarkierung(k, v, clientId), sachverhalt: 'excerpt' }],
    liest: (antwort) => {
      expect(antwort).toMatchObject({ rechtsfrage: STELLE });
    },
  }),
  fall(previewResearchAction)({
    variante: 'archivierte Analyse',
    vorbereiten: async (k) => {
      const ids = await amVertraulichen(k);
      await k.owner.riskAnalysis.update({
        where: { id: ids.analysisId },
        data: {
          archivedAt: new Date(),
          archiveBucket: 'gobd',
          archiveKey: `tenants/${k.tenantId}/gobd/test`,
        },
      });
      return ids;
    },
    // Archiviertes lehnt die Action auch für Berechtigte ab: Gegenprobe an einer offenen Analyse.
    vorGegenprobe: async (k, ids) => {
      Object.assign(ids, await amVertraulichen(k));
    },
    angaben: (_k, { analysisId }, clientId) => [{ clientId, analysisId, sachverhalt: 'full' }],
    liest: (antwort) => {
      expect(antwort).toMatchObject({ anonymizedText: expect.stringContaining(STELLE) });
    },
  }),
  fall(sendResearchAction)({
    vorbereiten: async (k) => {
      await n8nRoute(k);
      return amVertraulichen(k);
    },
    fremderMandant: true,
    angaben: (_k, { analysisId, markingId }, clientId) => [
      { clientId, analysisId, markingId, sachverhalt: 'full', ...ENTWURF },
    ],
  }),
  fall(sendResearchAction)({
    variante: 'Markierung eines anderen Mandanten',
    vorbereiten: async (k) => {
      await n8nRoute(k);
      return anBeiden(k);
    },
    fremderMandant: true,
    angaben: (k, v, clientId) => [
      { ...fremdeMarkierung(k, v, clientId), sachverhalt: 'excerpt', ...ENTWURF },
    ],
  }),
  fall(assignResultAction)({
    vorbereiten: amVertraulichen,
    fremderMandant: true,
    angaben: (_k, ids, clientId) => [{ ...ids, clientId }],
  }),
  fall(assignResultAction)({
    variante: 'Markierung eines anderen Mandanten',
    vorbereiten: anBeiden,
    fremderMandant: true,
    abweisung: FREMDE_MARKIERUNG,
    angaben: (k, v, clientId) => [fremdeMarkierung(k, v, clientId)],
  }),
  fall(setResultVerworfenAction)({
    vorbereiten: amVertraulichen,
    fremderMandant: true,
    angaben: (_k, ids, clientId) => [{ ...ids, clientId }],
  }),
  fall(setResultVerworfenAction)({
    variante: 'Markierung eines anderen Mandanten',
    vorbereiten: anBeiden,
    fremderMandant: true,
    abweisung: FREMDE_MARKIERUNG,
    angaben: (k, v, clientId) => [fremdeMarkierung(k, v, clientId)],
  }),
  fall(archiveResultAction)({
    vorbereiten: amVertraulichen,
    angaben: (_k, { resultId }) => [{ resultId, archived: true }],
  }),
  fall(deleteResultAction)({
    vorbereiten: amVertraulichen,
    angaben: (_k, { resultId }) => [{ resultId }],
  }),
  fall(saveResultToShelfAction)({
    vorbereiten: amVertraulichen,
    angaben: (_k, { resultId }) => [{ resultId }],
  }),
  fall(listPromptTemplatesAction)({
    vorbereiten: ({ owner, tenantId }) =>
      owner.riskPromptTemplate.create({
        data: { tenantId, title: `Vorlage ${GEHEIM}`, body: 'Prüfe.' },
      }),
    angaben: (_k, _v, clientId) => [{ clientId }],
    liest: nenntDenMandanten,
  }),
  fall(createPromptTemplateAction)({
    angaben: (_k, _v, clientId) => [{ clientId, title: 'Prüfung', body: 'Prüfe.' }],
  }),
  fall(deletePromptTemplateAction)({
    vorbereiten: vorlage,
    angaben: (_k, id, clientId) => [{ clientId, id }],
  }),
]);
