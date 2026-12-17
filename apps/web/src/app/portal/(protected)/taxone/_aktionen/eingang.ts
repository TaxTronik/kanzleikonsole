'use server';

// =============================================================================
// taxone im Portal: Konten, Eingang und Kontoauszug (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-BANK-001, FIBU-OPOS-001
//
// Je Vorgang ein `portal*`-Endpunkt über `taxone()` (./rahmen.ts). Das
// Hochladen läuft über die Route /api/portal/taxone/eingang (Dateien sind
// größer, als Actions annehmen). Nicht hier: Konten mit Kontonummer und
// endgültiges Löschen (Sache der Betreuung), Postfachabruf und Abruf bei der
// Bank (bietet die Konsole nicht an). Quellstand: 76ca3380,
// portal/(protected)/taxone/actions.ts, Abschnitte „Konten“, „Eingang“,
// „Tagesfrage, Termine, Kontoauszug“.
// =============================================================================

import type { AccountInput, BankAnswer, InboundBasics, InboundInput } from '@taxone/core';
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
import { alsAntwort } from '@/server/fibu/taxone/sichten';
import { eingabe, taxone, taxoneAbsage } from './rahmen';

const EingangParams = z.object({ eingangId: UuidSchema }).strict();
const Eingang = z.object({ params: EingangParams }).strict();
const EingangMit = <S extends z.ZodType>(body: S) =>
  z.object({ params: EingangParams, body }).strict();
const Buchung = z.object({ buchungId: UuidSchema }).strict();

// ----- Konten -------------------------------------------------------------------

export async function saveAccount(input: AccountInput) {
  return taxone({
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => ({
      data: (await dienst.rufe(ENDPUNKTE.portalKontoSpeichern, { body })).daten,
    }),
  });
}

export async function assignInboundAccount(inboundId: string, accountId: string | null) {
  return taxone({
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
export async function saveAdvisorAccount(_input: unknown) {
  return taxoneAbsage(TAXONE_TEXTE.betreuung);
}

// ----- Eingang --------------------------------------------------------------------

export async function saveInbound(input: InboundInput) {
  return taxone({
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      await dienst.rufe(ENDPUNKTE.portalEingangSpeichern, { body });
    },
  });
}

export async function checkInbound(inboundId: string) {
  return taxone({
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangPruefen, e);
    },
  });
}

export async function uncheckInbound(inboundId: string) {
  return taxone({
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangPruefungZuruecknehmen, e);
    },
  });
}

export async function markInboundPaid(inboundId: string, paidAt?: string) {
  return taxone({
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

export async function unmarkInboundPaid(inboundId: string) {
  return taxone({
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangUnbezahlt, e);
    },
  });
}

/** „Wird abgebucht“; `false` nimmt den Vermerk zurück. */
export async function setInboundDirectDebit(inboundId: string, directDebit = true) {
  return taxone({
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

export async function setInboundEuroAmount(inboundId: string, euroCents: number | null) {
  return taxone({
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

export async function rejectInbound(inboundId: string) {
  return taxone({
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangAussortieren, e);
    },
  });
}

export async function restoreInbound(inboundId: string) {
  return taxone({
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangWiederherstellen, e);
    },
  });
}

export async function fillInboundBasics(inboundId: string, input: InboundBasics) {
  return taxone({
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

export async function assignInboundUnit(inboundId: string, businessUnitId: string) {
  return taxone({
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

export async function handOverInbound(inboundId: string) {
  return taxone({
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangUebergeben, e);
    },
  });
}

export async function takeBackInbound(inboundId: string) {
  return taxone({
    parse: () => eingabe(Eingang, { params: { eingangId: inboundId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEingangZuruecknehmen, e);
    },
  });
}

/** Endgültig löschen darf nur die betreuende Stelle. */
export async function deleteInbound(_inboundId: string) {
  return taxoneAbsage(TAXONE_TEXTE.betreuung);
}

/** Ein Postfach für Belege führt die Konsole für taxone nicht. */
export async function fetchInboundMail() {
  return taxoneAbsage(TAXONE_TEXTE.nichtVerfuegbar);
}

// ----- Kontoauszug ------------------------------------------------------------------

export async function answerBank(transactionId: string, answer: BankAnswer) {
  return taxone({
    parse: () =>
      eingabe(z.object({ params: Buchung, body: TaxoneDatenSchema }).strict(), {
        params: { buchungId: transactionId },
        body: jsonWert(answer ?? {}),
      }),
    aufruf: async (dienst, e) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.portalKontobuchungBeantworten, e);
      return { data: alsAntwort('portalKontobuchungBeantworten', daten) };
    },
  });
}

export async function undoBank(transactionId: string) {
  return taxone({
    parse: () =>
      eingabe(z.object({ params: Buchung }).strict(), {
        params: { buchungId: transactionId },
      }),
    aufruf: async (dienst, e) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.portalKontobuchungZuruecknehmen, e);
      return { data: alsAntwort('portalKontobuchungZuruecknehmen', daten) };
    },
  });
}

/** Den Abruf direkt bei der Bank bietet die Konsole nicht an; der Auszug kommt als Datei. */
export async function startBankFetch(_connectionId: string, _pin: string) {
  return taxoneAbsage(TAXONE_TEXTE.nichtVerfuegbar);
}

export async function continueBankFetch(_ticket: string, _tan?: string) {
  return taxoneAbsage(TAXONE_TEXTE.nichtVerfuegbar);
}

export async function cancelBankFetch(_ticket: string) {
  return taxoneAbsage(TAXONE_TEXTE.nichtVerfuegbar);
}
