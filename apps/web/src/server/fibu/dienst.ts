// =============================================================================
// fibu in der Web-App (F5, ADR 0016): Client einmal je Prozess und
// Aktivierungs-Gate (server/dienstanbindung/dienst.ts).
//
// Server-Aktionen, Seiten und Routen prüfen `fibuAktivTx` bzw.
// `assertFibuAktivTx` vor jedem fibu-Aufruf; die Akteursbestätigung kommt aus
// ./akteur.ts. Die Web-App bestätigt nur Personen: Den Systemakteur bildet und
// signiert allein der Worker (Guard tcms-systemakteur-guard.test.ts).
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { getFibuConfig } from '@taxtronik/config/env-schema';
import { FibuClient, PERSONEN_AKTEURE } from '@taxtronik/fibu-client';
import { webDienst } from '@/server/dienstanbindung/dienst';
import { readModulesTx } from '@/server/settings/modules';

const dienst = webDienst({
  lade() {
    const config = getFibuConfig();
    return config && new FibuClient({ config, akteurArten: PERSONEN_AKTEURE });
  },
  inaktiv: { name: 'FibuInaktivError', text: 'Die Finanzbuchführung ist nicht aktiv.' },
});

export const FibuInaktivError = dienst.InaktivError;

/** Nur für Tests: Konfiguration beim nächsten Zugriff neu lesen. */
export const fibuDienstZuruecksetzen = dienst.zuruecksetzen;

/** Client des Prozesses oder `null` bei FIBU_DEPLOYMENT=disabled. */
export const fibuClient = dienst.client;

/**
 * Dienst konfiguriert (FIBU_DEPLOYMENT managed/external), unabhängig vom
 * Modulschalter des Tenants. Speist die Sichtbarkeit der Navigation; Seiten und
 * Aktionen prüfen zusätzlich `fibuAktivTx` (Schalter UND Konfiguration).
 */
export const fibuKonfiguriert = dienst.konfiguriert;

/** Modul `fibu` an und Dienst konfiguriert – in einer laufenden Tenant-Transaktion. */
export const fibuAktivTx = async (tx: TxClient, tenantId: string): Promise<boolean> =>
  dienst.aktiv((await readModulesTx(tx, tenantId)).fibu);

export const assertFibuAktivTx = dienst.verlange(fibuAktivTx);
