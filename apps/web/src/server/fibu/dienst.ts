// =============================================================================
// fibu in der Web-App (F5, ADR 0016): Client einmal je Prozess und
// Aktivierungs-Gate. Muster: server/tcms/dienst.ts.
//
// Aktiv ist fibu für einen Tenant nur mit Modulschalter `fibu` an UND
// FIBU_DEPLOYMENT != disabled (`istFibuAktiv`). Anders als beim Tax-CMS steht
// das Gate hier und nicht im Client-Paket: @taxtronik/fibu-client hängt
// bewusst nicht von @taxtronik/config ab (reiner Transport). Der Worker
// (Abholung, Belege) wendet dieselbe Regel mit eigenem Modul-Gate an.
// Server-Aktionen, Seiten und Routen prüfen `fibuAktivTx` bzw.
// `assertFibuAktivTx` vor jedem fibu-Aufruf; die Akteursbestätigung kommt aus
// ./akteur.ts.
//
// Konfiguration und Client entstehen beim ersten Zugriff einmal: Der private
// Schlüssel wird dabei genau einmal als KeyObject geladen (getFibuConfig) und
// bleibt im Client; das Boot-Gate hat dieselben Regeln schon beim Start
// geprüft. Die Web-App bestätigt nur Personen (`PERSONEN_AKTEURE`): Den
// Systemakteur bildet und signiert allein der Worker.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import type { TenantContext } from '@taxtronik/db/tenant-context';
import { getFibuConfig, type FibuConfig } from '@taxtronik/config/env-schema';
import { FibuClient, PERSONEN_AKTEURE, STANDARD_ZEITLIMIT_MS } from '@taxtronik/fibu-client';
import type { Endpunkt } from '@taxtronik/fibu-contract';
import { ActionError } from '@/server/actions/action-error';
import { readModules, readModulesTx } from '@/server/settings/modules';

/**
 * Aktivierung von fibu (F5): Modul `fibu` des Tenants an UND
 * FIBU_DEPLOYMENT != disabled (`config !== null`). Das Lesen des
 * Modulschalters bleibt beim Aufrufer.
 */
export function istFibuAktiv(modulAn: boolean, config: FibuConfig | null): boolean {
  return modulAn === true && config !== null;
}

interface Dienst {
  config: FibuConfig | null;
  client: FibuClient | null;
}

let dienst: Dienst | undefined;

function laden(): Dienst {
  if (!dienst) {
    const config = getFibuConfig();
    dienst = {
      config,
      client: config ? new FibuClient({ config, akteurArten: PERSONEN_AKTEURE }) : null,
    };
  }
  return dienst;
}

/** Nur für Tests: Konfiguration beim nächsten Zugriff neu lesen. */
export function fibuDienstZuruecksetzen(): void {
  dienst = undefined;
}

/** Client des Prozesses oder `null` bei FIBU_DEPLOYMENT=disabled. */
export function fibuClient(): FibuClient | null {
  return laden().client;
}

/**
 * Zeitlimit eines Aufrufs, der in `restMs` beantwortet sein muss (FP-A4-02). Wie lange ein
 * Aufruf dauern darf, sagt das Register des Vertrags (`zeitlimitMs`), sonst die Vorgabe des
 * Clients; leer, wenn das ohnehin früher endet. Eine Seite und eine Server-Action antworten
 * erst am Ende, und nginx beendet eine Anfrage außerhalb von /api/ nach 60 s ohne Antwort
 * (infra/nginx/taxtronik.conf.example). Routen unter /api/ brauchen keine Grenze.
 */
export function hoechstensMs(
  endpunkt: Pick<Endpunkt, 'zeitlimitMs'>,
  restMs: number,
): { zeitlimitMs?: number } {
  const soll = endpunkt.zeitlimitMs ?? STANDARD_ZEITLIMIT_MS;
  return soll > restMs ? { zeitlimitMs: restMs } : {};
}

/**
 * Dienst konfiguriert (FIBU_DEPLOYMENT managed/external), unabhängig vom
 * Modulschalter des Tenants. Für Sichtbarkeiten (Navigation, F6); Seiten und
 * Aktionen prüfen zusätzlich `fibuAktivTx` (Schalter UND Konfiguration).
 */
export function fibuKonfiguriert(): boolean {
  return laden().config !== null;
}

/** Fachfehler mit UI-tauglicher Meldung (toActionError reicht sie durch). */
export class FibuInaktivError extends ActionError {
  constructor() {
    super('Die Finanzbuchführung ist nicht aktiv.');
    this.name = 'FibuInaktivError';
  }
}

/** Modul `fibu` an und Dienst konfiguriert – in einer laufenden Tenant-Transaktion. */
export async function fibuAktivTx(tx: TxClient, tenantId: string): Promise<boolean> {
  return istFibuAktiv((await readModulesTx(tx, tenantId)).fibu, laden().config);
}

export async function assertFibuAktivTx(tx: TxClient, tenantId: string): Promise<void> {
  if (!(await fibuAktivTx(tx, tenantId))) throw new FibuInaktivError();
}

/** Wie `assertFibuAktivTx`, mit eigener (request-gecachter) Modul-Abfrage. */
export async function assertFibuAktiv(ctx: TenantContext): Promise<void> {
  if (!istFibuAktiv((await readModules(ctx)).fibu, laden().config)) throw new FibuInaktivError();
}
