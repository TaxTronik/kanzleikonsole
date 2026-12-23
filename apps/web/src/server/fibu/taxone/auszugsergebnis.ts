import 'server-only';

// =============================================================================
// Text zum Ergebnis eines Belegs, den fibu angenommen hat (FP-A7-17)
// Fachkatalog: FIBU-NACHWEIS-001 (Konsole); im Dienst FIBU-BANK-001 (ungeprüfte
// Entwürfe)
//
// Mit 200 kann fibu einen Kontoauszug abweisen, weil es an der Datei liegt
// (`abgewiesen`), oder zu einem Beleg einen Hinweis geben. Der Worker hält beides
// an der Bindung fest. Abweisungen zeigt die Konsole mit festen Texten je Code: denen
// des vendorten taxone-Kerns, die auch die Vorprüfung beim Hochladen nennt. Der Hinweis
// ist nach dem Vertrag Text für die Mandantin; er erscheint als eine bereinigte Zeile.
// =============================================================================

import { bankRefusalText } from '@taxone/core';
import type { AUSZUG_ABWEISUNGEN } from '@taxtronik/fibu-contract';
import { bereinigteMeldung } from './meldung';

export type AuszugAbweisung = (typeof AUSZUG_ABWEISUNGEN)[number];

export const AUSZUG_ABWEISUNG_TEXTE: Readonly<Record<AuszugAbweisung, string>> = {
  ZU_GROSS: bankRefusalText('bytes'),
  ZU_VIELE_BUCHUNGEN: bankRefusalText('lines'),
  UNLESBAR: bankRefusalText('unreadable'),
  FORMAT_UNBEKANNT: bankRefusalText('format'),
  MEHRERE_KONTEN:
    'Der Kontoauszug enthält Buchungen mehrerer Konten oder nennt nicht zu jeder Buchung das Konto. Bitte laden Sie je Konto einen eigenen Auszug herunter.',
};

const UNBEKANNT = 'Die Finanzbuchführung hat den Kontoauszug nicht übernommen.';

/** Text zum Ergebnis; `null`, wenn fibu nichts zu sagen hatte. */
export function auszugsergebnisText(
  abgewiesen: string | null,
  hinweis: string | null,
): string | null {
  if (abgewiesen === null) return bereinigteMeldung(hinweis);
  return Object.hasOwn(AUSZUG_ABWEISUNG_TEXTE, abgewiesen)
    ? AUSZUG_ABWEISUNG_TEXTE[abgewiesen as AuszugAbweisung]
    : (bereinigteMeldung(hinweis) ?? UNBEKANNT);
}
