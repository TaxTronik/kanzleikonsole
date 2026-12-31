// =============================================================================
// Antwortumschlag und Fehlercodes, unabhängig vom Dienst (ADR 0001, Abschnitt 7).
//
// Statuscodes, Fehlerobjekt, Antwortumschlag und Basisklasse des
// Dienstfehlers über zwei feste Grundlisten: Verweigerungsgründe (`403`) und
// Konfliktgründe (`409`). Die Listen eines Dienstes und die daran gebundenen
// Schemas stehen in seiner `fehler.ts`. Andere Dienste (fibu) übernehmen diese
// Datei als vendorte Kopie; deshalb importiert sie nur zod.
// =============================================================================

import { z } from 'zod';

export const FEHLER_STATUS = {
  UNGUELTIG: 400,
  NICHT_AUTHENTIFIZIERT: 401,
  NICHT_BERECHTIGT: 403,
  /**
   * Token und Signatur sind gültig, aber der Aufrufer darf das nicht: Sein
   * Schlüssel ist für diese Akteursart nicht zugelassen, Token und Schlüssel
   * gehören verschiedenen Aufrufern, oder der Endpunkt steht ihm nicht offen
   * (ADR 0001 §3.5). Ein Einrichtungsfehler oder Missbrauch, nie ein fehlendes
   * Recht der Person; ohne `grund`, der genaue Anlass steht nur im Log.
   */
  ZUGANG_NICHT_ZUGELASSEN: 403,
  NICHT_GEFUNDEN: 404,
  /** Pfad bekannt, Methode nicht (auch OPTIONS/HEAD); Antwort mit `Allow`. */
  METHODE_NICHT_ERLAUBT: 405,
  KONFLIKT: 409,
  ZU_GROSS: 413,
  INTERN: 500,
  /**
   * Die Anfrage endete an einem Zeitlimit der Datenbank (zu lange auf eine
   * Sperre oder eine freie Verbindung gewartet, Anweisung oder Transaktion zu
   * lange; ADR 0001 §4). Nichts wurde geändert; später erneut versuchen.
   */
  ZEITLIMIT: 503,
} as const;

export type FehlerCode = keyof typeof FEHLER_STATUS;

/** Feste, nie leere Liste maschinenlesbarer Gründe (nie Freitext). */
export type GrundListe<G extends string> = readonly [G, ...G[]];

/** Die beiden Grundlisten eines Dienstes. */
export interface FehlerGruende<G extends string, K extends string> {
  /** Gründe eines `403 NICHT_BERECHTIGT`. */
  verweigerungen: GrundListe<G>;
  /** Gründe eines `409 KONFLIKT`. */
  konflikte: GrundListe<K>;
}

/**
 * Fehlerobjekt im Antwortumschlag über die Grundlisten eines Dienstes.
 * `grund` steht genau bei `NICHT_BERECHTIGT` (dort Pflicht) und fehlt bei
 * jedem anderen Code; `konflikt` steht höchstens bei `KONFLIKT`. Wo ein
 * Dienst mehr verlangt (etwa einen Konfliktgrund an jedem `409` eines
 * Endpunkts), verfeinert er das Ergebnis.
 */
export function fehlerSchemaMit<G extends string, K extends string>(gruende: FehlerGruende<G, K>) {
  return z
    .object({
      code: z.enum(Object.keys(FEHLER_STATUS) as [FehlerCode, ...FehlerCode[]]),
      meldung: z.string().max(500).optional(),
      felder: z.record(z.string(), z.array(z.string().max(300)).max(20)).optional(),
      grund: z.enum(gruende.verweigerungen).optional(),
      konflikt: z.enum(gruende.konflikte).optional(),
    })
    .strict()
    .refine((f) => (f.code === 'NICHT_BERECHTIGT') === (f.grund !== undefined), {
      message: 'grund genau bei NICHT_BERECHTIGT',
      path: ['grund'],
    })
    .refine((f) => f.konflikt === undefined || f.code === 'KONFLIKT', {
      message: 'konflikt nur bei KONFLIKT',
      path: ['konflikt'],
    });
}

/** Antwortumschlag: `{ ok: true, daten }` oder `{ ok: false, fehler }`. */
export function umschlagSchema<F extends z.ZodType, T extends z.ZodType>(fehler: F, daten: T) {
  return z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), daten }).strict(),
    z.object({ ok: z.literal(false), fehler }).strict(),
  ]);
}

/**
 * Basisklasse des fachlichen bzw. technischen Fehlers, den ein Dienst in den
 * Antwortumschlag übersetzt. Meldungen sind für Nutzer bestimmt und enthalten
 * keine internen Details (keine IDs fremder Mandanten, keine SQL-Fehler).
 *
 * Der Dienst leitet seine Klasse `DienstFehler` davon ab und gibt seine
 * Grundlisten an. Der Konstruktor weist zur Laufzeit jeden `NICHT_BERECHTIGT`
 * ohne Grund aus der Liste, jeden Grund an einem anderen Code und jeden
 * Konfliktgrund außerhalb von `KONFLIKT` oder der Liste ab (`TypeError`, im
 * Dienst `500 INTERN` – fail closed).
 */
export class DienstFehlerBasis<G extends string, K extends string> extends Error {
  readonly code: FehlerCode;
  readonly felder: Record<string, string[]> | undefined;
  /** Maschinenlesbarer Grund; genau bei `NICHT_BERECHTIGT` gesetzt. */
  readonly grund: G | undefined;
  /** Maschinenlesbarer Konfliktgrund; nur bei `KONFLIKT`. */
  readonly konflikt: K | undefined;

  protected constructor(
    gruende: FehlerGruende<G, K>,
    code: FehlerCode,
    meldung?: string,
    felder?: Record<string, string[]>,
    grund?: G,
    konflikt?: K,
  ) {
    super(meldung ?? code);
    const mitGrund = grund !== undefined;
    if (
      (code === 'NICHT_BERECHTIGT') !== mitGrund ||
      (mitGrund && !(gruende.verweigerungen as readonly unknown[]).includes(grund))
    ) {
      throw new TypeError('DienstFehler: Verweigerungsgrund genau bei NICHT_BERECHTIGT');
    }
    if (
      konflikt !== undefined &&
      (code !== 'KONFLIKT' || !(gruende.konflikte as readonly unknown[]).includes(konflikt))
    ) {
      throw new TypeError('DienstFehler: Konfliktgrund nur bei KONFLIKT, aus der festen Liste');
    }
    this.name = 'DienstFehler';
    this.code = code;
    this.felder = felder;
    this.grund = grund;
    this.konflikt = konflikt;
  }

  get status(): number {
    return FEHLER_STATUS[this.code];
  }
}
