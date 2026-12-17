// =============================================================================
// Zod-Schemata für die Antworten der eric-bridge.
//
// Die Bridge ist ein interner Dienst, aber die Antworten werden trotzdem
// validiert (Muster Risk-Layer): Versions-Drift zwischen Bridge und App fällt
// so sofort als Schema-Fehler auf statt als stilles undefined.
// =============================================================================

import { z } from 'zod';

/** `GET /healthz` — Betriebszustand der Bridge (ohne Token abrufbar). */
export const BridgeHealthSchema = z.object({
  ok: z.boolean(),
  eric: z.enum(['geladen', 'fehlt']),
  cert: z.enum(['konfiguriert', 'fehlt']),
  herstellerId: z.enum(['konfiguriert', 'fehlt']),
});
export type BridgeHealth = z.infer<typeof BridgeHealthSchema>;

/** `POST /v1/validate` — lokale Validierung (Stufe 1, kein Serverkontakt). */
export const ValidateResponseSchema = z.object({
  ok: z.boolean(),
  returnCode: z.number().int(),
  result: z.string().nullable(),
  errorText: z.string().nullable(),
});
export type ValidateResponse = z.infer<typeof ValidateResponseSchema>;

/**
 * `POST /v1/abfrage` / `POST /v1/kontoabfrage` — authentifizierte Abfrage
 * (Stufe 2). `phase: 'transferheader'` markiert Fehler VOR dem Serverkontakt.
 */
export const AbfrageResponseSchema = z.object({
  ok: z.boolean(),
  returnCode: z.number().int(),
  phase: z.literal('transferheader').optional(),
  result: z.string().nullable(),
  serverantwort: z.string().nullable().optional(),
  errorText: z.string().nullable(),
});
export type AbfrageResponse = z.infer<typeof AbfrageResponseSchema>;

/** Antwort der Kontoabfrage: zusätzlich das NutzdatenTicket (Audit/GoBD-Bezug). */
export const KontoabfrageResponseSchema = AbfrageResponseSchema.extend({
  nutzdatenTicket: z.string(),
});
export type KontoabfrageResponse = z.infer<typeof KontoabfrageResponseSchema>;

// --- Eingaben der Kontoabfrage (strukturiert, kein Schema-Wissen nötig) ------

/** Steuerarten der Kontoabfrage. `alle` ist nur bei der I-Abfrage zulässig. */
export const KontoSteuerartSchema = z.enum(['ESt', 'KSt', 'USt', 'LSt', 'GewSt', 'ZaSt', 'KapESt']);
export type KontoSteuerart = z.infer<typeof KontoSteuerartSchema>;

const Steuernummer13 = z
  .string()
  .regex(/^[0-9]{13}$/, 'Steuernummer im 13-stelligen ELSTER-Format erwartet');

/** Plausibles Veranlagungs-/Wertstellungsjahr — verhindert `0000`/Tippfehler. */
const MIN_STEUERJAHR = 1990;
const MAX_STEUERJAHR = 2100;

/**
 * Prüft einen `TTMMJJJJ`-String auf einen ECHTEN Kalendertag (nicht nur 8
 * Ziffern): sonst reicht `31022026`/`99999999` bis zur kostenpflichtigen
 * ELSTER-Clearingstelle durch. Monat 01–12, Tag 01–letzterMonatstag,
 * Jahr im plausiblen Bereich.
 */
function isValidTtmmjjjj(s: string): boolean {
  if (!/^[0-9]{8}$/.test(s)) return false;
  const tt = Number(s.slice(0, 2));
  const mm = Number(s.slice(2, 4));
  const jjjj = Number(s.slice(4, 8));
  if (jjjj < MIN_STEUERJAHR || jjjj > MAX_STEUERJAHR) return false;
  if (mm < 1 || mm > 12) return false;
  // Schaltjahr-korrekt über UTC-Date-Rollover: gültiger Tag ⇒ Date bleibt gleich.
  const d = new Date(Date.UTC(jjjj, mm - 1, tt));
  return d.getUTCFullYear() === jjjj && d.getUTCMonth() === mm - 1 && d.getUTCDate() === tt;
}

/** I-Abfrage: Istbuchungen ab/zu einem Wertstellungsdatum. */
export const IstAbfrageSchema = z.object({
  art: z.literal('I'),
  steuernummer: Steuernummer13,
  steuerart: z.union([KontoSteuerartSchema, z.literal('alle')]),
  /** TTMMJJJJ — echter Kalendertag, nicht nur 8 Ziffern. */
  wertstellungsdatum: z
    .string()
    .refine(isValidTtmmjjjj, 'Wertstellungsdatum ist kein gültiger Kalendertag (Format TTMMJJJJ)'),
  /** 'J' = genau dieses Datum, 'V' = ab diesem Datum. */
  wertstellungsdatumOption: z.enum(['J', 'V']),
});

/** O-Abfrage: offene Beträge. */
export const OffeneBetraegeAbfrageSchema = z.object({
  art: z.literal('O'),
  steuernummer: Steuernummer13,
});

/** ZS-Abfrage: Sollstellungen eines Jahres — der TaxTronik-Kernfall. */
export const SollstellungenAbfrageSchema = z.object({
  art: z.literal('ZS'),
  steuernummer: Steuernummer13,
  steuerart: KontoSteuerartSchema,
  /** Vierstelliges, plausibles Jahr (nicht `0000`). */
  zeitraum: z
    .string()
    .regex(/^[0-9]{4}$/, 'Zeitraum muss ein vierstelliges Jahr sein')
    .refine((y) => {
      const n = Number(y);
      return n >= MIN_STEUERJAHR && n <= MAX_STEUERJAHR;
    }, `Zeitraum-Jahr muss zwischen ${MIN_STEUERJAHR} und ${MAX_STEUERJAHR} liegen`),
});

export const KontoabfrageTeilSchema = z.discriminatedUnion('art', [
  IstAbfrageSchema,
  OffeneBetraegeAbfrageSchema,
  SollstellungenAbfrageSchema,
]);
export type KontoabfrageTeil = z.infer<typeof KontoabfrageTeilSchema>;

// --- Steueranmeldungen (UStVA, Sondervorauszahlung) ---------------------------
//
// FIBU-ELSTER-USTVA-001: Die Konsole schickt nur strukturierte Angaben nach den
// öffentlichen Formularnummern; Datenteil, Kennzahl 09 (Hersteller-ID) und
// TransferHeader entstehen in der Bridge. Formate hier sind die Zahlformate des
// Vordrucks (volle Euro bzw. Euro und Cent), kein Schemawissen.

/** UStVA = Voranmeldung, SVZ = Anmeldung der Sondervorauszahlung. */
export const UstvaArtSchema = z.enum(['UStVA', 'SVZ']);
export type UstvaArt = z.infer<typeof UstvaArtSchema>;

/** Kennzahl → Wert: volle Euro (`"1000"`, `"-5"`), Euro und Cent (`"154.00"`) oder `"1"`. */
export const UstvaKennzahlenSchema = z.record(
  z.string().regex(/^[0-9]{2}$/, 'Kennzahl zweistellig'),
  z
    .string()
    .regex(/^(0|-?[1-9][0-9]{0,12})(\.[0-9]{2})?$|^-?0\.[0-9]{2}$/, 'Zahlformat der Kennzahl')
    .refine((value) => value !== '-0.00', 'kein negatives Null'),
);

/** Steuerzeichen (U+0000–U+001F, U+007F) und Markup-Zeichen sind unzulässig. */
function plainText(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (code < 0x20 || code === 0x7f || char === '<' || char === '>' || char === '&') return false;
  }
  return true;
}

const Text = (max: number) =>
  z.string().trim().min(1).max(max).refine(plainText, 'unzulässige Zeichen');

export const UstvaDatenLieferantSchema = z.object({
  name: Text(45),
  strasse: Text(30),
  plz: Text(12),
  ort: Text(30),
  telefon: Text(20).optional(),
  email: Text(70).optional(),
});
export type UstvaDatenLieferant = z.infer<typeof UstvaDatenLieferantSchema>;

export const UstvaUnternehmerSchema = z.object({
  bezeichnung: Text(50),
  strasse: Text(33),
  plz: z.string().regex(/^[0-9]{5}$/),
  ort: Text(34),
});
export type UstvaUnternehmer = z.infer<typeof UstvaUnternehmerSchema>;

export const UstvaAngabenSchema = z
  .object({
    art: UstvaArtSchema,
    /** `JJJJ-MM` oder `JJJJ-Qn` (UStVA) bzw. `JJJJ` (SVZ). */
    periode: z.string().regex(/^[0-9]{4}(-(0[1-9]|1[0-2]|Q[1-4]))?$/),
    steuernummer: z.string().regex(/^[0-9]{4}0[0-9]{8}$/, 'Steuernummer im ELSTER-Format'),
    kennzahlen: UstvaKennzahlenSchema,
    datenLieferant: UstvaDatenLieferantSchema,
    unternehmer: UstvaUnternehmerSchema.optional(),
    /** JJJJMMTT, Berliner Kalendertag der Erstellung. */
    erstellungsdatum: z.string().regex(/^[0-9]{8}$/),
  })
  .strict()
  .refine((angaben) => (angaben.art === 'UStVA') === angaben.periode.includes('-'), {
    message: 'UStVA braucht Monat oder Quartal, SVZ ein Jahr',
    path: ['periode'],
  });
export type UstvaAngaben = z.infer<typeof UstvaAngabenSchema>;

export const UstvaMeldungSchema = z.object({
  art: z.enum(['FEHLER', 'HINWEIS']),
  regel: z.string().nullable(),
  fehlerId: z.string().nullable(),
  feld: z.string().nullable(),
  text: z.string().nullable(),
});
export type UstvaMeldung = z.infer<typeof UstvaMeldungSchema>;

/** `POST /v1/ustva` — lokale Validierung oder Testversand. */
export const UstvaResponseSchema = z.object({
  ok: z.boolean(),
  returnCode: z.number().int(),
  phase: z.literal('transferheader').optional(),
  errorText: z.string().nullable(),
  result: z.string().nullable(),
  serverantwort: z.string().nullable().optional(),
  meldungen: z.array(UstvaMeldungSchema),
  modus: z.enum(['validieren', 'testversand']),
  datenartVersion: z.string(),
  nutzdatenTicket: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
});
export type UstvaResponse = z.infer<typeof UstvaResponseSchema>;
