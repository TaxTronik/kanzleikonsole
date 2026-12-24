// =============================================================================
// Eingaben zu einem Anlagegut und ihr Body für fibu (C2)
// Fachkatalog: im Dienst FIBU-AFA-001 (ungeprüfter Entwurf)
//
// `anlageAendern` ersetzt alle Angaben: Was der Body nicht nennt, entfällt. Beim
// Ändern gehen deshalb Ursprungsbeleg, Inbetriebnahme und AfA früherer Jahre wieder
// mit, auch wenn die Person sie nicht angefasst hat. Beträge und Prozente liest
// dieselbe Regel wie der Dienst; Unlesbares hält die Maske am Feld auf.
// =============================================================================

import type { z } from 'zod';
import { AFA_METHODE, centAus, dezimalAus, text } from '@taxtronik/fibu-contract/anzeige';
import type {
  AnlageAendernBodySchema,
  AnlageDetailSchema,
  AnlageSichtSchema,
} from '@taxtronik/fibu-contract/bereiche/anlagen';
import { pruefeZahl } from '@/lib/betrag';
import type { FieldErrors } from '../_components/feld';

/** Ein Anlagegut der Liste. */
export type Anlagegut = z.output<typeof AnlageSichtSchema>;
/** Ein Anlagegut mit AfA-Plan. */
export type AnlagegutDetail = z.output<typeof AnlageDetailSchema>;

/** Antwort auf eine Eigenschaft; leer heißt „noch nicht beantwortet“, nicht „unbekannt“. */
export type Auskunft = '' | 'JA' | 'NEIN' | 'UNGEKLAERT';

export interface AnlageEingabe {
  readonly businessUnitId: string;
  readonly inventoryNumber: string;
  readonly name: string;
  readonly acquisitionDate: string;
  readonly serviceStartDate: string;
  readonly acquisitionCost: string;
  readonly businessUsePercent: string;
  readonly usefulLifeMonths: string;
  readonly movable: Auskunft;
  readonly independentlyUsable: Auskunft;
  readonly method: string;
  readonly annualRatePercent: string;
  readonly digitalAssetCategory: string;
  readonly evidence: string;
  readonly sourceDocumentId: string | null;
  /** AfA früherer Jahre außerhalb des Plans angeben. */
  readonly vorjahre: boolean;
  readonly openingUntil: string;
  readonly openingAmount: string;
  readonly openingEvidence: string;
}

/** Digitale Wirtschaftsgüter mit einjähriger Nutzungsdauer. */
const EIN_JAHR = '12';

export function leereAnlage(businessUnitId: string): AnlageEingabe {
  return {
    businessUnitId,
    inventoryNumber: '',
    name: '',
    acquisitionDate: '',
    serviceStartDate: '',
    acquisitionCost: '',
    businessUsePercent: '100',
    usefulLifeMonths: '',
    movable: '',
    independentlyUsable: '',
    method: '',
    annualRatePercent: '',
    digitalAssetCategory: '',
    evidence: '',
    sourceDocumentId: null,
    vorjahre: false,
    openingUntil: '',
    openingAmount: '',
    openingEvidence: '',
  };
}

/** Dezimaltext des Vertrags („1190.50“) → Eingabe („1190,50“). */
const alsEingabe = (wert: string) => wert.replace('.', ',');
const auskunft = (wert: boolean | null): Auskunft =>
  wert === null ? 'UNGEKLAERT' : wert ? 'JA' : 'NEIN';

/** Methoden, die der Vertrag annimmt; ein Altbestand „manuell“ ist neu zu wählen. */
export const METHODEN = [
  'LINEAR',
  'DEGRESSIVE',
  'GWG_IMMEDIATE',
  'POOL',
  'DIGITAL_ONE_YEAR',
] as const satisfies readonly z.input<typeof AnlageAendernBodySchema>['depreciation']['method'][];

/** Bezeichnung der Methode am Satz- oder Listenanfang („Linear“). */
export function methodeText(method: string): string {
  const bezeichnung = text(AFA_METHODE, method);
  return `${bezeichnung.charAt(0).toUpperCase()}${bezeichnung.slice(1)}`;
}

/** Gespeicherte Angaben als Vorgabe zum Ändern. */
export function eingabeAus(anlage: Anlagegut): AnlageEingabe {
  const { openingDepreciation: vorjahre } = anlage;
  return {
    businessUnitId: anlage.businessUnitId,
    inventoryNumber: anlage.inventoryNumber,
    name: anlage.name,
    acquisitionDate: anlage.acquisitionDate,
    serviceStartDate:
      anlage.serviceStartDate === anlage.acquisitionDate ? '' : anlage.serviceStartDate,
    acquisitionCost: alsEingabe(anlage.acquisitionCost),
    businessUsePercent: alsEingabe(anlage.businessUsePercent),
    usefulLifeMonths: String(anlage.usefulLifeMonths),
    movable: auskunft(anlage.movable),
    independentlyUsable: auskunft(anlage.independentlyUsable),
    method: METHODEN.some((methode) => methode === anlage.method) ? anlage.method : '',
    annualRatePercent: alsEingabe(anlage.annualRatePercent ?? ''),
    digitalAssetCategory: anlage.digitalAssetCategory ?? '',
    evidence: anlage.evidence ?? '',
    sourceDocumentId: anlage.sourceDocumentId,
    vorjahre: vorjahre !== null,
    openingUntil: vorjahre?.until ?? '',
    openingAmount: alsEingabe(vorjahre?.amount ?? ''),
    openingEvidence: vorjahre?.evidence ?? '',
  };
}

/**
 * Vergleichstext aller Angaben, die `anlageAendern` ersetzt. Der Vertrag kennt keine
 * Version des Anlageguts; daran erkennt die Action, dass sich seit dem Laden des
 * Formulars etwas geändert hat.
 */
export const standDer = (anlage: Anlagegut): string => JSON.stringify(eingabeAus(anlage));

/** Das Formular behält seine Eingaben und beruht weiter auf dem alten Stand. */
export const INZWISCHEN_GEAENDERT =
  'Das Anlagegut wurde inzwischen geändert, oder eine andere Änderung läuft noch. Ihre Angaben sind nicht gespeichert. Laden Sie die Seite neu, und tragen Sie Ihre Änderung in den aktuellen Stand ein.';

/** Andere Methode: Digitale Wirtschaftsgüter schreibt fibu über genau zwölf Monate ab. */
export function mitMethode(eingabe: AnlageEingabe, method: string): AnlageEingabe {
  return {
    ...eingabe,
    method,
    usefulLifeMonths: method === 'DIGITAL_ONE_YEAR' ? EIN_JAHR : eingabe.usefulLifeMonths,
  };
}

/** „25,5 %“ → „25.5“; `null`, wenn es kein Prozentwert mit höchstens vier Nachkommastellen ist. */
export function prozentAusEingabe(eingabe: string): string | null {
  const gelesen = pruefeZahl(eingabe.trim().replace(/%$/, ''), {
    art: 'zahl',
    nachkommastellen: 4,
    min: 0,
    max: 100,
  });
  return gelesen.ok && gelesen.wert !== null ? String(gelesen.wert) : null;
}

const KEIN_BETRAG = 'Bitte einen Betrag mit höchstens zwei Nachkommastellen angeben.';
const KEIN_PROZENT = 'Bitte einen Prozentwert angeben, zum Beispiel 25 oder 12,5.';

/** Unlesbare Beträge und Prozente, unter dem Feld des Vertrags; leer: alles lesbar. */
export function eingabefehler(eingabe: AnlageEingabe): FieldErrors {
  const fehler: FieldErrors = {};
  if (centAus(eingabe.acquisitionCost) === null) fehler['acquisitionCost'] = [KEIN_BETRAG];
  if (prozentAusEingabe(eingabe.businessUsePercent) === null) {
    fehler['businessUsePercent'] = [KEIN_PROZENT];
  }
  if (eingabe.method === 'DEGRESSIVE' && prozentAusEingabe(eingabe.annualRatePercent) === null) {
    fehler['depreciation.annualRatePercent'] = [KEIN_PROZENT];
  }
  if (eingabe.vorjahre && centAus(eingabe.openingAmount) === null) {
    fehler['openingDepreciation.amount'] = [KEIN_BETRAG];
  }
  return fehler;
}

function betragFuerBody(eingabe: string): string {
  const cent = centAus(eingabe);
  return cent === null ? eingabe.trim() : dezimalAus(cent);
}

const prozentFuerBody = (eingabe: string) => prozentAusEingabe(eingabe) ?? eingabe.trim();
const wahrheitswert = (wert: Auskunft): boolean | null =>
  wert === 'JA' ? true : wert === 'NEIN' ? false : null;

function abschreibung(eingabe: AnlageEingabe) {
  const { method } = eingabe;
  if (method === 'DEGRESSIVE') {
    return { method, annualRatePercent: prozentFuerBody(eingabe.annualRatePercent) };
  }
  if (method === 'DIGITAL_ONE_YEAR') {
    return { method, digitalAssetCategory: eingabe.digitalAssetCategory };
  }
  return { method };
}

/** Body ohne Betrieb und Berichtigung; die Prüfung übernimmt der Vertrag in der Action. */
export function anlageBody(eingabe: AnlageEingabe) {
  return {
    inventoryNumber: eingabe.inventoryNumber.trim(),
    name: eingabe.name.trim(),
    acquisitionDate: eingabe.acquisitionDate,
    ...(eingabe.serviceStartDate ? { serviceStartDate: eingabe.serviceStartDate } : {}),
    acquisitionCost: betragFuerBody(eingabe.acquisitionCost),
    businessUsePercent: prozentFuerBody(eingabe.businessUsePercent),
    usefulLifeMonths: Number(eingabe.usefulLifeMonths),
    movable: wahrheitswert(eingabe.movable),
    independentlyUsable: wahrheitswert(eingabe.independentlyUsable),
    evidence: eingabe.evidence.trim(),
    depreciation: abschreibung(eingabe),
    ...(eingabe.sourceDocumentId ? { sourceDocumentId: eingabe.sourceDocumentId } : {}),
    ...(eingabe.vorjahre
      ? {
          openingDepreciation: {
            until: eingabe.openingUntil,
            amount: betragFuerBody(eingabe.openingAmount),
            evidence: eingabe.openingEvidence.trim(),
          },
        }
      : {}),
  };
}

/** Planmäßige AfA früherer Jahre, die nicht abgezogen wurde; `null`: keine. */
export function nichtAbgezogen(anlage: Pick<Anlagegut, 'openingDepreciation'>): string | null {
  const omitted = anlage.openingDepreciation?.omitted;
  return omitted !== undefined && (centAus(omitted) ?? 0) !== 0 ? omitted : null;
}
