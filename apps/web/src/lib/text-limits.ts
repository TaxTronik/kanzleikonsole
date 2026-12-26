// =============================================================================
// Höchstlängen für Texteingaben: eine Quelle für die Prüfung auf dem Server
// (`z.string().max(…)`) und das Eingabefeld (`maxLength`). Ohne gemeinsame
// Quelle nimmt das Feld einen Text an, den der Server danach ablehnt.
//
// `maxLength` begrenzt nur das Tippen. Vorbelegte Werte gehören deshalb vor dem
// Einsetzen gekürzt (`clipText`), und die Feldfehler des Servers bleiben sichtbar.
// =============================================================================

/** Stammdaten des Mandanten: Kanzlei, Portal und GwG-Selbstauskunft. */
export const CLIENT_TEXT_LIMITS = {
  name: 255,
  street: 255,
  postalCode: 20,
  city: 100,
  countryIso: 2,
  invoiceEmail: 255,
  datevNo: 50,
  addisonNo: 50,
  internalNotes: 10_000,
} as const;

/** Nachricht zur Stammdaten-Änderung im Portal. */
export const MASTER_CHANGE_NOTE_LIMIT = 500;

/** Stammdaten in der GwG-Selbstauskunft; vorbelegt aus dem Mandanten. */
export const GWG_ONBOARDING_MASTER_LIMITS = {
  companyName: CLIENT_TEXT_LIMITS.name,
  street: CLIENT_TEXT_LIMITS.street,
  postalCode: CLIENT_TEXT_LIMITS.postalCode,
  city: CLIENT_TEXT_LIMITS.city,
  countryIso: 10,
} as const;

/** Angaben je Person in der GwG-Selbstauskunft (Zwischenstand und Einreichung). */
export const GWG_ONBOARDING_PERSON_LIMITS = {
  fullName: 200,
  birthPlace: 200,
  nationality: 50,
  street: 255,
  postalCode: 20,
  city: 100,
  countryIso: 10,
  sharePercent: 50,
  idNumber: 100,
  idIssuedBy: 200,
} as const;

/** Unterschrift und Dateiname in der GwG-Selbstauskunft. */
export const GWG_ONBOARDING_SIGNATURE_LIMIT = 300;
export const GWG_ONBOARDING_FILE_NAME_LIMIT = 255;

/** Subsumtion: Markierungen, Definitionen und Rechercheaufträge. */
export const SUBSUMTION_TEXT_LIMITS = {
  sourceText: 200_000,
  title: 200,
  begriff: 200,
  label: 100,
  kontrolle: 2_000,
  notiz: 4_000,
  norm: 200,
  definition: 8_000,
  snippet: 4_000,
  prompt: 8_000,
  templateTitle: 120,
  finalText: 40_000,
  // Rechtsfrage, Normanker und Governance-Typ der Vorschau. Platzhalter können
  // länger sein als das Original; die Grenze liegt deshalb über `begriff`/`norm`.
  finalField: 2_000,
} as const;

/** Position einer selbst erstellten Rechnung. */
export const INVOICE_POSITION_LIMITS = { description: 500, unit: 50 } as const;

/** Begründung bei der Ablehnung eines Urlaubsantrags. */
export const VACATION_DECISION_NOTE_LIMIT = 1000;

/** Notizen zu einem Bescheid. */
export const NOTICE_REVIEW_NOTES_LIMIT = 10_000;

/** Kürzt einen Vorschlag auf die Höchstlänge, ohne ein Zeichenpaar zu zerteilen. */
export function clipText(value: string, limit: number): string {
  if (value.length <= limit) return value;
  const clipped = value.slice(0, limit);
  return (/[\uD800-\uDBFF]$/.test(clipped) ? clipped.slice(0, -1) : clipped).trimEnd();
}
