// =============================================================================
// taxone: Vorgänge der Mandantin im Portal und der betreuenden Stelle
// Fachkatalog: FIBU-PORTAL-001 (ungeprüfter Entwurf)
//
// ADR 0001 §3.8: Die Geschäftslogik von taxone (Kern, Quelle Repo taxone) läuft
// in fibu auf der fibu-Datenbank; die Konsole rendert `@taxone/ui` und ruft je
// Vorgang einen Endpunkt auf. Gebucht und festgeschrieben wird im Portal nie.
//
// Eine Quelle (AGENTS.md): Der taxone-Kern prüft jede Eingabe selbst mit zod
// (`draftSchema`, `customerSchema` … in `packages/core/src/*-service.ts`) und
// liefert seine Sichten als TypeScript-Typen (`DocumentView`, `Overview` …).
// Diese Schemas sind nicht exportiert; eine strenge Kopie hier wäre eine zweite
// Quelle. Bis taxone Eingabe- und Sichtschemas als zod-Modul ohne weitere
// Abhängigkeiten exportiert (Trennung im Bericht F3a beschrieben), tragen die
// Endpunkte mit Kern-Eingaben `TaxoneDatenSchema` (JSON-Objekt mit begrenzter
// Tiefe und Größe) und mit Kern-Sichten `TaxoneSichtSchema` (nur die Tiefe
// begrenzt). Streng geprüft werden hier alle
// Parameter, die die Portal-Aktionen selbst definieren (IDs, Status, Daten,
// Begründungen), und jede Antwort, die nur IDs trägt.
// =============================================================================

import { z } from 'zod';
import {
  einzeilig,
  freitext,
  ganzzahlText,
  gespeichert,
  IsoDatumSchema,
  JahrTextSchema,
  SeiteSchema,
  UuidSchema,
  ZeitpunktSchema,
  mandantPfadMit,
} from './gemeinsam';

/** Höchste Verschachtelungstiefe eines taxone-Objekts (Eingabe und Sicht). */
export const TAXONE_MAX_TIEFE = 12;
/** Höchste Zahl von Schlüsseln bzw. Einträgen je Objekt oder Liste einer Eingabe. */
export const TAXONE_MAX_EINTRAEGE = 5000;
const MAX_SCHLUESSEL = 200;
const MAX_TEXT = 100_000;

type JsonWert = null | boolean | number | string | JsonWert[] | { [k: string]: JsonWert };
type JsonObjekt = { [k: string]: JsonWert };

function einfachesObjekt(wert: object): boolean {
  const prototyp: unknown = Object.getPrototypeOf(wert);
  return prototyp === Object.prototype || prototyp === null;
}

/**
 * Erster Verstoß eines JSON-Baums oder `null`. Ohne Rekursion: Eine tief
 * verschachtelte Anfrage darf den Aufrufstapel nicht sprengen (FP-A5-11).
 * `begrenzt`: Grenzen für Eingaben (Einträge, Schlüssel- und Textlänge); eine
 * Sicht trägt den gespeicherten Bestand und hat sie nicht (FP-A8-02).
 */
function jsonVerstoss(wurzel: unknown, begrenzt: boolean): string | null {
  const offen: { wert: unknown; stufe: number }[] = [{ wert: wurzel, stufe: 0 }];
  for (let naechster = offen.pop(); naechster; naechster = offen.pop()) {
    const { wert, stufe } = naechster;
    if (stufe > TAXONE_MAX_TIEFE) return 'Zu tief verschachtelt';
    if (wert === null || typeof wert === 'boolean') continue;
    if (typeof wert === 'number') {
      if (!Number.isFinite(wert)) return 'Zahl muss endlich sein';
      continue;
    }
    if (typeof wert === 'string') {
      if (begrenzt && wert.length > MAX_TEXT) return 'Text zu lang';
      continue;
    }
    const liste = Array.isArray(wert);
    if (typeof wert !== 'object' || (!liste && !einfachesObjekt(wert))) return 'Kein JSON-Wert';
    if (begrenzt && !liste && Object.keys(wert).some((k) => k.length > MAX_SCHLUESSEL)) {
      return 'Schlüssel zu lang';
    }
    const kinder: unknown[] = liste ? wert : Object.values(wert);
    if (begrenzt && kinder.length > TAXONE_MAX_EINTRAEGE) return 'Zu viele Einträge';
    for (const kind of kinder) offen.push({ wert: kind, stufe: stufe + 1 });
  }
  return null;
}

const jsonObjekt = (begrenzt: boolean) =>
  z.record(z.string(), z.custom<JsonWert>()).superRefine((objekt: JsonObjekt, ctx) => {
    const verstoss = jsonVerstoss(objekt, begrenzt);
    if (verstoss !== null) ctx.addIssue({ code: 'custom', message: verstoss });
  });

/**
 * Eingabe des taxone-Kerns (siehe Kopf). Bewusste Ausnahme von der Strenge des
 * Vertrags, eng begrenzt; der Test `endpunkte.test.ts` erlaubt sie nur an
 * taxone-Endpunkten.
 */
export const TaxoneDatenSchema = jsonObjekt(true).describe('taxone-kern');

/**
 * Sicht des taxone-Kerns als Antwort (siehe Kopf): JSON-Objekt mit begrenzter
 * Tiefe, aber ohne Grenze für Einträge. Die Sichten liefern den ganzen Bestand;
 * eine Grenze sperrte die Seite ab dem nächsten Beleg dauerhaft (FP-A8-02).
 */
export const TaxoneSichtSchema = jsonObjekt(false).describe('taxone-sicht');

// ---------------------------------------------------------- Pfadparameter

const p = <const N extends string>(name: N) => mandantPfadMit(name);
export const BelegPfadSchema = p('belegId');
export const SeriePfadSchema = p('serieId');
export const FahrtPfadSchema = p('fahrtId');
export const FahrtabrechnungPfadSchema = p('abrechnungId');
export const KundePfadSchema = p('kundeId');

const EINNAHMEN = 'einnahmen-';
/**
 * Konto der Mandantin im Kern: ein eigenes Konto (UUID) oder eines der festen
 * Konten – ohne Konto (`ohne-konto`), Fahrten (`fahrten`) und Einnahmen eines
 * Betriebs (`einnahmen-<Betrieb>`), wie `UNASSIGNED_ACCOUNT`,
 * `TRAVEL_ACCOUNT` und `incomeAccountId` in taxone `ledger.ts`. Die
 * Kontoseite des Quellstands nahm die ID ohne UUID-Prüfung
 * (konten/[id]/page.tsx, 76ca3380).
 */
export const KontoIdSchema = z.union([
  UuidSchema,
  z.enum(['ohne-konto', 'fahrten']),
  z
    .string()
    .max(EINNAHMEN.length + 36)
    .refine(
      (v) => v.startsWith(EINNAHMEN) && UuidSchema.safeParse(v.slice(EINNAHMEN.length)).success,
      'Ungültiges Konto',
    ),
]);
export const KontoPfadSchema = z.object({ mandantId: UuidSchema, kontoId: KontoIdSchema }).strict();
export const EingangPfadSchema = p('eingangId');
export const TerminPfadSchema = p('terminId');
export const KontobuchungPfadSchema = p('buchungId');
export const FragePfadSchema = p('frageId');
export const LeistungPfadSchema = p('leistungId');
export const BankkontoPfadSchema = p('bankkontoId');
export const EingangDateiPfadSchema = z
  .object({ mandantId: UuidSchema, eingangId: UuidSchema, dateiId: UuidSchema })
  .strict();

// -------------------------------------------------- Parameter der Aktionen

export const ZahlungBodySchema = z
  .object({
    paidAt: IsoDatumSchema.optional(),
    /** „Schon bezahlt“ vor dem Ausstellen (`markPaidEarly`); dann ist `paidAt` Pflicht. */
    early: z.boolean().optional(),
  })
  .strict()
  .refine((b) => !b.early || b.paidAt !== undefined, {
    message: 'Zahltag angeben',
    path: ['paidAt'],
  });

export const StornoGrundBodySchema = z.object({ reason: freitext(1, 500) }).strict();
export const AngebotsstatusBodySchema = z
  .object({ status: z.enum(['accepted', 'declined', 'open']) })
  .strict();
export const KopieBodySchema = z.object({ kind: z.enum(['invoice', 'offer']).optional() }).strict();
export const RueckzahlungBodySchema = z.object({ refundedAt: IsoDatumSchema.nullable() }).strict();
export const ZahlungszuordnungBodySchema = z.object({ invoiceId: UuidSchema.nullable() }).strict();
/** Mehr Kennungen nimmt der Kern je Lauf nicht an (taxone `MAX_RUN_IDS`). */
export const MAX_LAUF_IDS = 200;
const MONAT = /^\d{4}-(?:0[1-9]|1[0-2])$/;
/**
 * Monatslauf vorbereiten: Ein Aufruf legt höchstens zehn Entwürfe an (FP-A8-01).
 * Nennt die Antwort `remaining`, gehen höchstens `MAX_LAUF_IDS` davon als `ids` in
 * den nächsten Aufruf. Die übrigen behält der Aufrufer: Mit `ids` nennt die Antwort
 * nur noch den Rest der geschickten. Fertig ist der Lauf, wenn keine mehr offen ist.
 */
export const MonatBodySchema = z
  .object({
    month: z.string().regex(MONAT),
    /** `<Serie>:<JJJJ-MM>` aus `remaining`. */
    ids: z
      .array(
        z.string().refine((v) => {
          const [serie, monat, ...rest] = v.split(':');
          return (
            rest.length === 0 && UuidSchema.safeParse(serie).success && MONAT.test(monat ?? '')
          );
        }, 'Ungültige Kennung'),
      )
      .min(1)
      .max(MAX_LAUF_IDS)
      .optional(),
  })
  .strict();
/**
 * Entwürfe des Monatslaufs ausstellen: höchstens zehn je Aufruf, der Rest der
 * geschickten in `remaining`. Mehr als `MAX_LAUF_IDS` Entwürfe teilt der Aufrufer auf.
 */
export const IdsBodySchema = z
  .object({ ids: z.array(UuidSchema).min(1).max(MAX_LAUF_IDS) })
  .strict();
export const HinweisBodySchema = z
  .object({
    hintId: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9._-]*$/),
  })
  .strict();
export const EinrichtungsschrittBodySchema = z
  .object({
    stepId: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9._-]*$/),
    checked: z.boolean(),
  })
  .strict();
export const ChecklisteBodySchema = z.object({ hidden: z.boolean() }).strict();
export const EingangKontoBodySchema = z.object({ accountId: UuidSchema.nullable() }).strict();
export const LastschriftBodySchema = z.object({ directDebit: z.boolean() }).strict();
export const EurobetragBodySchema = z
  .object({ euroCents: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000).nullable() })
  .strict();
export const BetriebZuordnungBodySchema = z.object({ businessUnitId: UuidSchema }).strict();
export const PortalFreischaltungBodySchema = z.object({ enabled: z.boolean() }).strict();
/**
 * Rückfragen der Mandantin (ADR 0001 §3.7, E3 18.12.2026): Frage- und Antworttext stehen nur
 * im Portal-Postfach der Konsole, nie im Dienst. `portalFrageStellen` nimmt höchstens den
 * Belegbezug (ID eines Eingangs oder eigenen Belegs wie `refId` des taxone-Kerns) und
 * antwortet mit der ID, unter der die Konsole den Thread anlegt; die Antwort der Kanzlei
 * meldet die Konsole nur mit der ID ihrer Nachricht in diesem Thread.
 */
export const FrageStellenBodySchema = z
  .object({ refId: z.string().min(1).max(80).optional() })
  .strict();
export const FrageGestelltAntwortSchema = z.object({ threadId: UuidSchema }).strict();
export const FrageAntwortBodySchema = z.object({ nachrichtId: UuidSchema }).strict();
/** Geldkonten des Kontenrahmens für Bankkonten (CHECK `fibu_bank_account_money_account_key_check`). */
export const BANK_GELDKONTEN = [
  'kasse',
  'kasse-2',
  'kasse-3',
  'bank',
  'geldkonto-2',
  'geldkonto-3',
  'geldkonto-4',
  'geldkonto-5',
  'geldkonto-6',
] as const;

export const GeldkontoBodySchema = z
  .object({
    /** Geldkonto im Kontenrahmen (Werte wie der CHECK `fibu_bank_account_money_account_key_check`). */
    moneyAccountKey: z.enum(BANK_GELDKONTEN).nullable(),
  })
  .strict();

export const BankkontoBodySchema = z
  .object({
    id: UuidSchema.optional(),
    label: einzeilig(1, 120),
    /**
     * IBAN wie eingegeben (Leerzeichen, Kleinbuchstaben); der Dienst vereinheitlicht sie
     * und prüft Form, Prüfziffer und Länge (`IBAN_UNGUELTIG`). Eine gespeicherte ungültige
     * IBAN darf unverändert mitkommen.
     */
    iban: z
      .string()
      .trim()
      .max(42)
      .regex(/^[A-Za-z0-9 ]+$/)
      .nullable()
      .optional(),
    bic: z
      .string()
      .trim()
      .regex(/^[A-Z0-9]{8}(?:[A-Z0-9]{3})?$/)
      .nullable()
      .optional(),
    bankName: einzeilig(0, 120).nullable().optional(),
    isDefault: z.boolean().optional(),
    archived: z.boolean().optional(),
    /**
     * Betrieb, dem die Umsätze des Kontos gehören (FIBU-UNIT-001). Ohne Angabe
     * bleibt die Zuordnung unverändert, `null` nimmt sie zurück.
     */
    businessUnitId: UuidSchema.nullable().optional(),
  })
  .strict();

/**
 * `hinweise` nur, wenn etwas zu prüfen ist: Schon eingelesene Kontoauszüge des Kontos nennen
 * eine andere IBAN als die gerade gespeicherte.
 */
export const BankkontoAntwortSchema = z
  .object({ id: UuidSchema, hinweise: z.array(gespeichert(500)).max(5).optional() })
  .strict();

// ------------------------------------------------------ Antworten mit IDs

export const BelegNummerAntwortSchema = z
  .object({ id: UuidSchema, number: gespeichert(60) })
  .strict();
export const FahrtAbschlussAntwortSchema = z
  .object({ id: UuidSchema, meters: z.number().int().min(0) })
  .strict();
export const KontoAntwortSchema = z.object({ id: UuidSchema, name: gespeichert(120) }).strict();
export const EingangLesestandAntwortSchema = z.object({ reading: z.boolean() }).strict();
export const PortalStandAntwortSchema = z
  .object({ enabled: z.boolean(), changedAt: ZeitpunktSchema.nullable() })
  .strict();
export const BankkontenAntwortSchema = z
  .object({
    accounts: z
      .array(
        z
          .object({
            id: UuidSchema,
            label: gespeichert(120),
            iban: gespeichert(34).nullable(),
            /** `false`: Die hinterlegte IBAN ist ungültig (Bestand vor der Prüfung, FP-A2-20). */
            ibanValid: z.boolean().optional(),
            bic: gespeichert(11).nullable(),
            bankName: gespeichert(120).nullable(),
            isDefault: z.boolean(),
            archived: z.boolean(),
            moneyAccountKey: gespeichert(40).nullable(),
            businessUnitId: UuidSchema.nullable().optional(),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();

/**
 * Bankkonto, in das ein Kontoauszug eingelesen wird: das Standardkonto, sonst das einzige
 * aktive (FIBU-BANK-001). `FEHLT` und `MEHRDEUTIG` (mehrere ohne Standardkonto) beantwortet
 * `belegEinreichen` mit `409 BANKKONTO_FEHLT`; einrichten kann es nur die Kanzlei.
 */
export const AUSZUGSKONTO_STAENDE = ['VORHANDEN', 'FEHLT', 'MEHRDEUTIG'] as const;
export const AuszugskontoAntwortSchema = z
  .object({
    stand: z.enum(AUSZUGSKONTO_STAENDE),
    /** Nur bei `VORHANDEN`. */
    konto: z
      .object({ label: gespeichert(120), iban: gespeichert(34).nullable() })
      .strict()
      .nullable(),
  })
  .strict();

// --------------------------------------------------------------- Query

/** Zustände der Rechnungs- und Angebotsliste (taxone `DOCUMENT_STATES`). */
export const BELEG_ZUSTAENDE = ['open', 'overdue', 'done', 'draft'] as const;
/** Reiter des Belegeingangs (taxone `INBOUND_STATES`); `pile`: liegt noch auf dem Stapel. */
export const EINGANG_ZUSTAENDE = ['open', 'paid', 'rejected', 'handedOver', 'pile'] as const;
/** Suchtext einer Liste; leer heißt ohne Suche. */
const SucheSchema = z.string().trim().max(200);
const TrefferzahlSchema = ganzzahlText(1, 50);

/** Seite der Rechnungen (samt Stornobelegen) oder Angebote, je 50 (TX1-LST-001). */
export const BelegartQuerySchema = z
  .object({
    kind: z.enum(['invoice', 'offer']),
    zustand: z.enum(BELEG_ZUSTAENDE).optional(),
    jahr: JahrTextSchema.optional(),
    seite: SeiteSchema.optional(),
  })
  .strict();
/** Belege suchen: Teil des Kundennamens oder der Belegnummer. */
export const BelegsucheQuerySchema = z
  .object({
    suche: SucheSchema.optional(),
    kind: z.enum(['invoice', 'offer', 'cancellation']).optional(),
    zustand: z.enum(BELEG_ZUSTAENDE).optional(),
    limit: TrefferzahlSchema.optional(),
  })
  .strict();
/** Seite der Kunden, je 50; sucht in Name, Ansprechperson, Projekt, Ort und Kundennummer. */
export const KundenlisteQuerySchema = z
  .object({ suche: SucheSchema.optional(), seite: SeiteSchema.optional() })
  .strict();
/** Kunden zur Wahl im Editor: Suche oder genau ein Kunde; `belegId` ist der offene Entwurf. */
export const EditorKundenQuerySchema = z
  .object({
    suche: SucheSchema.optional(),
    id: UuidSchema.optional(),
    belegId: UuidSchema.optional(),
  })
  .strict();
export const TagesfrageKundenQuerySchema = z.object({ suche: SucheSchema }).strict();
/** Ausschnitt eines Reiters im Eingang ab `ab`; sucht im Namen des Lieferanten. */
export const EingangssucheQuerySchema = z
  .object({
    zustand: z.enum(EINGANG_ZUSTAENDE).optional(),
    suche: SucheSchema.optional(),
    ab: ganzzahlText(0, 100_000_000).optional(),
    limit: TrefferzahlSchema.optional(),
  })
  .strict();
/** Stapel der Belege: so viele von oben (50 bis 500), `belegId` kommt in jedem Fall mit. */
export const ZuordnungenQuerySchema = z
  .object({ limit: ganzzahlText(1, 500).optional(), belegId: UuidSchema.optional() })
  .strict();
/** Seite der Fahrten und Seite der Abrechnungen. */
export const FahrtenQuerySchema = z
  .object({ seite: SeiteSchema.optional(), abrechnungSeite: SeiteSchema.optional() })
  .strict();
export const BelegdateiQuerySchema = z.object({ kind: z.enum(['pdf', 'xml']) }).strict();
export const OptionaleIdQuerySchema = z.object({ id: UuidSchema.optional() }).strict();
/** Tag der Tagesfrage (Quellstand: `?tag` der Seite), ohne Angabe heute in Berlin. */
export const TagQuerySchema = z.object({ tag: IsoDatumSchema.optional() }).strict();
/** Monat des Monatslaufs (`?monat=JJJJ-MM`), ohne Angabe der laufende. */
export const MonatQuerySchema = z
  .object({
    monat: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
  })
  .strict();
/** Jahr der Konten (`?jahr`), ohne Angabe das laufende. */
export const KontenjahrQuerySchema = z
  .object({
    jahr: JahrTextSchema.optional(),
  })
  .strict();
