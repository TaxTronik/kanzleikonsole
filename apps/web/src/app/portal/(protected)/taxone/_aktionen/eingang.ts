'use server';

// =============================================================================
// taxone im Portal: Konten, Eingang und Kontoauszug (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-BANK-001, FIBU-OPOS-001
//
// Je Vorgang ein `portal*`-Endpunkt über `taxone()` (./rahmen.ts). Das
// Hochladen läuft über die Route /api/portal/taxone/[mandantId]/eingang
// (Dateien sind größer, als Actions annehmen). Nicht hier: Konten mit Kontonummer und
// endgültiges Löschen (Sache der Betreuung), Postfachabruf und Abruf bei der
// Bank (bietet die Konsole nicht an). Quellstand: 76ca3380,
// portal/(protected)/taxone/actions.ts, Abschnitte „Konten“, „Eingang“,
// „Tagesfrage, Termine, Kontoauszug“.
//
// Kontoauszug und Belegstapel stellen ihre Fragen eine nach der anderen; Antworten,
// Rücknahmen und die Schritte an einem Beleg haben deshalb ein eigenes Limit
// (checkPortalAnswerLimit). Freie Eingaben (Beleg speichern, Konto anlegen) zählen zum
// Schreiblimit des Portals.
// =============================================================================

import type {
  AccountInput,
  BankAnswer,
  InboundBasics,
  InboundInput,
  InboundPageInput,
} from '@taxone/core';
import {
  BetriebZuordnungBodySchema,
  EingangKontoBodySchema,
  ENDPUNKTE,
  EurobetragBodySchema,
  LastschriftBodySchema,
  TaxoneDatenSchema,
  UuidSchema,
} from '@taxtronik/fibu-contract';
import { z } from 'zod';
import { jsonWert, taxoneEingabe, TAXONE_TEXTE } from '@/server/fibu/taxone/aktion';
import { kontobuchungLoesen, kontofrageStellen } from '@/server/fibu/taxone/kontofrage';
import { rueckfrageVorpruefenTx } from '@/server/fibu/taxone/rueckfragen';
import { alsAntwort } from '@/server/fibu/taxone/sichten';
import { checkPortalAnswerLimit } from '@/server/rate-limit';
import { eingabe, taxone, taxoneAbsage, taxoneSuche } from './rahmen';

const EingangParams = z.object({ eingangId: UuidSchema }).strict();
const Eingang = z.object({ params: EingangParams }).strict();
const EingangMit = <S extends z.ZodType>(body: S) =>
  z.object({ params: EingangParams, body }).strict();
const Buchung = z.object({ buchungId: UuidSchema }).strict();

// ----- Konten -------------------------------------------------------------------

export async function saveAccount(shownClientId: string, input: AccountInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => ({
      data: (await dienst.rufe(ENDPUNKTE.portalKontoSpeichern, { body })).daten,
    }),
  });
}

export async function assignInboundAccount(
  shownClientId: string,
  inboundId: string,
  accountId: string | null,
) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () =>
      eingabe(EingangMit(EingangKontoBodySchema), {
        params: { eingangId: inboundId },
        body: { accountId },
      }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangKontoSetzen, e);
    },
  });
}

/** Kontonummer und Hinweis pflegt nur die betreuende Stelle. */
export async function saveAdvisorAccount(shownClientId: string, _input: unknown) {
  return taxoneAbsage(shownClientId, TAXONE_TEXTE.betreuung);
}

// ----- Eingang --------------------------------------------------------------------

/**
 * Weitere Belege eines Reiters. Das Portal zeigt die Belege aller Betriebe
 * (`portalEingaengeLesen` nennt keinen); die Suche in fibu kennt deshalb keinen
 * Betrieb, und ein mitgeschickter wird abgewiesen.
 */
export async function findInbound(shownClientId: string, input: InboundPageInput) {
  return taxoneSuche(shownClientId, 'portalEingangssucheLesen', {
    zustand: input?.state,
    suche: input?.text,
    ab: input?.offset,
    limit: input?.limit,
    betrieb: input?.businessUnitId,
  });
}

export async function saveInbound(shownClientId: string, input: InboundInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      await dienst.rufe(ENDPUNKTE.portalEingangSpeichern, { body });
    },
  });
}

export async function checkInbound(shownClientId: string, inboundId: string) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangPruefen, e);
    },
  });
}

export async function uncheckInbound(shownClientId: string, inboundId: string) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangPruefungZuruecknehmen, e);
    },
  });
}

export async function markInboundPaid(shownClientId: string, inboundId: string, paidAt?: string) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () =>
      eingabe(EingangMit(ENDPUNKTE.portalEingangBezahlt.bodySchema), {
        params: { eingangId: inboundId },
        body: paidAt ? { paidAt } : {},
      }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangBezahlt, e);
    },
  });
}

export async function unmarkInboundPaid(shownClientId: string, inboundId: string) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangUnbezahlt, e);
    },
  });
}

/** „Wird abgebucht“; `false` nimmt den Vermerk zurück. */
export async function setInboundDirectDebit(
  shownClientId: string,
  inboundId: string,
  directDebit = true,
) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () =>
      eingabe(EingangMit(LastschriftBodySchema), {
        params: { eingangId: inboundId },
        body: { directDebit },
      }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangLastschriftSetzen, e);
    },
  });
}

export async function setInboundEuroAmount(
  shownClientId: string,
  inboundId: string,
  euroCents: number | null,
) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () =>
      eingabe(EingangMit(EurobetragBodySchema), {
        params: { eingangId: inboundId },
        body: { euroCents },
      }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangEurobetragSetzen, e);
    },
  });
}

export async function rejectInbound(shownClientId: string, inboundId: string) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangAussortieren, e);
    },
  });
}

export async function restoreInbound(shownClientId: string, inboundId: string) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangWiederherstellen, e);
    },
  });
}

export async function fillInboundBasics(
  shownClientId: string,
  inboundId: string,
  input: InboundBasics,
) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () =>
      eingabe(EingangMit(TaxoneDatenSchema), {
        params: { eingangId: inboundId },
        body: jsonWert(input ?? {}),
      }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangGrunddatenSetzen, e);
    },
  });
}

export async function assignInboundUnit(
  shownClientId: string,
  inboundId: string,
  businessUnitId: string,
) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () =>
      eingabe(EingangMit(BetriebZuordnungBodySchema), {
        params: { eingangId: inboundId },
        body: { businessUnitId },
      }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangBetriebSetzen, e);
    },
  });
}

export async function handOverInbound(shownClientId: string, inboundId: string) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangUebergeben, e);
    },
  });
}

export async function takeBackInbound(shownClientId: string, inboundId: string) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangZuruecknehmen, e);
    },
  });
}

/** Endgültig löschen darf nur die betreuende Stelle. */
export async function deleteInbound(shownClientId: string, _inboundId: string) {
  return taxoneAbsage(shownClientId, TAXONE_TEXTE.betreuung);
}

/** Ein Postfach für Belege führt die Konsole für taxone nicht. */
export async function fetchInboundMail(shownClientId: string) {
  return taxoneAbsage(shownClientId, TAXONE_TEXTE.nichtVerfuegbar);
}

// ----- Kontoauszug ------------------------------------------------------------------

/** `advisor` legt in fibu eine Frage an; ihr Verlauf entsteht hier (kontofrage.ts, K-T01). */
export async function answerBank(shownClientId: string, transactionId: string, answer: BankAnswer) {
  const anKanzlei = answer?.type === 'advisor';
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () =>
      eingabe(z.object({ params: Buchung, body: TaxoneDatenSchema }).strict(), {
        params: { buchungId: transactionId },
        body: jsonWert(answer ?? {}),
      }),
    ...(anKanzlei ? { vorpruefen: rueckfrageVorpruefenTx } : {}),
    aufruf: async (dienst, e, person) => {
      if (anKanzlei) return kontofrageStellen(dienst, person, e.params.buchungId, e.body);
      const { daten } = await dienst.rufe(ENDPUNKTE.portalKontobuchungBeantworten, e);
      return { data: alsAntwort('portalKontobuchungBeantworten', daten) };
    },
  });
}

export async function undoBank(shownClientId: string, transactionId: string) {
  return taxone({
    shownClientId,
    limit: checkPortalAnswerLimit,
    parse: () =>
      eingabe(z.object({ params: Buchung }).strict(), {
        params: { buchungId: transactionId },
      }),
    aufruf: async (dienst, e, person) => ({
      data: await kontobuchungLoesen(dienst, person, e.params.buchungId),
    }),
  });
}

/** Den Abruf direkt bei der Bank bietet die Konsole nicht an; der Auszug kommt als Datei. */
export async function startBankFetch(shownClientId: string, _connectionId: string, _pin: string) {
  return taxoneAbsage(shownClientId, TAXONE_TEXTE.nichtVerfuegbar);
}

export async function continueBankFetch(shownClientId: string, _ticket: string, _tan?: string) {
  return taxoneAbsage(shownClientId, TAXONE_TEXTE.nichtVerfuegbar);
}

export async function cancelBankFetch(shownClientId: string, _ticket: string) {
  return taxoneAbsage(shownClientId, TAXONE_TEXTE.nichtVerfuegbar);
}
