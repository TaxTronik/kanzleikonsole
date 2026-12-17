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
//   - Mandanten: zugelassen (`allow_active`) und nicht anonymisiert, dazu jeder
//     anonymisierte Mandant (F6): Für ihn meldet der Job `anonymisiert: true`
//     mit dem Namen, den die Konsole nach dem Anonymisieren führt
//     („Anonymisiert“). fibu vermerkt das einmalig und unumkehrbar und lässt
//     danach weder Mandantin noch Prüfer zu; einen Mandanten, den fibu nie
//     kannte, legt es dafür nicht an (404, hier: erledigt).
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
// Prozess den SHA-256 des zuletzt angenommenen Stands je Mandant (nur im
// Speicher; nach einem Neustart sendet er einmal alles erneut). Eine
// Anonymisierungsmeldung, die fibu mit 404 beantwortet (Mandant dort nie
// angelegt), gilt ebenso als angenommen. Ein Fehler bei einem Mandanten hält
// die übrigen nicht auf; der nächste Lauf versucht ihn erneut (etwa 409
// STATUS_UNPASSEND, wenn fibu den Mandanten als anonymisiert kennt, die
// Konsole aber nicht: Wiederherstellung aus einer älteren Sicherung).
//
// Je Tenant und Lauf höchstens FIBU_STAMMDATEN_JE_LAUF Mandanten in der
// Reihenfolge der ID; der nächste Lauf setzt hinter dem letzten fort und
// beginnt nach dem letzten Mandanten wieder vorn (Fortsetzung je Tenant nur im
// Speicher, wie der gesendete Stand).
//
// Nie im Log: Namen, Mandanten-IDs. Geloggt werden Tenant, Zähler und
// Fehlerklasse.
// =============================================================================

import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { FibuNichtGefunden } from '@taxtronik/fibu-client';
import { MandantStammdatenBodySchema } from '@taxtronik/fibu-contract';
import { leseKanzleiRegion, steuerregionDesMandanten } from '@taxtronik/tax';
import type { FibuStammdaten, FibuStammdatendienst } from '../fibu/dienst';
import { beanspruche, type LeaseDb } from '../fibu/systemakteur';
import { fehlerFelder } from './fibu-abholung';

type Db = Prisma.TransactionClient;

/** Höchstens so viele Mandanten je Tenant und Lauf (der nächste Lauf setzt dahinter fort). */
export const FIBU_STAMMDATEN_JE_LAUF = 500;

export interface FibuStammdatenDeps {
  /** Owner-Client: Tenants und Lease des Systemakteurs. */
  db: LeaseDb & Pick<Db, 'tenant'>;
  /** Tenant-Transaktion (Tenant-Kontext SYSTEM) zum Lesen der Mandanten. */
  runAtomic: <T>(tenantId: string, fn: (tx: Db) => Promise<T>) => Promise<T>;
  /** Modul `fibu` an UND Dienst konfiguriert (isWorkerFibuActive). */
  istAktiv: (tenantId: string) => Promise<boolean>;
  /** Stammdatendienst über den Systemclient; `null` = fibu nicht konfiguriert. */
  stammdatendienst: () => FibuStammdatendienst | null;
  /** Zuletzt angenommener Stand je `${tenantId}:${mandantId}` (SHA-256 hex). */
  gesendet: Map<string, string>;
  /**
   * Letzter Mandant (ID) des vorigen Laufs je Tenant, wenn dieser die Grenze
   * je Lauf erreicht hat; fehlt der Eintrag, beginnt der Lauf vorn.
   */
  fortsetzung: Map<string, string>;
  /** Mandanten je Tenant und Lauf; Vorgabe FIBU_STAMMDATEN_JE_LAUF (Tests kleiner). */
  jeLauf?: number;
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
  /** Davon Anonymisierungsmeldungen (F6). */
  anonymisiert: number;
  /**
   * Anonymisierungsmeldungen für Mandanten, die fibu nie kannte (404); dort
   * nichts angelegt, hier als erledigt gemerkt.
   */
  unbekannt: number;
  /** Seit dem letzten angenommenen Stand unverändert (nicht gesendet). */
  unveraendert: number;
  /** Ohne Steuerregion gesendet (nur bundeseinheitliche Feiertage). */
  ohneRegion: number;
  /** Abgewiesen (Vertrag) oder gescheitert; der nächste Lauf versucht erneut. */
  fehler: number;
}

function leeresErgebnis(): FibuStammdatenErgebnis {
  return {
    tenants: 0,
    gesperrt: 0,
    mandanten: 0,
    gesendet: 0,
    neu: 0,
    anonymisiert: 0,
    unbekannt: 0,
    unveraendert: 0,
    ohneRegion: 0,
    fehler: 0,
  };
}

export interface MandantStand {
  mandantId: string;
  stammdaten: FibuStammdaten;
}

/**
 * Stammdaten der Mandanten eines Tenants nach der Regel oben (in der
 * Tenant-Transaktion), in der Reihenfolge der ID und, mit `nach`, erst hinter
 * diesem Mandanten. Ein Name, den der Vertrag nicht annimmt, ergibt
 * `stammdaten: null` (nicht senden, zählen).
 */
export async function leseMandantenStand(
  tx: Db,
  tenantId: string,
  limit: number = FIBU_STAMMDATEN_JE_LAUF,
  nach?: string,
): Promise<Array<{ mandantId: string; stammdaten: FibuStammdaten | null }>> {
  const mandanten = await tx.client.findMany({
    where: {
      tenantId,
      OR: [{ allowActive: true, anonymizedAt: null }, { anonymizedAt: { not: null } }],
      ...(nach === undefined ? {} : { id: { gt: nach } }),
    },
    select: { id: true, name: true, anonymizedAt: true },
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
    const geprueft = MandantStammdatenBodySchema.safeParse({
      name: m.name,
      steuerregion: region,
      // Nur bei anonymisierten Mandanten; sonst bleibt der Body wie vor F6.
      ...(m.anonymizedAt === null ? {} : { anonymisiert: true }),
    });
    return { mandantId: m.id, stammdaten: geprueft.success ? geprueft.data : null };
  });
}

const hashVon = (s: FibuStammdaten) => createHash('sha256').update(JSON.stringify(s)).digest('hex');

type Lauf = NonNullable<Awaited<ReturnType<typeof beanspruche>>>;

/**
 * Prüft und sendet einen Mandanten; `false`, wenn der Lease verloren ist
 * (Lauf beenden). Fehler zählt und protokolliert er ohne Namen und IDs.
 */
async function sendeMandant(
  deps: FibuStammdatenDeps,
  tenantId: string,
  dienst: FibuStammdatendienst,
  lauf: Lauf,
  eintrag: { mandantId: string; stammdaten: FibuStammdaten | null },
  ergebnis: FibuStammdatenErgebnis,
): Promise<boolean> {
  const { mandantId, stammdaten } = eintrag;
  ergebnis.mandanten += 1;
  if (!stammdaten) {
    ergebnis.fehler += 1;
    deps.log.warn(
      { tenantId, grund: 'STAMMDATEN_UNGUELTIG' },
      'fibu-stammdaten: Name passt nicht zum Vertrag; Mandant nicht übertragen',
    );
    return true;
  }
  const schluessel = `${tenantId}:${mandantId}`;
  const hash = hashVon(stammdaten);
  if (deps.gesendet.get(schluessel) === hash) {
    ergebnis.unveraendert += 1;
    return true;
  }
  if (!(await lauf.bestaetigen())) return false;
  const anonymisiert = stammdaten.anonymisiert === true;
  try {
    const neu = await dienst.setzen(lauf.akteur, mandantId, stammdaten);
    deps.gesendet.set(schluessel, hash);
    ergebnis.gesendet += 1;
    if (neu) ergebnis.neu += 1;
    if (anonymisiert) ergebnis.anonymisiert += 1;
    if (stammdaten.steuerregion === null) ergebnis.ohneRegion += 1;
  } catch (fehler) {
    if (anonymisiert && fehler instanceof FibuNichtGefunden) {
      // fibu kannte den Mandanten nie und legt ihn dafür nicht an (Vertrag F6): erledigt.
      deps.gesendet.set(schluessel, hash);
      ergebnis.unbekannt += 1;
      return true;
    }
    ergebnis.fehler += 1;
    deps.log.warn(
      { tenantId, ...fehlerFelder(fehler) },
      'fibu-stammdaten: Abgleich gescheitert (nächster Lauf versucht erneut)',
    );
  }
  return true;
}

/** Ein Lauf für einen Tenant (Lease, Lesen, je geänderter Mandant ein PUT). */
export async function gleicheTenantAb(
  deps: FibuStammdatenDeps,
  tenantId: string,
  ergebnis: FibuStammdatenErgebnis,
): Promise<void> {
  const dienst = deps.stammdatendienst();
  if (!dienst || !(await deps.istAktiv(tenantId))) return;
  ergebnis.tenants += 1;
  const lauf = await beanspruche(deps.db, tenantId);
  if (!lauf) {
    ergebnis.gesperrt += 1;
    return;
  }
  try {
    const jeLauf = deps.jeLauf ?? FIBU_STAMMDATEN_JE_LAUF;
    const nach = deps.fortsetzung.get(tenantId);
    const stand = await deps.runAtomic(tenantId, (tx) =>
      leseMandantenStand(tx, tenantId, jeLauf, nach),
    );
    for (const eintrag of stand) {
      if (!(await sendeMandant(deps, tenantId, dienst, lauf, eintrag, ergebnis))) {
        // Fortsetzung bleibt: Der nächste Lauf liest denselben Abschnitt erneut.
        deps.log.warn({ tenantId }, 'fibu-stammdaten: Lease verloren, Lauf beendet');
        return;
      }
    }
    // Grenze erreicht: Der nächste Lauf setzt dahinter fort, sonst beginnt er vorn.
    const letzter = stand.at(-1);
    if (letzter && stand.length >= jeLauf) deps.fortsetzung.set(tenantId, letzter.mandantId);
    else deps.fortsetzung.delete(tenantId);
  } finally {
    await lauf.freigeben().catch(() => undefined);
  }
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
