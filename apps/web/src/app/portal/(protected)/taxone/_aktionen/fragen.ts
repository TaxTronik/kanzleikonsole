'use server';

// =============================================================================
// taxone im Portal: Tagesfrage, feste Termine und Fragen an die Betreuung
// (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001
//
// Je Vorgang ein `portal*`-Endpunkt über `taxone()` (./rahmen.ts). Fragen
// stellt die Mandantin; die Antwort gibt die Kanzlei in der Mandantenakte
// (/staff/clients/[id]/taxone/fragen, `taxoneFrageBeantworten`). Texte und
// Threads führt das Portal-Postfach der Konsole; fibu liefert Nachrichten
// über die Abholtabelle (Worker). Quellstand: 76ca3380,
// portal/(protected)/taxone/actions.ts, Abschnitte „Tagesfrage, Termine,
// Kontoauszug“ und „Fragen an die betreuende Stelle“.
// =============================================================================

import type { DailyAnswerInput, PlanSlotInput, QuestionInput } from '@taxone/core';
import { ENDPUNKTE, UuidSchema } from '@taxtronik/fibu-contract';
import { z } from 'zod';
import { taxoneEingabe, TAXONE_TEXTE } from '@/server/fibu/taxone/aktion';
import { alsAntwort } from '@/server/fibu/taxone/sichten';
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

export async function askAdvisor(input: QuestionInput) {
  return taxone({
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      await dienst.rufe(ENDPUNKTE.portalFrageStellen, { body });
    },
  });
}

export async function withdrawQuestion(questionId: string) {
  return taxone({
    parse: () => eingabe(Frage, { params: { frageId: questionId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalFrageZuruecknehmen, e);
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
