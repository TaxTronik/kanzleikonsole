// =============================================================================
// Systemakteur der kanzleikonsole für fibu je Tenant und Lease des Abhollaufs
// (fibu-Anbindung F5, ADR 0016 Entscheidung 4; Fachkatalog: FIBU-NACHWEIS-001,
// ungeprüfter Entwurf). Muster: tcms/systemakteur.ts.
//
// Der Systemakteur ist keine Person, sondern der Worker der kanzleikonsole:
// `knd: 'SYSTEM'`, ohne `cli`, `rechte`, `ltg`, `stp` und `pfg` (der Vertrag
// weist sie für SYSTEM ab), `sub` = feste, zufällige UUID je Tenant
// (fibu_systemakteur.akteur_id, gen_random_uuid in der Datenbank; nicht aus der
// Tenant-ID ableitbar, einmal erzeugt, per Trigger unveränderlich), `nam` fest.
// fibu führt seine Prüfkette unter dieser ID. Nur dieses Modul bildet ihn
// (Guard __tests__/fibu-systemakteur-guard.test.ts); die Web-App kann es nicht
// (Client mit PERSONEN_AKTEURE, keine Rechte auf fibu_systemakteur).
//
// Dieselbe Zeile trägt den Lease des Abhollaufs (wie tcms_systemakteur): Ein
// Lauf je Tenant gleichzeitig; ein abgestürzter Halter blockiert höchstens bis
// `lauf_bis`. Alles über den Owner-Client (die App-Rolle hat keine Rechte).
//
// Drei Jobs teilen sich den Lease (Abholung, Stammdaten, Zeitstempel). Ihre
// Zeitpläne sind gegeneinander versetzt (packages/config, job-queues.ts);
// `unterLease` wartet zusätzlich auf einen belegten Lease und protokolliert
// einen übersprungenen Lauf und eine gescheiterte Freigabe (FP-G2-N01).
// =============================================================================

import { randomUUID } from 'node:crypto';
import { setTimeout as warte } from 'node:timers/promises';
import type { Prisma } from '@prisma/client';
import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';

/** Bezeichnung des Systemakteurs in der Prüfkette von fibu. */
export const FIBU_SYSTEMAKTEUR_NAME = 'Worker kanzleikonsole';
/** Lease-Dauer; vor jeder Abholung bestätigt und verlängert. */
export const FIBU_ABHOL_LEASE_MS = 2 * 60_000;
/**
 * So lange warten Stammdaten und Zeitstempel (Takt 15 Minuten) auf den Lease:
 * länger als ein Lauf der Abholung (FIBU_ABHOL_BUDGET_MS) und länger als der
 * Lease eines abgestürzten Halters.
 */
export const FIBU_LEASE_WARTEN_MS = 3 * 60_000;
/** Abstand zwischen zwei Versuchen, den Lease zu bekommen. */
const FIBU_LEASE_PAUSE_MS = 1_000;

export type LeaseDb = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;

/** Bestätigung des Systemakteurs eines Tenants (nur tnt, sub, knd, nam). */
export function systemAkteur(tenantId: string, akteurId: string): FibuAkteurAngaben {
  return { tnt: tenantId, sub: akteurId, knd: 'SYSTEM', nam: FIBU_SYSTEMAKTEUR_NAME };
}

export interface Abhollauf {
  readonly tenantId: string;
  /** Feste ID des Systemakteurs (created_by der Bindung, Akteur im Audit). */
  readonly akteurId: string;
  /** Bestätigung des Systemakteurs dieses Tenants. */
  readonly akteur: FibuAkteurAngaben;
  /** Prüft und verlängert den Lease; false = abgelaufen oder übernommen. */
  bestaetigen(): Promise<boolean>;
  /** Gibt den eigenen Lease frei (sonst läuft er ab). */
  freigeben(): Promise<void>;
}

/**
 * Systemakteur des Tenants ohne den Lease des Abhollaufs (Job fibu-belege, F6):
 * legt die Zeile an, falls es sie noch nicht gibt (dieselbe feste, zufällige
 * ID wie über `beanspruche`), und liest sie. Ein Beleg braucht keinen Lauf je
 * Tenant: Seine Übergabe ist je Version und Zweck idempotent (BullMQ-Job-ID,
 * Bindung, fibu), und ein Lease hielte sonst Abholung und Belege gegenseitig
 * auf.
 */
export async function systemakteurVon(
  db: LeaseDb,
  tenantId: string,
): Promise<{ akteurId: string; akteur: FibuAkteurAngaben }> {
  await db.$executeRaw`
    INSERT INTO fibu_systemakteur (tenant_id) VALUES (${tenantId}::uuid)
    ON CONFLICT (tenant_id) DO NOTHING`;
  const zeilen = await db.$queryRaw<Array<{ akteurId: string }>>`
    SELECT akteur_id::text AS "akteurId" FROM fibu_systemakteur WHERE tenant_id = ${tenantId}::uuid`;
  const akteurId = zeilen[0]?.akteurId;
  if (!akteurId) throw new Error('fibu: Systemakteur nicht lesbar');
  return { akteurId, akteur: systemAkteur(tenantId, akteurId) };
}

/**
 * Beansprucht den Abhollauf des Tenants in einer sofort committeten Anweisung
 * und legt dabei den Systemakteur an, falls es ihn noch nicht gibt. `null`:
 * Ein anderer Lauf hält einen gültigen Lease.
 */
export async function beanspruche(
  db: LeaseDb,
  tenantId: string,
  ttlMs: number = FIBU_ABHOL_LEASE_MS,
): Promise<Abhollauf | null> {
  const halter = randomUUID();
  const zeilen = await db.$queryRaw<Array<{ akteurId: string; halter: string }>>`
    INSERT INTO fibu_systemakteur (tenant_id, lauf_halter, lauf_bis)
    VALUES (
      ${tenantId}::uuid, ${halter}::uuid,
      clock_timestamp() + ${ttlMs}::int * interval '1 millisecond'
    )
    ON CONFLICT (tenant_id) DO UPDATE
      SET lauf_halter = EXCLUDED.lauf_halter,
          lauf_bis = EXCLUDED.lauf_bis
      WHERE fibu_systemakteur.lauf_bis IS NULL
         OR fibu_systemakteur.lauf_bis <= clock_timestamp()
    RETURNING akteur_id::text AS "akteurId", lauf_halter::text AS "halter"
  `;
  const zeile = zeilen[0];
  if (!zeile || zeile.halter !== halter) return null;
  return {
    tenantId,
    akteurId: zeile.akteurId,
    akteur: systemAkteur(tenantId, zeile.akteurId),
    bestaetigen: async () =>
      (await db.$executeRaw`
        UPDATE fibu_systemakteur
           SET lauf_bis = clock_timestamp() + ${ttlMs}::int * interval '1 millisecond'
         WHERE tenant_id = ${tenantId}::uuid
           AND lauf_halter = ${halter}::uuid
           AND lauf_bis > clock_timestamp()
      `) === 1,
    freigeben: async () => {
      await db.$executeRaw`
        UPDATE fibu_systemakteur
           SET lauf_halter = NULL, lauf_bis = NULL
         WHERE tenant_id = ${tenantId}::uuid AND lauf_halter = ${halter}::uuid
      `;
    },
  };
}

export interface LeaseDeps {
  db: LeaseDb;
  log: { warn(obj: Record<string, unknown>, msg: string): void };
}

export interface LeaseAuftrag {
  /** Name des Jobs für das Log. */
  job: string;
  /** So lange auf einen belegten Lease warten; 0 = der nächste Lauf kommt gleich. */
  wartenMs: number;
  /** Abstand der Versuche (Tests kürzer). */
  pauseMs?: number;
}

/**
 * Führt `arbeit` unter dem Lease des Tenants aus und gibt ihn danach frei.
 * `false`: Ein anderer Lauf hielt den Lease über die Wartezeit hinaus, die
 * Arbeit entfiel. Das und eine gescheiterte Freigabe (die übrigen Jobs warten
 * dann bis zum Ablauf) stehen im Log.
 */
export async function unterLease(
  deps: LeaseDeps,
  tenantId: string,
  { job, wartenMs, pauseMs = FIBU_LEASE_PAUSE_MS }: LeaseAuftrag,
  arbeit: (lauf: Abhollauf) => Promise<void>,
): Promise<boolean> {
  const ende = Date.now() + wartenMs;
  let lauf = await beanspruche(deps.db, tenantId);
  while (!lauf && Date.now() < ende) {
    await warte(pauseMs);
    lauf = await beanspruche(deps.db, tenantId);
  }
  if (!lauf) {
    deps.log.warn(
      { tenantId, wartenMs },
      `${job}: Lauf übersprungen, ein anderer fibu-Job arbeitet noch`,
    );
    return false;
  }
  try {
    await arbeit(lauf);
  } finally {
    try {
      await lauf.freigeben();
    } catch (fehler) {
      deps.log.warn(
        { tenantId, fehler: fehler instanceof Error ? fehler.name : 'unbekannt' },
        `${job}: Lease nicht freigegeben, er läuft in höchstens zwei Minuten ab`,
      );
    }
  }
  return true;
}
