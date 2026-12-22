'use server';

// =============================================================================
// taxone im Portal: Belege der Mandantin (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-INVOICE-OUT-001, FIBU-OPOS-001
//
// Je Vorgang aus `TaxoneActions` genau ein `portal*`-Endpunkt (Register „taxone
// im Portal: Belege“), über `taxone()` (./rahmen.ts). Gebucht und
// festgeschrieben wird im Portal nie. Quellstand: 76ca3380,
// portal/(protected)/taxone/actions.ts, Abschnitt „Belege“.
//
// „Speichern und Ausstellen“ sind zwei Aufrufe (Entwurf, dann Ausstellung).
// Scheitert nur das Ausstellen, bleibt der Entwurf gespeichert; die Antwort
// nennt ihn (`saved`), damit der Editor daran weiterarbeitet. `updatedAt` gibt
// `portalEntwurfSpeichern` nicht zurück (nur `{ id }`); die Aktion liest ihn
// dann über `portalEditorLesen` nach (Lücke im Vertrag, Bericht F6).
// =============================================================================

import { revalidatePath } from 'next/cache';
import type { DraftInput, EditorCustomerInput } from '@taxone/core';
import {
  AngebotsstatusBodySchema,
  ENDPUNKTE,
  IdsBodySchema,
  KopieBodySchema,
  MonatBodySchema,
  RueckzahlungBodySchema,
  StornoGrundBodySchema,
  UuidSchema,
  ZahlungBodySchema,
  ZahlungszuordnungBodySchema,
} from '@taxtronik/fibu-contract';
import { z } from 'zod';
import type { FibuDienst } from '@/server/fibu/aktion';
import { aktionsFehlerAus, protokolliereFibuFehler } from '@/server/fibu/zustand';
import {
  jsonWert,
  taxoneAbgelehnt,
  taxoneEingabe,
  TAXONE_TEXTE,
} from '@/server/fibu/taxone/aktion';
import { TAXONE_PORTAL_BASE } from '@/server/fibu/taxone/pfade';
import { alsAntwort, alsSicht } from '@/server/fibu/taxone/sichten';
import { checkPortalRunLimit } from '@/server/rate-limit';
import { eingabe, taxone, taxoneAbsage, taxoneSuche } from './rahmen';

const Beleg = z.object({ params: z.object({ belegId: UuidSchema }).strict() }).strict();
const BelegMit = <S extends z.ZodType>(body: S) =>
  z.object({ params: z.object({ belegId: UuidSchema }).strict(), body }).strict();
const Serie = z.object({ params: z.object({ serieId: UuidSchema }).strict() }).strict();

// ----- Entwürfe und Ausstellen --------------------------------------------------

export async function saveDraft(shownClientId: string, input: DraftInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => ({
      data: (await dienst.rufe(ENDPUNKTE.portalEntwurfSpeichern, { body })).daten,
    }),
  });
}

/** Kunden zur Wahl im Editor: Suche oder genau einer; `documentId` ist der offene Entwurf. */
export async function findEditorCustomers(shownClientId: string, input: EditorCustomerInput) {
  return taxoneSuche(shownClientId, 'portalEditorKundenLesen', {
    suche: input?.text,
    id: input?.id,
    belegId: input?.documentId,
  });
}

/** Stand des gespeicherten Entwurfs für den Editor (leer, wenn er nicht lesbar ist). */
async function entwurfsstand(dienst: FibuDienst, belegId: string): Promise<string> {
  try {
    const { daten } = await dienst.rufe(ENDPUNKTE.portalEditorLesen, { query: { id: belegId } });
    return alsSicht('portalEditorLesen', daten).document?.updatedAt ?? '';
  } catch (fehler) {
    protokolliereFibuFehler({ komponente: 'fibu-aktion', endpunkt: 'portalEditorLesen' }, fehler);
    return '';
  }
}

async function nichtAusgestellt(dienst: FibuDienst, belegId: string, fehler: unknown) {
  const abgelehnt = taxoneAbgelehnt(fehler, 'portalBelegAusstellen');
  const ergebnis = abgelehnt ?? aktionsFehlerAus(fehler, { schreibend: true });
  if (!ergebnis) throw fehler;
  if (!abgelehnt) {
    protokolliereFibuFehler(
      { komponente: 'fibu-aktion', endpunkt: 'portalBelegAusstellen' },
      fehler,
    );
  }
  // Der Entwurf ist gespeichert: Die Liste und der Editor zeigen ihn.
  revalidatePath(TAXONE_PORTAL_BASE, 'layout');
  return { ...ergebnis, saved: { id: belegId, updatedAt: await entwurfsstand(dienst, belegId) } };
}

/** Speichert und stellt aus (Kopf). */
export async function finalizeDraft(shownClientId: string, input: DraftInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      const { daten: entwurf } = await dienst.rufe(ENDPUNKTE.portalEntwurfSpeichern, { body });
      try {
        const { daten } = await dienst.rufe(ENDPUNKTE.portalBelegAusstellen, {
          params: { belegId: entwurf.id },
        });
        return { data: { id: daten.id, number: daten.number } };
      } catch (fehler) {
        return nichtAusgestellt(dienst, entwurf.id, fehler);
      }
    },
  });
}

export async function deleteDraft(shownClientId: string, documentId: string) {
  return taxone({
    shownClientId,
    parse: () => eingabe(Beleg, { params: { belegId: documentId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalEntwurfLoeschen, e);
    },
  });
}

// ----- Zahlung, Storno, Angebote --------------------------------------------------

export async function markPaid(shownClientId: string, documentId: string, paidAt?: string) {
  return taxone({
    shownClientId,
    parse: () =>
      eingabe(BelegMit(ZahlungBodySchema), {
        params: { belegId: documentId },
        body: paidAt ? { paidAt } : {},
      }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalBelegBezahlt, e);
    },
  });
}

/** Zahlungstag weit vor dem Rechnungsdatum, von der Nutzerin bestätigt (TX1-EIN-012). */
export async function markPaidEarly(shownClientId: string, documentId: string, paidAt: string) {
  return taxone({
    shownClientId,
    parse: () =>
      eingabe(BelegMit(ZahlungBodySchema), {
        params: { belegId: documentId },
        body: { paidAt, early: true },
      }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalBelegBezahlt, e);
    },
  });
}

export async function markUnpaid(shownClientId: string, documentId: string) {
  return taxone({
    shownClientId,
    parse: () => eingabe(Beleg, { params: { belegId: documentId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalBelegUnbezahlt, e);
    },
  });
}

/** Der Grund ist freiwillig: Ohne Angabe steht wie im taxone-Kern „Storno“; der Vertrag verlangt einen Text. */
export async function cancelInvoice(shownClientId: string, documentId: string, reason: string) {
  return taxone({
    shownClientId,
    parse: () =>
      eingabe(BelegMit(StornoGrundBodySchema), {
        params: { belegId: documentId },
        body: { reason: reason?.trim() === '' ? 'Storno' : reason },
      }),
    aufruf: async (dienst, e) => ({
      data: (await dienst.rufe(ENDPUNKTE.portalRechnungStornieren, e)).daten,
    }),
  });
}

export async function setOfferStatus(
  shownClientId: string,
  documentId: string,
  status: 'accepted' | 'declined' | 'open',
) {
  return taxone({
    shownClientId,
    parse: () =>
      eingabe(BelegMit(AngebotsstatusBodySchema), {
        params: { belegId: documentId },
        body: { status },
      }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalAngebotsstatusSetzen, e);
    },
  });
}

export async function convertOffer(shownClientId: string, documentId: string) {
  return taxone({
    shownClientId,
    parse: () => eingabe(Beleg, { params: { belegId: documentId } }),
    aufruf: async (dienst, e) => ({
      data: (await dienst.rufe(ENDPUNKTE.portalAngebotUmwandeln, e)).daten,
    }),
  });
}

export async function duplicate(
  shownClientId: string,
  documentId: string,
  kind?: 'invoice' | 'offer',
) {
  return taxone({
    shownClientId,
    parse: () =>
      eingabe(BelegMit(KopieBodySchema), {
        params: { belegId: documentId },
        body: kind === undefined ? {} : { kind },
      }),
    aufruf: async (dienst, e) => ({
      data: (await dienst.rufe(ENDPUNKTE.portalBelegKopieren, e)).daten,
    }),
  });
}

export async function correctCancelled(shownClientId: string, documentId: string) {
  return taxone({
    shownClientId,
    parse: () => eingabe(Beleg, { params: { belegId: documentId } }),
    aufruf: async (dienst, e) => ({
      data: (await dienst.rufe(ENDPUNKTE.portalStornierteNeuSchreiben, e)).daten,
    }),
  });
}

export async function markRefunded(
  shownClientId: string,
  documentId: string,
  refundedAt: string | null,
) {
  return taxone({
    shownClientId,
    parse: () =>
      eingabe(BelegMit(RueckzahlungBodySchema), {
        params: { belegId: documentId },
        body: { refundedAt },
      }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalRueckzahlungSetzen, e);
    },
  });
}

export async function assignPayment(
  shownClientId: string,
  documentId: string,
  invoiceId: string | null,
) {
  return taxone({
    shownClientId,
    parse: () =>
      eingabe(BelegMit(ZahlungszuordnungBodySchema), {
        params: { belegId: documentId },
        body: { invoiceId },
      }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalZahlungZuordnen, e);
    },
  });
}

// ----- Serien und Monatslauf -------------------------------------------------------

export async function saveSeriesFromDocument(shownClientId: string, documentId: string) {
  return taxone({
    shownClientId,
    parse: () => eingabe(Beleg, { params: { belegId: documentId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalSerieAnlegen, e);
    },
  });
}

export async function stopSeries(shownClientId: string, seriesId: string) {
  return taxone({
    shownClientId,
    parse: () => eingabe(Serie, { params: { serieId: seriesId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalSerieBeenden, e);
    },
  });
}

/**
 * Ein Block des Monatslaufs (FP-A8-01): Was der Aufruf nicht geschafft hat, nennt
 * `remaining`. Die Ansicht gibt es als `ids` zurück, höchstens `MAX_LAUF_IDS` je
 * Aufruf, bis nichts mehr ansteht; dasselbe gilt beim Ausstellen.
 */
export async function prepareMonth(
  shownClientId: string,
  input: { month: string; ids?: string[] },
) {
  return taxone({
    shownClientId,
    limit: checkPortalRunLimit,
    parse: () => eingabe(MonatBodySchema, jsonWert(input)),
    aufruf: async (dienst, body) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.portalMonatVorbereiten, { body });
      return { data: alsAntwort('portalMonatVorbereiten', daten) };
    },
  });
}

export async function issueDrafts(shownClientId: string, input: { ids: string[] }) {
  return taxone({
    shownClientId,
    limit: checkPortalRunLimit,
    parse: () => eingabe(IdsBodySchema, jsonWert(input)),
    aufruf: async (dienst, body) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.portalEntwuerfeAusstellen, { body });
      return { data: alsAntwort('portalEntwuerfeAusstellen', daten) };
    },
  });
}

/** Versand per E-Mail bietet die Konsole für taxone nicht an. */
export async function sendDocument(shownClientId: string, _documentId: string) {
  return taxoneAbsage(shownClientId, TAXONE_TEXTE.nichtVerfuegbar);
}

export async function sendDocuments(shownClientId: string, _input: { ids: string[] }) {
  return taxoneAbsage(shownClientId, TAXONE_TEXTE.nichtVerfuegbar);
}
