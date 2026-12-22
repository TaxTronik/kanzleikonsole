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
import { betragAusEingabe } from '../betrag';
import { KONTOMERKMAL_ANLAGEGUT, KONTOMERKMAL_GESELLSCHAFTER } from '../kontomerkmale';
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
  /**
   * Steuersatz des Bestimmungslands in Prozent wie eingegeben („22“, „25,5“).
   * Nur bei OSS (`bestimmungslandsatzNoetig`); sonst leer oder weggelassen.
   */
  readonly taxRate?: string;
  /** Gesellschafter bzw. Inhaber; Pflicht auf Privatkonten (`noetigeZuordnung`). */
  readonly shareholderId?: string;
  /** Anlagegut; Pflicht auf Anlagekonten (`noetigeZuordnung`). */
  readonly assetId?: string;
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
 * Betrag in ganzen Cent; `null`, wenn die Eingabe kein Betrag ist. Was als Betrag
 * gilt, bestimmt `betragAusEingabe` für Maske und Dienst gemeinsam.
 */
export function centAus(wert: string): number | null {
  const betrag = betragAusEingabe(wert);
  // Genau, weil der Betrag immer zwei Nachkommastellen trägt.
  return betrag === null ? null : Number(betrag.replace('.', ''));
}

/** Cent → Dezimaltext mit Punkt für den Body (`1234.50`). */
export function dezimalAus(cent: number): string {
  const vorzeichen = cent < 0 ? '-' : '';
  const betrag = Math.abs(cent);
  return `${vorzeichen}${Math.floor(betrag / 100)}.${String(betrag % 100).padStart(2, '0')}`;
}

/** Lesbarer Betrag als Dezimaltext; Unlesbares unverändert, der Dienst weist es am Feld ab. */
function betragFuerBody(eingabe: string): string {
  const cent = centAus(eingabe);
  return cent === null ? eingabe.trim() : dezimalAus(cent);
}

/**
 * Steuersatz in Prozent („22“, „25,5 %“) → Dezimalbruch für den Body (`0.22`);
 * `null`, wenn die Eingabe kein Satz über 0 und unter 100 % mit höchstens vier
 * Nachkommastellen ist. Rechnet mit Text, nie mit Gleitkommazahlen.
 */
export function satzAusProzent(wert: string): string | null {
  const treffer = /^(\d{1,2})(?:[.,](\d{1,4}))?$/.exec(wert.replace(/\s*%$/, '').trim());
  if (!treffer) return null;
  const [, ganz = '', bruch = ''] = treffer;
  const ziffern = `${ganz.padStart(2, '0')}${bruch}`.replace(/0+$/, '');
  return ziffern === '' ? null : `0.${ziffern}`;
}

/**
 * Satz für den Body. Unlesbares behält das Prozentzeichen: Der Dienst erwartet
 * einen Dezimalbruch und läse „0,12345“ sonst als 12,345 % (FP-A9-03).
 */
function satzFuerBody(eingabe: string): string {
  return satzAusProzent(eingabe) ?? `${eingabe.replace(/\s*%$/, '')} %`;
}

/** Dezimalbruch des Vertrags (`0.255`) → Prozent für das Eingabefeld („25,5“). */
export function prozentAusSatz(satz: string): string {
  const [ganz = '0', bruch = ''] = satz.split('.');
  const ziffern = `${ganz}${bruch.padEnd(2, '0')}`;
  const komma = ganz.length + 2;
  const nachkomma = ziffern.slice(komma).replace(/0+$/, '');
  const prozent = ziffern.slice(0, komma).replace(/^0+(?=\d)/, '');
  return nachkomma === '' ? prozent : `${prozent},${nachkomma}`;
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
    taxRate: '',
  };
}

/** Der einzige verschiedene Wert der Liste; sonst leer. */
function einziger(werte: readonly (string | null | undefined)[]): string {
  const verschiedene = new Set(werte.filter((wert) => wert));
  return verschiedene.size === 1 ? [...verschiedene][0]! : '';
}

/**
 * Belegnummer der Vorbelegung: die Nummer der ausgeglichenen Rechnung, sonst
 * die Kennung der Quelle. Die Kennung eines Bankumsatzes ist ein Prüfwert und
 * keine Belegnummer; sie bleibt offen (FP-V2-N02).
 */
function vorgeschlageneBelegnummer(posten: Arbeitsposten, rechnungsnummer: string): string {
  if (rechnungsnummer !== '') return rechnungsnummer;
  return posten.source.sourceSystem === 'BANK' ? '' : posten.source.externalId.slice(0, 36);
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
        taxRate: komponente.taxRate ? prozentAusSatz(komponente.taxRate) : '',
        ...zuordnung(komponente),
      })),
      documentIds: buchung.documents.map((dokument) => dokument.dokumentId),
      invoiceFields: buchung.components[0]?.invoiceFields ?? {},
    };
  }
  const brutto = Math.abs(centAus(posten.source.bookingAmount ?? '0') ?? 0);
  const vorgeschlagen = posten.documentMatches.filter(
    (treffer) => treffer.disposition !== 'REJECTED',
  );
  const rechnungsnummer = einziger(vorgeschlagen.map((treffer) => treffer.invoiceNumber));
  return {
    postingDate: tagImZeitraum(posten.source.bookingDate, zeitraum.von, zeitraum.bis),
    documentDate: posten.source.bookingDate,
    serviceDate: einziger(vorgeschlagen.map((treffer) => treffer.serviceDate)),
    reference: vorgeschlageneBelegnummer(posten, rechnungsnummer),
    description: posten.source.text.slice(0, 500),
    components: [leereKomponente(brutto)],
    documentIds: vorgeschlagen.map((treffer) => treffer.dokumentId),
    invoiceFields: rechnungsnummer === '' ? {} : { invoiceNumber: rechnungsnummer },
  };
}

/**
 * Restbetrag des Buchungssatzes in Cent: Zahlbetrag minus die Komponenten auf
 * der Gegenseite, plus Komponenten auf der Geldkontoseite
 * (FIBU-POST-BALANCE-001). Komponenten ohne gültigen Betrag zählen nicht mit;
 * ob der Satz ausgeglichen ist, sagt deshalb nur `buchungssatzAusgeglichen`.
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

/**
 * Komponenten (1-basiert), deren Betrag leer, unlesbar, null oder negativ ist.
 * Der Dienst lehnt sie ab; die Maske nennt sie vor dem Speichern (FP-L1-N08).
 */
export function ungueltigeKomponenten(komponenten: readonly Komponentenentwurf[]): number[] {
  return komponenten.flatMap((komponente, index) =>
    (centAus(komponente.grossAmount) ?? 0) > 0 ? [] : [index + 1],
  );
}

/** Der Satz geht auf, und jede Komponente trägt einen gültigen Betrag (FIBU-POST-BALANCE-001). */
export function buchungssatzAusgeglichen(
  buchungsbetrag: string | null,
  komponenten: readonly Komponentenentwurf[],
): boolean {
  return (
    komponenten.length > 0 &&
    ungueltigeKomponenten(komponenten).length === 0 &&
    restbetragCent(buchungsbetrag, komponenten) === 0
  );
}

/** Nur gesetzte Zuordnungen (leer oder `null`: keine). */
function zuordnung(angaben: {
  readonly shareholderId?: string | null | undefined;
  readonly assetId?: string | null | undefined;
}): { shareholderId?: string; assetId?: string } {
  return {
    ...(angaben.shareholderId ? { shareholderId: angaben.shareholderId } : {}),
    ...(angaben.assetId ? { assetId: angaben.assetId } : {}),
  };
}

/**
 * Zuordnung, die eine Zeile auf diesem Konto braucht (FP-A4-03): Ohne sie weist
 * fibu die Buchung ab (PRIVATKONTO_OHNE_GESELLSCHAFTER,
 * ANLAGEKONTO_OHNE_ANLAGEGUT). Auf allen anderen Konten ist sie unzulässig.
 */
export function noetigeZuordnung(
  katalog: Pick<Katalog, 'accounts'>,
  accountCode: string,
): 'GESELLSCHAFTER' | 'ANLAGEGUT' | null {
  const merkmale = katalog.accounts.find((konto) => konto.code === accountCode.trim())?.tags ?? [];
  if (merkmale.includes(KONTOMERKMAL_GESELLSCHAFTER)) return 'GESELLSCHAFTER';
  return merkmale.includes(KONTOMERKMAL_ANLAGEGUT) ? 'ANLAGEGUT' : null;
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
 * Angaben, die der Dienst je Steuerwirkung unabhängig von der gespeicherten
 * Regel verlangt (`taxInvoiceFieldIssues` in `@fibu/domain`; der Gleichlauf ist
 * getestet). Ohne sie bot die Maske das Rechnungsdatum bei innergemeinschaftlicher
 * Lieferung und Erwerb nicht an, und der Stapel ließ sich nicht einreichen.
 */
const ANGABEN_JE_WIRKUNG: Readonly<Record<string, readonly string[]>> = {
  OSS: ['customerCountry', 'destinationCountry'],
  INTRA_EU_SUPPLY: ['customerCountry', 'customerVatId', 'zmCategory', 'invoiceDate'],
  INTRA_EU_SERVICE: ['customerCountry', 'customerVatId'],
  INTRA_EU_ACQUISITION: ['supplierCountry', 'invoiceDate'],
  REVERSE_CHARGE: ['supplierCountry'],
  EXPORT_EXEMPT: ['customerCountry'],
  NOT_TAXABLE_ABROAD: ['customerCountry'],
};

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
    for (const feld of ANGABEN_JE_WIRKUNG[regel.effect] ?? []) felder.add(feld);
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

/**
 * OSS-Umsatz: Der Satz des Bestimmungslands steht nicht im Katalog und muss je
 * Komponente angegeben werden (`taxRate`), sonst lehnt der Dienst mit
 * OSS_STEUERSATZ_FEHLT ab (FIBU-TAX-KEY-001, FP-A9-03).
 */
export function bestimmungslandsatzNoetig(
  katalog: Entwurfskatalog,
  komponente: Komponentenentwurf,
): boolean {
  return regelnAus(katalog, [regelDerKomponente(katalog, komponente)]).some(
    (regel) => regel.effect === 'OSS',
  );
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

type Zeilensteuer = Pick<Buchungszeile, 'taxCode' | 'taxRuleCode'>;

/** Steuerregeln einer manuellen Buchung: aus dem Schlüssel oder ausdrücklich gewählt. */
export function regelnDerZeilen(
  katalog: Entwurfskatalog,
  zeilen: readonly Zeilensteuer[],
): string[] {
  return zeilen.flatMap(({ taxCode, taxRuleCode }) => {
    const code = taxCode.trim();
    if (code === '') return taxRuleCode ? [taxRuleCode] : [];
    return katalog.taxKeys
      .filter((schluessel) => schluessel.code === code)
      .map((schluessel) => schluessel.taxRuleCode);
  });
}

/**
 * Wie `bestimmungslandsatzNoetig` für die Bemessungszeile einer manuellen
 * Buchung. An der Zeile auf dem Steuerkonto genügt die Regel ohne Satz.
 */
export function bestimmungslandsatzNoetigInZeile(
  katalog: Entwurfskatalog,
  zeile: Zeilensteuer,
): boolean {
  return regelnAus(katalog, regelnDerZeilen(katalog, [zeile])).some(
    (regel) => regel.effect === 'OSS',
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

/**
 * Zweck wählen: Standardkonto und Standardregel des Zwecks übernehmen (geführter
 * Modus). Ohne Zweck („bitte wählen“) fällt alles weg, was der Zweck gesetzt
 * hat, damit Konto und Steuer des alten Zwecks nicht unbemerkt gebucht werden
 * (FP-V7-N03). Der Satz des Bestimmungslands gehört immer zum alten Zweck.
 * Wechselt oder entfällt damit das Konto, entfällt auch die Zuordnung zu
 * Gesellschafter oder Anlagegut; sie gilt nur für das bisherige Konto.
 */
export function zweckAnwenden(
  komponente: Komponentenentwurf,
  zweck: KatalogZweck | undefined,
): Komponentenentwurf {
  const { shareholderId, assetId, ...ohneZuordnung } = komponente;
  const accountCode = zweck?.defaultAccountCode ?? '';
  return {
    ...ohneZuordnung,
    ...(accountCode === komponente.accountCode ? zuordnung({ shareholderId, assetId }) : {}),
    purposeCode: zweck?.code ?? '',
    accountCode,
    taxRuleCode: zweck?.defaultTaxRuleCode ?? '',
    taxKeyCode: '',
    taxRate: '',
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
      const satz = komponente.taxRate?.trim() ?? '';
      return {
        accountCode: komponente.accountCode.trim(),
        ...(komponente.side ? { side: komponente.side } : {}),
        grossAmount: betragFuerBody(komponente.grossAmount),
        ...(satz ? { taxRate: satzFuerBody(satz) } : {}),
        ...(komponente.purposeCode ? { purposeCode: komponente.purposeCode } : {}),
        ...(komponente.taxKeyCode ? { taxKeyCode: komponente.taxKeyCode } : {}),
        ...(komponente.taxRuleCode && !komponente.taxKeyCode
          ? { taxRuleCode: komponente.taxRuleCode }
          : {}),
        ...(komponente.description.trim() ? { description: komponente.description.trim() } : {}),
        ...zuordnung(komponente),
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
  /**
   * Steuerregel ohne Steuerschlüssel (§ 13b UStG, innergemeinschaftlich, Ausfuhr,
   * Ausland, OSS). Neben einem Schlüssel wird sie nicht gesendet.
   */
  readonly taxRuleCode?: string;
  /** Satz des Bestimmungslands in Prozent (`bestimmungslandsatzNoetigInZeile`). */
  readonly taxRate?: string;
  /** Wie an der Komponente (`Komponentenentwurf`). */
  readonly shareholderId?: string;
  readonly assetId?: string;
}

export function leereZeile(): Buchungszeile {
  return {
    key: naechsterSchluessel('l'),
    accountCode: '',
    debit: '',
    credit: '',
    taxCode: '',
    taxRuleCode: '',
    taxRate: '',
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
  /** Nach der Rückfrage `WEITERE_NEUBUCHUNG_BESTAETIGEN` (FP-A2-11). */
  readonly confirmAdditionalCorrection?: boolean;
  /**
   * Belege der Buchung. Leer oder weggelassen: Bei einer Neubuchung gilt der
   * Beleg des Originals als Zahlungsnachweis weiter.
   */
  readonly documentIds?: readonly string[];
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
    ...(kopf.confirmAdditionalCorrection ? { confirmAdditionalCorrection: true } : {}),
    ...(kopf.documentIds?.length ? { documentIds: [...kopf.documentIds] } : {}),
    description: kopf.description.trim(),
    lines: zeilen.map((zeile) => {
      // Leer oder 0 heißt „nicht diese Seite“; Unlesbares bleibt sichtbar (FP-L1-N08).
      const belegt = (eingabe: string) => eingabe.trim() !== '' && centAus(eingabe) !== 0;
      const satz = zeile.taxRate?.trim() ?? '';
      return {
        accountCode: zeile.accountCode.trim(),
        ...(belegt(zeile.debit) ? { debit: betragFuerBody(zeile.debit) } : {}),
        ...(belegt(zeile.credit) ? { credit: betragFuerBody(zeile.credit) } : {}),
        ...(zeile.taxCode.trim() ? { taxCode: zeile.taxCode.trim() } : {}),
        ...(zeile.taxRuleCode && !zeile.taxCode.trim() ? { taxRuleCode: zeile.taxRuleCode } : {}),
        ...(satz ? { taxRate: satzFuerBody(satz) } : {}),
        ...(zeile.description.trim() ? { description: zeile.description.trim() } : {}),
        ...zuordnung(zeile),
      };
    }),
  };
}
