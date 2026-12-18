'use server';

// =============================================================================
// taxone im Portal: Tagesfrage, feste Termine und Fragen an die Betreuung
// (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001
//
// Je Vorgang ein `portal*`-Endpunkt über `taxone()` (./rahmen.ts). Fragen
// stellt die Mandantin; die Antwort gibt die Kanzlei in der Mandantenakte
// (/staff/clients/[id]/taxone/fragen, `taxoneFrageBeantworten`). Texte und
// Threads führt das Portal-Postfach der Konsole; fibu erhält nur Thread-ID und
// Belegbezug (E3, server/fibu/taxone/rueckfragen.ts). Quellstand: 76ca3380,
// portal/(protected)/taxone/actions.ts, Abschnitte „Tagesfrage, Termine,
// Kontoauszug“ und „Fragen an die betreuende Stelle“.
// =============================================================================

import {
  MAX_QUESTION_CHARS,
  type DailyAnswerInput,
  type PlanSlotInput,
  type QuestionInput,
} from '@taxone/core';
import { ENDPUNKTE, UuidSchema } from '@taxtronik/fibu-contract';
import { z } from 'zod';
import { fibuPortalAktion } from '@/server/fibu/aktion';
import {
  taxoneAbgelehnt,
  taxoneEingabe,
  taxoneFehlschlag,
  TAXONE_TEXTE,
} from '@/server/fibu/taxone/aktion';
import {
  rueckfrageAnlegen,
  rueckfrageVorpruefenTx,
  ruecknahmeVermerken,
  RUECKFRAGE_TEXTE,
} from '@/server/fibu/taxone/rueckfragen';
import { alsAntwort } from '@/server/fibu/taxone/sichten';
import { checkPortalWriteLimit } from '@/server/rate-limit';
import { eingabe, taxone, taxoneAbsage } from './rahmen';

const Termin = z.object({ params: z.object({ terminId: UuidSchema }).strict() }).strict();
const Frage = z.object({ params: z.object({ frageId: UuidSchema }).strict() }).strict();

// ----- Tagesfrage und feste Termine -------------------------------------------------

/** Antwort für einen Tag; es entstehen nur Entwürfe. */
export async function answerDaily(input: DailyAnswerInput) {
  return taxone({
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.portalTagesfrageBeantworten, { body });
      return { data: alsAntwort('portalTagesfrageBeantworten', daten) };
    },
  });
}

export async function savePlanSlot(input: PlanSlotInput) {
  return taxone({
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      await dienst.rufe(ENDPUNKTE.portalTerminSpeichern, { body });
    },
  });
}

export async function removePlanSlot(slotId: string) {
  return taxone({
    parse: () => eingabe(Termin, { params: { terminId: slotId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalTerminEntfernen, e);
    },
  });
}

// ----- Fragen an die Betreuung -------------------------------------------------------

/**
 * Neue Frage (E3, K-T01): Text ins Postfach der Konsole, an fibu nur der
 * Belegbezug; Ablauf in server/fibu/taxone/rueckfragen.ts. Grenzen wie im
 * taxone-Kern (`MAX_QUESTION_CHARS`).
 */
const FrageEingabe = z
  .object({
    text: z.string().trim().min(3).max(MAX_QUESTION_CHARS),
    refId: z.string().min(1).max(80).optional(),
  })
  .strict();

export async function askAdvisor(input: QuestionInput) {
  return fibuPortalAktion({
    parse: () => eingabe(FrageEingabe, input),
    vorbereiten: async (tx, k) => {
      const actor = { tenantId: k.g.tenantId, clientId: k.mandantId, contactId: k.g.contactId };
      await rueckfrageVorpruefenTx(tx, actor);
      return { ctx: k.g.ctx, actor };
    },
    aufruf: async (dienst, daten, v) => {
      if (!(await checkPortalWriteLimit(v.actor.contactId)).ok) {
        return taxoneFehlschlag(TAXONE_TEXTE.gedrosselt, 'RATE_LIMITED');
      }
      let threadId: string;
      try {
        const { daten: gestellt } = await dienst.rufe(ENDPUNKTE.portalFrageStellen, {
          body: daten.refId === undefined ? {} : { refId: daten.refId },
        });
        threadId = gestellt.threadId;
      } catch (fehler) {
        const abgelehnt = taxoneAbgelehnt(fehler);
        if (abgelehnt) return abgelehnt;
        throw fehler;
      }
      const angelegt = await rueckfrageAnlegen(v.ctx, v.actor, {
        threadId,
        text: daten.text,
        mitBeleg: daten.refId !== undefined,
      });
      if (!angelegt) {
        // Keine Frage ohne Text in fibu offen lassen (Ausgleich, Fehler nur im Log).
        await dienst
          .rufe(ENDPUNKTE.portalFrageZuruecknehmen, { params: { frageId: threadId } })
          .catch(() => undefined);
        return taxoneFehlschlag(RUECKFRAGE_TEXTE.nichtGespeichert, 'INTERNAL_ERROR');
      }
    },
  });
}

export async function withdrawQuestion(questionId: string) {
  return fibuPortalAktion({
    parse: () => eingabe(Frage, { params: { frageId: questionId } }),
    vorbereiten: async (_tx, k) => ({
      ctx: k.g.ctx,
      actor: { tenantId: k.g.tenantId, clientId: k.mandantId, contactId: k.g.contactId },
    }),
    aufruf: async (dienst, e, v) => {
      if (!(await checkPortalWriteLimit(v.actor.contactId)).ok) {
        return taxoneFehlschlag(TAXONE_TEXTE.gedrosselt, 'RATE_LIMITED');
      }
      try {
        await dienst.rufe(ENDPUNKTE.portalFrageZuruecknehmen, e);
      } catch (fehler) {
        const abgelehnt = taxoneAbgelehnt(fehler);
        if (abgelehnt) return abgelehnt;
        throw fehler;
      }
      // Der Vermerk im Thread folgt der Rücknahme in fibu (ADR 0001 §3.7).
      await ruecknahmeVermerken(v.ctx, v.actor, e.params.frageId);
    },
  });
}

export async function markAnswersSeen() {
  return taxone({
    aufruf: async (dienst) => {
      await dienst.rufe(ENDPUNKTE.portalAntwortenGelesen);
    },
  });
}

/** Antworten gibt die Betreuung in der Mandantenakte. */
export async function answerQuestion(_questionId: string, _text: string) {
  return taxoneAbsage(TAXONE_TEXTE.betreuung);
}
