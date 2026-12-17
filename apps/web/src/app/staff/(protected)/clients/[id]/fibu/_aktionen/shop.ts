'use server';

// =============================================================================
// Server-Actions der Shop-Anbindung (Protokoll hk-fibu-feed/1; F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-SHOP-FEED-001,
// FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, shop-feed-actions.ts):
// configureShopEndpointAction, unblockShopCursorAction,
// requestShopFeedRunAction. Einrichten und Entsperren verlangen laut Vertrag
// die erneute Anmeldung FIBU_SETTINGS (`stp` von `shopAnbindungSetzen` und
// `shopEntsperren`); Abruf und Tagesabgleich nicht. Rechte (verwalten bzw.
// buchen), Sperre und Auftrag prüft und führt fibu; Client-Schlüssel und
// HMAC-Geheimnisse liegen beim Worker von fibu, die Konsole übermittelt nur
// öffentliches Material.
//
// Abweichung vom Quellstand: Das Modul-Gate ist `fibu` allein. Ein eigenes
// Modul `fibuShopFeed` führt die Konsole nicht mehr (Bericht F6).
// =============================================================================

import {
  ENDPUNKTE,
  ShopAbrufBodySchema,
  ShopAnbindungBodySchema,
  ShopEntsperrenBodySchema,
} from '@taxtronik/fibu-contract';
import { parseActionInput } from '@/server/actions/form-data';
import { fibuKanzleiAktion } from '@/server/fibu/aktion';

/** Shop-Anbindung einrichten oder eine neue Revision schreiben. */
export async function shopAnbindungSetzenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: 'FIBU_SETTINGS',
    parse: () => parseActionInput(ShopAnbindungBodySchema, input),
    aufruf: async (dienst, daten) =>
      (await dienst.rufe(ENDPUNKTE.shopAnbindungSetzen, { body: daten })).daten,
  });
}

/** Sperre des Shop-Feeds aufheben (Begründung Pflicht). */
export async function shopEntsperrenAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    erneuteAnmeldung: 'FIBU_SETTINGS',
    parse: () => parseActionInput(ShopEntsperrenBodySchema, input),
    aufruf: async (dienst, daten) =>
      (await dienst.rufe(ENDPUNKTE.shopEntsperren, { body: daten })).daten,
  });
}

/** Abruf (PULL) oder Tagesabgleich (RECONCILE) beim Worker von fibu anfordern. */
export async function shopAbrufAnfordernAction(mandantId: string, input: unknown) {
  return fibuKanzleiAktion({
    mandantId,
    parse: () => parseActionInput(ShopAbrufBodySchema, input),
    aufruf: async (dienst, daten) =>
      (await dienst.rufe(ENDPUNKTE.shopAbrufAnfordern, { body: daten })).daten,
  });
}
