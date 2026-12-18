// =============================================================================
// Zeitstempel der Tagessiegel von fibu (E13, Entscheidung vom 18.12.2026;
// ADR 0016, Nachtrag; Fachkatalog: FIBU-DIENST-001, ungeprüfter Entwurf;
// Prüfung der Antwort wie AUDIT-RFC3161-ANCHOR-001).
//
// fibu versiegelt jeden abgeschlossenen Berliner Tag je Mandant mit HMAC und
// ruft selbst keine TSA. Die Konsole stempelt die Siegel mit der TSA aus ihren
// Einstellungen (tsa-port.ts: Tenant-Einstellung `evidence.tsa` → ENV
// TIMESTAMP_AUTHORITY_URL → GlobalSign-Default) und liefert die Antwort ab. Je
// Tenant mit aktivem Modul (`fibu` an UND FIBU_DEPLOYMENT != disabled) und
// unter dem Lease des Systemakteurs (derselbe wie Abholung und Stammdaten):
//
//   1. `GET /v1/system/pruefkette/siegel?limit=…`: Siegel ohne Zeitstempel,
//      älteste zuerst, mit dem Stempelwert
//      (`fibu:audit-seal-timestamp:v1:<Siegel-Hash>`). Keine → fertig, ohne
//      die TSA aufzulösen.
//   2. TSA des Tenants zum Stempeln auflösen. Nur ein externer RFC-3161-Port
//      liefert ab; der lokale Entwicklungsstempel (kein Token) zählt als
//      `ohneTsa` und lässt die Siegel offen. In Produktion wirft die Auflösung
//      ohne öffentliche TSA; das zählt als Fehler.
//   3. Je Siegel: die UTF-8-Bytes des Stempelwerts stempeln (`timestamp`, die
//      TSA bindet SHA-256 davon), die Antwort mit den Vertrauensankern der
//      Konsole prüfen (`verifyDetailed`, `trustAnchored`) und nur dann als
//      Base64 abliefern (`POST /v1/system/pruefkette/zeitstempel`) mit der
//      Adresse der TSA ohne Zugangsdaten, Query und Fragment.
//
// Fehler: TSA nicht erreichbar, Antwort ohne Token oder nicht verankert, fibu
// lehnt die Antwort ab (400 mit Prüfcode) oder ist gestört → zählen,
// protokollieren, Lauf des Tenants beenden (der nächste Lauf versucht es
// erneut; kein Hämmern auf die TSA). 409 VORGANG_ABGESCHLOSSEN (ein anderer
// Lauf hat das Siegel schon gestempelt) und 404 (Siegel unbekannt) betreffen
// nur dieses Siegel. Wiederholbar: Dieselbe Antwort ist in fibu idempotent.
//
// Nie im Log: Mandanten-IDs, Siegel-Hashes, Tokens, die Adresse der TSA (sie
// kann aus einer eigenen Einstellung stammen). Geloggt werden Tenant,
// Siegelnummer, Zähler, Herkunft der TSA und Fehlerklasse.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { FibuKonflikt, FibuNichtGefunden, FibuUngueltig } from '@taxtronik/fibu-client';
import type { FibuZeitstempeldienst, OffenesSiegel } from '../fibu/dienst';
import { beanspruche, type Abhollauf, type LeaseDb } from '../fibu/systemakteur';
import type { ResolvedTsa } from '../tsa-port';
import { fehlerFelder } from './fibu-abholung';

type Db = Prisma.TransactionClient;

/** Höchstens so viele Siegel je Tenant und Lauf (Vertrag: 1–100). */
export const FIBU_ZEITSTEMPEL_JE_LAUF = 50;

export interface FibuZeitstempelDeps {
  /** Owner-Client: Tenants und Lease des Systemakteurs. */
  db: LeaseDb & Pick<Db, 'tenant'>;
  /** Modul `fibu` an UND Dienst konfiguriert (isWorkerFibuActive). */
  istAktiv: (tenantId: string) => Promise<boolean>;
  /** Zeitstempeldienst über den Systemclient; `null` = fibu nicht konfiguriert. */
  zeitstempeldienst: () => FibuZeitstempeldienst | null;
  /** TSA des Tenants zum Stempeln (resolveTsa(tenantId, 'stamp')). */
  tsa: (tenantId: string) => Promise<ResolvedTsa>;
  /** Siegel je Tenant und Lauf; Vorgabe FIBU_ZEITSTEMPEL_JE_LAUF (Tests kleiner). */
  jeLauf?: number;
  log: {
    info(obj: Record<string, unknown>, msg: string): void;
    warn(obj: Record<string, unknown>, msg: string): void;
    error(obj: Record<string, unknown>, msg: string): void;
  };
}

export interface FibuZeitstempelErgebnis {
  tenants: number;
  /** Tenants, deren Lease ein anderer Lauf hielt. */
  gesperrt: number;
  /** Tenants mit offenen Siegeln, aber ohne externe TSA (nur lokaler Stempel). */
  ohneTsa: number;
  /** Gelesene Siegel ohne Zeitstempel. */
  offen: number;
  /** In fibu neu gespeichert. */
  gestempelt: number;
  /** Dieselbe Antwort lag in fibu schon vor (Wiederholung nach verlorener Antwort). */
  wiederholt: number;
  /** 409: Das Siegel hatte schon einen anderen Zeitstempel (anderer Lauf). */
  schonGestempelt: number;
  /** TSA, Prüfung oder fibu gescheitert; der nächste Lauf versucht erneut. */
  fehler: number;
}

function leeresErgebnis(): FibuZeitstempelErgebnis {
  return {
    tenants: 0,
    gesperrt: 0,
    ohneTsa: 0,
    offen: 0,
    gestempelt: 0,
    wiederholt: 0,
    schonGestempelt: 0,
    fehler: 0,
  };
}

/**
 * Rückstand eines Laufs: gelesene Siegel ohne Zeitstempel, die der Lauf weder
 * gestempelt noch als schon gestempelt erkannt hat (höchstens
 * FIBU_ZEITSTEMPEL_JE_LAUF je Tenant gelesen, also eine Untergrenze).
 */
export function rueckstandVon(e: FibuZeitstempelErgebnis): number {
  return Math.max(0, e.offen - e.gestempelt - e.wiederholt - e.schonGestempelt);
}

/**
 * Adresse der TSA, wie fibu sie speichert (Angabe, fibu ruft sie nie auf):
 * http(s) ohne Zugangsdaten, Query und Fragment, höchstens 500 Zeichen.
 * `null`, wenn die Adresse das nicht hergibt.
 */
export function anbieterVon(url: string | null): string | null {
  if (!url) return null;
  let adresse: URL;
  try {
    adresse = new URL(url);
  } catch {
    return null;
  }
  if (adresse.protocol !== 'https:' && adresse.protocol !== 'http:') return null;
  const anbieter = `${adresse.protocol}//${adresse.host}${adresse.pathname}`;
  return anbieter.length <= 500 ? anbieter : null;
}

/** Prüfcodes eines 400 von fibu für das Log (nur feste Codes, nie Inhalte). */
function pruefcodes(fehler: unknown): string | null {
  if (!(fehler instanceof FibuUngueltig)) return null;
  return Object.values(fehler.felder).flat().join(',') || null;
}

type SiegelErgebnis = 'weiter' | 'abbruch';

/** Stempelt ein Siegel und liefert ab; `abbruch` beendet den Lauf des Tenants. */
async function stempleSiegel(
  deps: FibuZeitstempelDeps,
  lauf: Abhollauf,
  dienst: FibuZeitstempeldienst,
  tsa: ResolvedTsa,
  anbieter: string,
  siegel: OffenesSiegel,
  ergebnis: FibuZeitstempelErgebnis,
): Promise<SiegelErgebnis> {
  const { tenantId } = lauf;
  const kontext = { tenantId, siegelNummer: siegel.siegelNummer, tsaQuelle: tsa.source };
  const daten = new TextEncoder().encode(siegel.stempelwert);
  let antwort: Uint8Array | null;
  try {
    antwort = (await tsa.port.timestamp(daten)).tsaResponseBlob;
  } catch (fehler) {
    ergebnis.fehler += 1;
    deps.log.warn(
      { ...kontext, fehler: fehler instanceof Error ? fehler.name : 'unbekannt' },
      'fibu-zeitstempel: TSA nicht erreichbar oder Antwort abgelehnt (nächster Lauf versucht erneut)',
    );
    return 'abbruch';
  }
  const pruefung =
    antwort && tsa.port.verifyDetailed
      ? await tsa.port.verifyDetailed(daten, antwort)
      : { ok: false, trustAnchored: false };
  if (!antwort || !pruefung.ok || !pruefung.trustAnchored) {
    ergebnis.fehler += 1;
    deps.log.error(
      kontext,
      'fibu-zeitstempel: Antwort der TSA nicht gegen die Vertrauensanker gültig; nicht abgeliefert',
    );
    return 'abbruch';
  }
  if (!(await lauf.bestaetigen())) return 'abbruch';
  try {
    const quittung = await dienst.abliefern(lauf.akteur, {
      mandantId: siegel.mandantId,
      siegelNummer: siegel.siegelNummer,
      anbieter,
      antwort: Buffer.from(antwort).toString('base64'),
    });
    if (quittung.neu) ergebnis.gestempelt += 1;
    else ergebnis.wiederholt += 1;
    return 'weiter';
  } catch (fehler) {
    if (fehler instanceof FibuKonflikt && fehler.konflikt === 'VORGANG_ABGESCHLOSSEN') {
      ergebnis.schonGestempelt += 1;
      return 'weiter';
    }
    ergebnis.fehler += 1;
    deps.log.warn(
      { ...kontext, ...fehlerFelder(fehler), pruefcodes: pruefcodes(fehler) },
      'fibu-zeitstempel: Ablieferung gescheitert (nächster Lauf versucht erneut)',
    );
    return fehler instanceof FibuNichtGefunden ? 'weiter' : 'abbruch';
  }
}

/** Ein Lauf für einen Tenant (Lease, offene Siegel, TSA, je Siegel stempeln und abliefern). */
export async function stempleTenant(
  deps: FibuZeitstempelDeps,
  tenantId: string,
  ergebnis: FibuZeitstempelErgebnis,
): Promise<void> {
  const dienst = deps.zeitstempeldienst();
  if (!dienst || !(await deps.istAktiv(tenantId))) return;
  ergebnis.tenants += 1;
  const lauf = await beanspruche(deps.db, tenantId);
  if (!lauf) {
    ergebnis.gesperrt += 1;
    return;
  }
  try {
    const offen = await dienst.offen(lauf.akteur, deps.jeLauf ?? FIBU_ZEITSTEMPEL_JE_LAUF);
    ergebnis.offen += offen.length;
    if (offen.length === 0) return;
    const tsa = await deps.tsa(tenantId);
    if (tsa.port.mode !== 'rfc3161') {
      ergebnis.ohneTsa += 1;
      deps.log.warn(
        { tenantId, offen: offen.length, tsaQuelle: tsa.source },
        'fibu-zeitstempel: keine externe TSA (nur lokaler Entwicklungsstempel); Siegel bleiben offen',
      );
      return;
    }
    const anbieter = anbieterVon(tsa.url);
    if (!anbieter) {
      ergebnis.fehler += 1;
      deps.log.error(
        { tenantId, tsaQuelle: tsa.source },
        'fibu-zeitstempel: Adresse der TSA ist keine http(s)-Adresse; nichts abgeliefert',
      );
      return;
    }
    for (const siegel of offen) {
      const weiter = await stempleSiegel(deps, lauf, dienst, tsa, anbieter, siegel, ergebnis);
      if (weiter === 'abbruch') return;
    }
  } finally {
    await lauf.freigeben().catch(() => undefined);
  }
}

/** Ein Lauf über alle Tenants (Regelbetrieb) oder genau einen. */
export async function stempleFibuSiegel(
  deps: FibuZeitstempelDeps,
  input: { tenantId?: string } = {},
): Promise<FibuZeitstempelErgebnis> {
  const ergebnis = leeresErgebnis();
  if (!deps.zeitstempeldienst()) return ergebnis;
  const tenantIds = input.tenantId
    ? [input.tenantId]
    : (await deps.db.tenant.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map(
        (t) => t.id,
      );
  for (const tenantId of tenantIds) {
    try {
      await stempleTenant(deps, tenantId, ergebnis);
    } catch (fehler) {
      ergebnis.fehler += 1;
      deps.log.error({ tenantId, ...fehlerFelder(fehler) }, 'fibu-zeitstempel: Lauf gescheitert');
    }
  }
  return ergebnis;
}
