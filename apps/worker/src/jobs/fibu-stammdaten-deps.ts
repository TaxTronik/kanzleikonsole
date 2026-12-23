// =============================================================================
// Verdrahtung des Stammdatenabgleichs mit fibu (Kern in ./fibu-stammdaten.ts;
// Fachkatalog: FIBU-DIENST-001, ungeprüfter Entwurf), gemeinsam für den Job
// fibu-stammdaten und den Vorlauf der Abholung (FP-A5-02). Beide laufen im
// selben Prozess und teilen den Merker: Was der eine gemeldet hat, sendet der
// andere nicht erneut.
//
// Owner-Client für Tenantliste und Lease des Systemakteurs (die App-Rolle hat
// auf fibu_systemakteur bewusst keine Rechte); gelesen werden Mandanten,
// Steuerverbindungen und die Einstellung der GbR in einer Tenant-Transaktion
// (withWorkerTenantContext, SYSTEM).
// =============================================================================

import { log } from '../logger';
import { isWorkerFibuActive } from '../module-gate';
import { prismaOwner } from '../prisma-owner';
import { Gescheiterte } from '../fibu/ausfall';
import { fibuStammdatendienst } from '../fibu/dienst';
import { withWorkerTenantContext } from '../tenant-context';
import type { FibuStammdatenDeps, GesendeteStaende } from './fibu-stammdaten';

/** Zuletzt gemeldeter Stand je Mandant, für die Lebensdauer des Prozesses. */
const gesendet: GesendeteStaende = new Map();
/** Fortsetzung je Tenant über die Grenze je Lauf hinaus, für die Lebensdauer des Prozesses. */
const fortsetzung = new Map<string, string>();
/** Mandanten, an denen fibu zuletzt gescheitert ist, für die Lebensdauer des Prozesses. */
const gescheitert = new Gescheiterte();

export function fibuStammdatenDeps(): FibuStammdatenDeps {
  return {
    db: prismaOwner,
    runAtomic: (tenantId, fn) => withWorkerTenantContext(tenantId, fn),
    istAktiv: isWorkerFibuActive,
    stammdatendienst: fibuStammdatendienst,
    gesendet,
    fortsetzung,
    gescheitert,
    log,
  };
}
