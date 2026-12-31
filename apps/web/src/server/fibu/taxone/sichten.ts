import 'server-only';

// =============================================================================
// Sichten des taxone-Kerns an der Grenze zu fibu (F6, ADR 0016).
// Fachkatalog: FIBU-PORTAL-001
//
// Die taxone-Endpunkte antworten mit `TaxoneSichtSchema` (Vertrag
// bereiche/taxone.ts): einem JSON-Objekt, weil die Schemas des Kerns nicht
// exportiert sind. Den genauen Typ kennt nur der Kern
// (`TaxoneService` aus `@taxone/core`). Hier – und nur hier – bekommt jede
// Antwort ihren Typ: eine Tabelle Endpunkt → Rückgabe der Kernmethode, die
// fibu für diesen Endpunkt ruft (fibu packages/service/src/taxone/portal/
// lesen.ts, kanzlei.ts; Stand in packages/fibu-contract/VENDOR.json). Eine zweite
// Prüfung der Inhalte baut die Konsole nicht nach; der Kern hat sie erzeugt,
// der Client hat Größe und Tiefe geprüft.
//
// Kunden, Belege, Eingang, Kontofragen und Fahrten kommen seitenweise
// (TX1-LST-001): als Objekt mit einem Ausschnitt und den Zahlen zum Blättern.
//
// Hülle `wert`: fibu legt Listen und `null` unter den Schlüssel `wert`
// (`taxoneDaten` in fibu packages/service/src/taxone/kern.ts), weil die Antwort
// ein Objekt sein muss. Die Tabellen LISTEN und VIELLEICHT_LEER sagen, wo.
// Eine Liste ohne Feld `wert` ist ein Vertragsbruch und wird wie ein Ausfall
// behandelt (fail closed), nie als leere Liste.
// =============================================================================

import type { TaxoneService } from '@taxone/core';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import {
  fibuLesen,
  fibuLesenOptional,
  type FibuLeseEingabe,
  type FibuLeseErgebnis,
  type FibuMandantSeite,
  type FibuPortalSeite,
} from '../seitenabruf';
import { protokolliereFibuFehler } from '../zustand';

type Kern = TaxoneService;
/** Rückgabe einer Kernmethode (ohne Promise). */
type Sicht<M extends keyof Kern> = Kern[M] extends (...args: never[]) => Promise<infer R>
  ? R
  : never;

/** Lese-Endpunkte und die Sicht des Kerns, die fibu dort liefert. */
export interface TaxoneSichten {
  portalUebersichtLesen: Sicht<'getOverview'>;
  portalEinrichtungsstandLesen: Sicht<'getSetupStatus'>;
  portalEinstellungenLesen: Sicht<'getSettings'>;
  portalBetriebeLesen: Sicht<'listBusinessUnits'>;
  portalLeistungenLesen: Sicht<'listCatalog'>;
  portalKundenLesen: Sicht<'listCustomerPage'>;
  portalKundeLesen: NonNullable<Sicht<'getCustomer'>>;
  portalEditorKundenLesen: Sicht<'findEditorCustomers'>;
  portalTagesfrageKundenLesen: Sicht<'findDailyCustomers'>;
  portalBelegeLesen: Sicht<'listDocumentPage'>;
  portalBelegLesen: NonNullable<Sicht<'getDocument'>>;
  portalEditorLesen: Sicht<'getEditorData'>;
  portalPruefungLesen: Sicht<'getHealth'>;
  portalTagesfrageLesen: Sicht<'getDailyCheck'>;
  portalWochenplanLesen: Sicht<'getWeekPlan'>;
  portalMonatslaufLesen: Sicht<'getMonthlyRun'>;
  portalFahrtenLesen: Sicht<'getTravelOverview'>;
  portalFahrtabrechnungLesen: NonNullable<Sicht<'getTravelStatement'>>;
  portalFahrteditorLesen: Sicht<'getTripEditorData'>;
  portalUnterwegsLesen: Sicht<'getDrive'>;
  portalKontenLesen: Sicht<'getLedgerOverview'>;
  portalKontoLesen: NonNullable<Sicht<'getLedgerAccount'>>;
  portalKontenexportLesen: Sicht<'exportLedger'>;
  portalEingaengeLesen: Sicht<'listInboundInvoices'>;
  portalEingangssucheLesen: Sicht<'listInboundPage'>;
  portalEingangLesen: NonNullable<Sicht<'getInboundInvoice'>>;
  portalZuordnungenLesen: Sicht<'getAssignmentList'>;
  portalKontoauszugLesen: Sicht<'getBankList'>;
  portalFragenLesen: Sicht<'listQuestions'>;
  taxoneEinstellungenLesen: Sicht<'getSettings'>;
  taxoneBetriebeLesen: Sicht<'listBusinessUnits'>;
  taxoneLeistungenLesen: Sicht<'listCatalog'>;
  taxoneFragenLesen: Sicht<'listQuestions'>;
}

/** Schreib-Endpunkte, deren Antwort eine Sicht des Kerns ist (`TaxoneSichtSchema`). */
export interface TaxoneAntworten {
  portalMonatVorbereiten: Sicht<'prepareMonth'>;
  portalEntwuerfeAusstellen: Sicht<'issueDrafts'>;
  portalKundeSpeichern: Sicht<'saveCustomer'>;
  portalLeistungspreisSetzen: Sicht<'setCatalogPrice'>;
  portalOrtSpeichern: Sicht<'savePlace'>;
  portalFahrtBeginnen: Sicht<'startDrive'>;
  portalAnkunftBerechnen: Sicht<'getDriveArrival'>;
  portalTagesfrageBeantworten: Sicht<'answerDaily'>;
  portalKontobuchungBeantworten: Sicht<'answerBank'>;
  portalKontobuchungZuruecknehmen: Sicht<'undoBank'>;
  taxoneLeistungSpeichern: Sicht<'saveCatalogItem'>;
  taxoneLeistungFreigeben: Sicht<'approveCatalogItem'>;
  taxoneBetriebSpeichern: Sicht<'saveBusinessUnit'>;
}

export type TaxoneSichtName = keyof TaxoneSichten;

/** Listen des Kerns: unter `wert`. */
const LISTEN: ReadonlySet<TaxoneSichtName> = new Set<TaxoneSichtName>([
  'portalBetriebeLesen',
  'portalLeistungenLesen',
  'taxoneBetriebeLesen',
  'taxoneLeistungenLesen',
]);

/** Objekt oder `null` des Kerns: `null` als `{ wert: null }`. */
const VIELLEICHT_LEER: ReadonlySet<TaxoneSichtName> = new Set<TaxoneSichtName>([
  'portalUnterwegsLesen',
]);

class TaxoneHuelleFehler extends Error {
  constructor(readonly endpunkt: string) {
    super(`taxone: Antwort von ${endpunkt} ohne erwartete Hülle`);
    this.name = 'TaxoneHuelleFehler';
  }
}

/** Antwort eines Lese-Endpunkts als Sicht des Kerns (die eine Stelle je Sicht, siehe Kopf). */
export function alsSicht<N extends TaxoneSichtName>(name: N, daten: unknown): TaxoneSichten[N] {
  const objekt = (daten ?? {}) as Record<string, unknown>;
  if (LISTEN.has(name)) {
    if (!Array.isArray(objekt['wert'])) throw new TaxoneHuelleFehler(name);
    return objekt['wert'] as TaxoneSichten[N];
  }
  if (VIELLEICHT_LEER.has(name) && Object.hasOwn(objekt, 'wert') && objekt['wert'] === null) {
    return null as TaxoneSichten[N];
  }
  return objekt as unknown as TaxoneSichten[N];
}

/** Antwort eines Schreib-Endpunkts als Sicht des Kerns. */
export function alsAntwort<N extends keyof TaxoneAntworten>(
  _name: N,
  daten: unknown,
): TaxoneAntworten[N] {
  return daten as TaxoneAntworten[N];
}

type Seite = FibuPortalSeite | FibuMandantSeite;
type Eingabe<N extends TaxoneSichtName> = FibuLeseEingabe<(typeof ENDPUNKTE)[N]>;

function mitSicht<N extends TaxoneSichtName>(
  name: N,
  ergebnis: FibuLeseErgebnis<unknown>,
): FibuLeseErgebnis<TaxoneSichten[N]> {
  if (!ergebnis.ok) return ergebnis;
  try {
    return { ok: true, daten: alsSicht(name, ergebnis.daten), requestId: ergebnis.requestId };
  } catch (fehler) {
    if (!(fehler instanceof TaxoneHuelleFehler)) throw fehler;
    protokolliereFibuFehler({ komponente: 'fibu-seite', endpunkt: name }, fehler);
    return { ok: false, zustand: { art: 'NICHT_ERREICHBAR', requestId: ergebnis.requestId } };
  }
}

/**
 * Liest eine taxone-Sicht für die Seite (`fibuLesen`: 404 → notFound(),
 * 403 → „Kein Zugriff“, Ausfall → „nicht erreichbar“).
 */
export async function taxoneLesen<N extends TaxoneSichtName>(
  seite: Seite,
  name: N,
  eingabe: Eingabe<N> = {} as Eingabe<N>,
): Promise<FibuLeseErgebnis<TaxoneSichten[N]>> {
  const ergebnis = await fibuLesen(seite, ENDPUNKTE[name], eingabe as never);
  return mitSicht(name, ergebnis);
}

/**
 * Wie `taxoneLesen`, aber 404 ergibt `daten: null`. Für die Kanzlei: Ohne
 * eingerichtete Buchhaltung antworten alle taxone-Endpunkte mit 404
 * (`buchhaltungPflicht` im taxone-Kern von fibu).
 */
export async function taxoneLesenOptional<N extends TaxoneSichtName>(
  seite: Seite,
  name: N,
  eingabe: Eingabe<N> = {} as Eingabe<N>,
): Promise<FibuLeseErgebnis<TaxoneSichten[N] | null>> {
  const ergebnis = await fibuLesenOptional(seite, ENDPUNKTE[name], eingabe as never);
  if (ergebnis.ok && ergebnis.daten === null) return { ...ergebnis, daten: null };
  return mitSicht(name, ergebnis);
}
