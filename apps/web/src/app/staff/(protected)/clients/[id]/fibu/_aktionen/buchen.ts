'use server';

// =============================================================================
// Server-Actions des Bereichs Buchungen: Stapel, Buchungen, Festschreiben,
// Berichtigung und Storno (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-DIENST-001 (Konsole); im Dienst
// FIBU-POST-FOUREYES-001, FIBU-POST-STEPUP-001, FIBU-POST-BALANCE-001,
// FIBU-POST-IMMUTABLE-001, FIBU-PERIOD-LOCK-001, FIBU-UNIT-001
// (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, `actions.ts`): createPeriodBatchAction,
// populateBatchAction, saveWorkItemEntryAction, createManualEntryAction,
// deleteDraftEntryAction, submitBatchAction, returnBatchAction,
// postBatchAction, acknowledgePeriodCorrectionAction, reverseEntryAction.
//
// Jede Action läuft über `fibuKanzleiAktion` (server/fibu/aktion.ts): Gate mit
// Modul `fibu`, Mandantenzugriff, erneute Anmeldung genau dort, wo der Vertrag
// sie verlangt (Festschreiben FIBU_BATCH_POST, Berichtigung
// FIBU_PERIOD_CORRECTION, Storno FIBU_REVERSAL), Dienstaufruf außerhalb jeder
// Transaktion. Der Body wird mit dem Schema des Vertrags geprüft; Stapel und
// Buchung stehen im Pfad (`stapelId`, `buchungId`) und kommen als UUID
// (`batchId`, `entryId`) neben dem Body. Rechte, Vier-Augen-Prinzip, Status,
// Sperren und Ausgleich prüft fibu; die Konsole bildet die Antwort ab.
//
// Die Schnellprüfung nach dem Festschreiben (FIBU-BP-SIM-001; im Quellstand
// `enqueueFibuAudit(postedBatchAuditJob(…))` nach dem Commit) legt fibu beim
// Festschreiben selbst an (`schnellpruefungEinreihen` in
// packages/service/src/buchen/uebergang.ts); die Konsole reiht nichts ein.
// =============================================================================

import {
  BerichtigungBodySchema,
  ENDPUNKTE,
  ManuelleBuchungBodySchema,
  StapelAnlegenBodySchema,
  StapelBefuellenBodySchema,
  StapelVersionBodySchema,
  StornoBodySchema,
  VorgangsbuchungBodySchema,
} from '@taxtronik/fibu-contract';
import { z } from 'zod';
import { parseActionInput } from '@/server/actions/form-data';
import { fibuKanzleiAktion } from '@/server/fibu/aktion';

/** Stapel im Pfad, Body nach dem Schema des Vertrags. */
function stapelEingabe<B extends z.ZodType>(body: B) {
  return z.object({ batchId: z.uuid(), body }).strict();
}

/** Stapel und Buchung im Pfad, Body nach dem Schema des Vertrags. */
function buchungEingabe<B extends z.ZodType>(body: B) {
  return z.object({ batchId: z.uuid(), entryId: z.uuid(), body }).strict();
}

/** Stapel und Transaktion im Pfad, Body nach dem Schema des Vertrags. */
function postenEingabe<B extends z.ZodType>(body: B) {
  return z.object({ batchId: z.uuid(), workItemId: z.uuid(), body }).strict();
}

const StapelVersionEingabe = stapelEingabe(StapelVersionBodySchema);
const BefuellenEingabe = stapelEingabe(StapelBefuellenBodySchema);
const AuslagernEingabe = postenEingabe(StapelVersionBodySchema);
const VorgangEingabe = stapelEingabe(VorgangsbuchungBodySchema);
const BerichtigungEingabe = stapelEingabe(BerichtigungBodySchema);
const LoeschEingabe = buchungEingabe(StapelVersionBodySchema);
const StornoEingabe = buchungEingabe(StornoBodySchema);

// ------------------------------------------------------- Stapel und Buchungen

/** Periodenstapel anlegen, optional mit Befüllung aus dem Datenstapel. */
export async function stapelAnlegenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(StapelAnlegenBodySchema, input),
    aufruf: async (dienst, daten) =>
      (await dienst.rufe(ENDPUNKTE.stapelAnlegen, { body: daten })).daten,
  });
}

/** Freie Transaktionen des Zeitraums in den Stapel übernehmen. */
export async function stapelBefuellenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(BefuellenEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.stapelBefuellen, {
          params: { stapelId: daten.batchId },
          body: daten.body,
        })
      ).daten,
  });
}

/** Entwurf ohne eigene Buchungen löschen; seine Umsätze werden wieder frei. */
export async function stapelLoeschenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(StapelVersionEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.stapelLoeschen, {
          params: { stapelId: daten.batchId },
          body: daten.body,
        })
      ).daten,
  });
}

/** Offene Transaktion in einen eigenen Stapel zurückstellen. */
export async function arbeitspositionAuslagernAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(AuslagernEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.arbeitspositionAuslagern, {
          params: { stapelId: daten.batchId, arbeitspositionId: daten.workItemId },
          body: daten.body,
        })
      ).daten,
  });
}

/** Buchung einer Transaktion (Arbeitsposition) speichern oder ändern. */
export async function vorgangBuchenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(VorgangEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.vorgangBuchen, {
          params: { stapelId: daten.batchId },
          body: daten.body,
        })
      ).daten,
  });
}

/** Manuelle Buchung (Nachtrag, Umbuchung, Neubuchung nach Storno). */
export async function buchungErfassenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(ManuelleBuchungBodySchema, input),
    aufruf: async (dienst, daten) =>
      (await dienst.rufe(ENDPUNKTE.buchungErfassen, { body: daten })).daten,
  });
}

/** Buchung eines nicht festgeschriebenen Stapels löschen. */
export async function buchungLoeschenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(LoeschEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.buchungLoeschen, {
          params: { stapelId: daten.batchId, buchungId: daten.entryId },
          body: daten.body,
        })
      ).daten,
  });
}

/** Stapel zur Prüfung geben (DRAFT → REVIEW). */
export async function stapelEinreichenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(StapelVersionEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.stapelEinreichen, {
          params: { stapelId: daten.batchId },
          body: daten.body,
        })
      ).daten,
  });
}

/** Stapel zurück in den Entwurf (REVIEW → DRAFT). */
export async function stapelZurueckgebenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(StapelVersionEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.stapelZurueckgeben, {
          params: { stapelId: daten.batchId },
          body: daten.body,
        })
      ).daten,
  });
}

// -------------------------------------------- Festschreiben und Korrekturen

/** Festschreiben (FIBU-POST-FOUREYES-001, FIBU-POST-STEPUP-001). */
export async function stapelFestschreibenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: 'FIBU_BATCH_POST',
    parse: () => parseActionInput(StapelVersionEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.stapelFestschreiben, {
          params: { stapelId: daten.batchId },
          body: daten.body,
        })
      ).daten,
  });
}

/** Bewusstes Korrekturereignis vor dem Festschreiben (FIBU-PERIOD-LOCK-001). */
export async function berichtigungBestaetigenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: 'FIBU_PERIOD_CORRECTION',
    parse: () => parseActionInput(BerichtigungEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.berichtigungBestaetigen, {
          params: { stapelId: daten.batchId },
          body: daten.body,
        })
      ).daten,
  });
}

/** Storno einer festgeschriebenen Buchung (FIBU-POST-IMMUTABLE-001). */
export async function buchungStornierenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: 'FIBU_REVERSAL',
    parse: () => parseActionInput(StornoEingabe, input),
    aufruf: async (dienst, daten) =>
      (
        await dienst.rufe(ENDPUNKTE.buchungStornieren, {
          params: { stapelId: daten.batchId, buchungId: daten.entryId },
          body: daten.body,
        })
      ).daten,
  });
}
