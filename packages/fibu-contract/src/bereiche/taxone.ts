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
// Endpunkte mit Kern-Eingaben bzw. Kern-Sichten `TaxoneDatenSchema`: ein
// JSON-Objekt mit begrenzter Tiefe und Größe. Streng geprüft werden hier alle
// Parameter, die die Portal-Aktionen selbst definieren (IDs, Status, Daten,
// Begründungen), und jede Antwort, die nur IDs trägt.
// =============================================================================

import { z } from 'zod';
import {
  einzeilig,
  freitext,
  gespeichert,
  IsoDatumSchema,
  UuidSchema,
  ZeitpunktSchema,
} from './gemeinsam';

/** Höchste Verschachtelungstiefe eines taxone-Objekts. */
export const TAXONE_MAX_TIEFE = 12;
/** Höchste Zahl von Schlüsseln bzw. Einträgen je Objekt oder Liste. */
export const TAXONE_MAX_EINTRAEGE = 5000;

type JsonWert = null | boolean | number | string | JsonWert[] | { [k: string]: JsonWert };

const JsonWertSchema: z.ZodType<JsonWert> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number().refine(Number.isFinite, 'Zahl muss endlich sein'),
    z.string().max(100_000),
    z.array(JsonWertSchema).max(TAXONE_MAX_EINTRAEGE),
    z.record(z.string().max(200), JsonWertSchema),
  ]),
);

function tiefe(wert: unknown, stufe = 0): number {
  if (stufe > TAXONE_MAX_TIEFE) return stufe;
  if (Array.isArray(wert)) return Math.max(stufe, ...wert.map((w) => tiefe(w, stufe + 1)));
  if (wert !== null && typeof wert === 'object') {
    const werte = Object.values(wert);
    if (werte.length > TAXONE_MAX_EINTRAEGE) return TAXONE_MAX_TIEFE + 1;
    return Math.max(stufe, ...werte.map((w) => tiefe(w, stufe + 1)));
  }
  return stufe;
}

/**
 * Eingabe bzw. Sicht des taxone-Kerns (siehe Kopf). Bewusste Ausnahme von der
 * Strenge des Vertrags, eng begrenzt; der Test `schemas.test.ts` erlaubt sie
 * nur an taxone-Endpunkten.
 */
export const TaxoneDatenSchema = z
  .record(z.string().max(200), JsonWertSchema)
  .refine((o) => tiefe(o) <= TAXONE_MAX_TIEFE, 'Zu tief verschachtelt')
  .describe('taxone-kern');

// ---------------------------------------------------------- Pfadparameter

const p = (name: string) => z.object({ mandantId: UuidSchema, [name]: UuidSchema }).strict();
export const BelegPfadSchema = p('belegId');
export const SeriePfadSchema = p('serieId');
export const FahrtPfadSchema = p('fahrtId');
export const FahrtabrechnungPfadSchema = p('abrechnungId');
export const KundePfadSchema = p('kundeId');
export const KontoPfadSchema = p('kontoId');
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
export const MonatBodySchema = z
  .object({ month: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/) })
  .strict();
export const IdsBodySchema = z.object({ ids: z.array(UuidSchema).min(1).max(500) }).strict();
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
export const FrageAntwortBodySchema = z.object({ text: freitext(1, 5000) }).strict();
export const GeldkontoBodySchema = z
  .object({
    moneyAccountKey: z
      .string()
      .min(1)
      .max(40)
      .regex(/^[A-Z0-9_]+$/)
      .nullable(),
  })
  .strict();

export const BankkontoBodySchema = z
  .object({
    id: UuidSchema.optional(),
    label: einzeilig(1, 120),
    iban: z
      .string()
      .trim()
      .regex(/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/)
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
  })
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
            bic: gespeichert(11).nullable(),
            bankName: gespeichert(120).nullable(),
            isDefault: z.boolean(),
            archived: z.boolean(),
            moneyAccountKey: gespeichert(40).nullable(),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();

// --------------------------------------------------------------- Query

export const BelegartQuerySchema = z.object({ kind: z.enum(['invoice', 'offer']) }).strict();
export const BelegdateiQuerySchema = z.object({ kind: z.enum(['pdf', 'xml']) }).strict();
export const OptionaleIdQuerySchema = z.object({ id: UuidSchema.optional() }).strict();
