// =============================================================================
// Mandant, für den eine Portalseite angezeigt wird.
//
// Die Portal-Sitzung gilt für alle Tabs. Wechselt eine Person mit mehreren
// Mandaten in einem zweiten Tab das Profil, zeigt der erste weiter den alten
// Mandanten. Neuanlagen ohne Bezug auf einen vorhandenen Vorgang senden deshalb
// den angezeigten Mandanten mit; der Server vergleicht ihn mit der Sitzung und
// bestimmt daraus nie, für wen geschrieben wird.
// =============================================================================

export const SHOWN_CLIENT_FIELD = 'shownClientId';

/** Angezeigter Mandant eines Formulars; `null`, wenn die Seite keinen mitsendet. */
export function shownClientOf(form: FormData): FormDataEntryValue | null {
  return form.get(SHOWN_CLIENT_FIELD);
}

export const PROFILE_SWITCHED =
  'Das Mandantenprofil wurde inzwischen gewechselt. Es wurde nichts gespeichert. Bitte laden Sie die Seite neu.';
