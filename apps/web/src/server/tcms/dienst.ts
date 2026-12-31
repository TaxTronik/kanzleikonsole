// =============================================================================
// TCMS-Dienst in der Web-App (TCMS Stufe 2): Client einmal je Prozess und
// Aktivierungs-Gate (server/dienstanbindung/dienst.ts).
//
// Server-Aktionen, Seiten und Routen prüfen `tcmsAktivTx` bzw.
// `assertTcmsAktivTx` vor jedem TCMS-Aufruf; die Akteursbestätigung kommt aus
// ./akteur.ts. Die Web-App bestätigt nur Personen: Den Systemakteur bildet und
// signiert allein der Zustell-Worker (Guard tcms-systemakteur-guard.test.ts).
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { getTcmsConfig } from '@taxtronik/config/env-schema';
import { PERSONEN_AKTEURE, TcmsClient } from '@taxtronik/tcms-client';
import { webDienst } from '@/server/dienstanbindung/dienst';
import { readModulesTx } from '@/server/settings/modules';

const dienst = webDienst({
  lade() {
    const config = getTcmsConfig();
    return config && new TcmsClient({ config, akteurArten: PERSONEN_AKTEURE });
  },
  inaktiv: { name: 'TcmsInaktivError', text: 'Das Tax-CMS ist nicht aktiv.' },
});

export const TcmsInaktivError = dienst.InaktivError;

/** Nur für Tests: Konfiguration beim nächsten Zugriff neu lesen. */
export const tcmsDienstZuruecksetzen = dienst.zuruecksetzen;

/** Client des Prozesses oder `null` bei TCMS_DEPLOYMENT=disabled. */
export const tcmsClient = dienst.client;

/**
 * Dienst konfiguriert (TCMS_DEPLOYMENT managed/external), unabhängig vom
 * Modulschalter des Tenants. Speist die Sichtbarkeit der Navigation; Seiten und
 * Aktionen prüfen zusätzlich `tcmsAktivTx` (Schalter UND Konfiguration).
 */
export const tcmsKonfiguriert = dienst.konfiguriert;

/** Modul `tcms` an und Dienst konfiguriert – in einer laufenden Tenant-Transaktion. */
export const tcmsAktivTx = async (tx: TxClient, tenantId: string): Promise<boolean> =>
  dienst.aktiv((await readModulesTx(tx, tenantId)).tcms);

export const assertTcmsAktivTx = dienst.verlange(tcmsAktivTx);
