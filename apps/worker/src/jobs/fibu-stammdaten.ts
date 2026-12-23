// =============================================================================
// Stammdaten der Mandanten an fibu (fibu-Anbindung F5, F3b-Nachzug; ADR 0016;
// Fachkatalog: FIBU-DIENST-001, TAX-DEADLINE-WORKDAY-001 für die Region).
//
// fibu braucht je Mandant der Konsole Name und Steuerregion, bevor dort eine
// Buchhaltung entstehen kann (`PUT /v1/mandanten/:mandantId`,
// `mandantStammdatenSetzen`). Die Konsole gleicht sie als Systemakteur des
// Tenants ab: je Tenant mit aktivem Modul (`fibu` an UND FIBU_DEPLOYMENT !=
// disabled), unter dem Lease des Systemakteurs (derselbe wie die Abholung,
// höchstens ein Lauf je Tenant gleichzeitig).
//
//   - Mandanten: alle des Tenants, je nach Zustand in der Konsole (FP-A5-02):
//       zugelassen (`allow_active`)  → Name und Region; ohne `zustand` gilt der
//                                      Mandant in fibu als aktiv, eine frühere
//                                      Ruhe ist damit aufgehoben.
//       nicht zugelassen             → dazu `zustand: 'ruht'`: fibu plant für
//                                      ihn nichts und nimmt seine Dateien aus
//                                      der Abholliste.
//       anonymisiert (F6)            → `anonymisiert: true` mit dem Namen, den
//                                      die Konsole nach dem Anonymisieren führt
//                                      („Anonymisiert“). fibu vermerkt das
//                                      einmalig und unumkehrbar und lässt danach
//                                      weder Mandantin noch Prüfer zu.
//     Einen Mandanten, den fibu nie kannte, legt es für die beiden letzten
//     Fälle nicht an (404, hier: erledigt).
//   - Name: der Name des Mandanten in der Konsole.
//   - Steuerregion: Regel aus @taxtronik/tax (steuerregion.ts): Bundesland der
//     ersten aktiven Steuerverbindung mit gültigem Land (primäre zuerst, dann
//     die älteste), sonst die Einstellung `tax_region` der GbR, sonst `null`
//     (nur bundeseinheitliche Feiertage). Nie aus der Steuernummer geraten.
//     Beim Anonymisieren entfernt die Konsole die Länder der Steuerverbindungen;
//     die Region eines anonymisierten Mandanten folgt derselben Regel (also
//     Einstellung der GbR oder `null`).
//   - Einen USt-Status überträgt die Konsole nicht (Entscheidung F3b-Nachzug:
//     der umsatzsteuerliche Status gehört zur Einrichtung der Buchhaltung in
//     fibu).
//
// Wiederholbar und idempotent: fibu schreibt bei unverändertem Stand nichts.
// Damit der Job nicht bei jedem Lauf alle Mandanten sendet, merkt sich der
// Prozess je Mandant den SHA-256 des zuletzt angenommenen Stands (nur im
// Speicher). Geht der Merker verloren (Neustart), sendet der Job alles einmal
// erneut; das kostet nur Anfragen.
//
// Der Merker gilt nur, solange fibu den Stand noch hat (FP-A9-11). Nach einer
// Wiederherstellung von fibu aus einer Sicherung fehlen dort neuere Änderungen.
// Deshalb fragt jeder Lauf, bevor er etwas sendet, und sonst alle
// FIBU_STAMMDATEN_PROBE_MS den Mandanten mit der jüngsten Änderung ab
// (derselbe PUT, der dort nichts schreibt): Nennt fibu einen anderen Zeitpunkt
// der letzten Änderung oder legt es ihn neu an, ist der Bestand ein anderer; der
// Job verwirft die Merker des Tenants und sendet alle Mandanten. Gefragt wird
// vor dem Senden, weil eine neue Änderung sonst selbst die jüngste wäre und den
// Verlust verdeckte. Scheitert die Abfrage, fragt der Lauf den Mandanten mit der
// nächstjüngeren Änderung; antwortet fibu gar nicht oder zu keinem, sendet er
// nichts. Der nächste Lauf fragt zuerst die Mandanten, zu denen fibu zuletzt
// geantwortet hat. Bestätigt einer den Bestand, gilt der Stand der gestörten als
// offen, und sie gehen erneut hinaus: Ihre Änderungen können jünger und verloren
// sein. Eignet sich nur ein gestörter zur Abfrage, wartet der Tenant, bis fibu zu
// ihm antwortet oder sein Merker abläuft; ein Merker gilt höchstens
// FIBU_STAMMDATEN_GUELTIG_MS.
//
// Eine Ablehnung (400, 409) betrifft einen Mandanten und hält die übrigen nicht
// auf; der nächste Lauf versucht ihn erneut (etwa 409 STATUS_UNPASSEND, wenn
// fibu den Mandanten als anonymisiert kennt, die Konsole aber nicht:
// Wiederherstellung der Konsole aus einer älteren Sicherung). Dasselbe gilt für
// einen einzelnen Ausfall. Antwortet fibu nicht oder fällt es mehrmals in Folge aus,
// endet der Lauf des Tenants (fibu/ausfall.ts, FP-G2-N03).
//
// Je Tenant und Lauf höchstens FIBU_STAMMDATEN_JE_LAUF Mandanten in der
// Reihenfolge der ID; der nächste Lauf setzt hinter dem letzten fort und
// beginnt nach dem letzten Mandanten wieder vorn (Fortsetzung je Tenant nur im
// Speicher, wie der gesendete Stand). Endet der Lauf an einem Ausfall, bleibt die
// Fortsetzung stehen: Der nächste prüft denselben Abschnitt erneut, die zuletzt
// gescheiterten Mandanten am Ende. Endet er dann an einem von ihnen, sind die übrigen
// versorgt, und die Fortsetzung rückt vor. Ein dauerhaft gestörter Mandant hält so
// niemanden auf.
//
// `meldeZustaende` ist der Vorlauf der Abholung (fibu-abholung.ts): Er meldet
// nur Mandanten, deren Zustand vom zuletzt gemeldeten abweicht, bevor die
// Abholung die Liste liest.
//
// Nie im Log: Namen, Mandanten-IDs. Geloggt werden Tenant, Zähler und
// Fehlerklasse.
// =============================================================================

import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { FibuNichtGefunden } from '@taxtronik/fibu-client';
import { MandantStammdatenBodySchema } from '@taxtronik/fibu-contract';
import { leseKanzleiRegion, steuerregionDesMandanten } from '@taxtronik/tax';
import { beendetLauf, istAusfall, type Gescheiterte } from '../fibu/ausfall';
import type { FibuStammdaten, FibuStammdatendienst } from '../fibu/dienst';
import {
  FIBU_LEASE_WARTEN_MS,
  unterLease,
  type Abhollauf,
  type LeaseDb,
} from '../fibu/systemakteur';
import { fehlerFelder } from './fibu-abholung';

type Db = Prisma.TransactionClient;

/** Höchstens so viele Mandanten je Tenant und Lauf (der nächste Lauf setzt dahinter fort). */
export const FIBU_STAMMDATEN_JE_LAUF = 500;
/** Ohne Änderungen fragt ein Lauf den Bestand von fibu frühestens nach dieser Zeit erneut ab. */
export const FIBU_STAMMDATEN_PROBE_MS = 10 * 60_000;
/** Danach sendet der Job einen unveränderten Mandanten erneut. */
export const FIBU_STAMMDATEN_GUELTIG_MS = 24 * 60 * 60_000;
/** So viele der jüngsten Änderungen liest die Abfrage auf einmal, um unveränderte zu finden. */
const PROBE_KANDIDATEN = 5;

/** Zustand eines Mandanten, wie die Konsole ihn an fibu meldet. */
export type MandantZustand = 'aktiv' | 'ruht' | 'anonymisiert';

/** Zuletzt gemeldeter Stand eines Mandanten (nur im Speicher des Prozesses). */
export interface StammdatenMerker {
  /** SHA-256 (hex) des angenommenen Stands; leer, wenn fibu ihn abgelehnt hat. */
  hash: string;
  zustand: MandantZustand;
  /** Letzte Änderung laut fibu; `null`, wenn fibu den Mandanten nicht führt. */
  geaendertAm: string | null;
  /** Zeitpunkt der letzten Antwort von fibu (Millisekunden). */
  am: number;
}

/** Merker je Tenant und darin je Mandant. */
export type GesendeteStaende = Map<string, Map<string, StammdatenMerker>>;

export interface FibuStammdatenDeps {
  /** Owner-Client: Tenants und Lease des Systemakteurs. */
  db: LeaseDb & Pick<Db, 'tenant'>;
  /** Tenant-Transaktion (Tenant-Kontext SYSTEM) zum Lesen der Mandanten. */
  runAtomic: <T>(tenantId: string, fn: (tx: Db) => Promise<T>) => Promise<T>;
  /** Modul `fibu` an UND Dienst konfiguriert (isWorkerFibuActive). */
  istAktiv: (tenantId: string) => Promise<boolean>;
  /** Stammdatendienst über den Systemclient; `null` = fibu nicht konfiguriert. */
  stammdatendienst: () => FibuStammdatendienst | null;
  gesendet: GesendeteStaende;
  /**
   * Letzter Mandant (ID) des vorigen Laufs je Tenant, wenn dieser die Grenze
   * je Lauf erreicht hat; fehlt der Eintrag, beginnt der Lauf vorn.
   */
  fortsetzung: Map<string, string>;
  /** Mandanten, an deren Übertragung oder Abfrage fibu zuletzt gescheitert ist (keine Ablehnungen). */
  gescheitert: Gescheiterte;
  /** Mandanten je Tenant und Lauf; Vorgabe FIBU_STAMMDATEN_JE_LAUF (Tests kleiner). */
  jeLauf?: number;
  /** Wartezeit auf den Lease; Vorgabe FIBU_LEASE_WARTEN_MS (Tests kürzer). */
  leaseWartenMs?: number;
  /** Uhr des Merkers (Tests); Vorgabe Date.now. */
  jetzt?: () => number;
  log: {
    info(obj: Record<string, unknown>, msg: string): void;
    warn(obj: Record<string, unknown>, msg: string): void;
    error(obj: Record<string, unknown>, msg: string): void;
  };
}

export interface FibuStammdatenErgebnis {
  tenants: number;
  /** Tenants, deren Lease ein anderer Lauf hielt. */
  gesperrt: number;
  /** Geprüfte Mandanten. */
  mandanten: number;
  /** An fibu gesendet und angenommen. */
  gesendet: number;
  /** Davon in fibu neu angelegt. */
  neu: number;
  /** Davon als ruhend gemeldet (nicht zugelassen). */
  ruhend: number;
  /** Davon Anonymisierungsmeldungen (F6). */
  anonymisiert: number;
  /**
   * Ruhende oder anonymisierte Mandanten, die fibu nie kannte (404); dort
   * nichts angelegt, hier als erledigt gemerkt.
   */
  unbekannt: number;
  /** Seit dem letzten angenommenen Stand unverändert (nicht gesendet). */
  unveraendert: number;
  /** Ohne Steuerregion gesendet (nur bundeseinheitliche Feiertage). */
  ohneRegion: number;
  /** Tenants, deren Stand fibu nicht mehr hatte (Wiederherstellung); alle Mandanten erneut fällig. */
  bestandVerloren: number;
  /** Abgewiesen (Vertrag) oder gescheitert; der nächste Lauf versucht erneut. */
  fehler: number;
  /** Mandanten des Abschnitts, deren Stand fibu nach dem Lauf nicht hat. */
  rueckstand: number;
}

function leeresErgebnis(): FibuStammdatenErgebnis {
  return {
    tenants: 0,
    gesperrt: 0,
    mandanten: 0,
    gesendet: 0,
    neu: 0,
    ruhend: 0,
    anonymisiert: 0,
    unbekannt: 0,
    unveraendert: 0,
    ohneRegion: 0,
    bestandVerloren: 0,
    fehler: 0,
    rueckstand: 0,
  };
}

export interface MandantStand {
  mandantId: string;
  zustand: MandantZustand;
  /** `null`: Der Vertrag nimmt den Namen nicht an (nicht senden, zählen). */
  stammdaten: FibuStammdaten | null;
}

function zustandVon(m: { allowActive: boolean; anonymizedAt: Date | null }): MandantZustand {
  if (m.anonymizedAt !== null) return 'anonymisiert';
  return m.allowActive ? 'aktiv' : 'ruht';
}

/** Felder des Vertrags je Zustand; `aktiv` ist die Vorgabe des Vertrags und fehlt im Body. */
const ZUSTAND_IM_BODY = {
  aktiv: {},
  ruht: { zustand: 'ruht' },
  anonymisiert: { anonymisiert: true },
} as const satisfies Record<MandantZustand, Partial<FibuStammdaten>>;

/**
 * Stammdaten der Mandanten eines Tenants nach der Regel oben (in der
 * Tenant-Transaktion), in der Reihenfolge der ID: mit `nach` erst hinter diesem
 * Mandanten, mit `ids` nur diese.
 */
export async function leseMandantenStand(
  tx: Db,
  tenantId: string,
  auswahl: { limit?: number; nach?: string | undefined; ids?: string[] } = {},
): Promise<MandantStand[]> {
  const { limit = FIBU_STAMMDATEN_JE_LAUF, nach, ids } = auswahl;
  const mandanten = await tx.client.findMany({
    where: {
      tenantId,
      ...(nach === undefined && ids === undefined
        ? {}
        : { id: { ...(nach === undefined ? {} : { gt: nach }), ...(ids ? { in: ids } : {}) } }),
    },
    select: { id: true, name: true, allowActive: true, anonymizedAt: true },
    orderBy: { id: 'asc' },
    take: limit,
  });
  if (mandanten.length === 0) return [];
  const verbindungen = await tx.clientTaxRegistration.findMany({
    where: { tenantId, clientId: { in: mandanten.map((m) => m.id) }, archivedAt: null },
    select: { clientId: true, stateCode: true },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  const jeMandant = new Map<string, { stateCode: string | null }[]>();
  for (const v of verbindungen) {
    const liste = jeMandant.get(v.clientId) ?? [];
    liste.push({ stateCode: v.stateCode });
    jeMandant.set(v.clientId, liste);
  }
  const { region: kanzleiRegion } = await leseKanzleiRegion(tx, tenantId);
  return mandanten.map((m) => {
    const { region } = steuerregionDesMandanten({
      steuerverbindungen: jeMandant.get(m.id) ?? [],
      kanzleiRegion,
    });
    const zustand = zustandVon(m);
    const geprueft = MandantStammdatenBodySchema.safeParse({
      name: m.name,
      steuerregion: region,
      ...ZUSTAND_IM_BODY[zustand],
    });
    return { mandantId: m.id, zustand, stammdaten: geprueft.success ? geprueft.data : null };
  });
}

const hashVon = (s: FibuStammdaten) => createHash('sha256').update(JSON.stringify(s)).digest('hex');

/** Gemeinsamer Zustand eines Laufs für einen Tenant. */
interface Abgleich {
  deps: FibuStammdatenDeps;
  tenantId: string;
  dienst: FibuStammdatendienst;
  lauf: Abhollauf;
  ergebnis: FibuStammdatenErgebnis;
  jetzt: () => number;
  /** Ausfälle von fibu in Folge (fibu/ausfall.ts). */
  ausfaelleInFolge: number;
}

function abgleichVon(
  deps: FibuStammdatenDeps,
  dienst: FibuStammdatendienst,
  lauf: Abhollauf,
  ergebnis: FibuStammdatenErgebnis,
): Abgleich {
  return {
    deps,
    tenantId: lauf.tenantId,
    dienst,
    lauf,
    ergebnis,
    jetzt: deps.jetzt ?? Date.now,
    ausfaelleInFolge: 0,
  };
}

/** Weiter mit dem nächsten Mandanten, oder Ende des Laufs (Lease verloren, fibu ausgefallen). */
type Ausgang = 'weiter' | 'lease' | 'ausfall';

const merkerVon = (a: Abgleich, mandantId: string) =>
  a.deps.gesendet.get(a.tenantId)?.get(mandantId);

function merke(a: Abgleich, mandantId: string, merker: Omit<StammdatenMerker, 'am'>): void {
  let jeMandant = a.deps.gesendet.get(a.tenantId);
  if (!jeMandant) a.deps.gesendet.set(a.tenantId, (jeMandant = new Map()));
  jeMandant.set(mandantId, { ...merker, am: a.jetzt() });
}

const istAbgelaufen = (a: Abgleich, merker: StammdatenMerker): boolean =>
  a.jetzt() - merker.am >= FIBU_STAMMDATEN_GUELTIG_MS;

/** Noch nie angenommen, seither geändert oder der Merker ist abgelaufen. */
function istFaellig(a: Abgleich, eintrag: MandantStand): boolean {
  if (!eintrag.stammdaten) return false;
  const merker = merkerVon(a, eintrag.mandantId);
  return !merker || merker.hash !== hashVon(eintrag.stammdaten) || istAbgelaufen(a, merker);
}

/** Zählt und protokolliert einen Fehler ohne Namen und IDs; Ausfälle beenden ggf. den Lauf. */
function vermerkeFehler(a: Abgleich, fehler: unknown): Ausgang {
  a.ergebnis.fehler += 1;
  a.deps.log.warn(
    { tenantId: a.tenantId, ...fehlerFelder(fehler) },
    'fibu-stammdaten: Abgleich gescheitert (nächster Lauf versucht erneut)',
  );
  if (!istAusfall(fehler)) {
    a.ausfaelleInFolge = 0;
    return 'weiter';
  }
  a.ausfaelleInFolge += 1;
  return beendetLauf(fehler, a.ausfaelleInFolge) ? 'ausfall' : 'weiter';
}

/** Sendet den Stand eines Mandanten und merkt die Antwort. */
async function sendeMandant(a: Abgleich, eintrag: MandantStand): Promise<Ausgang> {
  const { deps, tenantId, ergebnis } = a;
  const { mandantId, zustand, stammdaten } = eintrag;
  if (!stammdaten) {
    ergebnis.fehler += 1;
    ergebnis.rueckstand += 1;
    merke(a, mandantId, { hash: '', zustand, geaendertAm: null });
    deps.log.warn(
      { tenantId, grund: 'STAMMDATEN_UNGUELTIG' },
      'fibu-stammdaten: Name passt nicht zum Vertrag; Mandant nicht übertragen',
    );
    return 'weiter';
  }
  if (!(await a.lauf.bestaetigen())) return 'lease';
  const hash = hashVon(stammdaten);
  try {
    const { neu, geaendertAm } = await a.dienst.setzen(a.lauf.akteur, mandantId, stammdaten);
    deps.gescheitert.vermerke(tenantId, mandantId, false);
    merke(a, mandantId, { hash, zustand, geaendertAm });
    ergebnis.gesendet += 1;
    if (neu) ergebnis.neu += 1;
    if (zustand === 'ruht') ergebnis.ruhend += 1;
    if (zustand === 'anonymisiert') ergebnis.anonymisiert += 1;
    if (stammdaten.steuerregion === null) ergebnis.ohneRegion += 1;
  } catch (fehler) {
    deps.gescheitert.vermerke(tenantId, mandantId, istAusfall(fehler));
    if (zustand !== 'aktiv' && fehler instanceof FibuNichtGefunden) {
      // fibu kannte den Mandanten nie und legt ihn dafür nicht an (Vertrag): erledigt.
      merke(a, mandantId, { hash, zustand, geaendertAm: null });
      ergebnis.unbekannt += 1;
    } else {
      // Abgelehnt: Der Vorlauf der Abholung fragt nicht jede Minute erneut.
      if (!istAusfall(fehler)) merke(a, mandantId, { hash: '', zustand, geaendertAm: null });
      ergebnis.rueckstand += 1;
      return vermerkeFehler(a, fehler);
    }
  }
  a.ausfaelleInFolge = 0;
  return 'weiter';
}

/**
 * Mandanten zur Abfrage des Bestands, in der Konsole seither gleich: jüngste Änderung
 * zuerst, die zuletzt gescheiterten am Ende.
 */
async function probenAus(
  a: Abgleich,
): Promise<{ merker: StammdatenMerker; stand: MandantStand }[]> {
  const nachAlter = [...(a.deps.gesendet.get(a.tenantId) ?? [])]
    .filter(([, m]) => m.geaendertAm !== null)
    .sort(([, x], [, y]) => Date.parse(y.geaendertAm!) - Date.parse(x.geaendertAm!));
  const kandidaten = a.deps.gescheitert.ordne(a.tenantId, nachAlter, ([id]) => id);
  for (let i = 0; i < kandidaten.length; i += PROBE_KANDIDATEN) {
    const teil = kandidaten.slice(i, i + PROBE_KANDIDATEN);
    const staende = await a.deps.runAtomic(a.tenantId, (tx) =>
      leseMandantenStand(tx, a.tenantId, { ids: teil.map(([id]) => id) }),
    );
    const jeId = new Map(staende.map((s) => [s.mandantId, s]));
    const proben = teil.flatMap(([id, merker]) => {
      const stand = jeId.get(id);
      return stand?.stammdaten && hashVon(stand.stammdaten) === merker.hash
        ? [{ merker, stand }]
        : [];
    });
    // Sonst sind sie alle seither geändert (etwa viele auf einmal): Der nächste Teil prüft
    // die älteren Änderungen.
    if (proben.length > 0) return proben;
  }
  return [];
}

/** fibu hat den angenommenen Stand nicht mehr: Merker und Fortsetzung verwerfen. */
function verwirfBestand(
  { deps, tenantId, ergebnis }: Abgleich,
  mandantId: string,
  merker: StammdatenMerker,
): void {
  deps.gesendet.set(tenantId, new Map([[mandantId, merker]]));
  deps.fortsetzung.delete(tenantId);
  ergebnis.bestandVerloren += 1;
  deps.log.warn(
    { tenantId },
    'fibu-stammdaten: fibu hat den zuletzt angenommenen Stand nicht mehr (Wiederherstellung?); alle Mandanten werden erneut gesendet',
  );
}

/**
 * Hat fibu den zuletzt angenommenen Stand noch (Kopf, FP-A9-11)? Fragt den
 * Mandanten mit der jüngsten Änderung, dessen Stand in der Konsole seither
 * gleich ist, und bei einem Fehler den nächsten; zuletzt gescheiterte erst nach
 * den übrigen. `verloren`: Merker und Fortsetzung des Tenants sind verworfen.
 * `ausfall`: Niemand hat geantwortet; die Merker bleiben, und der Lauf sendet
 * nichts, weil jede neue Änderung selbst die jüngste wäre und einen Verlust
 * verdeckte.
 */
async function pruefeBestand(a: Abgleich): Promise<Ausgang | 'verloren'> {
  const { gescheitert } = a.deps;
  let ausfall = false;
  for (const { merker, stand } of await probenAus(a)) {
    const { mandantId, zustand, stammdaten } = stand;
    if (!(await a.lauf.bestaetigen())) return 'lease';
    let antwort: { neu: boolean; geaendertAm: string } | null = null;
    try {
      antwort = await a.dienst.setzen(a.lauf.akteur, mandantId, stammdaten!);
    } catch (fehler) {
      // 404 auf eine Meldung, die nie anlegt: fibu führt den Mandanten nicht mehr.
      if (!(fehler instanceof FibuNichtGefunden)) {
        gescheitert.vermerke(a.tenantId, mandantId, istAusfall(fehler));
        // Abgelehnt oder abgelaufen: Der Merker gilt nicht mehr und hält nichts auf.
        if (istAusfall(fehler) && !istAbgelaufen(a, merker)) ausfall = true;
        else a.deps.gesendet.get(a.tenantId)?.delete(mandantId);
        const ausgang = vermerkeFehler(a, fehler);
        if (ausgang !== 'weiter') return ausgang;
        continue;
      }
    }
    a.ausfaelleInFolge = 0;
    gescheitert.vermerke(a.tenantId, mandantId, false);
    if (!antwort || antwort.neu || antwort.geaendertAm !== merker.geaendertAm) {
      const geaendertAm = antwort?.geaendertAm ?? null;
      verwirfBestand(a, mandantId, { hash: merker.hash, zustand, geaendertAm, am: a.jetzt() });
      return 'verloren';
    }
    merke(a, mandantId, merker);
    // Der Stand der gescheiterten bleibt offen, auch wenn sie nicht gefragt wurden:
    // Ihre Änderung kann jünger sein. Der Lauf sendet sie erneut.
    for (const id of gescheitert.ids(a.tenantId)) a.deps.gesendet.get(a.tenantId)?.delete(id);
    return 'weiter';
  }
  return ausfall ? 'ausfall' : 'weiter';
}

/** Frühestens nach FIBU_STAMMDATEN_PROBE_MS ohne Antwort von fibu erneut fragen. */
function probeFaellig(a: Abgleich): boolean {
  const merker = [...(a.deps.gesendet.get(a.tenantId)?.values() ?? [])];
  if (merker.length === 0) return false;
  return a.jetzt() - Math.max(...merker.map((m) => m.am)) >= FIBU_STAMMDATEN_PROBE_MS;
}

/**
 * Sendet die fälligen Mandanten einer Liste, vorher die Abfrage des Bestands.
 * `verloren`: nichts gesendet, der Aufrufer liest neu.
 */
async function sendeFaellige(
  a: Abgleich,
  stand: readonly MandantStand[],
): Promise<Ausgang | 'verloren'> {
  if (stand.some((e) => istFaellig(a, e)) || probeFaellig(a)) {
    const bestand = await pruefeBestand(a);
    if (bestand !== 'weiter') {
      if (bestand !== 'verloren') {
        a.ergebnis.rueckstand += stand.filter((e) => istFaellig(a, e)).length;
      }
      return bestand;
    }
  }
  const { gescheitert } = a.deps;
  const reihe = gescheitert.ordne(a.tenantId, stand, (e) => e.mandantId);
  for (const [i, eintrag] of reihe.entries()) {
    a.ergebnis.mandanten += 1;
    if (eintrag.stammdaten && !istFaellig(a, eintrag)) {
      a.ergebnis.unveraendert += 1;
      continue;
    }
    const zuvorGescheitert = gescheitert.hat(a.tenantId, eintrag.mandantId);
    const ausgang = await sendeMandant(a, eintrag);
    if (ausgang !== 'weiter') {
      a.ergebnis.rueckstand += reihe.slice(i + 1).filter((e) => istFaellig(a, e)).length;
      // Danach stehen nur noch zuletzt gescheiterte: Der Abschnitt ist durchlaufen.
      return ausgang === 'ausfall' && zuvorGescheitert ? 'weiter' : ausgang;
    }
  }
  return 'weiter';
}

/** Der Abschnitt eines Laufs: lesen, senden, Fortsetzung setzen. */
async function gleicheAbschnittAb(a: Abgleich): Promise<void> {
  const { deps, tenantId } = a;
  const jeLauf = deps.jeLauf ?? FIBU_STAMMDATEN_JE_LAUF;
  const lies = () =>
    deps.runAtomic(tenantId, (tx) =>
      leseMandantenStand(tx, tenantId, { limit: jeLauf, nach: deps.fortsetzung.get(tenantId) }),
    );
  let stand = await lies();
  let ausgang = await sendeFaellige(a, stand);
  if (ausgang === 'verloren') {
    // Merker und Fortsetzung sind verworfen: von vorn, alle fällig.
    stand = await lies();
    ausgang = await sendeFaellige(a, stand);
  }
  if (ausgang === 'lease') {
    deps.log.warn({ tenantId }, 'fibu-stammdaten: Lease verloren, Lauf beendet');
    return;
  }
  if (ausgang !== 'weiter') {
    deps.log.warn({ tenantId }, 'fibu-stammdaten: fibu nicht erreichbar, Lauf beendet');
    return;
  }
  // Grenze erreicht: Der nächste Lauf setzt dahinter fort, sonst beginnt er vorn.
  const letzter = stand.at(-1);
  if (letzter && stand.length >= jeLauf) deps.fortsetzung.set(tenantId, letzter.mandantId);
  else deps.fortsetzung.delete(tenantId);
}

/**
 * Vorlauf der Abholung unter deren Lease (FP-A5-02): meldet die Mandanten,
 * deren Zustand vom zuletzt gemeldeten abweicht. So stehen Dateien eines
 * Mandanten, der gerade nicht zugelassen ist, nicht mehr in der Liste. Einen
 * aktiven Mandanten ohne Merker überträgt erst der Abgleich.
 */
export async function meldeZustaende(
  deps: FibuStammdatenDeps,
  lauf: Abhollauf,
): Promise<FibuStammdatenErgebnis> {
  const ergebnis = leeresErgebnis();
  const dienst = deps.stammdatendienst();
  if (!dienst) return ergebnis;
  const { tenantId } = lauf;
  const a = abgleichVon(deps, dienst, lauf, ergebnis);
  const lies = () =>
    deps.runAtomic(tenantId, async (tx) => {
      const mandanten = await tx.client.findMany({
        where: { tenantId },
        select: { id: true, allowActive: true, anonymizedAt: true },
        orderBy: { id: 'asc' },
      });
      const ids = mandanten
        .filter((m) => zustandVon(m) !== (merkerVon(a, m.id)?.zustand ?? 'aktiv'))
        .slice(0, deps.jeLauf ?? FIBU_STAMMDATEN_JE_LAUF)
        .map((m) => m.id);
      return ids.length === 0 ? [] : leseMandantenStand(tx, tenantId, { ids });
    });
  const stand = await lies();
  if (stand.length === 0) return ergebnis;
  if ((await sendeFaellige(a, stand)) === 'verloren') await sendeFaellige(a, await lies());
  return ergebnis;
}

/** Ein Lauf für einen Tenant (Lease, Lesen, je fälligem Mandanten ein PUT). */
export async function gleicheTenantAb(
  deps: FibuStammdatenDeps,
  tenantId: string,
  ergebnis: FibuStammdatenErgebnis,
): Promise<void> {
  const dienst = deps.stammdatendienst();
  if (!dienst || !(await deps.istAktiv(tenantId))) return;
  ergebnis.tenants += 1;
  const gelaufen = await unterLease(
    deps,
    tenantId,
    { job: 'fibu-stammdaten', wartenMs: deps.leaseWartenMs ?? FIBU_LEASE_WARTEN_MS },
    (lauf) => gleicheAbschnittAb(abgleichVon(deps, dienst, lauf, ergebnis)),
  );
  if (!gelaufen) ergebnis.gesperrt += 1;
}

/** Ein Lauf über alle Tenants (Regelbetrieb) oder genau einen. */
export async function gleicheFibuStammdatenAb(
  deps: FibuStammdatenDeps,
  input: { tenantId?: string } = {},
): Promise<FibuStammdatenErgebnis> {
  const ergebnis = leeresErgebnis();
  if (!deps.stammdatendienst()) return ergebnis;
  const tenantIds = input.tenantId
    ? [input.tenantId]
    : (await deps.db.tenant.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map(
        (t) => t.id,
      );
  for (const tenantId of tenantIds) {
    try {
      await gleicheTenantAb(deps, tenantId, ergebnis);
    } catch (fehler) {
      ergebnis.fehler += 1;
      deps.log.error({ tenantId, ...fehlerFelder(fehler) }, 'fibu-stammdaten: Lauf gescheitert');
    }
  }
  return ergebnis;
}
