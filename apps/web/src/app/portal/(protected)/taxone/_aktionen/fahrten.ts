'use server';

// =============================================================================
// taxone im Portal: Fahrten (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001; im Dienst FIBU-TRAVEL-001
//
// Je Vorgang ein `portal*`-Endpunkt über `taxone()` (./rahmen.ts). Einen
// Streckendienst hat die Konsole nicht; die Entfernung trägt die Mandantin
// einmal ein. Quellstand: 76ca3380, portal/(protected)/taxone/actions.ts,
// Abschnitt „Fahrten“.
// =============================================================================

import type {
  DriveCompleteInput,
  DriveInput,
  PlaceInput,
  TravelStatementInput,
  TripInput,
} from '@taxone/core';
import { ENDPUNKTE, UuidSchema } from '@taxtronik/fibu-contract';
import { z } from 'zod';
import { taxoneEingabe, TAXONE_TEXTE } from '@/server/fibu/taxone/aktion';
import { alsAntwort } from '@/server/fibu/taxone/sichten';
import { eingabe, taxone, taxoneAbsage } from './rahmen';

const Fahrt = z.object({ params: z.object({ fahrtId: UuidSchema }).strict() }).strict();

export async function saveTrip(shownClientId: string, input: TripInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => ({
      data: (await dienst.rufe(ENDPUNKTE.portalFahrtSpeichern, { body })).daten,
    }),
  });
}

export async function deleteTrip(shownClientId: string, tripId: string) {
  return taxone({
    shownClientId,
    parse: () => eingabe(Fahrt, { params: { fahrtId: tripId } }),
    aufruf: async (dienst, e) => {
      await dienst.rufe(ENDPUNKTE.portalFahrtLoeschen, e);
    },
  });
}

export async function savePlace(shownClientId: string, input: PlaceInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.portalOrtSpeichern, { body });
      return { data: alsAntwort('portalOrtSpeichern', daten) };
    },
  });
}

export async function startDrive(shownClientId: string, input: DriveInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.portalFahrtBeginnen, { body });
      return { data: alsAntwort('portalFahrtBeginnen', daten) };
    },
  });
}

export async function cancelDrive(shownClientId: string) {
  return taxone({
    shownClientId,
    aufruf: async (dienst) => {
      await dienst.rufe(ENDPUNKTE.portalFahrtAbbrechen);
    },
  });
}

/** „Angekommen“: was taxone über die Fahrt schon weiß. Ändert nichts. */
export async function driveArrival(shownClientId: string, input: DriveInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.portalAnkunftBerechnen, { body });
      return { data: alsAntwort('portalAnkunftBerechnen', daten) };
    },
  });
}

export async function completeDrive(shownClientId: string, input: DriveCompleteInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => ({
      data: (await dienst.rufe(ENDPUNKTE.portalFahrtAbschliessen, { body })).daten,
    }),
  });
}

/** Einen Streckendienst hat die Konsole nicht. */
export async function lookupDistance(
  shownClientId: string,
  _fromPlaceId: string,
  _toPlaceId: string,
) {
  return taxoneAbsage(shownClientId, TAXONE_TEXTE.nichtVerfuegbar);
}

export async function issueTravelStatement(shownClientId: string, input?: TravelStatementInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input ?? {}),
    aufruf: async (dienst, body) => ({
      data: (await dienst.rufe(ENDPUNKTE.portalFahrtabrechnungAusstellen, { body })).daten,
    }),
  });
}
