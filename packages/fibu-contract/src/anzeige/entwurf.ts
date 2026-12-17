// =============================================================================
// Anzeige: Entwurfslogik der Buchungswerkbank (F6)
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-TAX-KEY-001, FIBU-TAX-FACT-001,
// FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Was die Oberfläche der Konsole beim Erfassen vorab zeigt: Restbetrag des
// Buchungssatzes, Pflichtangaben der gewählten Steuerregeln, Vorbelegung aus
// dem Quelldatensatz, und die Bodys für `vorgangBuchen` und `buchungErfassen`.
// Die Anzeige ist eine Vorprüfung, keine Freigabe: fibu rechnet Steuer und
// Journalzeilen und prüft den Ausgleich beim Speichern und Festschreiben
// erneut. Beträge rechnet die Oberfläche nur in ganzen Cent.
//
// Rein und ohne React; getypt gegen die Schemas des Vertrags, damit eine
// Änderung am Katalog oder an den Bodys hier sofort auffällt. Quellstand:
// `buchungen/[batchId]/_workbench/draft.ts` (Konsole `feat/fibu-modul` @
// 76ca3380); geändert: Stapel-ID und Dokumente kommen aus Pfad bzw. Referenz.
// =============================================================================

import type { z } from 'zod';
import type {
  BuchungskatalogAntwortSchema,
  ManuelleBuchungBodySchema,
  StapelDetailAntwortSchema,
  VorgangsbuchungBodySchema,
} from '../bereiche/buchen';
import { tagImZeitraum } from './zeitraeume';

type Katalog = z.output<typeof BuchungskatalogAntwortSchema>;
type StapelDetail = z.output<typeof StapelDetailAntwortSchema>;
export type KatalogZweck = Katalog['purposes'][number];
export type Arbeitsposten = StapelDetail['workItems'][number];
export type BuchungSicht = StapelDetail['entries'][number];

export type Seite = 'DEBIT' | 'CREDIT';
export type Buchungsmodus = 'GUIDED' | 'CLASSIC';

export interface Komponentenentwurf {
  readonly key: string;
  readonly accountCode: string;
  readonly purposeCode: string;
  readonly taxRuleCode: string;
  readonly taxKeyCode: string;
  /** Bruttobetrag wie eingegeben (deutsches oder englisches Dezimalformat). */
  readonly grossAmount: string;
  /** Leer: Gegenseite der Zahlung (Vorgabe des Dienstes). */
  readonly side: Seite | '';
  readonly description: string;
}

export interface Vorgangsentwurf {
  readonly postingDate: string;
  readonly documentDate: string;
  readonly serviceDate: string;
  readonly reference: string;
  readonly description: string;
  readonly components: readonly Komponentenentwurf[];
  readonly documentIds: readonly string[];
  readonly invoiceFields: Readonly<Record<string, string>>;
}

/**
 * Betrag in ganzen Cent; `null`, wenn die Eingabe kein Betrag ist. Ein Komma
 * ist immer Dezimaltrenner (deutsches Formular, Punkte dann Tausender); ohne
 * Komma gilt der Punkt als Dezimaltrenner. Mehr als zwei Nachkommastellen
 * werden abgelehnt statt gerundet oder als Tausender gelesen.
 */
export function centAus(wert: string): number | null {
  const text = wert.replace(/\s/g, '').replace(/€/g, '');
  if (text === '') return null;
  const normal = text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text;
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(normal)) return null;
  const [ganz, bruch = ''] = normal.replace('-', '').split('.');
  const cent = Number(ganz) * 100 + Number(bruch.padEnd(2, '0'));
  return normal.startsWith('-') ? -cent : cent;
}

/** Cent → Dezimaltext mit Punkt für den Body (`1234.50`). */
export function dezimalAus(cent: number): string {
  const vorzeichen = cent < 0 ? '-' : '';
  const betrag = Math.abs(cent);
  return `${vorzeichen}${Math.floor(betrag / 100)}.${String(betrag % 100).padStart(2, '0')}`;
}

let schluesselFolge = 0;
/** Lokaler Schlüssel für Listenzeilen der Oberfläche (nie an den Dienst). */
export function naechsterSchluessel(praefix = 'c'): string {
  schluesselFolge += 1;
  return `${praefix}${schluesselFolge}`;
}

/** Geldkontoseite der Zahlung: Zahlungseingang im Soll, Zahlungsausgang im Haben. */
export function geldseite(buchungsbetrag: string | null): Seite {
  return (centAus(buchungsbetrag ?? '0') ?? 0) >= 0 ? 'DEBIT' : 'CREDIT';
}

export function leereKomponente(bruttoCent: number, accountCode = ''): Komponentenentwurf {
  return {
    key: naechsterSchluessel(),
    accountCode,
    purposeCode: '',
    taxRuleCode: '',
    taxKeyCode: '',
    grossAmount: bruttoCent > 0 ? dezimalAus(bruttoCent).replace('.', ',') : '',
    side: '',
    description: '',
  };
}

/** Vorbelegung: gespeicherte Buchung oder Quelldatensatz (Datum im Stapelzeitraum). */
export function entwurfFuerArbeitsposten(
  posten: Arbeitsposten,
  buchung: BuchungSicht | undefined,
  zeitraum: { readonly von: string | null; readonly bis: string | null },
): Vorgangsentwurf {
  if (buchung) {
    return {
      postingDate: buchung.postingDate,
      documentDate: buchung.documentDate,
      serviceDate: buchung.serviceDate ?? '',
      reference: buchung.reference,
      description: buchung.description,
      components: buchung.components.map((komponente) => ({
        key: naechsterSchluessel(),
        accountCode: komponente.accountCode,
        purposeCode: komponente.purposeCode ?? '',
        taxRuleCode: komponente.taxRuleCode ?? '',
        taxKeyCode: komponente.taxKeyCode ?? '',
        grossAmount: komponente.grossAmount.replace('.', ','),
        side: komponente.side,
        description: komponente.description ?? '',
      })),
      documentIds: buchung.documents.map((dokument) => dokument.dokumentId),
      invoiceFields: buchung.components[0]?.invoiceFields ?? {},
    };
  }
  const brutto = Math.abs(centAus(posten.source.bookingAmount ?? '0') ?? 0);
  const vorgeschlagen = posten.documentMatches
    .filter((treffer) => treffer.disposition !== 'REJECTED')
    .map((treffer) => treffer.dokumentId);
  return {
    postingDate: tagImZeitraum(posten.source.bookingDate, zeitraum.von, zeitraum.bis),
    documentDate: posten.source.bookingDate,
    serviceDate: '',
    reference: posten.source.externalId.slice(0, 36),
    description: posten.source.text.slice(0, 500),
    components: [leereKomponente(brutto)],
    documentIds: vorgeschlagen,
    invoiceFields: {},
  };
}

/**
 * Restbetrag des Buchungssatzes in Cent: Zahlbetrag minus die Komponenten auf
 * der Gegenseite, plus Komponenten auf der Geldkontoseite. Null heißt
 * ausgeglichen (FIBU-POST-BALANCE-001); ungültige Beträge zählen als offen.
 */
export function restbetragCent(
  buchungsbetrag: string | null,
  komponenten: readonly Komponentenentwurf[],
): number {
  const signiert = centAus(buchungsbetrag ?? '') ?? 0;
  const geld = geldseite(buchungsbetrag);
  return komponenten.reduce((rest, komponente) => {
    const brutto = centAus(komponente.grossAmount);
    if (brutto === null || brutto <= 0) return rest;
    const seite = komponente.side || (geld === 'DEBIT' ? 'CREDIT' : 'DEBIT');
    return seite === geld ? rest + brutto : rest - brutto;
  }, Math.abs(signiert));
}

/** Der Teil des Buchungskatalogs, den die Vorprüfung braucht. */
export type Entwurfskatalog = Pick<Katalog, 'taxRules' | 'taxKeys' | 'purposes'>;

/** Steuerregel einer Komponente wie der Dienst: Schlüssel, ausdrücklich, Zweck, sonst NO_TAX. */
export function regelDerKomponente(
  katalog: Entwurfskatalog,
  komponente: Komponentenentwurf,
): string {
  const schluessel = katalog.taxKeys.find((k) => k.code === komponente.taxKeyCode);
  if (schluessel) return schluessel.taxRuleCode;
  if (komponente.taxRuleCode) return komponente.taxRuleCode;
  const zweck = katalog.purposes.find((z) => z.code === komponente.purposeCode);
  return zweck?.defaultTaxRuleCode ?? 'NO_TAX';
}

function regelnAus(katalog: Entwurfskatalog, codes: readonly string[]) {
  return codes.flatMap((code) => katalog.taxRules.filter((regel) => regel.code === code));
}

/**
 * Pflichtangaben der gewählten Steuerregeln (Rechnungsangaben,
 * FIBU-TAX-KEY-001). Bei Vorsteuer zusätzlich das Eingangsdatum der Rechnung:
 * Ohne es lehnt das Festschreiben den Steuerzeitpunkt ab (FIBU-TAX-FACT-001).
 */
export function pflichtangabenDerRegeln(
  katalog: Entwurfskatalog,
  regelCodes: readonly string[],
): string[] {
  const felder = new Set<string>();
  for (const regel of regelnAus(katalog, regelCodes)) {
    for (const feld of regel.requiredFields) felder.add(feld);
    if (regel.effect === 'INPUT_VAT') felder.add('invoiceReceivedDate');
  }
  return [...felder];
}

/** Steuerwirksame Regel gewählt: Das Festschreiben verlangt ein bestätigtes Leistungsdatum. */
export function leistungsdatumNoetig(
  katalog: Entwurfskatalog,
  regelCodes: readonly string[],
): boolean {
  return regelnAus(katalog, regelCodes).some((regel) => regel.effect !== 'NO_TAX');
}

export function regelnDerKomponenten(
  katalog: Entwurfskatalog,
  komponenten: readonly Komponentenentwurf[],
): string[] {
  return komponenten.map((komponente) => regelDerKomponente(katalog, komponente));
}

/** Pflichtangaben aller gewählten Komponenten. */
export function pflichtangaben(
  katalog: Entwurfskatalog,
  komponenten: readonly Komponentenentwurf[],
): string[] {
  return pflichtangabenDerRegeln(katalog, regelnDerKomponenten(katalog, komponenten));
}

/** Regeln der Steuerschlüssel einer manuellen Buchung. */
export function regelnDerZeilen(
  katalog: Entwurfskatalog,
  zeilen: readonly { readonly taxCode: string }[],
): string[] {
  return zeilen.flatMap((zeile) =>
    katalog.taxKeys
      .filter((schluessel) => schluessel.code === zeile.taxCode.trim())
      .map((schluessel) => schluessel.taxRuleCode),
  );
}

/** Nur ausgefüllte Rechnungsangaben, getrimmt. */
export function ausgefuellteAngaben(
  felder: Readonly<Record<string, string>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(felder)
      .map(([feld, wert]) => [feld, wert.trim()] as const)
      .filter(([, wert]) => wert !== ''),
  );
}

/** Zweck wählen: Standardkonto und Standardregel des Zwecks übernehmen (geführter Modus). */
export function zweckAnwenden(
  komponente: Komponentenentwurf,
  zweck: KatalogZweck | undefined,
): Komponentenentwurf {
  if (!zweck) return { ...komponente, purposeCode: '' };
  return {
    ...komponente,
    purposeCode: zweck.code,
    accountCode: zweck.defaultAccountCode,
    taxRuleCode: zweck.defaultTaxRuleCode ?? '',
    taxKeyCode: '',
  };
}

export interface Vorgangskontext {
  readonly version: number;
  readonly workItemId: string;
  readonly entryId: string | undefined;
  readonly mode: Buchungsmodus;
}

/** Body für `vorgangBuchen` (der Stapel steht im Pfad). */
export function vorgangsbuchungBody(
  kontext: Vorgangskontext,
  entwurf: Vorgangsentwurf,
): z.input<typeof VorgangsbuchungBodySchema> {
  return {
    ...(kontext.entryId ? { entryId: kontext.entryId } : {}),
    expectedVersion: kontext.version,
    workItemId: kontext.workItemId,
    postingDate: entwurf.postingDate,
    ...(entwurf.documentDate ? { documentDate: entwurf.documentDate } : {}),
    ...(entwurf.serviceDate ? { serviceDate: entwurf.serviceDate } : {}),
    reference: entwurf.reference.trim(),
    description: entwurf.description.trim(),
    mode: kontext.mode,
    components: entwurf.components.map((komponente) => {
      const brutto = centAus(komponente.grossAmount) ?? 0;
      return {
        accountCode: komponente.accountCode.trim(),
        ...(komponente.side ? { side: komponente.side } : {}),
        grossAmount: dezimalAus(brutto),
        ...(komponente.purposeCode ? { purposeCode: komponente.purposeCode } : {}),
        ...(komponente.taxKeyCode ? { taxKeyCode: komponente.taxKeyCode } : {}),
        ...(komponente.taxRuleCode && !komponente.taxKeyCode
          ? { taxRuleCode: komponente.taxRuleCode }
          : {}),
        ...(komponente.description.trim() ? { description: komponente.description.trim() } : {}),
      };
    }),
    documentIds: [...entwurf.documentIds],
    invoiceFields: ausgefuellteAngaben(entwurf.invoiceFields),
  };
}

// ------------------------------------------------------- Manuelle Buchung

export interface Buchungszeile {
  readonly key: string;
  readonly accountCode: string;
  readonly debit: string;
  readonly credit: string;
  readonly taxCode: string;
  readonly description: string;
}

export function leereZeile(): Buchungszeile {
  return {
    key: naechsterSchluessel('l'),
    accountCode: '',
    debit: '',
    credit: '',
    taxCode: '',
    description: '',
  };
}

/** Summen der Soll- und Habenspalte in Cent (FIBU-POST-BALANCE-001). */
export function zeilensummen(zeilen: readonly Buchungszeile[]): {
  readonly soll: number;
  readonly haben: number;
  readonly ungueltigeZeilen: number;
} {
  let soll = 0;
  let haben = 0;
  let ungueltigeZeilen = 0;
  for (const zeile of zeilen) {
    const sollCent = zeile.debit.trim() ? centAus(zeile.debit) : 0;
    const habenCent = zeile.credit.trim() ? centAus(zeile.credit) : 0;
    const einseitig = (sollCent ?? 0) > 0 !== (habenCent ?? 0) > 0;
    if (sollCent === null || habenCent === null || !einseitig || !zeile.accountCode.trim()) {
      ungueltigeZeilen += 1;
      continue;
    }
    soll += sollCent ?? 0;
    haben += habenCent ?? 0;
  }
  return { soll, haben, ungueltigeZeilen };
}

export interface Buchungskopf {
  readonly reference: string;
  readonly postingDate: string;
  readonly documentDate: string;
  readonly serviceDate: string;
  readonly description: string;
  readonly invoiceFields: Readonly<Record<string, string>>;
  /** NON_CASH: unbar, nicht EÜR-wirksam; PAYMENT: EÜR zum Zahlungstag (`paymentDate`). */
  readonly euerRule: 'NON_CASH' | 'PAYMENT';
  readonly paymentDate: string;
  readonly correctionOfEntryId?: string;
}

/** Body für `buchungErfassen` mit Ziel „dieser Stapel“. */
export function manuelleBuchungBody(
  businessUnitId: string,
  batchId: string,
  kopf: Buchungskopf,
  zeilen: readonly Buchungszeile[],
): z.input<typeof ManuelleBuchungBodySchema> {
  return {
    businessUnitId,
    target: { kind: 'BATCH', batchId },
    reference: kopf.reference.trim(),
    postingDate: kopf.postingDate,
    ...(kopf.documentDate ? { documentDate: kopf.documentDate } : {}),
    ...(kopf.serviceDate ? { serviceDate: kopf.serviceDate } : {}),
    invoiceFields: ausgefuellteAngaben(kopf.invoiceFields),
    ...(kopf.euerRule === 'PAYMENT'
      ? { paymentDate: kopf.paymentDate }
      : { euerRecognition: { rule: 'NON_CASH' as const } }),
    ...(kopf.correctionOfEntryId ? { correctionOfEntryId: kopf.correctionOfEntryId } : {}),
    description: kopf.description.trim(),
    lines: zeilen.map((zeile) => {
      const soll = zeile.debit.trim() ? centAus(zeile.debit) : null;
      const haben = zeile.credit.trim() ? centAus(zeile.credit) : null;
      return {
        accountCode: zeile.accountCode.trim(),
        ...(soll ? { debit: dezimalAus(soll) } : {}),
        ...(haben ? { credit: dezimalAus(haben) } : {}),
        ...(zeile.taxCode.trim() ? { taxCode: zeile.taxCode.trim() } : {}),
        ...(zeile.description.trim() ? { description: zeile.description.trim() } : {}),
      };
    }),
  };
}
