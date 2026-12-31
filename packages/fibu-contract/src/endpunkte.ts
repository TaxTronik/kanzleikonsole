// =============================================================================
// Endpunktregister von fibu (ADR 0001 §3, Meilenstein F3a)
// Fachkatalog: FIBU-POST-STEPUP-001, FIBU-PORTAL-001, FIBU-AUDITOR-ACCESS-001
// (ungeprüfte Entwürfe)
//
// Ein Eintrag je Endpunkt mit Methode, Pfadmuster, zugelassenen Akteursarten,
// nötigem fibu-Recht, erneuter Anmeldung (`stp`), Schemas für Pfad, Query,
// Body und Antwort, Erfolgsstatus und den erlaubten Gründen eines 403
// (`verweigerungen`) und 409 (`konflikte`). Vorbild: `endpunkte.ts` des
// Tax-CMS (de4c489).
//
// Eine Quelle für beide Seiten: Der Dienst (F3b) registriert jede Route aus
// diesem Register und prüft Eingaben mit diesen Schemas; die Konsole (F5)
// vendort den Vertrag und speist ihren Client mit einem Eintrag.
//
// Pfadregeln (`register` weist andere Definitionen beim Laden ab):
//
//   /v1/mandanten/:mandantId/portal/…   nur MANDANT (taxone im Portal)
//   /v1/mandanten/:mandantId/…          nur KANZLEI, an `cli.id` gebunden
//   /v1/pruefer/…                       nur PRUEFER; unter
//                                       /v1/pruefer/freigaben/:freigabeId/…
//                                       muss `pfg` gleich `:freigabeId` sein
//   /v1/system/…                        nur SYSTEM, nie eine Person
//   /v1/ich                             KANZLEI, MANDANT, PRUEFER
//   /v1/health                          ohne Bestätigung (nur Dienst-Token)
//
// Jede andere Akteursart erhält 404 wie ein unbekannter Pfad. Gründe eines 403
// ergänzt `register` aus den Eigenschaften des Eintrags (Recht → RECHT_FEHLT,
// `stp` → ERNEUTE_ANMELDUNG, Portal → PORTAL_GESPERRT, Prüferfreigabe →
// FREIGABE_NICHT_GUELTIG); weitere (VIER_AUGEN) nennt der Eintrag selbst.
// =============================================================================

import { z } from 'zod';
import { AKTEUR_ARTEN, RECHTE, type AkteurArt, type AkteurClaims, type Recht } from './akteur';
import { STP_AKTION_SCHLUESSEL, type StpAktion } from './erneute-anmeldung';
import {
  FehlerSchema,
  KONFLIKT_GRUENDE,
  STATUS_URSACHEN,
  URSACHE_FELD,
  MAX_BELEG_BYTES,
  MAX_BODY_BYTES,
  MAX_LOGO_BYTES,
  VERWEIGERUNG_GRUENDE,
  type KonfliktGrund,
  type StatusUrsache,
  type VerweigerungGrund,
} from './fehler';
import {
  AbgabeAnfordernBodySchema,
  ElsterErgebnisAntwortSchema,
  ElsterErgebnisBodySchema,
  ElsterVorgangAntwortSchema,
  ElsterVorgangBodySchema,
  GestattungBodySchema,
  GestattungEndeBodySchema,
  GestattungNachweisBodySchema,
  GestattungSichtSchema,
  JahrQuerySchema,
  PruefvermerkAntwortSchema,
  SteuerUebersichtAntwortSchema,
  VoranmeldungDetailAntwortSchema,
  VoranmeldungenAntwortSchema,
} from './bereiche/abgaben';
import {
  ArbeitslisteAntwortSchema,
  ArbeitslisteBodySchema,
  ExportAnfordernAntwortSchema,
  ExportAnfordernBodySchema,
  ExporteAntwortSchema,
  JahresabschlussAntwortSchema,
  PruefungAnfordernAntwortSchema,
  PruefungAnfordernBodySchema,
  PruefungenAntwortSchema,
} from './bereiche/auswertungen';
import {
  AnlageAbgangBodySchema,
  AnlageAbgangWiderrufBodySchema,
  AnlageAendernBodySchema,
  AnlageAnlegenBodySchema,
  AnlageDetailSchema,
  AnlageLoeschenAntwortSchema,
  AnlageLoeschenBodySchema,
  AnlagenAntwortSchema,
  berichtigtZeitraum,
} from './bereiche/anlagen';
import {
  ArbeitspositionAuslagernAntwortSchema,
  BelegeAntwortSchema,
  BelegeQuerySchema,
  BerichtigungAntwortSchema,
  BerichtigungBodySchema,
  BuchungskatalogAntwortSchema,
  BuchungskatalogQuerySchema,
  FestschreibenAntwortSchema,
  KontenAntwortSchema,
  KontenQuerySchema,
  KontoblattAntwortSchema,
  KontoblattPfadSchema,
  KontoblattQuerySchema,
  ManuelleBuchungAntwortSchema,
  ManuelleBuchungBodySchema,
  StapelAnlegenAntwortSchema,
  StapelAnlegenBodySchema,
  StapelBefuellenAntwortSchema,
  StapelBefuellenBodySchema,
  StapelDetailAntwortSchema,
  StapelListeAntwortSchema,
  StapelListeQuerySchema,
  StapelVersionBodySchema,
  StapelZustandAntwortSchema,
  StornoAntwortSchema,
  StornoBodySchema,
  VorgangsbuchungAntwortSchema,
  VorgangsbuchungBodySchema,
} from './bereiche/buchen';
import {
  BetriebAntwortSchema,
  BetriebBodySchema,
  BetriebDatevBodySchema,
  EinrichtungAntwortSchema,
  EinrichtungBodySchema,
  KontenstammAntwortSchema,
  KontenstammBodySchema,
  MandantStammdatenAntwortSchema,
  MandantStammdatenBodySchema,
  setztDatevNummern,
  UebersichtAntwortSchema,
  UmsatzsteuerjahrAntwortSchema,
  UmsatzsteuerjahrBodySchema,
  WirtschaftsjahrAntwortSchema,
  WirtschaftsjahrBodySchema,
  WirtschaftsjahrSperreBodySchema,
} from './bereiche/einrichtung';
import {
  AuftragAntwortSchema,
  DateiKopfSchema,
  IdAntwortSchema,
  JahrTextSchema,
  KeineParamsSchema,
  LeerSchema,
  MandantPfadSchema,
  mandantPfadMit,
  UuidSchema,
  ZeitpunktSchema,
  SeiteQuerySchema,
} from './bereiche/gemeinsam';
import {
  GesellschafterAendernBodySchema,
  GesellschafterAnlegenBodySchema,
  GesellschafterAustrittBodySchema,
  GesellschafterListeAntwortSchema,
  GesellschafterSichtSchema,
} from './bereiche/gesellschafter';
import {
  EigeneFreigabeAntwortSchema,
  EigeneFreigabenAntwortSchema,
  FreigabeAuswahlAntwortSchema,
  FreigabeErteilenAntwortSchema,
  FreigabeErteilenBodySchema,
  FreigabenAntwortSchema,
  FreigabeWiderrufenAntwortSchema,
  FreigabeWiderrufenBodySchema,
  PrueferBelegAntwortSchema,
  PrueferBelegeAntwortSchema,
  PrueferBelegPfadSchema,
  PrueferExportAntwortSchema,
  PrueferExporteAntwortSchema,
  PrueferExporteQuerySchema,
  PrueferExportPfadSchema,
  PrueferFreigabePfadSchema,
  PrueferJournalAntwortSchema,
  PrueferJournalQuerySchema,
  PrueferKontenAntwortSchema,
  PrueferKontoblattAntwortSchema,
  PrueferKontoPfadSchema,
  PrueferUebersichtAntwortSchema,
  PrueferZeitraumQuerySchema,
} from './bereiche/prueferzugang';
import {
  ShopAbrufBodySchema,
  ShopAnbindungAntwortSchema,
  ShopAnbindungBodySchema,
  ShopEntsperrenAntwortSchema,
  ShopEntsperrenBodySchema,
  ShopStandAntwortSchema,
} from './bereiche/shop-feed';
import {
  AbholungAbweisenAntwortSchema,
  AbholungAbweisenBodySchema,
  AbholungAbweisungenAntwortSchema,
  AbholungAntwortSchema,
  AbholungDateiKopfSchema,
  AbholungBestaetigenAntwortSchema,
  AbholungBestaetigenBodySchema,
  AbholungPfadSchema,
  AbholungQuerySchema,
  BelegAntwortSchema,
  BelegeAbgleichenAntwortSchema,
  BelegeAbgleichenBodySchema,
  BelegQuerySchema,
  DateinameSchema,
  MimeSchema,
  SiegelOffenAntwortSchema,
  SiegelOffenQuerySchema,
  ZeitstempelAbliefernAntwortSchema,
  ZeitstempelAbliefernBodySchema,
} from './bereiche/system';
import {
  AngebotsstatusBodySchema,
  AuszugskontoAntwortSchema,
  BankkontenAntwortSchema,
  BankkontoAntwortSchema,
  BankkontoBodySchema,
  BankkontoPfadSchema,
  BelegartQuerySchema,
  BelegdateiQuerySchema,
  BelegNummerAntwortSchema,
  BelegPfadSchema,
  BelegsucheQuerySchema,
  BetriebZuordnungBodySchema,
  ChecklisteBodySchema,
  EditorKundenQuerySchema,
  EingangDateiPfadSchema,
  EingangKontoBodySchema,
  EingangLesestandAntwortSchema,
  EingangPfadSchema,
  EingangssucheQuerySchema,
  EinrichtungsschrittBodySchema,
  EurobetragBodySchema,
  FahrtabrechnungPfadSchema,
  FahrtAbschlussAntwortSchema,
  FahrtenQuerySchema,
  FahrtPfadSchema,
  FrageAntwortBodySchema,
  FrageGestelltAntwortSchema,
  FragePfadSchema,
  FrageStellenBodySchema,
  GeldkontoBodySchema,
  HinweisBodySchema,
  IdsBodySchema,
  KontoAntwortSchema,
  KontobuchungPfadSchema,
  KontoPfadSchema,
  KopieBodySchema,
  KundePfadSchema,
  KundenlisteQuerySchema,
  LastschriftBodySchema,
  LeistungPfadSchema,
  MonatBodySchema,
  OptionaleIdQuerySchema,
  PortalFreischaltungBodySchema,
  PortalStandAntwortSchema,
  RueckzahlungBodySchema,
  SeriePfadSchema,
  StornoGrundBodySchema,
  TaxoneDatenSchema,
  TaxoneSichtSchema,
  TagesfrageKundenQuerySchema,
  TerminPfadSchema,
  ZahlungBodySchema,
  ZahlungszuordnungBodySchema,
  ZuordnungenQuerySchema,
  TagQuerySchema,
  MonatQuerySchema,
  KontenjahrQuerySchema,
} from './bereiche/taxone';

export const ENDPUNKT_METHODEN = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type EndpunktMethode = (typeof ENDPUNKT_METHODEN)[number];

/**
 * Nötiges fibu-Recht einer Kanzleiperson: eines aus `RECHTE`, `lesen` (mindestens
 * eines der drei, wie `fibuPermissions().any` im Quellstand) oder `null`
 * (kein fibu-Recht nötig; nur Stammdaten und Endpunkte anderer Akteursarten).
 */
export type EndpunktRecht = Recht | 'lesen' | null;

/** Art des Bodys bzw. der Antwort: JSON im Umschlag oder rohe Bytes. */
export type Inhaltsart = 'json' | 'datei';

export interface Endpunkt {
  readonly name: string;
  readonly methode: EndpunktMethode;
  /** Muster unter `/v1/`, z. B. `/v1/mandanten/:mandantId/stapel/:stapelId`. */
  readonly pfad: string;
  /** Zugelassene Akteursarten (`knd`); leer nur ohne Bestätigung (`health`). Eingefroren. */
  readonly akteure: readonly AkteurArt[];
  /** Akteursbestätigung verlangt; `false` nur für `health`. */
  readonly akteur: boolean;
  /** Pfad unter `/v1/mandanten/:mandantId/…`: an `cli.id` gebunden. */
  readonly mandantenbezogen: boolean;
  /** Portal-Pfad (`…/portal/…`): nur MANDANT, taxone muss freigeschaltet sein. */
  readonly portal: boolean;
  /** Prüferpfad mit `:freigabeId`: `pfg` der Bestätigung muss gleich sein. */
  readonly freigabeGebunden: boolean;
  readonly recht: EndpunktRecht;
  /** Aktion der erneuten Anmeldung oder `null`. */
  readonly stp: StpAktion | null;
  /**
   * Bedingung für `stp` aus dem geprüften Body (Quellstand: DATEV-Nummern bei
   * Einrichtung und Betrieb); `null` heißt immer.
   */
  readonly stpBedingung: ((body: unknown) => boolean) | null;
  /** Strenges Objekt mit genau den Parametern des Musters. */
  readonly paramsSchema: z.ZodType;
  readonly querySchema: z.ZodType | null;
  readonly bodyArt: Inhaltsart | null;
  /** Schema des JSON-Bodys; `null` ohne Body oder bei `bodyArt: 'datei'`. */
  readonly bodySchema: z.ZodType | null;
  /** Höchste Body-Größe in Bytes (0 ohne Body). */
  readonly maxBodyBytes: number;
  readonly antwortArt: Inhaltsart;
  /** Schema von `daten` (JSON) bzw. der Dateimetadaten im Header (`datei`). */
  readonly antwortSchema: z.ZodType;
  readonly erfolgStatus: 200 | 201;
  /** Gründe eines 403; jedes 403 dieses Endpunkts trägt genau einen davon. */
  readonly verweigerungen: readonly VerweigerungGrund[];
  /**
   * Gründe eines 409; jedes 409 dieses Endpunkts trägt genau einen davon. Jeder
   * schreibende Endpunkt für Personen führt ZWISCHENZEITLICH_GEAENDERT
   * (`mitGleichzeitigkeit`).
   */
  readonly konflikte: readonly KonfliktGrund[];
  /**
   * Ursachen eines 409 STATUS_UNPASSEND dieses Endpunkts; die Antwort nennt genau eine
   * davon in `felder.ursache`. Leer genau dort, wo `konflikte` den Grund nicht führt.
   */
  readonly statusUrsachen: readonly StatusUrsache[];
  /**
   * So lange wartet der Client in Millisekunden auf die Antwort; `null` heißt:
   * die Vorgabe des Clients (10 s). Bricht er früher ab, als der Dienst fertig
   * sein kann, bleibt der Ausgang einer Schreibanfrage unklar (FP-A4-02).
   */
  readonly zeitlimitMs: number | null;
  /**
   * So viele Bytes nimmt der Client als JSON-Antwort höchstens an; `null` heißt: seine
   * Vorgabe (8 MiB). Eine größere Antwort weist er als Störung ab.
   */
  readonly antwortMaxBytes: number | null;
}

interface Definition {
  methode: EndpunktMethode;
  pfad: string;
  /** Standard: abgeleitet aus dem Pfad (Pfadregeln im Kopf). */
  akteure?: readonly AkteurArt[];
  akteur?: boolean;
  /** Pflicht für KANZLEI-Endpunkte. */
  recht?: EndpunktRecht;
  stp?: StpAktion;
  stpBedingung?: (body: unknown) => boolean;
  params: z.ZodType;
  query?: z.ZodType;
  body?: z.ZodType;
  /** Bytes statt JSON; Metadaten stehen dann in `query`. */
  bodyDatei?: { maxBytes: number };
  antwort?: z.ZodType;
  /** Datei-Antwort (Bytes, Metadaten im Header `x-fibu-datei`). */
  antwortDatei?: true;
  /**
   * Kopf der Datei-Antwort, wo er über `DateiKopfSchema` hinausgeht (eine
   * strenge Erweiterung davon); nur mit `antwortDatei`.
   */
  dateiKopf?: z.ZodType;
  status?: 200 | 201;
  verweigerungen?: readonly VerweigerungGrund[];
  konflikte?: readonly KonfliktGrund[];
  /** Pflicht mit STATUS_UNPASSEND in `konflikte` (`pruefeStatusUrsachen`). */
  statusUrsachen?: readonly StatusUrsache[];
  /** Nur wo die Vorgabe des Clients nicht reicht (`pruefeZeitlimit`). */
  zeitlimitMs?: number;
  /** Nur wo die Vorgabe des Clients nicht reicht (`pruefeAntwortgroesse`). */
  antwortMaxBytes?: number;
}

/**
 * Zeitlimit aller Endpunkte, die länger dauern können als die 10 s der Vorgabe:
 *
 *   ganze Stapel, auch ihr Lesen (bis 2 000 Umsätze, 10 000 Zeilen), das Einreichen eines Belegs
 *     (Kontoauszug mit 5 000 Zeilen, FP-A5-03), Monatslauf mit zehn Belegen (FP-A8-01)
 *   jeder Druck einer PDF, auch das Speichern der Gestaltung (Probedruck): je Beleg
 *     bis zu 35 s (`DRUCK_START_ZEITLIMIT_MS`, `DRUCK_ZEITLIMIT_MS` in @fibu/service)
 *   die Gesamtprüfung der Mandantin, die als einzige Sicht den ganzen Bestand liest
 *
 * Der Dienst wiederholt einen Abbruch durch einen gleichzeitigen Schreiber; der letzte
 * Versuch beginnt spätestens nach 10 s, wartet höchstens 10 s auf eine Verbindung und läuft
 * höchstens 38 s, den Rest dieses Zeitlimits ohne Reserve für die Antwort (`transaktionFuer`
 * in apps/api/src/app.ts). Alle übrigen Sichten lesen einen Ausschnitt oder zählen;
 * Exporte, Abgaben und Prüfungen der Kanzlei rechnet der Worker.
 */
export const LANGES_ZEITLIMIT_MS = 60_000;
/** Mehr nimmt der Client der Konsole nicht an. */
const MAX_ZEITLIMIT_MS = 120_000;

/**
 * Größte JSON-Antwort des Dienstes; mehr nimmt der Client der Konsole nicht an. Sie gilt
 * nur für einen ganzen Stapel: An der Höchstzahl von 10 000 Zeilen und 2 000 Umsätzen sind
 * es mit üblichen Texten 13 MiB, mit den längsten 28 MiB. Alle übrigen Sichten liefern
 * Seiten oder Ausschnitte unter der Vorgabe des Clients.
 */
export const MAX_ANTWORT_BYTES = 64 * 1024 * 1024;

export const MANDANT_PFAD = '/v1/mandanten/:mandantId';
export const PORTAL_PFAD = `${MANDANT_PFAD}/portal/`;
export const PRUEFER_PFAD = '/v1/pruefer/';
export const PRUEFER_FREIGABE_PFAD = '/v1/pruefer/freigaben/:freigabeId';
export const SYSTEM_PFAD = '/v1/system/';
export const ICH_PFAD = '/v1/ich';
export const HEALTH_PFAD = '/v1/health';

/** Akteursarten, die sich aus dem Pfad ergeben (fail closed: nie mehr als dort erlaubt). */
/**
 * Kanzleipfade, die zusätzlich der Systemakteur der Konsole aufruft (fail
 * closed, abschließende Liste): Die Konsole gleicht die Stammdaten aus einem
 * Worker-Job als Systemakteur ab, wiederholbar und idempotent (Entscheidung
 * F3b-Nachzug). Gebunden ist der Systemakteur nur an den Tenant; einen
 * Mandanten-Claim trägt er nicht.
 */
export const SYSTEM_AUCH_AUF_KANZLEIPFAD: ReadonlySet<string> = new Set([
  'mandantStammdatenSetzen',
]);

export function akteureAusPfad(pfad: string): readonly AkteurArt[] {
  if (pfad === HEALTH_PFAD) return [];
  if (pfad === ICH_PFAD) return ['KANZLEI', 'MANDANT', 'PRUEFER'];
  if (pfad.startsWith(PORTAL_PFAD)) return ['MANDANT'];
  if (pfad.startsWith(PRUEFER_PFAD)) return ['PRUEFER'];
  if (pfad.startsWith(SYSTEM_PFAD)) return ['SYSTEM'];
  return ['KANZLEI'];
}

/**
 * Prüft die Akteursarten einer Definition (fail closed): bekannt, ohne
 * Doppelte, mindestens eine (außer `health`) und genau die, die der Pfad
 * zulässt. Wirft beim Laden des Vertrags.
 */
export function pruefeAkteure(
  name: string,
  pfad: string,
  akteur: boolean,
  akteure: readonly unknown[] | undefined,
): readonly AkteurArt[] {
  let soll = akteureAusPfad(pfad);
  if (!akteur) {
    if (pfad !== HEALTH_PFAD) throw new Error(`Endpunkt ${name}: ohne Bestätigung nur health`);
    if (akteure !== undefined && akteure.length > 0) {
      throw new Error(`Endpunkt ${name}: ohne Bestätigung keine Akteursarten`);
    }
    return Object.freeze([]);
  }
  if (pfad === HEALTH_PFAD) throw new Error(`Endpunkt ${name}: health ohne Bestätigung`);
  const auchSystem = SYSTEM_AUCH_AUF_KANZLEIPFAD.has(name);
  if (
    auchSystem &&
    (soll.length !== 1 || soll[0] !== 'KANZLEI' || !pfad.startsWith(MANDANT_PFAD))
  ) {
    throw new Error(
      `Endpunkt ${name}: Systemakteur zusätzlich nur auf Mandantenpfaden der Kanzlei`,
    );
  }
  if (auchSystem) soll = [...soll, 'SYSTEM'];
  const arten = akteure ?? soll;
  if (!Array.isArray(arten) || arten.length === 0) {
    throw new Error(`Endpunkt ${name}: mindestens eine Akteursart`);
  }
  for (const a of arten) {
    if (!(AKTEUR_ARTEN as readonly unknown[]).includes(a)) {
      throw new Error(`Endpunkt ${name}: unbekannte Akteursart`);
    }
  }
  if (new Set(arten).size !== arten.length) throw new Error(`Endpunkt ${name}: Akteursart doppelt`);
  if (arten.length !== soll.length || arten.some((a) => !soll.includes(a as AkteurArt))) {
    throw new Error(`Endpunkt ${name}: Akteursarten passen nicht zum Pfad`);
  }
  if (arten.includes('SYSTEM') && arten.length !== 1 && !auchSystem) {
    throw new Error(`Endpunkt ${name}: SYSTEM nur allein`);
  }
  return Object.freeze([...(arten as AkteurArt[])]);
}

/** Recht und erneute Anmeldung (fail closed). */
export function pruefeRecht(
  name: string,
  akteure: readonly AkteurArt[],
  recht: EndpunktRecht | undefined,
  stp: unknown,
  stpBedingung: unknown,
): { recht: EndpunktRecht; stp: StpAktion | null } {
  const nurKanzlei = akteure.length === 1 && akteure[0] === 'KANZLEI';
  if (nurKanzlei && recht === undefined) {
    throw new Error(`Endpunkt ${name}: KANZLEI-Endpunkt ohne Angabe des Rechts`);
  }
  if (!nurKanzlei && recht !== undefined && recht !== null) {
    throw new Error(`Endpunkt ${name}: Recht nur an KANZLEI-Endpunkten`);
  }
  const r = recht ?? null;
  if (r !== null && r !== 'lesen' && !(RECHTE as readonly unknown[]).includes(r)) {
    throw new Error(`Endpunkt ${name}: unbekanntes Recht`);
  }
  if (stp === undefined) {
    if (stpBedingung !== undefined) throw new Error(`Endpunkt ${name}: Bedingung ohne stp`);
    return { recht: r, stp: null };
  }
  if (!nurKanzlei) throw new Error(`Endpunkt ${name}: stp nur an KANZLEI-Endpunkten`);
  if (!(STP_AKTION_SCHLUESSEL as readonly unknown[]).includes(stp)) {
    throw new Error(`Endpunkt ${name}: unbekannte stp-Aktion`);
  }
  if (r === null || r === 'lesen') {
    throw new Error(`Endpunkt ${name}: stp nur mit schreibendem Recht`);
  }
  if (stpBedingung !== undefined && typeof stpBedingung !== 'function') {
    throw new Error(`Endpunkt ${name}: stp-Bedingung ist keine Funktion`);
  }
  return { recht: r, stp: stp as StpAktion };
}

/**
 * Gründe eines 403: aus den Eigenschaften abgeleitet, dazu ausdrücklich
 * genannte. Ein ausdrücklicher Grund, dessen Bedingung fehlt, wird abgewiesen.
 */
export function pruefeVerweigerungen(
  name: string,
  e: Pick<Endpunkt, 'recht' | 'stp' | 'portal' | 'freigabeGebunden' | 'akteure'>,
  ausdruecklich: readonly unknown[] | undefined,
): readonly VerweigerungGrund[] {
  const abgeleitet = new Set<VerweigerungGrund>();
  if (e.recht !== null) abgeleitet.add('RECHT_FEHLT');
  if (e.stp !== null) abgeleitet.add('ERNEUTE_ANMELDUNG');
  if (e.portal) abgeleitet.add('PORTAL_GESPERRT');
  if (e.freigabeGebunden) abgeleitet.add('FREIGABE_NICHT_GUELTIG');
  const liste = ausdruecklich ?? [];
  if (!Array.isArray(liste)) throw new Error(`Endpunkt ${name}: verweigerungen ist keine Liste`);
  for (const g of liste) {
    if (!(VERWEIGERUNG_GRUENDE as readonly unknown[]).includes(g)) {
      throw new Error(`Endpunkt ${name}: unbekannter Verweigerungsgrund`);
    }
    if (abgeleitet.has(g as VerweigerungGrund)) {
      throw new Error(`Endpunkt ${name}: Verweigerungsgrund ${String(g)} ergibt sich schon`);
    }
    // Eine Wirkung, die nur dem Systemakteur zusteht (Anonymisierung, FP-A5-09).
    if (g === 'RECHT_FEHLT') {
      if (!(e.akteure.includes('KANZLEI') && e.akteure.includes('SYSTEM'))) {
        throw new Error(`Endpunkt ${name}: RECHT_FEHLT ohne Recht nur neben SYSTEM`);
      }
      continue;
    }
    if (g !== 'VIER_AUGEN') {
      throw new Error(`Endpunkt ${name}: Verweigerungsgrund ${String(g)} ohne Bedingung`);
    }
    if (!(e.akteure.length === 1 && e.akteure[0] === 'KANZLEI')) {
      throw new Error(`Endpunkt ${name}: VIER_AUGEN nur an KANZLEI-Endpunkten`);
    }
  }
  if (new Set(liste).size !== liste.length) {
    throw new Error(`Endpunkt ${name}: Verweigerungsgrund doppelt`);
  }
  const alle = new Set<VerweigerungGrund>([...abgeleitet, ...(liste as VerweigerungGrund[])]);
  return Object.freeze(VERWEIGERUNG_GRUENDE.filter((g) => alle.has(g)));
}

/** Konfliktgründe (fail closed): bekannt, ohne Doppelte, nie an `health`. */
export function pruefeKonflikte(
  name: string,
  akteur: boolean,
  konflikte: readonly unknown[] | undefined,
): readonly KonfliktGrund[] {
  const liste = konflikte ?? [];
  if (!Array.isArray(liste)) throw new Error(`Endpunkt ${name}: konflikte ist keine Liste`);
  for (const k of liste) {
    if (!(KONFLIKT_GRUENDE as readonly unknown[]).includes(k)) {
      throw new Error(`Endpunkt ${name}: unbekannter Konfliktgrund`);
    }
  }
  if (new Set(liste).size !== liste.length) {
    throw new Error(`Endpunkt ${name}: Konfliktgrund doppelt`);
  }
  if (!akteur && liste.length > 0) {
    throw new Error(`Endpunkt ${name}: ohne Bestätigung keine Konflikte`);
  }
  return Object.freeze([...(liste as KonfliktGrund[])]);
}

/** Ursachen genau dort, wo `konflikte` STATUS_UNPASSEND führt: bekannt, ohne Doppelte. */
export function pruefeStatusUrsachen(
  name: string,
  konflikte: readonly KonfliktGrund[],
  ursachen: readonly unknown[] | undefined,
): readonly StatusUrsache[] {
  const liste = ursachen ?? [];
  if (!Array.isArray(liste)) throw new Error(`Endpunkt ${name}: statusUrsachen ist keine Liste`);
  if (konflikte.includes('STATUS_UNPASSEND') !== liste.length > 0) {
    throw new Error(`Endpunkt ${name}: Ursachen genau mit STATUS_UNPASSEND`);
  }
  if (liste.some((u) => !(STATUS_URSACHEN as readonly unknown[]).includes(u))) {
    throw new Error(`Endpunkt ${name}: unbekannte Statusursache`);
  }
  if (new Set(liste).size !== liste.length) {
    throw new Error(`Endpunkt ${name}: Statusursache doppelt`);
  }
  return Object.freeze([...(liste as StatusUrsache[])]);
}

/** Zeitlimit des Clients: ganze Millisekunden bis zwei Minuten oder die Vorgabe (`null`). */
export function pruefeZeitlimit(name: string, zeitlimitMs: number | undefined): number | null {
  if (zeitlimitMs === undefined) return null;
  if (!Number.isInteger(zeitlimitMs) || zeitlimitMs < 1 || zeitlimitMs > MAX_ZEITLIMIT_MS) {
    throw new Error(`Endpunkt ${name}: Zeitlimit außerhalb von 1 bis ${MAX_ZEITLIMIT_MS} ms`);
  }
  return zeitlimitMs;
}

/** Antwortgröße des Clients: ganze Bytes bis `MAX_ANTWORT_BYTES` oder die Vorgabe (`null`). */
export function pruefeAntwortgroesse(
  name: string,
  antwortMaxBytes: number | undefined,
  antwortArt: Inhaltsart,
): number | null {
  if (antwortMaxBytes === undefined) return null;
  // Für Dateien gilt im Client ohnehin die Obergrenze.
  if (antwortArt !== 'json') throw new Error(`Endpunkt ${name}: Antwortgröße nur für JSON`);
  if (
    !Number.isInteger(antwortMaxBytes) ||
    antwortMaxBytes < 1 ||
    antwortMaxBytes > MAX_ANTWORT_BYTES
  ) {
    throw new Error(`Endpunkt ${name}: Antwortgröße außerhalb von 1 bis ${MAX_ANTWORT_BYTES}`);
  }
  return antwortMaxBytes;
}

/**
 * Ein gleichzeitiger Schreiber kann jede ändernde Anfrage abbrechen lassen oder
 * ihre Sperre zu lange halten. Der Dienst wiederholt einen Abbruch begrenzt; bleibt
 * es dabei, antwortet er einer Person 409 ZWISCHENZEITLICH_GEAENDERT. Deshalb führt
 * jeder Endpunkt für Personen außer GET diesen Grund, auch wenn seine Definition ihn
 * nicht nennt (FP-A5-01). Endpunkte nur für den Systemakteur führen ihn nicht: Er
 * bekommt das wiederholbare 503 ZEITLIMIT, denn ein 409 wertet er als endgültig.
 */
export function mitGleichzeitigkeit(
  methode: EndpunktMethode,
  akteure: readonly AkteurArt[],
  konflikte: readonly KonfliktGrund[],
): readonly KonfliktGrund[] {
  const fuerPersonen = akteure.some((art) => art !== 'SYSTEM');
  if (!fuerPersonen || methode === 'GET' || konflikte.includes('ZWISCHENZEITLICH_GEAENDERT')) {
    return konflikte;
  }
  return Object.freeze([...konflikte, 'ZWISCHENZEITLICH_GEAENDERT' as const]);
}

/** Body-Art, Schema und Größe (fail closed): GET und DELETE ohne Body. */
export function pruefeInhalt(
  name: string,
  methode: EndpunktMethode,
  d: Pick<Definition, 'body' | 'bodyDatei' | 'antwort' | 'antwortDatei' | 'dateiKopf' | 'query'>,
): Pick<Endpunkt, 'bodyArt' | 'bodySchema' | 'maxBodyBytes' | 'antwortArt' | 'antwortSchema'> {
  if (d.body !== undefined && d.bodyDatei !== undefined) {
    throw new Error(`Endpunkt ${name}: JSON-Body und Datei zugleich`);
  }
  const mitBody = d.body !== undefined || d.bodyDatei !== undefined;
  if (mitBody && (methode === 'GET' || methode === 'DELETE')) {
    throw new Error(`Endpunkt ${name}: ${methode} ohne Body`);
  }
  if (d.bodyDatei !== undefined) {
    const max = d.bodyDatei.maxBytes;
    if (!Number.isInteger(max) || max <= 0 || max > MAX_BELEG_BYTES) {
      throw new Error(`Endpunkt ${name}: Dateigröße außerhalb der Grenzen`);
    }
    if (d.query === undefined) throw new Error(`Endpunkt ${name}: Datei ohne Metadaten`);
  }
  if ((d.antwort === undefined) === (d.antwortDatei === undefined)) {
    throw new Error(`Endpunkt ${name}: genau eine Antwortart`);
  }
  if (d.antwortDatei !== undefined && methode !== 'GET') {
    throw new Error(`Endpunkt ${name}: Datei-Antwort nur bei GET`);
  }
  if (d.dateiKopf !== undefined && d.antwortDatei === undefined) {
    throw new Error(`Endpunkt ${name}: Dateikopf ohne Datei-Antwort`);
  }
  return {
    bodyArt: d.body !== undefined ? 'json' : d.bodyDatei !== undefined ? 'datei' : null,
    bodySchema: d.body ?? null,
    maxBodyBytes:
      d.body !== undefined ? MAX_BODY_BYTES : d.bodyDatei !== undefined ? d.bodyDatei.maxBytes : 0,
    antwortArt: d.antwortDatei !== undefined ? 'datei' : 'json',
    antwortSchema: d.antwort ?? d.dateiKopf ?? DateiKopfSchema,
  };
}

/**
 * Fehlerantwort eines Endpunkts: `FehlerSchema` und dazu `grund`, `konflikt` und die
 * Ursache eines STATUS_UNPASSEND aus genau den Listen des Eintrags. Ein 403 oder 409 an
 * einem Endpunkt ohne Gründe ist ein Protokollfehler. Eine fehlende Ursache nimmt das
 * Schema an: Ein Dienst vor dem 23.12.2026 nannte keine.
 */
export function fehlerSchemaFuer(
  e: Pick<Endpunkt, 'name' | 'verweigerungen' | 'konflikte' | 'statusUrsachen'>,
) {
  const gruende = new Set<string>(e.verweigerungen);
  const konflikte = new Set<string>(e.konflikte);
  const ursachen = new Set<string>(e.statusUrsachen);
  return FehlerSchema.refine((f) => f.grund === undefined || gruende.has(f.grund), {
    message: `grund passt nicht zu ${e.name}`,
    path: ['grund'],
  })
    .refine((f) => f.konflikt === undefined || konflikte.has(f.konflikt), {
      message: `konflikt passt nicht zu ${e.name}`,
      path: ['konflikt'],
    })
    .refine(
      ({ konflikt, felder }) => {
        const genannt = felder?.[URSACHE_FELD];
        if (konflikt !== 'STATUS_UNPASSEND' || genannt === undefined) return true;
        return genannt.length === 1 && ursachen.has(genannt[0]!);
      },
      { message: `ursache passt nicht zu ${e.name}`, path: ['felder', URSACHE_FELD] },
    );
}

/**
 * Bindung einer geprüften Bestätigung an den Endpunkt, für Dienst und Tests
 * (die Konsole stellt Bestätigungen so aus, dass sie besteht):
 * Akteursart zugelassen, `cli.id` gleich `:mandantId`, `pfg` gleich
 * `:freigabeId`. Liefert `NICHT_GEFUNDEN` (404, kein Existenz-Orakel) oder `ok`.
 * Rechte, `stp` und Freigaben prüft der Dienst danach (403 mit Grund).
 */
export function pruefeBindung(
  e: Pick<Endpunkt, 'akteure' | 'mandantenbezogen' | 'freigabeGebunden'>,
  claims: Pick<AkteurClaims, 'knd' | 'cli' | 'pfg'>,
  params: Readonly<Record<string, string>>,
): 'ok' | 'NICHT_GEFUNDEN' {
  if (!e.akteure.includes(claims.knd)) return 'NICHT_GEFUNDEN';
  // Der Systemakteur (nur wo der Eintrag ihn zulässt) ist an den Tenant gebunden.
  if (e.mandantenbezogen && claims.knd !== 'SYSTEM' && claims.cli?.id !== params['mandantId']) {
    return 'NICHT_GEFUNDEN';
  }
  if (e.freigabeGebunden && claims.pfg !== params['freigabeId']) return 'NICHT_GEFUNDEN';
  return 'ok';
}

/** Verlangt dieser Aufruf eine erneute Anmeldung (mit geprüftem Body)? */
export function verlangtStp(e: Pick<Endpunkt, 'stp' | 'stpBedingung'>, body: unknown): boolean {
  return e.stp !== null && (e.stpBedingung === null || e.stpBedingung(body));
}

/**
 * Eintrag mit den Schema-Typen seiner Definition: Die API leitet daraus die
 * Typen von Parametern, Query, Body und Antwort je Handler ab.
 */
export type TypisierterEndpunkt<N extends string, D extends Definition> = Endpunkt & {
  readonly name: N;
  readonly paramsSchema: D['params'];
  readonly querySchema: D extends { query: infer Q extends z.ZodType } ? Q : null;
  readonly bodyArt: D extends { bodyDatei: object }
    ? 'datei'
    : D extends { body: z.ZodType }
      ? 'json'
      : null;
  readonly bodySchema: D extends { body: infer B extends z.ZodType } ? B : null;
  readonly antwortArt: D extends { antwortDatei: true } ? 'datei' : 'json';
  readonly antwortSchema: D extends { antwort: infer A extends z.ZodType }
    ? A
    : D extends { dateiKopf: infer K extends z.ZodType }
      ? K
      : typeof DateiKopfSchema;
};

function register<const D extends Record<string, Definition>>(
  definitionen: D,
): { readonly [N in keyof D & string]: TypisierterEndpunkt<N, D[N]> } {
  const eintraege = Object.entries(definitionen).map(([name, d]) => {
    const akteur = d.akteur ?? true;
    const akteure = pruefeAkteure(name, d.pfad, akteur, d.akteure);
    const { recht, stp } = pruefeRecht(name, akteure, d.recht, d.stp, d.stpBedingung);
    const portal = d.pfad.startsWith(PORTAL_PFAD);
    const freigabeGebunden =
      d.pfad === PRUEFER_FREIGABE_PFAD || d.pfad.startsWith(`${PRUEFER_FREIGABE_PFAD}/`);
    const konflikte = pruefeKonflikte(name, akteur, d.konflikte);
    const inhalt = pruefeInhalt(name, d.methode, d);
    const eintrag: Endpunkt = {
      name,
      methode: d.methode,
      pfad: d.pfad,
      akteure,
      akteur,
      mandantenbezogen: d.pfad.startsWith(MANDANT_PFAD),
      portal,
      freigabeGebunden,
      recht,
      stp,
      stpBedingung: d.stpBedingung ?? null,
      paramsSchema: d.params,
      querySchema: d.query ?? null,
      ...inhalt,
      erfolgStatus: d.status ?? 200,
      verweigerungen: pruefeVerweigerungen(
        name,
        { recht, stp, portal, freigabeGebunden, akteure },
        d.verweigerungen,
      ),
      konflikte: mitGleichzeitigkeit(d.methode, akteure, konflikte),
      statusUrsachen: pruefeStatusUrsachen(name, konflikte, d.statusUrsachen),
      zeitlimitMs: pruefeZeitlimit(name, d.zeitlimitMs),
      antwortMaxBytes: pruefeAntwortgroesse(name, d.antwortMaxBytes, inhalt.antwortArt),
    };
    return [name, Object.freeze(eintrag)] as const;
  });
  return Object.freeze(Object.fromEntries(eintraege)) as unknown as {
    readonly [N in keyof D & string]: TypisierterEndpunkt<N, D[N]>;
  };
}

// -----------------------------------------------------------------------------
// Schemas ohne eigenen Bereich
// -----------------------------------------------------------------------------

/**
 * Frist des Lebenszeichens der Worker in Sekunden (E3, D-64): Ein Worker schreibt
 * es alle 30 Sekunden; wer länger als diese Frist schweigt, gilt nicht mehr als aktiv.
 */
export const WORKER_LEBENSZEICHEN_FRIST_SEKUNDEN = 120;

/**
 * Lebenszeichen der Worker (E3, D-64), Uhr der Datenbank:
 *
 *   AKTIV         mindestens ein Worker hat sich innerhalb der Frist gemeldet
 *   UEBERFAELLIG  Worker haben sich gemeldet, aber keiner innerhalb der Frist
 *   UNBEKANNT     kein Lebenszeichen gespeichert oder nicht lesbar (Datenbank)
 *
 * `zuletzt`: jüngstes Lebenszeichen; `letzterDurchlauf`: Ende des jüngsten
 * Durchlaufs von Planer und Läufer; `aktiv`: Worker innerhalb der Frist.
 *
 * `stoerungen` (FP-A6-03) steht nur da, wenn ein Teil des Workers anhaltend
 * scheitert, während der Rest weiterläuft: je Bereich (`PLANER` legt geplante
 * Aufträge an, `LAEUFER` führt Aufträge aus) die am längsten anhaltende Störung
 * mit Fehlercode, Beginn, Fehlversuchen in Folge und der Zahl betroffener
 * Kanzleien (0: der ganze Bereich). Der Status bleibt davon unberührt.
 */
export const WorkerStoerungSchema = z
  .object({
    bereich: z.enum(['PLANER', 'LAEUFER']),
    code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
    seit: ZeitpunktSchema,
    versuche: z.number().int().min(1),
    kanzleien: z.number().int().min(0),
  })
  .strict();

export const WorkerLebenszeichenSchema = z
  .object({
    status: z.enum(['AKTIV', 'UEBERFAELLIG', 'UNBEKANNT']),
    zuletzt: ZeitpunktSchema.nullable(),
    letzterDurchlauf: ZeitpunktSchema.nullable(),
    aktiv: z.number().int().min(0).max(10_000),
    stoerungen: z.array(WorkerStoerungSchema).min(1).max(2).optional(),
  })
  .strict();

export type WorkerLebenszeichen = z.infer<typeof WorkerLebenszeichenSchema>;

/**
 * `GET /v1/health` (nur Dienst-Token). Der Worker ändert die Bereitschaft der API nicht.
 * `vertragsstand` ist der Inhaltshash dieses Vertrags im laufenden Dienst
 * (`apps/api/src/tcms/vertragsstand.ts`). Die Konsole liest das Feld vor der strengen Prüfung
 * der Antwort, damit sie auch bei verschiedenen Ständen sagen kann, welche Seite älter ist: Name
 * und Format bleiben.
 */
export const VertragsstandSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const HealthAntwortSchema = z
  .object({
    version: z.string().min(1).max(100),
    vertragsstand: VertragsstandSchema,
    datenbank: z.enum(['ok', 'fehler']),
    worker: WorkerLebenszeichenSchema,
  })
  .strict();

/** `GET /v1/ich`: der aus der Bestätigung abgeleitete Akteur (Vertragstest). */
export const IchAntwortSchema = z.discriminatedUnion('art', [
  z
    .object({
      art: z.literal('KANZLEI'),
      tenantId: z.uuid(),
      id: z.uuid(),
      name: z.string().min(1).max(200),
      rechte: z.array(z.enum(RECHTE)).max(RECHTE.length),
      leitung: z.boolean(),
      mandantId: z.uuid().nullable(),
    })
    .strict(),
  z
    .object({
      art: z.literal('MANDANT'),
      tenantId: z.uuid(),
      id: z.uuid(),
      name: z.string().min(1).max(200),
      mandantId: z.uuid(),
    })
    .strict(),
  z
    .object({
      art: z.literal('PRUEFER'),
      tenantId: z.uuid(),
      id: z.uuid(),
      name: z.string().min(1).max(200),
      freigabeId: z.uuid().nullable(),
    })
    .strict(),
]);

const JahrPfadSchema = z.object({ mandantId: UuidSchema, jahr: JahrTextSchema }).strict();
const LogoQuerySchema = z.object({ dateiname: DateinameSchema, mime: MimeSchema }).strict();

// -----------------------------------------------------------------------------
// Register
// -----------------------------------------------------------------------------

const M = MANDANT_PFAD;
const STAPEL = `${M}/stapel/:stapelId`;
const BUCHUNG = `${STAPEL}/buchungen/:buchungId`;
const ABGABE = `${M}/abgaben/:abgabeId`;
const ANLAGE = `${M}/anlagen/:anlageId`;
const GESELLSCHAFTER = `${M}/gesellschafter/:gesellschafterId`;
const P = `${M}/portal/taxone`;
const PB = `${P}/belege/:belegId`;
const PE = `${P}/eingang/:eingangId`;
const PR = PRUEFER_FREIGABE_PFAD;

const stapelPfad = mandantPfadMit('stapelId');
const buchungPfad = mandantPfadMit('stapelId', 'buchungId');
const abgabePfad = mandantPfadMit('abgabeId');
const anlagePfad = mandantPfadMit('anlageId');
const gesellschafterPfad = mandantPfadMit('gesellschafterId');
const TAXONE: readonly KonfliktGrund[] = ['TAXONE_ABGELEHNT'];

export const ENDPUNKTE = register({
  // ---- Dienst ---------------------------------------------------------------
  health: {
    methode: 'GET',
    pfad: HEALTH_PFAD,
    akteur: false,
    params: KeineParamsSchema,
    antwort: HealthAntwortSchema,
  },
  ich: { methode: 'GET', pfad: ICH_PFAD, params: KeineParamsSchema, antwort: IchAntwortSchema },

  // ---- Stammdaten und Einrichtung (Kanzlei) --------------------------------
  // Anonymisierung (F6): 409 STATUS_UNPASSEND, wenn eine Meldung ohne
  // `anonymisiert: true` einen anonymisierten Mandanten erreicht (nicht
  // umkehrbar); 404, wenn eine Anonymisierungsmeldung einen Mandanten nennt,
  // den fibu nicht kennt (er wird nicht angelegt). Anonymisieren darf nur der
  // Systemakteur (Worker der Konsole); von einer Kanzleiperson 403 RECHT_FEHLT.
  mandantStammdatenSetzen: {
    methode: 'PUT',
    pfad: M,
    recht: null,
    params: MandantPfadSchema,
    body: MandantStammdatenBodySchema,
    antwort: MandantStammdatenAntwortSchema,
    verweigerungen: ['RECHT_FEHLT'],
    konflikte: ['STATUS_UNPASSEND'],
    statusUrsachen: ['MANDANT_ANONYMISIERT'],
  },
  buchhaltungEinrichten: {
    methode: 'POST',
    pfad: `${M}/einrichtung`,
    recht: 'verwalten',
    stp: 'FIBU_SETTINGS',
    stpBedingung: (body) =>
      setztDatevNummern((body as z.infer<typeof EinrichtungBodySchema>).businessUnit),
    params: MandantPfadSchema,
    body: EinrichtungBodySchema,
    antwort: EinrichtungAntwortSchema,
    status: 201,
    konflikte: ['BEREITS_VORHANDEN', 'STATUS_UNPASSEND'],
    statusUrsachen: ['STEUERSCHLUESSEL_ANDERE_REGEL'],
  },
  betriebAnlegen: {
    methode: 'POST',
    pfad: `${M}/betriebe`,
    recht: 'verwalten',
    stp: 'FIBU_SETTINGS',
    stpBedingung: (body) => setztDatevNummern(body as z.infer<typeof BetriebBodySchema>),
    params: MandantPfadSchema,
    body: BetriebBodySchema,
    antwort: BetriebAntwortSchema,
    status: 201,
    konflikte: ['BEREITS_VORHANDEN'],
  },
  betriebDatevSetzen: {
    methode: 'PUT',
    pfad: `${M}/betriebe/:betriebId/datev`,
    recht: 'verwalten',
    stp: 'FIBU_SETTINGS',
    params: mandantPfadMit('betriebId'),
    body: BetriebDatevBodySchema,
    antwort: BetriebAntwortSchema,
    konflikte: ['STATUS_UNPASSEND'],
    statusUrsachen: ['BETRIEB_INAKTIV'],
  },
  wirtschaftsjahrAnlegen: {
    methode: 'POST',
    pfad: `${M}/wirtschaftsjahre`,
    recht: 'verwalten',
    params: MandantPfadSchema,
    body: WirtschaftsjahrBodySchema,
    antwort: WirtschaftsjahrAntwortSchema,
    status: 201,
    konflikte: ['BEREITS_VORHANDEN', 'STATUS_UNPASSEND'],
    statusUrsachen: ['BETRIEB_INAKTIV'],
  },
  wirtschaftsjahrSperren: {
    methode: 'POST',
    pfad: `${M}/wirtschaftsjahre/:wirtschaftsjahrId/sperre`,
    recht: 'verwalten',
    params: mandantPfadMit('wirtschaftsjahrId'),
    body: WirtschaftsjahrSperreBodySchema,
    antwort: LeerSchema,
    konflikte: ['STATUS_UNPASSEND'],
    statusUrsachen: ['JAHR_SCHON_GESPERRT', 'BEGINNMONAT_ABWEICHEND'],
  },
  umsatzsteuerjahrSetzen: {
    methode: 'PUT',
    pfad: `${M}/umsatzsteuerjahre/:jahr`,
    recht: 'verwalten',
    params: JahrPfadSchema,
    body: UmsatzsteuerjahrBodySchema,
    antwort: UmsatzsteuerjahrAntwortSchema,
  },
  kontenstammAbgleichen: {
    methode: 'POST',
    pfad: `${M}/kontenstamm`,
    recht: 'verwalten',
    params: MandantPfadSchema,
    body: KontenstammBodySchema,
    antwort: KontenstammAntwortSchema,
    konflikte: ['BEREITS_VORHANDEN', 'STATUS_UNPASSEND'],
    statusUrsachen: ['STEUERSCHLUESSEL_ANDERE_REGEL'],
  },
  uebersichtLesen: {
    methode: 'GET',
    pfad: `${M}/uebersicht`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: UebersichtAntwortSchema,
  },

  // ---- Stapel und Buchungen (Kanzlei) --------------------------------------
  stapelAnlegen: {
    methode: 'POST',
    pfad: `${M}/stapel`,
    recht: 'buchen',
    params: MandantPfadSchema,
    body: StapelAnlegenBodySchema,
    antwort: StapelAnlegenAntwortSchema,
    status: 201,
    konflikte: ['ZEITRAUM_GESPERRT', 'BEREITS_VORHANDEN', 'STATUS_UNPASSEND'],
    statusUrsachen: ['BETRIEB_INAKTIV'],
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  stapelListeLesen: {
    methode: 'GET',
    pfad: `${M}/stapel`,
    recht: 'lesen',
    params: MandantPfadSchema,
    query: StapelListeQuerySchema,
    antwort: StapelListeAntwortSchema,
  },
  stapelLesen: {
    methode: 'GET',
    pfad: STAPEL,
    recht: 'lesen',
    params: stapelPfad,
    antwort: StapelDetailAntwortSchema,
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
    antwortMaxBytes: MAX_ANTWORT_BYTES,
  },
  stapelBefuellen: {
    methode: 'POST',
    pfad: `${STAPEL}/befuellung`,
    recht: 'buchen',
    params: stapelPfad,
    body: StapelBefuellenBodySchema,
    antwort: StapelBefuellenAntwortSchema,
    konflikte: ['ZWISCHENZEITLICH_GEAENDERT', 'STATUS_UNPASSEND', 'ZEITRAUM_GESPERRT'],
    statusUrsachen: ['STAPEL_FESTGESCHRIEBEN'],
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  stapelLoeschen: {
    methode: 'POST',
    pfad: `${STAPEL}/loeschung`,
    recht: 'buchen',
    params: stapelPfad,
    body: StapelVersionBodySchema,
    antwort: LeerSchema,
    konflikte: ['ZWISCHENZEITLICH_GEAENDERT', 'STATUS_UNPASSEND'],
    statusUrsachen: [
      'STAPEL_FESTGESCHRIEBEN',
      'STAPEL_KEIN_ENTWURF',
      'STAPEL_ENTHAELT_BUCHUNGEN',
      'GELDTRANSIT_FESTGESCHRIEBEN',
    ],
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  vorgangBuchen: {
    methode: 'POST',
    pfad: `${STAPEL}/vorgangsbuchungen`,
    recht: 'buchen',
    params: stapelPfad,
    body: VorgangsbuchungBodySchema,
    antwort: VorgangsbuchungAntwortSchema,
    konflikte: ['ZWISCHENZEITLICH_GEAENDERT', 'STATUS_UNPASSEND', 'ZEITRAUM_GESPERRT'],
    statusUrsachen: [
      'STAPEL_FESTGESCHRIEBEN',
      'POSITION_GEBUCHT',
      'POSITION_ANDERE_BUCHUNG',
      'QUELLE_SCHON_GEBUCHT',
      'GELDTRANSIT_SYSTEMBUCHUNG',
    ],
  },
  arbeitspositionAuslagern: {
    methode: 'POST',
    pfad: `${STAPEL}/arbeitspositionen/:arbeitspositionId/auslagerung`,
    recht: 'buchen',
    params: mandantPfadMit('stapelId', 'arbeitspositionId'),
    body: StapelVersionBodySchema,
    antwort: ArbeitspositionAuslagernAntwortSchema,
    konflikte: ['ZWISCHENZEITLICH_GEAENDERT', 'STATUS_UNPASSEND', 'ZEITRAUM_GESPERRT'],
    statusUrsachen: ['STAPEL_FESTGESCHRIEBEN', 'POSITION_GEBUCHT', 'GELDTRANSIT_POSITION'],
  },
  buchungErfassen: {
    methode: 'POST',
    pfad: `${M}/buchungen`,
    recht: 'buchen',
    params: MandantPfadSchema,
    body: ManuelleBuchungBodySchema,
    antwort: ManuelleBuchungAntwortSchema,
    status: 201,
    konflikte: [
      'ZWISCHENZEITLICH_GEAENDERT',
      'STATUS_UNPASSEND',
      'ZEITRAUM_GESPERRT',
      'NICHT_AUSGEGLICHEN',
    ],
    statusUrsachen: [
      'BETRIEB_INAKTIV',
      'STAPEL_FESTGESCHRIEBEN',
      'STAPEL_ANDERES_WIRTSCHAFTSJAHR',
      'QUELLE_SCHON_GEBUCHT',
      'QUELLE_IST_ARBEITSPOSITION',
    ],
  },
  buchungLoeschen: {
    methode: 'POST',
    pfad: `${BUCHUNG}/loeschung`,
    recht: 'buchen',
    params: buchungPfad,
    body: StapelVersionBodySchema,
    antwort: StapelZustandAntwortSchema,
    konflikte: ['ZWISCHENZEITLICH_GEAENDERT', 'STATUS_UNPASSEND'],
    statusUrsachen: [
      'STAPEL_FESTGESCHRIEBEN',
      'GELDTRANSIT_SYSTEMBUCHUNG',
      'STORNO_HAT_NEUBUCHUNG',
    ],
  },
  stapelEinreichen: {
    methode: 'POST',
    pfad: `${STAPEL}/einreichung`,
    recht: 'buchen',
    params: stapelPfad,
    body: StapelVersionBodySchema,
    antwort: StapelZustandAntwortSchema,
    konflikte: ['ZWISCHENZEITLICH_GEAENDERT', 'STATUS_UNPASSEND', 'NICHT_AUSGEGLICHEN'],
    statusUrsachen: ['STAPEL_FESTGESCHRIEBEN', 'STAPEL_KEIN_ENTWURF'],
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  stapelZurueckgeben: {
    methode: 'POST',
    pfad: `${STAPEL}/rueckgabe`,
    recht: 'buchen',
    params: stapelPfad,
    body: StapelVersionBodySchema,
    antwort: StapelZustandAntwortSchema,
    konflikte: ['ZWISCHENZEITLICH_GEAENDERT', 'STATUS_UNPASSEND'],
    statusUrsachen: ['STAPEL_FESTGESCHRIEBEN', 'STAPEL_NICHT_IN_PRUEFUNG'],
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  stapelFestschreiben: {
    methode: 'POST',
    pfad: `${STAPEL}/festschreibung`,
    recht: 'festschreiben',
    stp: 'FIBU_BATCH_POST',
    params: stapelPfad,
    body: StapelVersionBodySchema,
    antwort: FestschreibenAntwortSchema,
    verweigerungen: ['VIER_AUGEN'],
    konflikte: [
      'ZWISCHENZEITLICH_GEAENDERT',
      'STATUS_UNPASSEND',
      'NICHT_AUSGEGLICHEN',
      'ZEITRAUM_GESPERRT',
      'BERICHTIGUNG_NOETIG',
    ],
    statusUrsachen: [
      'STAPEL_FESTGESCHRIEBEN',
      'STORNO_NICHT_FESTGESCHRIEBEN',
      'STEUERSCHLUESSEL_NEU_BELEGT',
      'BEGINNMONAT_ABWEICHEND',
    ],
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  berichtigungBestaetigen: {
    methode: 'POST',
    pfad: `${STAPEL}/berichtigung`,
    recht: 'festschreiben',
    stp: 'FIBU_PERIOD_CORRECTION',
    params: stapelPfad,
    body: BerichtigungBodySchema,
    antwort: BerichtigungAntwortSchema,
    konflikte: ['ZWISCHENZEITLICH_GEAENDERT', 'STATUS_UNPASSEND'],
    statusUrsachen: ['STAPEL_FESTGESCHRIEBEN'],
  },
  buchungStornieren: {
    methode: 'POST',
    pfad: `${BUCHUNG}/storno`,
    // Quellstand: FIBU_BOOK (reverseEntryAction), dazu erneute Anmeldung.
    recht: 'buchen',
    stp: 'FIBU_REVERSAL',
    params: buchungPfad,
    body: StornoBodySchema,
    antwort: StornoAntwortSchema,
    konflikte: ['BEREITS_STORNIERT', 'STATUS_UNPASSEND', 'ZEITRAUM_GESPERRT'],
    statusUrsachen: ['BUCHUNG_NICHT_FESTGESCHRIEBEN', 'BUCHUNG_IST_STORNO'],
  },
  buchungskatalogLesen: {
    methode: 'GET',
    pfad: `${M}/buchungskatalog`,
    recht: 'lesen',
    params: MandantPfadSchema,
    query: BuchungskatalogQuerySchema,
    antwort: BuchungskatalogAntwortSchema,
  },
  kontenLesen: {
    methode: 'GET',
    pfad: `${M}/konten`,
    recht: 'lesen',
    params: MandantPfadSchema,
    query: KontenQuerySchema,
    antwort: KontenAntwortSchema,
  },
  kontoblattLesen: {
    methode: 'GET',
    pfad: `${M}/konten/:kontoCode/blatt`,
    recht: 'lesen',
    params: KontoblattPfadSchema,
    query: KontoblattQuerySchema,
    antwort: KontoblattAntwortSchema,
  },
  belegeLesen: {
    methode: 'GET',
    pfad: `${M}/belege`,
    recht: 'lesen',
    params: MandantPfadSchema,
    query: BelegeQuerySchema,
    antwort: BelegeAntwortSchema,
  },
  anlagenLesen: {
    methode: 'GET',
    pfad: `${M}/anlagen`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: AnlagenAntwortSchema,
  },
  anlageLesen: {
    methode: 'GET',
    pfad: ANLAGE,
    recht: 'lesen',
    params: anlagePfad,
    antwort: AnlageDetailSchema,
  },
  // Anlagegüter mit AfA-Plan (FP-A4-03, FIBU-AFA-001). `stp` nur, wenn die Änderung
  // eine geprüfte oder abgegebene EÜR berührt und deshalb begründet wird.
  anlageAnlegen: {
    methode: 'POST',
    pfad: `${M}/anlagen`,
    recht: 'buchen',
    stp: 'FIBU_PERIOD_CORRECTION',
    stpBedingung: berichtigtZeitraum,
    params: MandantPfadSchema,
    body: AnlageAnlegenBodySchema,
    antwort: AnlageDetailSchema,
    status: 201,
    konflikte: [
      'BEREITS_VORHANDEN',
      'STATUS_UNPASSEND',
      'ZEITRAUM_GESPERRT',
      'BERICHTIGUNG_NOETIG',
      'ZWISCHENZEITLICH_GEAENDERT',
    ],
    statusUrsachen: ['BETRIEB_INAKTIV', 'BELEG_ALS_AUFWAND_GEBUCHT'],
  },
  anlageAendern: {
    methode: 'PUT',
    pfad: ANLAGE,
    recht: 'buchen',
    stp: 'FIBU_PERIOD_CORRECTION',
    stpBedingung: berichtigtZeitraum,
    params: anlagePfad,
    body: AnlageAendernBodySchema,
    antwort: AnlageDetailSchema,
    konflikte: [
      'BEREITS_VORHANDEN',
      'STATUS_UNPASSEND',
      'ZEITRAUM_GESPERRT',
      'BERICHTIGUNG_NOETIG',
      'ZWISCHENZEITLICH_GEAENDERT',
    ],
    statusUrsachen: [
      'ABGANG_ERFASST',
      'ANLAGE_STILLGELEGT',
      'ANLAGE_GEBUCHT',
      'BELEG_ALS_AUFWAND_GEBUCHT',
      'AFA_GEBUCHT',
      'SAMMELPOSTEN_AFA_GEBUCHT',
    ],
  },
  anlageLoeschen: {
    methode: 'POST',
    pfad: `${ANLAGE}/loeschung`,
    recht: 'buchen',
    stp: 'FIBU_PERIOD_CORRECTION',
    stpBedingung: berichtigtZeitraum,
    params: anlagePfad,
    body: AnlageLoeschenBodySchema,
    antwort: AnlageLoeschenAntwortSchema,
    konflikte: [
      'STATUS_UNPASSEND',
      'ZEITRAUM_GESPERRT',
      'BERICHTIGUNG_NOETIG',
      'ZWISCHENZEITLICH_GEAENDERT',
    ],
    statusUrsachen: [
      'ABGANG_ERFASST',
      'ANLAGE_STILLGELEGT',
      'ANLAGE_GEBUCHT',
      'AFA_GEBUCHT',
      'SAMMELPOSTEN_AFA_GEBUCHT',
    ],
  },
  anlageAbgangErfassen: {
    methode: 'POST',
    pfad: `${ANLAGE}/abgang`,
    recht: 'buchen',
    stp: 'FIBU_PERIOD_CORRECTION',
    stpBedingung: berichtigtZeitraum,
    params: anlagePfad,
    body: AnlageAbgangBodySchema,
    antwort: AnlageDetailSchema,
    status: 201,
    konflikte: [
      'STATUS_UNPASSEND',
      'ZEITRAUM_GESPERRT',
      'BERICHTIGUNG_NOETIG',
      'ZWISCHENZEITLICH_GEAENDERT',
    ],
    statusUrsachen: [
      'ABGANG_ERFASST',
      'ANLAGE_STILLGELEGT',
      'ANLAGE_PRUEFPFLICHTIG',
      'AFA_GEBUCHT',
    ],
  },
  anlageAbgangWiderrufen: {
    methode: 'POST',
    pfad: `${ANLAGE}/abgang/widerruf`,
    recht: 'buchen',
    stp: 'FIBU_PERIOD_CORRECTION',
    stpBedingung: berichtigtZeitraum,
    params: anlagePfad,
    body: AnlageAbgangWiderrufBodySchema,
    antwort: AnlageDetailSchema,
    konflikte: [
      'STATUS_UNPASSEND',
      'ZEITRAUM_GESPERRT',
      'BERICHTIGUNG_NOETIG',
      'ZWISCHENZEITLICH_GEAENDERT',
    ],
    statusUrsachen: ['ABGANG_FEHLT', 'AFA_GEBUCHT'],
  },
  // Gesellschafter bzw. Inhaber (FP-A4-03, FIBU-EUER-001).
  gesellschafterLesen: {
    methode: 'GET',
    pfad: `${M}/gesellschafter`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: GesellschafterListeAntwortSchema,
  },
  gesellschafterAnlegen: {
    methode: 'POST',
    pfad: `${M}/gesellschafter`,
    recht: 'verwalten',
    params: MandantPfadSchema,
    body: GesellschafterAnlegenBodySchema,
    antwort: GesellschafterSichtSchema,
    status: 201,
    konflikte: ['BEREITS_VORHANDEN'],
  },
  gesellschafterAendern: {
    methode: 'PUT',
    pfad: GESELLSCHAFTER,
    recht: 'verwalten',
    params: gesellschafterPfad,
    body: GesellschafterAendernBodySchema,
    antwort: GesellschafterSichtSchema,
    konflikte: ['BEREITS_VORHANDEN', 'STATUS_UNPASSEND', 'ZWISCHENZEITLICH_GEAENDERT'],
    statusUrsachen: ['GESELLSCHAFTER_GEBUCHT', 'AUSTRITT_EINGETRAGEN'],
  },
  gesellschafterAustragen: {
    methode: 'POST',
    pfad: `${GESELLSCHAFTER}/austritt`,
    recht: 'verwalten',
    params: gesellschafterPfad,
    body: GesellschafterAustrittBodySchema,
    antwort: GesellschafterSichtSchema,
    konflikte: ['STATUS_UNPASSEND', 'ZWISCHENZEITLICH_GEAENDERT'],
    statusUrsachen: ['BUCHUNG_NACH_AUSTRITT', 'AUSTRITT_EINGETRAGEN', 'GESELLSCHAFTER_GEBUCHT'],
  },

  // ---- Abgaben und ELSTER (Kanzlei) ------------------------------------------
  abgabeAnfordern: {
    methode: 'POST',
    pfad: `${M}/abgaben`,
    recht: 'buchen',
    params: MandantPfadSchema,
    body: AbgabeAnfordernBodySchema,
    antwort: AuftragAntwortSchema,
    status: 201,
    konflikte: ['STATUS_UNPASSEND'],
    statusUrsachen: ['BETRIEB_INAKTIV'],
  },
  abgabeLesen: {
    methode: 'GET',
    pfad: ABGABE,
    recht: 'lesen',
    params: abgabePfad,
    antwort: VoranmeldungDetailAntwortSchema,
  },
  abgabePruefvermerkSetzen: {
    methode: 'POST',
    pfad: `${ABGABE}/pruefvermerk`,
    recht: 'festschreiben',
    params: abgabePfad,
    antwort: PruefvermerkAntwortSchema,
    konflikte: ['ZWISCHENZEITLICH_GEAENDERT', 'STATUS_UNPASSEND', 'ZEITRAUM_NICHT_BEENDET'],
    statusUrsachen: ['ENTWURF_ABGESCHLOSSEN'],
  },
  elsterVorgangEroeffnen: {
    methode: 'POST',
    pfad: `${ABGABE}/elster`,
    recht: 'festschreiben',
    stp: 'FIBU_ELSTER_SUBMIT',
    params: abgabePfad,
    body: ElsterVorgangBodySchema,
    antwort: ElsterVorgangAntwortSchema,
    status: 201,
    konflikte: ['ZEITRAUM_NICHT_BEENDET', 'STATUS_UNPASSEND'],
    statusUrsachen: ['ENTWURF_ABGESCHLOSSEN', 'ENTWURF_UEBERHOLT'],
  },
  elsterErgebnisMelden: {
    methode: 'POST',
    pfad: `${ABGABE}/elster/:vorgangId/ergebnis`,
    recht: 'festschreiben',
    params: mandantPfadMit('abgabeId', 'vorgangId'),
    body: ElsterErgebnisBodySchema,
    antwort: ElsterErgebnisAntwortSchema,
    konflikte: ['VORGANG_ABGESCHLOSSEN'],
  },
  voranmeldungenLesen: {
    methode: 'GET',
    pfad: `${M}/voranmeldungen`,
    recht: 'lesen',
    params: MandantPfadSchema,
    query: JahrQuerySchema,
    antwort: VoranmeldungenAntwortSchema,
  },
  steuerUebersichtLesen: {
    methode: 'GET',
    pfad: `${M}/steuer`,
    recht: 'lesen',
    params: MandantPfadSchema,
    query: JahrQuerySchema,
    antwort: SteuerUebersichtAntwortSchema,
  },
  gestattungErfassen: {
    methode: 'POST',
    pfad: `${M}/ust-gestattungen`,
    recht: 'verwalten',
    stp: 'FIBU_SETTINGS',
    params: MandantPfadSchema,
    body: GestattungBodySchema,
    antwort: GestattungSichtSchema,
    status: 201,
    konflikte: ['STATUS_UNPASSEND'],
    statusUrsachen: ['GESTATTUNG_UEBERSCHNEIDET', 'GESTATTUNG_UMSATZ_FESTGESCHRIEBEN'],
  },
  gestattungBeenden: {
    methode: 'PUT',
    pfad: `${M}/ust-gestattungen/:gestattungId/ende`,
    recht: 'verwalten',
    stp: 'FIBU_SETTINGS',
    params: mandantPfadMit('gestattungId'),
    body: GestattungEndeBodySchema,
    antwort: GestattungSichtSchema,
    konflikte: ['STATUS_UNPASSEND'],
    statusUrsachen: ['GESTATTUNG_BEENDET', 'GESTATTUNG_UMSATZ_FESTGESCHRIEBEN'],
  },
  gestattungNachweisErgaenzen: {
    methode: 'PUT',
    pfad: `${M}/ust-gestattungen/:gestattungId/nachweis`,
    recht: 'verwalten',
    stp: 'FIBU_SETTINGS',
    params: mandantPfadMit('gestattungId'),
    body: GestattungNachweisBodySchema,
    antwort: GestattungSichtSchema,
    konflikte: ['BEREITS_VORHANDEN'],
  },
  jahresabschlussLesen: {
    methode: 'GET',
    pfad: `${M}/jahresabschluss`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: JahresabschlussAntwortSchema,
  },

  // ---- Exporte und simulierte Prüfung (Kanzlei) -----------------------------
  exportAnfordern: {
    methode: 'POST',
    pfad: `${M}/exporte`,
    recht: 'festschreiben',
    stp: 'FIBU_EXPORT',
    params: MandantPfadSchema,
    body: ExportAnfordernBodySchema,
    antwort: ExportAnfordernAntwortSchema,
    status: 201,
    konflikte: ['STATUS_UNPASSEND'],
    statusUrsachen: ['BETRIEB_INAKTIV', 'PRUEFBESTAND_OFFEN', 'PRUEFBESTAND_ENTFERNT'],
  },
  exporteLesen: {
    methode: 'GET',
    pfad: `${M}/exporte`,
    recht: 'lesen',
    params: MandantPfadSchema,
    query: SeiteQuerySchema,
    antwort: ExporteAntwortSchema,
  },
  pruefungAnfordern: {
    methode: 'POST',
    pfad: `${M}/pruefungen`,
    recht: 'buchen',
    params: MandantPfadSchema,
    body: PruefungAnfordernBodySchema,
    antwort: PruefungAnfordernAntwortSchema,
    status: 201,
  },
  pruefungenLesen: {
    methode: 'GET',
    pfad: `${M}/pruefungen`,
    recht: 'lesen',
    params: MandantPfadSchema,
    query: SeiteQuerySchema,
    antwort: PruefungenAntwortSchema,
  },

  // ---- Prüferzugang (Kanzlei) ------------------------------------------------
  prueferfreigabeErteilen: {
    methode: 'POST',
    pfad: `${M}/prueferfreigaben`,
    recht: 'verwalten',
    stp: 'FIBU_AUDITOR_GRANT',
    params: MandantPfadSchema,
    body: FreigabeErteilenBodySchema,
    antwort: FreigabeErteilenAntwortSchema,
    status: 201,
  },
  prueferfreigabeWiderrufen: {
    methode: 'POST',
    pfad: `${M}/prueferfreigaben/:freigabeId/widerruf`,
    recht: 'verwalten',
    stp: 'FIBU_AUDITOR_GRANT',
    params: mandantPfadMit('freigabeId'),
    body: FreigabeWiderrufenBodySchema,
    antwort: FreigabeWiderrufenAntwortSchema,
    konflikte: ['STATUS_UNPASSEND'],
    statusUrsachen: ['FREIGABE_WIDERRUFEN'],
  },
  prueferfreigabenLesen: {
    methode: 'GET',
    pfad: `${M}/prueferfreigaben`,
    recht: 'verwalten',
    params: MandantPfadSchema,
    antwort: FreigabenAntwortSchema,
  },
  prueferfreigabeAuswahlLesen: {
    methode: 'GET',
    pfad: `${M}/prueferfreigaben/auswahl`,
    recht: 'verwalten',
    params: MandantPfadSchema,
    antwort: FreigabeAuswahlAntwortSchema,
  },

  // ---- Shop-Anbindung (Kanzlei) ----------------------------------------------
  shopAnbindungSetzen: {
    methode: 'PUT',
    pfad: `${M}/shop-anbindung`,
    recht: 'verwalten',
    stp: 'FIBU_SETTINGS',
    params: MandantPfadSchema,
    body: ShopAnbindungBodySchema,
    antwort: ShopAnbindungAntwortSchema,
  },
  shopEntsperren: {
    methode: 'POST',
    pfad: `${M}/shop-anbindung/entsperrung`,
    recht: 'verwalten',
    stp: 'FIBU_SETTINGS',
    params: MandantPfadSchema,
    body: ShopEntsperrenBodySchema,
    antwort: ShopEntsperrenAntwortSchema,
    konflikte: ['STATUS_UNPASSEND'],
    statusUrsachen: ['SHOP_NICHT_GESPERRT'],
  },
  shopAbrufAnfordern: {
    methode: 'POST',
    pfad: `${M}/shop-anbindung/abrufe`,
    recht: 'buchen',
    params: MandantPfadSchema,
    body: ShopAbrufBodySchema,
    antwort: AuftragAntwortSchema,
    status: 201,
    konflikte: ['SHOP_GESPERRT', 'STATUS_UNPASSEND'],
    statusUrsachen: ['SHOP_DEAKTIVIERT'],
  },
  shopStandLesen: {
    methode: 'GET',
    pfad: `${M}/shop-anbindung`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: ShopStandAntwortSchema,
  },

  // ---- taxone und Bankquelle in der Mandantenakte (Kanzlei) ------------------
  taxoneLeistungSpeichern: {
    methode: 'POST',
    pfad: `${M}/taxone/leistungen`,
    recht: 'buchen',
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
  },
  taxoneLeistungFreigeben: {
    methode: 'POST',
    pfad: `${M}/taxone/leistungen/:leistungId/freigabe`,
    recht: 'verwalten',
    params: LeistungPfadSchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
  },
  taxoneBetreuungSetzen: {
    methode: 'PUT',
    pfad: `${M}/taxone/betreuung`,
    recht: 'verwalten',
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  taxoneBetriebSpeichern: {
    methode: 'POST',
    pfad: `${M}/taxone/betriebe`,
    recht: 'verwalten',
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
  },
  taxoneFrageBeantworten: {
    methode: 'POST',
    pfad: `${M}/taxone/fragen/:frageId/antwort`,
    recht: 'buchen',
    params: FragePfadSchema,
    body: FrageAntwortBodySchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  taxonePortalSetzen: {
    methode: 'PUT',
    pfad: `${M}/taxone/portal`,
    recht: 'verwalten',
    params: MandantPfadSchema,
    body: PortalFreischaltungBodySchema,
    antwort: PortalStandAntwortSchema,
  },
  taxoneEinstellungenLesen: {
    methode: 'GET',
    pfad: `${M}/taxone/einstellungen`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  taxoneBetriebeLesen: {
    methode: 'GET',
    pfad: `${M}/taxone/betriebe`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  taxoneLeistungenLesen: {
    methode: 'GET',
    pfad: `${M}/taxone/leistungen`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  taxoneFragenLesen: {
    methode: 'GET',
    pfad: `${M}/taxone/fragen`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  taxonePortalLesen: {
    methode: 'GET',
    pfad: `${M}/taxone/portal`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: PortalStandAntwortSchema,
  },
  bankkontoSpeichern: {
    methode: 'POST',
    pfad: `${M}/bankkonten`,
    recht: 'verwalten',
    params: MandantPfadSchema,
    body: BankkontoBodySchema,
    antwort: BankkontoAntwortSchema,
    // STATUS_UNPASSEND: `businessUnitId` nennt einen nicht aktiven Betrieb.
    konflikte: ['BEREITS_VORHANDEN', 'STATUS_UNPASSEND'],
    statusUrsachen: ['BETRIEB_INAKTIV'],
  },
  bankkontoGeldkontoSetzen: {
    methode: 'PUT',
    pfad: `${M}/bankkonten/:bankkontoId/geldkonto`,
    recht: 'verwalten',
    params: BankkontoPfadSchema,
    body: GeldkontoBodySchema,
    antwort: LeerSchema,
    konflikte: ['BEREITS_VORHANDEN'],
  },
  bankkontenLesen: {
    methode: 'GET',
    pfad: `${M}/bankkonten`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: BankkontenAntwortSchema,
  },

  // ---- mandantenübergreifend (Kanzlei) ---------------------------------------
  arbeitslisteLesen: {
    methode: 'POST',
    pfad: '/v1/arbeitsliste',
    recht: 'lesen',
    params: KeineParamsSchema,
    body: ArbeitslisteBodySchema,
    antwort: ArbeitslisteAntwortSchema,
  },

  // ---- Prüfer ------------------------------------------------------------------
  prueferFreigabenLesen: {
    methode: 'GET',
    pfad: '/v1/pruefer/freigaben',
    params: KeineParamsSchema,
    antwort: EigeneFreigabenAntwortSchema,
  },
  // Für jede Prüferseite der Konsole: Mandant und Gültigkeit der Freigabe aus dem Pfad. Die
  // Liste darüber ist ein Lesezugriff auf jeden Mandanten mit einer Freigabe (FP-A9-14).
  prueferFreigabeLesen: {
    methode: 'GET',
    pfad: `${PR}/zugriff`,
    params: PrueferFreigabePfadSchema,
    antwort: EigeneFreigabeAntwortSchema,
  },
  prueferUebersichtLesen: {
    methode: 'GET',
    pfad: PR,
    params: PrueferFreigabePfadSchema,
    antwort: PrueferUebersichtAntwortSchema,
  },
  prueferJournalLesen: {
    methode: 'GET',
    pfad: `${PR}/journal`,
    params: PrueferFreigabePfadSchema,
    query: PrueferJournalQuerySchema,
    antwort: PrueferJournalAntwortSchema,
  },
  prueferKontenLesen: {
    methode: 'GET',
    pfad: `${PR}/konten`,
    params: PrueferFreigabePfadSchema,
    query: PrueferZeitraumQuerySchema,
    antwort: PrueferKontenAntwortSchema,
  },
  prueferKontoblattLesen: {
    methode: 'GET',
    pfad: `${PR}/konten/:kontoId`,
    params: PrueferKontoPfadSchema,
    query: PrueferJournalQuerySchema,
    antwort: PrueferKontoblattAntwortSchema,
  },
  prueferBelegeLesen: {
    methode: 'GET',
    pfad: `${PR}/belege`,
    params: PrueferFreigabePfadSchema,
    query: PrueferJournalQuerySchema,
    antwort: PrueferBelegeAntwortSchema,
  },
  prueferBelegLesen: {
    methode: 'GET',
    pfad: `${PR}/belege/:dokumentId`,
    params: PrueferBelegPfadSchema,
    antwort: PrueferBelegAntwortSchema,
  },
  prueferExporteLesen: {
    methode: 'GET',
    pfad: `${PR}/exporte`,
    params: PrueferFreigabePfadSchema,
    query: PrueferExporteQuerySchema,
    antwort: PrueferExporteAntwortSchema,
  },
  prueferExportLesen: {
    methode: 'GET',
    pfad: `${PR}/exporte/:exportId`,
    params: PrueferExportPfadSchema,
    antwort: PrueferExportAntwortSchema,
  },

  // ---- System (Worker der Konsole) -------------------------------------------
  belegEinreichen: {
    methode: 'POST',
    pfad: '/v1/system/belege',
    params: KeineParamsSchema,
    query: BelegQuerySchema,
    bodyDatei: { maxBytes: MAX_BELEG_BYTES },
    antwort: BelegAntwortSchema,
    konflikte: [
      'IDEMPOTENZ_ABWEICHUNG',
      'TAXONE_ABGELEHNT',
      'BANKKONTO_FEHLT',
      'BANKKONTO_ABWEICHEND',
    ],
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  // Nur lesend; POST, weil die Liste nicht in eine Query passt (FIBU-SOURCE-IMPORT-001).
  belegeAbgleichen: {
    methode: 'POST',
    pfad: '/v1/system/belege/abgleich',
    params: KeineParamsSchema,
    body: BelegeAbgleichenBodySchema,
    antwort: BelegeAbgleichenAntwortSchema,
  },
  abholungLesen: {
    methode: 'GET',
    pfad: '/v1/system/abholung',
    params: KeineParamsSchema,
    query: AbholungQuerySchema,
    antwort: AbholungAntwortSchema,
  },
  abholungDateiLesen: {
    methode: 'GET',
    pfad: '/v1/system/abholung/:abholungId/datei',
    params: AbholungPfadSchema,
    antwortDatei: true,
    dateiKopf: AbholungDateiKopfSchema,
  },
  abholungBestaetigen: {
    methode: 'POST',
    pfad: '/v1/system/abholung/:abholungId/bestaetigung',
    params: AbholungPfadSchema,
    body: AbholungBestaetigenBodySchema,
    antwort: AbholungBestaetigenAntwortSchema,
    konflikte: ['VORGANG_ABGESCHLOSSEN'],
  },
  abholungAbweisen: {
    methode: 'POST',
    pfad: '/v1/system/abholung/:abholungId/abweisung',
    params: AbholungPfadSchema,
    body: AbholungAbweisenBodySchema,
    antwort: AbholungAbweisenAntwortSchema,
    konflikte: ['VORGANG_ABGESCHLOSSEN'],
  },
  // Zeitstempel der Tagessiegel durch die Konsole (E13, FIBU-AUDIT-TRAIL-001).
  siegelOffenLesen: {
    methode: 'GET',
    pfad: '/v1/system/pruefkette/siegel',
    params: KeineParamsSchema,
    query: SiegelOffenQuerySchema,
    antwort: SiegelOffenAntwortSchema,
  },
  zeitstempelAbliefern: {
    methode: 'POST',
    pfad: '/v1/system/pruefkette/zeitstempel',
    params: KeineParamsSchema,
    body: ZeitstempelAbliefernBodySchema,
    antwort: ZeitstempelAbliefernAntwortSchema,
    konflikte: ['VORGANG_ABGESCHLOSSEN'],
  },
  abholungAbweisungenLesen: {
    methode: 'GET',
    pfad: `${M}/abholung/abweisungen`,
    recht: 'lesen',
    params: MandantPfadSchema,
    antwort: AbholungAbweisungenAntwortSchema,
  },

  // ---- taxone im Portal (Mandantin): Lesen -----------------------------------
  portalUebersichtLesen: {
    methode: 'GET',
    pfad: `${P}/uebersicht`,
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalEinrichtungsstandLesen: {
    methode: 'GET',
    pfad: `${P}/einrichtung`,
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalEinstellungenLesen: {
    methode: 'GET',
    pfad: `${P}/einstellungen`,
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalBetriebeLesen: {
    methode: 'GET',
    pfad: `${P}/betriebe`,
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalLeistungenLesen: {
    methode: 'GET',
    pfad: `${P}/leistungen`,
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalKundenLesen: {
    methode: 'GET',
    pfad: `${P}/kunden`,
    params: MandantPfadSchema,
    query: KundenlisteQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalKundeLesen: {
    methode: 'GET',
    pfad: `${P}/kunden/:kundeId`,
    params: KundePfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalBelegeLesen: {
    methode: 'GET',
    pfad: `${P}/belege`,
    params: MandantPfadSchema,
    query: BelegartQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalBelegsucheLesen: {
    methode: 'GET',
    pfad: `${P}/belegsuche`,
    params: MandantPfadSchema,
    query: BelegsucheQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalBelegLesen: {
    methode: 'GET',
    pfad: PB,
    params: BelegPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalEditorLesen: {
    methode: 'GET',
    pfad: `${P}/editor`,
    params: MandantPfadSchema,
    query: OptionaleIdQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalEditorKundenLesen: {
    methode: 'GET',
    pfad: `${P}/editor/kunden`,
    params: MandantPfadSchema,
    query: EditorKundenQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalLeistungsnachweisLesen: {
    methode: 'GET',
    pfad: `${PB}/leistungsnachweis`,
    params: BelegPfadSchema,
    antwortDatei: true,
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  portalXRechnungLesen: {
    methode: 'GET',
    pfad: `${PB}/xrechnung`,
    params: BelegPfadSchema,
    antwortDatei: true,
  },
  portalBelegdateiLesen: {
    methode: 'GET',
    pfad: `${PB}/datei`,
    params: BelegPfadSchema,
    query: BelegdateiQuerySchema,
    antwortDatei: true,
  },
  portalLogoLesen: {
    methode: 'GET',
    pfad: `${P}/design/logo`,
    params: MandantPfadSchema,
    antwortDatei: true,
  },
  portalDesignvorschauLesen: {
    methode: 'GET',
    pfad: `${P}/design/vorschau`,
    params: MandantPfadSchema,
    antwortDatei: true,
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  portalPruefungLesen: {
    methode: 'GET',
    pfad: `${P}/pruefung`,
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  portalTagesfrageLesen: {
    methode: 'GET',
    pfad: `${P}/tagesfrage`,
    params: MandantPfadSchema,
    query: TagQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalTagesfrageKundenLesen: {
    methode: 'GET',
    pfad: `${P}/tagesfrage/kunden`,
    params: MandantPfadSchema,
    query: TagesfrageKundenQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalWochenplanLesen: {
    methode: 'GET',
    pfad: `${P}/wochenplan`,
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalMonatslaufLesen: {
    methode: 'GET',
    pfad: `${P}/monatslauf`,
    params: MandantPfadSchema,
    query: MonatQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalFahrtenLesen: {
    methode: 'GET',
    pfad: `${P}/fahrten`,
    params: MandantPfadSchema,
    query: FahrtenQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalFahrtabrechnungLesen: {
    methode: 'GET',
    pfad: `${P}/fahrtabrechnungen/:abrechnungId`,
    params: FahrtabrechnungPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalFahrteditorLesen: {
    methode: 'GET',
    pfad: `${P}/fahrteditor`,
    params: MandantPfadSchema,
    query: OptionaleIdQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalUnterwegsLesen: {
    methode: 'GET',
    pfad: `${P}/unterwegs`,
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalKontenLesen: {
    methode: 'GET',
    pfad: `${P}/konten`,
    params: MandantPfadSchema,
    query: KontenjahrQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalKontoLesen: {
    methode: 'GET',
    pfad: `${P}/konten/:kontoId`,
    params: KontoPfadSchema,
    query: KontenjahrQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalKontenexportLesen: {
    methode: 'GET',
    pfad: `${P}/kontenexport`,
    params: MandantPfadSchema,
    query: JahrQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalEingaengeLesen: {
    methode: 'GET',
    pfad: `${P}/eingang`,
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalEingangssucheLesen: {
    methode: 'GET',
    pfad: `${P}/eingangssuche`,
    params: MandantPfadSchema,
    query: EingangssucheQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalEingangLesen: {
    methode: 'GET',
    pfad: PE,
    params: EingangPfadSchema,
    antwort: TaxoneSichtSchema,
  },
  portalEingangsdateiLesen: {
    methode: 'GET',
    pfad: `${PE}/dateien/:dateiId`,
    params: EingangDateiPfadSchema,
    antwortDatei: true,
  },
  portalEingangLesestandLesen: {
    methode: 'GET',
    pfad: `${PE}/lesestand`,
    params: EingangPfadSchema,
    antwort: EingangLesestandAntwortSchema,
  },
  portalZuordnungenLesen: {
    methode: 'GET',
    pfad: `${P}/zuordnungen`,
    params: MandantPfadSchema,
    query: ZuordnungenQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  portalKontoauszugLesen: {
    methode: 'GET',
    pfad: `${P}/kontoauszug`,
    params: MandantPfadSchema,
    query: SeiteQuerySchema,
    antwort: TaxoneSichtSchema,
  },
  /** Vor dem Hochladen: Gibt es ein Bankkonto für den Kontoauszug (FP-A5-04)? */
  portalAuszugskontoLesen: {
    methode: 'GET',
    pfad: `${P}/kontoauszug/konto`,
    params: MandantPfadSchema,
    antwort: AuszugskontoAntwortSchema,
  },
  portalFragenLesen: {
    methode: 'GET',
    pfad: `${P}/fragen`,
    params: MandantPfadSchema,
    antwort: TaxoneSichtSchema,
  },

  // ---- taxone im Portal (Mandantin): Belege ----------------------------------
  portalEntwurfSpeichern: {
    methode: 'POST',
    pfad: `${P}/belege/entwuerfe`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: IdAntwortSchema,
    konflikte: TAXONE,
  },
  portalBelegAusstellen: {
    methode: 'POST',
    pfad: `${PB}/ausstellung`,
    params: BelegPfadSchema,
    antwort: BelegNummerAntwortSchema,
    konflikte: TAXONE,
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  portalEntwurfLoeschen: {
    methode: 'POST',
    pfad: `${PB}/loeschung`,
    params: BelegPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalBelegBezahlt: {
    methode: 'POST',
    pfad: `${PB}/zahlung`,
    params: BelegPfadSchema,
    body: ZahlungBodySchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalBelegUnbezahlt: {
    methode: 'POST',
    pfad: `${PB}/zahlung/ruecknahme`,
    params: BelegPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalRechnungStornieren: {
    methode: 'POST',
    pfad: `${PB}/storno`,
    params: BelegPfadSchema,
    body: StornoGrundBodySchema,
    antwort: IdAntwortSchema,
    konflikte: TAXONE,
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  portalAngebotsstatusSetzen: {
    methode: 'PUT',
    pfad: `${PB}/angebotsstatus`,
    params: BelegPfadSchema,
    body: AngebotsstatusBodySchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalAngebotUmwandeln: {
    methode: 'POST',
    pfad: `${PB}/umwandlung`,
    params: BelegPfadSchema,
    antwort: IdAntwortSchema,
    konflikte: TAXONE,
  },
  portalBelegKopieren: {
    methode: 'POST',
    pfad: `${PB}/kopie`,
    params: BelegPfadSchema,
    body: KopieBodySchema,
    antwort: IdAntwortSchema,
    konflikte: TAXONE,
  },
  portalStornierteNeuSchreiben: {
    methode: 'POST',
    pfad: `${PB}/neufassung`,
    params: BelegPfadSchema,
    antwort: IdAntwortSchema,
    konflikte: TAXONE,
  },
  portalRueckzahlungSetzen: {
    methode: 'PUT',
    pfad: `${PB}/rueckzahlung`,
    params: BelegPfadSchema,
    body: RueckzahlungBodySchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalZahlungZuordnen: {
    methode: 'PUT',
    pfad: `${PB}/zahlungszuordnung`,
    params: BelegPfadSchema,
    body: ZahlungszuordnungBodySchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalSerieAnlegen: {
    methode: 'POST',
    pfad: `${PB}/serie`,
    params: BelegPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalSerieBeenden: {
    methode: 'POST',
    pfad: `${P}/serien/:serieId/ende`,
    params: SeriePfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalMonatVorbereiten: {
    methode: 'POST',
    pfad: `${P}/monatslauf/vorbereitung`,
    params: MandantPfadSchema,
    body: MonatBodySchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  portalEntwuerfeAusstellen: {
    methode: 'POST',
    pfad: `${P}/monatslauf/ausstellung`,
    params: MandantPfadSchema,
    body: IdsBodySchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },

  // ---- taxone im Portal: Stammdaten, Einstellungen, Design -------------------
  portalKundeSpeichern: {
    methode: 'POST',
    pfad: `${P}/kunden`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
  },
  portalEinstellungenSpeichern: {
    methode: 'PUT',
    pfad: `${P}/einstellungen`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalTagesfrageEinstellen: {
    methode: 'PUT',
    pfad: `${P}/einstellungen/tagesfrage`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalLeistungspreisSetzen: {
    methode: 'PUT',
    pfad: `${P}/leistungspreise`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
  },
  portalDesignSpeichern: {
    methode: 'PUT',
    pfad: `${P}/design`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  portalLogoSpeichern: {
    methode: 'PUT',
    pfad: `${P}/design/logo`,
    params: MandantPfadSchema,
    query: LogoQuerySchema,
    bodyDatei: { maxBytes: MAX_LOGO_BYTES },
    antwort: LeerSchema,
    konflikte: TAXONE,
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },
  portalLogoEntfernen: {
    methode: 'DELETE',
    pfad: `${P}/design/logo`,
    params: MandantPfadSchema,
    antwort: LeerSchema,
  },

  // ---- taxone im Portal: Einrichtung und Einführung --------------------------
  portalBegruessungGesehen: {
    methode: 'POST',
    pfad: `${P}/einfuehrung/begruessung`,
    params: MandantPfadSchema,
    antwort: LeerSchema,
  },
  portalHinweisAusblenden: {
    methode: 'POST',
    pfad: `${P}/einfuehrung/hinweise`,
    params: MandantPfadSchema,
    body: HinweisBodySchema,
    antwort: LeerSchema,
  },
  portalEinrichtungsschrittSetzen: {
    methode: 'PUT',
    pfad: `${P}/einrichtung/schritte`,
    params: MandantPfadSchema,
    body: EinrichtungsschrittBodySchema,
    antwort: LeerSchema,
  },
  portalChecklisteAusblenden: {
    methode: 'PUT',
    pfad: `${P}/einrichtung/checkliste`,
    params: MandantPfadSchema,
    body: ChecklisteBodySchema,
    antwort: LeerSchema,
  },
  portalEinfuehrungNeustarten: {
    methode: 'POST',
    pfad: `${P}/einfuehrung/neustart`,
    params: MandantPfadSchema,
    antwort: LeerSchema,
  },

  // ---- taxone im Portal: Fahrten -----------------------------------------------
  portalFahrtSpeichern: {
    methode: 'POST',
    pfad: `${P}/fahrten`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: IdAntwortSchema,
    konflikte: TAXONE,
  },
  portalFahrtLoeschen: {
    methode: 'POST',
    pfad: `${P}/fahrten/:fahrtId/loeschung`,
    params: FahrtPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalOrtSpeichern: {
    methode: 'POST',
    pfad: `${P}/orte`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
  },
  portalFahrtBeginnen: {
    methode: 'POST',
    pfad: `${P}/unterwegs`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
  },
  portalFahrtAbbrechen: {
    methode: 'POST',
    pfad: `${P}/unterwegs/abbruch`,
    params: MandantPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalAnkunftBerechnen: {
    methode: 'POST',
    pfad: `${P}/unterwegs/ankunft`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
  },
  portalFahrtAbschliessen: {
    methode: 'POST',
    pfad: `${P}/unterwegs/abschluss`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: FahrtAbschlussAntwortSchema,
    konflikte: TAXONE,
  },
  portalFahrtabrechnungAusstellen: {
    methode: 'POST',
    pfad: `${P}/fahrtabrechnungen`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: BelegNummerAntwortSchema,
    konflikte: TAXONE,
    zeitlimitMs: LANGES_ZEITLIMIT_MS,
  },

  // ---- taxone im Portal: Konten und Eingang ------------------------------------
  portalKontoSpeichern: {
    methode: 'POST',
    pfad: `${P}/konten`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: KontoAntwortSchema,
    konflikte: TAXONE,
  },
  portalEingangKontoSetzen: {
    methode: 'PUT',
    pfad: `${PE}/konto`,
    params: EingangPfadSchema,
    body: EingangKontoBodySchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangSpeichern: {
    methode: 'POST',
    pfad: `${P}/eingang`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangPruefen: {
    methode: 'POST',
    pfad: `${PE}/pruefung`,
    params: EingangPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangPruefungZuruecknehmen: {
    methode: 'POST',
    pfad: `${PE}/pruefung/ruecknahme`,
    params: EingangPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangBezahlt: {
    methode: 'POST',
    pfad: `${PE}/zahlung`,
    params: EingangPfadSchema,
    body: z.object({ paidAt: z.iso.date().optional() }).strict(),
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangUnbezahlt: {
    methode: 'POST',
    pfad: `${PE}/zahlung/ruecknahme`,
    params: EingangPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangLastschriftSetzen: {
    methode: 'PUT',
    pfad: `${PE}/lastschrift`,
    params: EingangPfadSchema,
    body: LastschriftBodySchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangEurobetragSetzen: {
    methode: 'PUT',
    pfad: `${PE}/eurobetrag`,
    params: EingangPfadSchema,
    body: EurobetragBodySchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangAussortieren: {
    methode: 'POST',
    pfad: `${PE}/aussortierung`,
    params: EingangPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangWiederherstellen: {
    methode: 'POST',
    pfad: `${PE}/wiederherstellung`,
    params: EingangPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangGrunddatenSetzen: {
    methode: 'PUT',
    pfad: `${PE}/grunddaten`,
    params: EingangPfadSchema,
    body: TaxoneDatenSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangBetriebSetzen: {
    methode: 'PUT',
    pfad: `${PE}/betrieb`,
    params: EingangPfadSchema,
    body: BetriebZuordnungBodySchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangUebergeben: {
    methode: 'POST',
    pfad: `${PE}/uebergabe`,
    params: EingangPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalEingangZuruecknehmen: {
    methode: 'POST',
    pfad: `${PE}/uebergabe/ruecknahme`,
    params: EingangPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },

  // ---- taxone im Portal: Tagesfrage, Termine, Kontoauszug, Fragen ---------------
  portalTagesfrageBeantworten: {
    methode: 'POST',
    pfad: `${P}/tagesfrage/antwort`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
  },
  portalTerminSpeichern: {
    methode: 'POST',
    pfad: `${P}/wochenplan`,
    params: MandantPfadSchema,
    body: TaxoneDatenSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalTerminEntfernen: {
    methode: 'POST',
    pfad: `${P}/wochenplan/:terminId/loeschung`,
    params: TerminPfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalKontobuchungBeantworten: {
    methode: 'POST',
    pfad: `${P}/kontoauszug/:buchungId/antwort`,
    params: KontobuchungPfadSchema,
    body: TaxoneDatenSchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
  },
  portalKontobuchungZuruecknehmen: {
    methode: 'POST',
    pfad: `${P}/kontoauszug/:buchungId/ruecknahme`,
    params: KontobuchungPfadSchema,
    antwort: TaxoneSichtSchema,
    konflikte: TAXONE,
  },
  portalFrageStellen: {
    methode: 'POST',
    pfad: `${P}/fragen`,
    params: MandantPfadSchema,
    body: FrageStellenBodySchema,
    antwort: FrageGestelltAntwortSchema,
    konflikte: TAXONE,
  },
  portalFrageZuruecknehmen: {
    methode: 'POST',
    pfad: `${P}/fragen/:frageId/ruecknahme`,
    params: FragePfadSchema,
    antwort: LeerSchema,
    konflikte: TAXONE,
  },
  portalAntwortenGelesen: {
    methode: 'POST',
    pfad: `${P}/fragen/gelesen`,
    params: MandantPfadSchema,
    antwort: LeerSchema,
  },
});

export type EndpunktName = keyof typeof ENDPUNKTE;

/** Alle Endpunkte in Registerreihenfolge. */
export const ENDPUNKT_LISTE: readonly Endpunkt[] = Object.freeze(Object.values(ENDPUNKTE));

/** Schemas, die zum taxone-Kern gehören und deshalb nicht streng sein können (siehe taxone.ts). */
export const TAXONE_KERN_SCHEMAS: ReadonlySet<z.ZodType> = new Set<z.ZodType>([
  TaxoneDatenSchema,
  TaxoneSichtSchema,
]);
