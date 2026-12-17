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
//   - Mandanten: zugelassen (`allow_active`) und nicht anonymisiert.
//   - Name: der Name des Mandanten in der Konsole.
//   - Steuerregion: Regel aus @taxtronik/tax (steuerregion.ts): Bundesland der
//     ersten aktiven Steuerverbindung mit gültigem Land (primäre zuerst, dann
//     die älteste), sonst die Einstellung `tax_region` der GbR, sonst `null`
//     (nur bundeseinheitliche Feiertage). Nie aus der Steuernummer geraten.
//   - Einen USt-Status überträgt die Konsole nicht (Entscheidung F3b-Nachzug:
//     der umsatzsteuerliche Status gehört zur Einrichtung der Buchhaltung in
//     fibu).
//
// Wiederholbar und idempotent: fibu schreibt bei unverändertem Stand nichts.
// Damit der Job nicht bei jedem Lauf alle Mandanten sendet, merkt sich der
// Prozess den SHA-256 des zuletzt angenommenen Stands je Mandant (nur im
// Speicher; nach einem Neustart sendet er einmal alles erneut). Ein Fehler bei
// einem Mandanten hält die übrigen nicht auf; der nächste Lauf versucht ihn
// erneut.
//
// Nie im Log: Namen, Mandanten-IDs. Geloggt werden Tenant, Zähler und
// Fehlerklasse.
// =============================================================================

import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { MandantStammdatenBodySchema } from '@taxtronik/fibu-contract';
import { leseKanzleiRegion, steuerregionDesMandanten } from '@taxtronik/tax';
import type { FibuStammdaten, FibuStammdatendienst } from '../fibu/dienst';
import { beanspruche, type LeaseDb } from '../fibu/systemakteur';
import { fehlerFelder } from './fibu-abholung';

type Db = Prisma.TransactionClient;

/** Höchstens so viele Mandanten je Tenant und Lauf (der nächste Lauf setzt fort). */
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
 * Tenant-Transaktion). Ein Name, den der Vertrag nicht annimmt, ergibt
 * `stammdaten: null` (nicht senden, zählen).
 */
export async function leseMandantenStand(
  tx: Db,
  tenantId: string,
  limit: number = FIBU_STAMMDATEN_JE_LAUF,
): Promise<Array<{ mandantId: string; stammdaten: FibuStammdaten | null }>> {
  const mandanten = await tx.client.findMany({
    where: { tenantId, allowActive: true, anonymizedAt: null },
    select: { id: true, name: true },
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
    const geprueft = MandantStammdatenBodySchema.safeParse({ name: m.name, steuerregion: region });
    return { mandantId: m.id, stammdaten: geprueft.success ? geprueft.data : null };
  });
}

const hashVon = (s: FibuStammdaten) => createHash('sha256').update(JSON.stringify(s)).digest('hex');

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
    const stand = await deps.runAtomic(tenantId, (tx) => leseMandantenStand(tx, tenantId));
    for (const { mandantId, stammdaten } of stand) {
      ergebnis.mandanten += 1;
      if (!stammdaten) {
        ergebnis.fehler += 1;
        deps.log.warn(
          { tenantId, grund: 'STAMMDATEN_UNGUELTIG' },
          'fibu-stammdaten: Name passt nicht zum Vertrag; Mandant nicht übertragen',
        );
        continue;
      }
      const schluessel = `${tenantId}:${mandantId}`;
      const hash = hashVon(stammdaten);
      if (deps.gesendet.get(schluessel) === hash) {
        ergebnis.unveraendert += 1;
        continue;
      }
      if (!(await lauf.bestaetigen())) {
        deps.log.warn({ tenantId }, 'fibu-stammdaten: Lease verloren, Lauf beendet');
        return;
      }
      try {
        const neu = await dienst.setzen(lauf.akteur, mandantId, stammdaten);
        deps.gesendet.set(schluessel, hash);
        ergebnis.gesendet += 1;
        if (neu) ergebnis.neu += 1;
        if (stammdaten.steuerregion === null) ergebnis.ohneRegion += 1;
      } catch (fehler) {
        ergebnis.fehler += 1;
        deps.log.warn(
          { tenantId, ...fehlerFelder(fehler) },
          'fibu-stammdaten: Abgleich gescheitert (nächster Lauf versucht erneut)',
        );
      }
    }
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
