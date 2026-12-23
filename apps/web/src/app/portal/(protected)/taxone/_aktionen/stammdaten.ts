'use server';

// =============================================================================
// taxone im Portal: Kunden, eigene Angaben, Leistungspreise, Rechnungsdesign,
// Einrichtung und Einführung (F6, ADR 0016)
// Fachkatalog: FIBU-PORTAL-001, FIBU-CATALOG-001 (im Dienst)
//
// Je Vorgang ein `portal*`-Endpunkt über `taxone()` (./rahmen.ts). Den Inhalt
// der Eingaben prüft der Kern in fibu; Rahmendaten, gesperrte Kennungen und
// Betriebe weisen Kern und Datenbank in fibu ab. Quellstand: 76ca3380,
// portal/(protected)/taxone/actions.ts, Abschnitte „Stammdaten, Einstellungen,
// Design“ und „Einrichtung und Einführung“.
//
// Logo: Bytes an fibu (`portalLogoSpeichern`, Vertrag `bodyDatei`, höchstens
// MAX_LOGO_BYTES); Art und Pixelgröße prüft der Kern. Name und Art im Kopf
// nur zur Anzeige (fester Name `logo.png`/`logo.jpg`).
//
// Projekte eines Kunden (FP-A8-10): Das Formular schickt die ganze Liste und lässt
// Zeilen ohne Bezeichnung und Aktenzeichen weg; ein gespeichertes Projekt kann man dort
// nur abschließen, nicht entfernen. Fehlt eines in der Eingabe, wurde seine Zeile
// geleert (oder die Seite ist veraltet). fibu entfernte es dann still oder nannte es
// verwendet; hier ist es ein Eingabefehler, bevor etwas gespeichert wird.
// =============================================================================

import type {
  CatalogPriceInput,
  CustomerInput,
  CustomerPageInput,
  CustomerProject,
  DesignInput,
  SettingsInput,
} from '@taxone/core';
import { FibuNichtGefunden } from '@taxtronik/fibu-client';
import {
  ChecklisteBodySchema,
  EinrichtungsschrittBodySchema,
  ENDPUNKTE,
  HinweisBodySchema,
  MAX_LOGO_BYTES,
  MimeSchema,
  UuidSchema,
} from '@taxtronik/fibu-contract';
import { readUploadFile } from '@/server/documents/upload-file';
import type { FibuDienst } from '@/server/fibu/aktion';
import { taxoneEingabe, taxoneFehlschlag, TAXONE_TEXTE } from '@/server/fibu/taxone/aktion';
import { alsAntwort, alsSicht } from '@/server/fibu/taxone/sichten';
import { eingabe, taxone, taxoneSuche } from './rahmen';

// ----- Kunden, eigene Angaben, Preise, Design --------------------------------------

/** Eine Seite der Kundenliste, auf Wunsch mit Suche. */
export async function findCustomers(shownClientId: string, input: CustomerPageInput) {
  return taxoneSuche(shownClientId, 'portalKundenLesen', {
    suche: input?.text,
    seite: input?.page,
  });
}

/** Bezeichnung eines gespeicherten Projekts, das in der Eingabe fehlt (Kopf); sonst `null`. */
async function geleertesProjekt(
  dienst: FibuDienst,
  body: Readonly<Record<string, unknown>>,
): Promise<string | null> {
  const kundeId = UuidSchema.safeParse(body['id']);
  if (!kundeId.success || !Array.isArray(body['projects'])) return null;
  const genannt = new Set(body['projects'].map((projekt) => (projekt as CustomerProject)?.id));
  try {
    const { daten } = await dienst.rufe(ENDPUNKTE.portalKundeLesen, {
      params: { kundeId: kundeId.data },
    });
    const gespeichert = alsSicht('portalKundeLesen', daten).projects ?? [];
    return gespeichert.find((projekt) => !genannt.has(projekt.id))?.label ?? null;
  } catch (fehler) {
    // Den unbekannten Kunden meldet der Kern beim Speichern.
    if (fehler instanceof FibuNichtGefunden) return null;
    throw fehler;
  }
}

export async function saveCustomer(shownClientId: string, input: CustomerInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      const geleert = await geleertesProjekt(dienst, body);
      if (geleert !== null) {
        return taxoneFehlschlag(TAXONE_TEXTE.projektLeer(geleert), 'VALIDATION_ERROR');
      }
      const { daten } = await dienst.rufe(ENDPUNKTE.portalKundeSpeichern, { body });
      return { data: alsAntwort('portalKundeSpeichern', daten) };
    },
  });
}

export async function saveSettings(shownClientId: string, input: SettingsInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      await dienst.rufe(ENDPUNKTE.portalEinstellungenSpeichern, { body });
    },
  });
}

/** Den Preis ihrer Leistungen legt die Mandantin selbst fest (TX1-KAT-003). */
export async function setCatalogPrice(shownClientId: string, input: CatalogPriceInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.portalLeistungspreisSetzen, { body });
      return { data: alsAntwort('portalLeistungspreisSetzen', daten) };
    },
  });
}

export async function saveDesign(shownClientId: string, input: DesignInput) {
  return taxone({
    shownClientId,
    parse: () => taxoneEingabe(input),
    aufruf: async (dienst, body) => {
      await dienst.rufe(ENDPUNKTE.portalDesignSpeichern, { body });
    },
  });
}

const LOGO_NAMEN: Readonly<Record<string, string>> = {
  'image/png': 'logo.png',
  'image/jpeg': 'logo.jpg',
};

/** Logo aus dem Formularfeld `logo` (Kopf). */
export async function saveLogo(shownClientId: string, formData: FormData) {
  return taxone({
    shownClientId,
    aufruf: async (dienst) => {
      const gelesen = await readUploadFile(formData, 'logo', 'portalFormFile', {
        missing: TAXONE_TEXTE.logoFehlt,
        empty: TAXONE_TEXTE.logoFehlt,
        tooLarge: TAXONE_TEXTE.logoZuGross,
      });
      if (!gelesen.ok) return taxoneFehlschlag(gelesen.error, 'VALIDATION_ERROR');
      if (gelesen.bytes.byteLength > MAX_LOGO_BYTES) {
        return taxoneFehlschlag(TAXONE_TEXTE.logoZuGross, 'VALIDATION_ERROR');
      }
      const mime = MimeSchema.safeParse(gelesen.mimeType).success
        ? gelesen.mimeType
        : 'application/octet-stream';
      await dienst.rufe(ENDPUNKTE.portalLogoSpeichern, {
        query: { dateiname: LOGO_NAMEN[mime] ?? 'logo', mime },
        datei: new Uint8Array(gelesen.bytes),
      });
    },
  });
}

export async function removeLogo(shownClientId: string) {
  return taxone({
    shownClientId,
    aufruf: async (dienst) => {
      await dienst.rufe(ENDPUNKTE.portalLogoEntfernen);
    },
  });
}

// ----- Einrichtung und Einführung ---------------------------------------------------

export async function markWelcomeSeen(shownClientId: string) {
  return taxone({
    shownClientId,
    aufruf: async (dienst) => {
      await dienst.rufe(ENDPUNKTE.portalBegruessungGesehen);
    },
  });
}

export async function dismissHint(shownClientId: string, hintId: string) {
  return taxone({
    shownClientId,
    parse: () => eingabe(HinweisBodySchema, { hintId }),
    aufruf: async (dienst, body) => {
      await dienst.rufe(ENDPUNKTE.portalHinweisAusblenden, { body });
    },
  });
}

export async function setSetupStepChecked(shownClientId: string, stepId: string, checked: boolean) {
  return taxone({
    shownClientId,
    parse: () => eingabe(EinrichtungsschrittBodySchema, { stepId, checked }),
    aufruf: async (dienst, body) => {
      await dienst.rufe(ENDPUNKTE.portalEinrichtungsschrittSetzen, { body });
    },
  });
}

export async function setChecklistHidden(shownClientId: string, hidden: boolean) {
  return taxone({
    shownClientId,
    parse: () => eingabe(ChecklisteBodySchema, { hidden }),
    aufruf: async (dienst, body) => {
      await dienst.rufe(ENDPUNKTE.portalChecklisteAusblenden, { body });
    },
  });
}

export async function restartOnboarding(shownClientId: string) {
  return taxone({
    shownClientId,
    aufruf: async (dienst) => {
      await dienst.rufe(ENDPUNKTE.portalEinfuehrungNeustarten);
    },
  });
}
