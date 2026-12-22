// =============================================================================
// Eine TSA-Auswahl für alle Worker-Pfade (Tagessiegel, Rolling Anchors,
// Archivsegmente, Kettenprüfung, Restore-Drill).
//
// F-12: audit-rotate wählte die Zeitstempelstelle vorher auf eigenem Weg und
// mit anderer Priorität, und die reine Prüfung lief über denselben
// SSRF-/DNS-Check wie das Stempeln — ein DNS-Ausfall ließ in Produktion die
// Kettenprüfung scheitern, obwohl sie keinen Netzaufruf braucht.
//
// Auflösung (`selectTsa` aus @taxtronik/evidence, dieselbe für Statusprüfung,
// Admin-UI, Verfahrensdokumentation und verify:chain): Tenant-Einstellung
// `evidence.tsa` → ENV TIMESTAMP_AUTHORITY_URL → verifizierter GlobalSign-Default.
//   - 'stamp': die URL muss öffentlich auflösbar sein (SSRF-Schutz vor dem
//     Abruf). Produktion wirft sonst, Entwicklung fällt transparent auf den
//     lokalen Self-Timestamp zurück.
//   - 'verify': in Produktion ohne jeden Netz- oder DNS-Zugriff — geprüft wird
//     ausschließlich kryptografisch gegen die konfigurierten Trust-Roots; der
//     Adapter fragt die URL beim Prüfen nie an. Außerhalb der Produktion bleibt
//     die Prüfung an die Stempel-Entscheidung gekoppelt, damit lokal
//     gestempelte Entwicklungsketten weiter als lokale Evidenz prüfbar sind;
//     vorhandene Token prüft auch dann der RFC-3161-Prüfer.
//
// S-01: Die Tenant-Einstellung liest die App-Rolle im SYSTEM-Kontext des
// Tenants (withSystemContext, RLS), auch für die Owner-Wartungsjobs.
// =============================================================================

import { withSystemContext } from '@taxtronik/db';
import { env } from './env';
import { readTenantSettingValue } from '@taxtronik/db/tenant-settings';
import {
  LocalTimestampAdapter,
  LocalVerificationAdapter,
  TSA_SETTING_KEY,
  createRfc3161Adapter,
  selectTsa,
  type TimestampPort,
  type TsaSource,
} from '@taxtronik/evidence';
import { assertPublicHost } from './http/ssrf-guard';
import { log } from './logger';

export type TsaPurpose = 'stamp' | 'verify';

export interface ResolvedTsa {
  port: TimestampPort;
  /** Ausgewählte TSA; der Port kann trotzdem lokal sein (Entwicklung, nicht auflösbar). */
  url: string | null;
  source: TsaSource | null;
}

/**
 * Produktion: Der TSA-Host ist nicht öffentlich auflösbar, eine Anfrage gab es
 * deshalb nicht. Zählt wie ein Fehler der Anfrage (Backoff in audit-anchor),
 * anders als ein Datenbankfehler beim Lesen der Einstellung.
 */
export class TsaHostError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'TsaHostError';
  }
}

/** Tenant-Einstellung → ENV → GlobalSign-Default; ohne Netzzugriff. */
export async function selectTsaUrl(tenantId: string): Promise<{ url: string; source: TsaSource }> {
  const stored = await withSystemContext(tenantId, (tx) =>
    readTenantSettingValue(tx, tenantId, TSA_SETTING_KEY),
  );
  const { url, source } = selectTsa(stored, env.TIMESTAMP_AUTHORITY_URL);
  return { url, source };
}

/**
 * Production never falls back to self-time; development may use
 * LocalTimestamp for seals and archives. Rolling anchors refuse local ports
 * themselves.
 */
export async function resolveTsa(tenantId: string, purpose: TsaPurpose): Promise<ResolvedTsa> {
  const selected = await selectTsaUrl(tenantId);
  const production = env.NODE_ENV === 'production';
  if (purpose === 'verify' && production) {
    return { port: createRfc3161Adapter(selected.url), ...selected };
  }
  try {
    await assertPublicHost(selected.url, { mode: 'public' });
  } catch (err) {
    if (production) throw new TsaHostError(err);
    log.warn(
      { tenantId, url: selected.url, purpose, err: (err as Error).message },
      'TSA-URL nicht öffentlich auflösbar — nur Dev-Self-Timestamp verfügbar',
    );
    const port =
      purpose === 'verify'
        ? new LocalVerificationAdapter(createRfc3161Adapter(selected.url))
        : new LocalTimestampAdapter();
    return { port, ...selected };
  }
  return { port: createRfc3161Adapter(selected.url), ...selected };
}

/** Kurzform für Aufrufer, die nur den Port brauchen. */
export async function timestampPortFor(
  tenantId: string,
  purpose: TsaPurpose = 'stamp',
): Promise<TimestampPort> {
  return (await resolveTsa(tenantId, purpose)).port;
}
