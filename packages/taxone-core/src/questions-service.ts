// Anwendungsfälle für Fragen an die betreuende Stelle. Teil des Service aus ./service.ts.
//
// Ins Protokoll gehen nur Kennungen: Der Wortlaut einer Frage kann Personen nennen.

import { z } from 'zod';
import { fmtDate } from './dates';
import { TaxoneError } from './errors';
import { fmtInboundAmount } from './inbound';
import {
  MAX_ANSWER_CHARS,
  MAX_OPEN_QUESTIONS,
  MAX_QUESTION_CHARS,
  questionOpen,
  questionUnseen,
  type AdvisorQuestion,
} from './questions';
import type { Store, StoreTx } from './store';
import type { Settings } from './types';
import { newId, parse } from './util';

const questionSchema = z.object({
  text: z
    .string()
    .trim()
    .min(3, 'Bitte schreiben Sie Ihre Frage in ein paar Worten auf.')
    .max(MAX_QUESTION_CHARS, 'Die Frage ist zu lang. Bitte kürzer fassen.'),
  /** Beleg, zu dem die Frage gehört: ein Eingang oder ein eigener Beleg. */
  refId: z.string().min(1).max(80).optional(),
});
export type QuestionInput = z.input<typeof questionSchema>;

const answerSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Bitte eine Antwort eingeben.')
    .max(MAX_ANSWER_CHARS, 'Die Antwort ist zu lang.'),
  by: z.string().trim().max(120).optional(),
});
export type AnswerInput = z.input<typeof answerSchema>;

export interface QuestionList {
  /** Offene zuerst, dann die beantworteten; jeweils die neueste oben. */
  items: AdvisorQuestion[];
  openCount: number;
  /** Beantwortet, aber von der Nutzerin noch nicht gesehen. */
  unseenCount: number;
  advisorLabel: string;
}

interface QuestionContext {
  store: Store;
  settingsOf(tx: StoreTx): Promise<Settings>;
  audit(tx: StoreTx, action: string, documentId: string | null, payload: unknown): Promise<void>;
  stamp(): string;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function createQuestionService(ctx: QuestionContext) {
  const { store } = ctx;

  /** Wozu die Frage gehört, so beschrieben, dass die Liste ohne Nachschlagen lesbar ist. */
  async function refOf(tx: StoreTx, id: string): Promise<AdvisorQuestion['ref']> {
    const inbound = await tx.getInbound(id);
    if (inbound) {
      const amount = inbound.payableCents ?? inbound.grossCents;
      // Eine Gutschrift heißt so, damit niemand den Betrag für eine Forderung hält.
      const credit = inbound.docType === 'credit';
      const shown =
        amount === null
          ? null
          : fmtInboundAmount(credit ? Math.abs(amount) : amount, inbound.currency);
      const parts = [
        inbound.supplierName.trim() || inbound.files[0]?.fileName || 'Beleg',
        inbound.invoiceDate ? fmtDate(inbound.invoiceDate) : null,
        credit ? (shown === null ? 'Gutschrift' : `Gutschrift über ${shown}`) : shown,
      ];
      return { kind: 'inbound', id, label: parts.filter(Boolean).join(', ') };
    }
    const doc = await tx.getDocument(id);
    if (doc) {
      const kind =
        doc.kind === 'offer' ? 'Angebot' : doc.kind === 'invoice' ? 'Rechnung' : 'Storno';
      const customer =
        doc.customerSnapshot ?? (doc.customerId ? await tx.getCustomer(doc.customerId) : null);
      const parts = [doc.number ?? `${kind} (Entwurf)`, customer?.name ?? null];
      return { kind: 'document', id, label: parts.filter(Boolean).join(', ') };
    }
    return undefined;
  }

  return {
    /** Offene zuerst. Die Zählung gilt dem ganzen Bestand, nicht einem Betrieb. */
    listQuestions(): Promise<QuestionList> {
      return store.transaction(async (tx) => {
        const all = await tx.listQuestions();
        const newest = (a: AdvisorQuestion, b: AdvisorQuestion) =>
          (a.answer?.at ?? a.askedAt) < (b.answer?.at ?? b.askedAt) ? 1 : -1;
        return {
          items: [
            ...all.filter(questionOpen).sort(newest),
            ...all.filter((q) => !questionOpen(q)).sort(newest),
          ],
          openCount: all.filter(questionOpen).length,
          unseenCount: all.filter(questionUnseen).length,
          advisorLabel: (await ctx.settingsOf(tx)).advisorLabel,
        };
      });
    },

    /**
     * Eine Frage abgeben. Dieselbe offene Frage noch einmal ändert nichts; zu
     * einem anderen Beleg ist sie eine eigene Frage. Ohne Beleg (oder mit einem,
     * den es nicht gibt) gilt sie als dieselbe wie jede gleich lautende.
     */
    async askAdvisor(input: QuestionInput): Promise<AdvisorQuestion> {
      const data = parse(questionSchema, input);
      return store.transaction(async (tx) => {
        const ref = data.refId ? await refOf(tx, data.refId) : undefined;
        const open = (await tx.listQuestions()).filter(questionOpen);
        const twin = open.find(
          (question) => same(question.text, data.text) && (!ref || question.ref?.id === ref.id),
        );
        if (twin) return twin;
        if (open.length >= MAX_OPEN_QUESTIONS) {
          const { advisorLabel } = await ctx.settingsOf(tx);
          // Die Bezeichnung steht als Subjekt da („Ihre Betreuung"), wie in den übrigen Texten.
          throw new TaxoneError(
            `Es warten schon ${open.length} Fragen auf eine Antwort. Am besten klärt ${advisorLabel} sie mit Ihnen in einem Gespräch. Was sich erledigt hat, nehmen Sie unter „Fragen" zurück.`,
          );
        }
        const question: AdvisorQuestion = {
          id: newId(),
          askedAt: ctx.stamp(),
          text: data.text,
          ...(ref ? { ref } : {}),
        };
        await tx.upsertQuestion(question);
        await ctx.audit(tx, 'question:ask', ref?.kind === 'document' ? ref.id : null, {
          id: question.id,
          ref: ref ? { kind: ref.kind, id: ref.id } : null,
        });
        return question;
      });
    },

    /** Eine offene Frage zurücknehmen (versehentlich abgegeben, hat sich erledigt). */
    withdrawQuestion(id: string): Promise<void> {
      return store.transaction(async (tx) => {
        const question = (await tx.listQuestions()).find((entry) => entry.id === id);
        if (!question) return;
        if (!questionOpen(question)) {
          throw new TaxoneError('Diese Frage ist schon beantwortet und bleibt stehen.');
        }
        await tx.deleteQuestion(id);
        await ctx.audit(tx, 'question:withdraw', null, { id });
      });
    },

    /**
     * Eine Frage beantworten oder die Antwort berichtigen. Sache der betreuenden
     * Stelle; die Host-Anwendung bietet die Methode nur dort an und setzt `by`.
     */
    async answerQuestion(id: string, input: AnswerInput): Promise<AdvisorQuestion> {
      const data = parse(answerSchema, input);
      return store.transaction(async (tx) => {
        const question = (await tx.listQuestions()).find((entry) => entry.id === id);
        if (!question) throw new TaxoneError('Diese Frage gibt es nicht mehr.');
        // Eine berichtigte Antwort soll die Nutzerin noch einmal sehen.
        const { seenAt: _seenAt, ...rest } = question;
        const answered: AdvisorQuestion = {
          ...rest,
          answer: { text: data.text, at: ctx.stamp(), ...(data.by ? { by: data.by } : {}) },
        };
        await tx.upsertQuestion(answered);
        // Wer geantwortet hat, ist ein Name und bleibt an der Antwort, nicht im Protokoll.
        await ctx.audit(tx, 'question:answer', null, { id, corrected: !!question.answer });
        return answered;
      });
    },

    /** Die Nutzerin hat ihre Antworten gesehen. Bewusst ohne Protokoll: kein Geschäftsvorfall. */
    markAnswersSeen(): Promise<number> {
      return store.transaction(async (tx) => {
        const unseen = (await tx.listQuestions()).filter(questionUnseen);
        const at = ctx.stamp();
        for (const question of unseen) await tx.upsertQuestion({ ...question, seenAt: at });
        return unseen.length;
      });
    },
  };
}
