// =============================================================================
// Erneute Anmeldung (Step-up) an der Grenze Konsole → fibu
// Fachkatalog: FIBU-POST-STEPUP-001 (ungeprüfter Entwurf)
//
// Die Konsole prüft und verbraucht die erneute Anmeldung (Tabelle
// `staff_step_up_grant` der Konsole) und schreibt das Ergebnis als Claim `stp`
// in die Akteursbestätigung (ADR 0001 §3.2). fibu prüft nur noch, ob der
// Endpunkt eine erneute Anmeldung verlangt, ob die Aktion passt und ob sie
// frisch ist; jede Freigabe-ID nimmt der Dienst nur einmal an (wie `jti`).
//
// Die Schlüssel sind dieselben sieben wie im Katalog der Konsole
// (`apps/web/src/lib/step-up-catalog.ts` auf `feat/fibu-modul`, 76ca3380). Diese
// Datei ist ab F3a ihre eine Quelle: Die Konsole übernimmt Schlüssel,
// Bezeichnung und Regelbezug mit dem vendorten Vertrag (F5).
// =============================================================================

/** Aktionen mit erneuter Anmeldung; Bezeichnung für Dialog und Audit der Konsole. */
export const STP_AKTIONEN = Object.freeze({
  FIBU_BATCH_POST: Object.freeze({
    bezeichnung: 'Buchungsstapel festschreiben',
    regeln: Object.freeze(['FIBU-POST-STEPUP-001']),
  }),
  FIBU_REVERSAL: Object.freeze({
    bezeichnung: 'Festgeschriebene Buchung stornieren',
    regeln: Object.freeze(['FIBU-POST-STEPUP-001']),
  }),
  FIBU_PERIOD_CORRECTION: Object.freeze({
    bezeichnung: 'Gesperrten Zeitraum korrigieren',
    regeln: Object.freeze(['FIBU-POST-STEPUP-001']),
  }),
  FIBU_SETTINGS: Object.freeze({
    bezeichnung: 'Steuer- und DATEV-Einstellungen ändern',
    regeln: Object.freeze(['FIBU-POST-STEPUP-001']),
  }),
  FIBU_EXPORT: Object.freeze({
    bezeichnung: 'Buchhaltungsdaten exportieren',
    regeln: Object.freeze(['FIBU-POST-STEPUP-001']),
  }),
  FIBU_ELSTER_SUBMIT: Object.freeze({
    bezeichnung: 'Umsatzsteuer-Voranmeldung an ELSTER geben',
    // FIBU-ELSTER-USTVA-001 liegt im Katalog der Konsole (SCOPE.md, Abschnitt 8).
    regeln: Object.freeze(['FIBU-POST-STEPUP-001', 'FIBU-ELSTER-USTVA-001']),
  }),
  FIBU_AUDITOR_GRANT: Object.freeze({
    bezeichnung: 'Prüferzugang vergeben',
    regeln: Object.freeze(['FIBU-POST-STEPUP-001', 'FIBU-AUDITOR-ACCESS-001']),
  }),
} as const);

export type StpAktion = keyof typeof STP_AKTIONEN;

export const STP_AKTION_SCHLUESSEL = Object.freeze(
  Object.keys(STP_AKTIONEN) as StpAktion[],
) as readonly StpAktion[];

export function istStpAktion(wert: unknown): wert is StpAktion {
  return typeof wert === 'string' && Object.prototype.hasOwnProperty.call(STP_AKTIONEN, wert);
}

/**
 * Höchstes Alter der erneuten Anmeldung beim Ausstellen der Bestätigung
 * (`iat - stp.zt`), in Sekunden: die fünf Minuten der Bestätigung in der
 * Konsole (FIBU-POST-STEPUP-001, „gilt fünf Minuten“).
 */
export const STP_MAX_ALTER_S = 300;
