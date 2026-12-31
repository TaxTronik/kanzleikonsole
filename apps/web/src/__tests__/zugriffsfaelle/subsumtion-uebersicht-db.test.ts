// Fachkatalog: ACCESS-CLIENT-MODE-001
import { randomUUID } from 'node:crypto';
import { fall, liefertDatei, nenntDenMandanten, pruefeZugriff } from './pruefe';
import {
  GET as berichtLaden,
  POST as auswahlLaden,
} from '@/app/api/staff/clients/[id]/subsumtion/[analysisId]/export/route';
import { acknowledgeDocumentAction } from '@/app/staff/(protected)/documents/acknowledge-actions';
import { loadKnowledgeContextAction } from '@/app/staff/(protected)/knowledge/context/actions';
import { anfrage, dokument, pfad } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';

const analyse = async (
  { owner, tenantId, personen }: Kanzlei,
  clientId: string,
  vertraulich = false,
) => {
  const { id: analysisId } = await owner.riskAnalysis.create({
    data: {
      tenantId,
      clientId,
      vertraulich,
      title: `Ausschüttung ${GEHEIM}`,
      sourceText: 'Verdeckte Gewinnausschüttung.',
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
      start: 0,
      end: 28,
      matchedText: 'Verdeckte Gewinnausschüttung',
      herkunft: 'WOERTLICH',
      begriff: 'Verdeckte Gewinnausschüttung',
      normAnker: ['§ 8 KStG'],
    },
  });
  return { analysisId, markingId };
};
const export_ = (id: string, analysisId: string) =>
  `/api/staff/clients/${id}/subsumtion/${analysisId}/export?format=docx`;

/** Veröffentlichter Artikel, den ein Vorgang des vertraulichen Mandanten nennt. */
const artikel = async ({ owner, tenantId, personen }: Kanzlei) =>
  (
    await owner.kbArticle.create({
      data: {
        tenantId,
        title: `Leitfaden ${GEHEIM}`,
        slug: randomUUID(),
        body: 'Ablauf',
        authorId: personen.leitung,
      },
    })
  ).id;

pruefeZugriff('Subsumtion: Bericht, Kenntnisnahme und Wissenskontext', [
  fall(berichtLaden)({
    variante: 'subsumtion/[analysisId]/export',
    vorbereiten: (k) => analyse(k, k.vertraulich.id),
    fremderMandant: true,
    angaben: (_k, { analysisId }, id) => [
      anfrage(export_(id, analysisId)),
      pfad({ id, analysisId }),
    ],
    liest: liefertDatei,
  }),
  // Am offenen Mandanten hat jede Person Zugriff; die Kennzeichnung der Analyse sperrt den Bericht.
  fall(berichtLaden)({
    variante: 'subsumtion/[analysisId]/export, vertrauliche Analyse',
    vorbereiten: async (k) => ({
      vertraulich: await analyse(k, k.vertraulich.id, true),
      offen: await analyse(k, k.offen.id, true),
    }),
    fremderMandant: true,
    angaben: (k, v, id) => {
      const { analysisId } = id === k.offen.id ? v.offen : v.vertraulich;
      return [anfrage(export_(id, analysisId)), pfad({ id, analysisId })];
    },
    liest: liefertDatei,
  }),
  fall(auswahlLaden)({
    variante: 'subsumtion/[analysisId]/export',
    vorbereiten: (k) => analyse(k, k.vertraulich.id),
    fremderMandant: true,
    angaben: (_k, { analysisId, markingId }, id) => [
      anfrage(export_(id, analysisId), {
        method: 'POST',
        headers: { origin: 'http://localhost:3000' },
        body: JSON.stringify({ markingIds: [markingId] }),
      }),
      pfad({ id, analysisId }),
    ],
    liest: liefertDatei,
  }),
  fall(acknowledgeDocumentAction)({
    vorbereiten: (k) => dokument(k),
    angaben: (_k, { id }) => [{ documentId: id, acknowledged: true }],
  }),
  fall(loadKnowledgeContextAction)({
    variante: 'Workflow-Schritt',
    vorbereiten: async (k) => {
      const { items } = await k.owner.workflowInstance.create({
        data: {
          tenantId: k.tenantId,
          clientId: k.vertraulich.id,
          name: 'Jahresabschluss',
          startedByStaff: k.personen.zustaendig,
          items: { create: { position: 1, title: 'Belege', wikiArticleIds: [await artikel(k)] } },
        },
        select: { items: { select: { id: true } } },
      });
      return items[0]!.id;
    },
    angaben: (_k, id) => [{ type: 'ITEM', id }],
    liest: nenntDenMandanten,
  }),
  fall(loadKnowledgeContextAction)({
    variante: 'Anforderung',
    vorbereiten: async (k) =>
      (
        await k.owner.request.create({
          data: {
            tenantId: k.tenantId,
            clientId: k.vertraulich.id,
            title: 'Belege',
            description: 'Bitte einreichen',
            wikiArticleIds: [await artikel(k)],
            createdByStaff: k.personen.zustaendig,
          },
        })
      ).id,
    angaben: (_k, id) => [{ type: 'REQUEST', id }],
    liest: nenntDenMandanten,
  }),
]);
