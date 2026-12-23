import 'server-only';

// =============================================================================
// Hinweis der Mandantin, wenn für Kontoauszüge kein Bankkonto feststeht (FP-A7-16)
// Fachkatalog: FIBU-NACHWEIS-001 (Konsole); im Dienst FIBU-PORTAL-001,
// FIBU-BANK-001 (ungeprüfte Entwürfe)
//
// `portalAuszugskontoLesen` nennt den Stand: `FEHLT` (kein Bankkonto) und
// `MEHRDEUTIG` (mehrere, keines das Standardkonto) beantwortet fibu beim Einlesen mit
// 409 BANKKONTO_FEHLT. Einrichten kann es nur die Kanzlei. Der Hinweis steht vor dem
// Hochladen über „Start“ und „Belege“ und in der Antwort auf einen Kontoauszug; die
// Datei nimmt die Konsole trotzdem an, die Kanzlei übergibt sie nach der Einrichtung.
// =============================================================================

import type { AUSZUGSKONTO_STAENDE } from '@taxtronik/fibu-contract';

export type Auszugskontostand = (typeof AUSZUGSKONTO_STAENDE)[number];

const JE_STAND: Readonly<Record<Auszugskontostand, string | null>> = {
  VORHANDEN: null,
  FEHLT:
    'Ihre Kanzlei muss erst das Bankkonto einrichten. Einen Kontoauszug können Sie schon hochladen; Ihre Kanzlei übernimmt ihn danach.',
  MEHRDEUTIG:
    'Ihre Kanzlei muss erst festlegen, in welches Bankkonto Ihre Kontoauszüge kommen. Einen Kontoauszug können Sie schon hochladen; Ihre Kanzlei übernimmt ihn danach.',
};

const NACH_DEM_HOCHLADEN: Readonly<Record<Auszugskontostand, string | null>> = {
  VORHANDEN: null,
  FEHLT:
    'Den Kontoauszug übernimmt Ihre Kanzlei, sobald sie das Bankkonto eingerichtet hat. Bitte laden Sie ihn nicht noch einmal hoch.',
  MEHRDEUTIG:
    'Den Kontoauszug übernimmt Ihre Kanzlei, sobald sie das Bankkonto dafür festgelegt hat. Bitte laden Sie ihn nicht noch einmal hoch.',
};

/** Hinweis vor dem Hochladen; `null` ohne Anlass oder wenn der Stand nicht zu lesen war. */
export function auszugskontoHinweis(stand: Auszugskontostand | null): string | null {
  return stand === null ? null : JE_STAND[stand];
}

/** Zusatz zur Antwort auf einen gerade angenommenen Kontoauszug. */
export function auszugskontoZusatz(stand: Auszugskontostand | null): string | null {
  return stand === null ? null : NACH_DEM_HOCHLADEN[stand];
}
