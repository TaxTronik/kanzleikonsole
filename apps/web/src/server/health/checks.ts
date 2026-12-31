// =============================================================================
// Wiederverwendbare Health-Checks für externe Dienste
//
// Werden vom `/api/health`-Endpoint UND von der Admin-Integrationen-Seite
// benutzt. Tot­es bleibt nicht ablesbar getrennt — wenn neue Dienste dazu­
// kommen, an EINER Stelle ergänzen.
// =============================================================================

import { prisma, withTenantContext } from '@taxtronik/db';
import { readTenantSettingValue } from '@taxtronik/db/tenant-settings';
import { env, riskLayerConfig } from '@taxtronik/config';
import { ListBucketsCommand } from '@aws-sdk/client-s3';
import { getS3Client } from '@taxtronik/storage/client';
import { pingClamAv } from '@taxtronik/storage/clamav-ping';
import {
  TSA_SETTING_KEY,
  createRfc3161Adapter,
  selectTsa,
  type SelectedTsa,
  type TsaSource,
} from '@taxtronik/evidence';
import { RiskLayerClient } from '@taxtronik/risk-layer';
import { TCMS_FEHLER } from '@taxtronik/tcms-client';
import { FIBU_FEHLER } from '@taxtronik/fibu-client';
import type { Fehlerklassen, Vertragsabgleich } from '@taxtronik/http-utils/dienst-client';
import type { WorkerLebenszeichen } from '@taxtronik/fibu-contract';
import { pruefeLesedienst } from '@taxtronik/lesedienst';
import { randomBytes } from 'node:crypto';
import { safeFetchN8n } from '@/server/http/ssrf-guard';
import { networkFailure } from '@/server/http/network-error';
import { tcmsClient } from '@/server/tcms/dienst';
import { fibuClient } from '@/server/fibu/dienst';
import { getRedis } from '@/server/redis';

export interface ServiceStatus {
  ok: boolean;
  latencyMs?: number;
  error?: string;
  /** Erreichbar, aber der Betreiber sollte handeln (abweichender Vertragsstand). */
  hinweis?: string;
}

export interface N8nTenantStatus extends ServiceStatus {
  url: string | null;
  source: 'tenant' | 'legacy-setting' | 'env' | 'none';
  /** Eine alte Loopback-Vorgabe ist im App-Container kein erreichbares n8n-Ziel. */
  legacyMigrationRequired?: true;
}

export async function checkPostgres(): Promise<ServiceStatus> {
  const start = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function checkRedis(): Promise<ServiceStatus> {
  const start = Date.now();
  try {
    if ((await getRedis()?.ping()) !== 'PONG') return { ok: false, error: 'Kein Redis-PONG' };
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * S3-kompatibler Object-Store (SeaweedFS in unserem Setup, kann aber auch
 * AWS S3 sein) — ListBuckets als Liveness-Probe.
 */
export async function checkObjectStore(): Promise<ServiceStatus> {
  const start = Date.now();
  try {
    await getS3Client().send(new ListBucketsCommand({}), {
      abortSignal: AbortSignal.timeout(3_000),
    });
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function checkClamAV(): Promise<ServiceStatus> {
  const start = Date.now();
  try {
    await pingClamAv(env.CLAMAV_HOST, env.CLAMAV_PORT, 3_000);
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Eigener Prozess für fremde Dateien (docs/adr/0024). */
export async function checkLesedienst(): Promise<ServiceStatus> {
  const start = Date.now();
  try {
    await pruefeLesedienst(3_000);
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Tenant-spezifisch: bevorzugt die normalisierte n8n-Verbindung. */
export async function checkN8nForTenant(tenantId: string): Promise<N8nTenantStatus> {
  const stored = await withTenantContext(
    { tenantId, actorId: null, actorType: 'SYSTEM' },
    async (tx) => {
      const connection = await tx.n8nConnection.findUnique({
        where: { tenantId },
        select: {
          enabled: true,
          routingMode: true,
          uiBaseUrl: true,
          apiBaseUrl: true,
          webhookBaseUrl: true,
          endpoints: {
            where: { enabled: true },
            orderBy: { name: 'asc' },
            take: 1,
            select: { productionUrl: true },
          },
        },
      });
      if (connection) return { connection, legacyUrl: '' };
      const value = await readTenantSettingValue(tx, tenantId, 'integrations.n8n');
      return {
        connection: null,
        legacyUrl:
          value === undefined ? '' : ((value as { webhookBaseUrl?: string }).webhookBaseUrl ?? ''),
      };
    },
  );
  if (stored.connection) {
    // Die UI-Adresse ist ausschließlich ein Browser-Link. Für den
    // serverseitigen Healthcheck verwenden wir nur Ziele, die TaxTronik selbst
    // anspricht; dadurch wird eine reine UI-URL nie zum SSRF-/Health-Ziel.
    const connectionUrl =
      stored.connection.apiBaseUrl ??
      stored.connection.webhookBaseUrl ??
      stored.connection.endpoints[0]?.productionUrl ??
      '';
    if (!stored.connection.enabled || stored.connection.routingMode === 'DISABLED') {
      return {
        ok: false,
        url: connectionUrl || null,
        source: 'tenant',
        error: 'n8n-Integration bewusst deaktiviert',
      };
    }
    if (!connectionUrl) {
      return {
        ok: false,
        url: null,
        source: 'tenant',
        error: 'Keine n8n-Instanz-URL gespeichert',
      };
    }
    const result = await checkN8nUrl(connectionUrl);
    return { ...result, url: connectionUrl, source: 'tenant' };
  }

  const dbUrl = stored.legacyUrl;
  if (dbUrl) {
    return checkLegacyN8nUrl(dbUrl, 'legacy-setting');
  }
  if (env.N8N_WEBHOOK_BASE_URL) {
    return checkLegacyN8nUrl(env.N8N_WEBHOOK_BASE_URL, 'env');
  }
  return { ok: false, url: null, source: 'none', error: 'Keine n8n-Webhook-URL gesetzt' };
}

async function checkLegacyN8nUrl(
  rawUrl: string,
  source: 'legacy-setting' | 'env',
): Promise<N8nTenantStatus> {
  // Alte Installationen haben häufig `localhost` gespeichert. Aus dem
  // App-Container zeigt das auf den App-Container selbst, nicht auf n8n. Das
  // ist ein Konfigurations-/Migrationszustand und kein sinnvoller
  // Erreichbarkeitstest. Insbesondere wird der SSRF-Guard hier nicht umgangen:
  // Wir starten für diese URL gar keinen Request. Normalisierte Verbindungen
  // laufen weiterhin ausnahmslos durch safeFetch.
  if (isLoopbackUrl(rawUrl)) {
    return {
      ok: false,
      url: rawUrl,
      source,
      legacyMigrationRequired: true,
    };
  }

  const result = await checkN8nUrl(rawUrl);
  return { ...result, url: rawUrl, source };
}

async function checkN8nUrl(rawUrl: string | null): Promise<ServiceStatus> {
  if (!rawUrl) return { ok: false, error: 'n8n-URL nicht gesetzt' };
  const start = Date.now();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const url = new URL('/healthz', rawUrl);
    const ctrl = new AbortController();
    timeout = setTimeout(() => ctrl.abort(), 3000);
    // R1/H1: safeFetch macht assertPublicHost + DNS-Pinning in einem Schritt —
    // kein TOCTOU-Fenster zwischen Check und Verbindung.
    // M-6: redirect:'error' verhindert 302 zu internen Adressen.
    const res = await safeFetchN8n(url.toString(), 'health', {
      signal: ctrl.signal,
      redirect: 'error',
    });
    await res.text(); // Body konsumieren, damit safeFetch seinen gepinnten Agent schließt.
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

/**
 * Signal-Engine (optionales Modul): Bearer-authentifizierter Liveness-Ping auf
 * den internen Engine-Host (`GET /v1/health`, wie der Risk-Layer). Gibt `null`
 * zurück, wenn die Engine nicht konfiguriert ist (riskLayerConfig === null);
 * der Aufrufer entscheidet dann, ob die Zeile als „nicht konfiguriert" erscheint.
 */
export async function checkSignalEngine(): Promise<ServiceStatus | null> {
  if (!riskLayerConfig) return null;
  const start = Date.now();
  try {
    // RISK_LAYER_URL ist Operator-ENV und darf bewusst 127.0.0.1, Docker-DNS
    // oder private LAN-IPs nutzen. Deshalb derselbe trusted Transport wie beim
    // Subsumtions-/Risk-Layer statt des öffentlichen SSRF-Guards.
    const health = await new RiskLayerClient({ config: riskLayerConfig }).health();
    if ((health as { ok?: unknown }).ok === false) {
      return { ok: false, error: 'Engine meldet ok=false' };
    }
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: formatSignalEngineError(e) };
  }
}

function formatSignalEngineError(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  // F-03: über Fehlername bzw. Fehlercode eingeordnet, nicht über den Text.
  const network = networkFailure(e);

  if (network?.kind === 'timeout') {
    return 'Signal-Engine hat nicht rechtzeitig geantwortet. Bitte Engine-Status und Logs pruefen.';
  }

  if (network) {
    const codeSuffix = network.code ? ` (${network.code})` : '';
    if (riskLayerConfig && isLoopbackUrl(riskLayerConfig.url)) {
      const host = new URL(riskLayerConfig.url).host;
      return (
        `Signal-Engine nicht erreichbar${codeSuffix}. RISK_LAYER_URL zeigt auf ${host}; ` +
        'in einem Docker-Container meint 127.0.0.1/localhost den App-Container. ' +
        'Im Compose-Stack http://risk-layer:8000 oder eine vom App-Container erreichbare interne Adresse nutzen.'
      );
    }
    return (
      `Signal-Engine nicht erreichbar${codeSuffix}. ` +
      'Pruefe Container, RISK_LAYER_URL und Bearer-Token.'
    );
  }

  return e.message;
}

/** Welche Seite nachzuziehen ist, wenn Konsole und Dienst verschiedene Verträge haben. */
const VERTRAG_TEXTE: Record<Exclude<Vertragsabgleich, 'GLEICH'>, (dienst: string) => string> = {
  DIENST_AELTER: (dienst) =>
    `${dienst} hat einen älteren Vertragsstand als die Konsole. Bitte ${dienst} aktualisieren.`,
  KONSOLE_AELTER: (dienst) =>
    `Die Konsole hat einen älteren Vertragsstand als ${dienst}. Bitte die Konsole aktualisieren.`,
};

/** Gelesene Antwort: erreichbar, bei abweichendem Vertragsstand mit Hinweis. */
function erreichbar(dienst: string, start: number, vertrag: Vertragsabgleich): ServiceStatus {
  const hinweis = vertrag === 'GLEICH' ? {} : { hinweis: VERTRAG_TEXTE[vertrag](dienst) };
  return { ok: true, latencyMs: Date.now() - start, ...hinweis };
}

/** Feste Texte: weder URL, Version noch Antwortinhalte oder Ausnahmetexte. */
function dienstHealthFehler(dienst: string, klassen: Fehlerklassen, e: unknown): string {
  if (e instanceof klassen.NichtAuthentifiziert)
    return `${dienst} hat das Dienst-Token abgewiesen.`;
  if (e instanceof klassen.NichtVerfuegbar) {
    return e.grund === 'ZEITLIMIT'
      ? `${dienst} hat nicht rechtzeitig geantwortet.`
      : `${dienst} nicht erreichbar.`;
  }
  if (e instanceof klassen.ProtokollFehler) {
    // Unlesbar, weil die Verträge verschieden sind: Der Hinweis nennt die ältere Seite.
    if (e.grund === 'DIENST_AELTER' || e.grund === 'KONSOLE_AELTER') {
      return VERTRAG_TEXTE[e.grund](dienst);
    }
  }
  return `${dienst}-Healthcheck fehlgeschlagen.`;
}

/**
 * Tax-CMS (TCMS Stufe 2): `GET /v1/health` mit Dienst-Token, ohne Akteur, mit
 * kurzem Zeitlimit und ohne Wiederholung. `null` bei TCMS_DEPLOYMENT=disabled.
 * Ergebnis ohne Details nach außen: feste Texte, weder URL, Version noch
 * Antwortinhalte oder Ausnahmetexte (Anzeige in /api/health/detail und auf der
 * Integrationsseite).
 */
export async function checkTcms(): Promise<ServiceStatus | null> {
  const start = Date.now();
  try {
    const client = tcmsClient();
    if (!client) return null;
    const { daten, vertrag } = await client.health({ zeitlimitMs: 3000 });
    if (daten.datenbank !== 'ok') return { ok: false, error: 'TCMS meldet einen Datenbankfehler.' };
    return erreichbar('TCMS', start, vertrag);
  } catch (e) {
    return { ok: false, error: dienstHealthFehler('TCMS', TCMS_FEHLER, e) };
  }
}

/**
 * fibu (F5, ADR 0016): `GET /v1/health` mit Dienst-Token, ohne Akteur, mit
 * kurzem Zeitlimit und ohne Wiederholung. `null` bei FIBU_DEPLOYMENT=disabled.
 * Wie beim Tax-CMS nur feste Texte nach außen, weder URL, Version noch
 * Antwortinhalte oder Ausnahmetexte.
 */
export async function checkFibu(): Promise<ServiceStatus | null> {
  return (await fibuDienstStand())?.status ?? null;
}

export type FibuWorkerStoerung = NonNullable<WorkerLebenszeichen['stoerungen']>[number];

export interface FibuDienstStand {
  status: ServiceStatus;
  /** Lebenszeichen des Workers (Vertrag, D-64); `null`, wenn der Dienst nicht antwortet. */
  worker: Pick<WorkerLebenszeichen, 'status' | 'zuletzt'> | null;
  /** Anhaltend scheiternde Teile des Workers, höchstens eine je Bereich (Vertrag, FP-A6-03). */
  stoerungen: readonly FibuWorkerStoerung[];
}

/**
 * Wie `checkFibu`, dazu Lebenszeichen und Störungen des Workers für die Integrationsseite.
 * Sie ändern die Bereitschaft der API nicht (Vertrag, HealthAntwortSchema) und
 * erscheinen deshalb nicht in /api/health.
 */
export async function fibuDienstStand(): Promise<FibuDienstStand | null> {
  const start = Date.now();
  const fehler = (error: string): FibuDienstStand => ({
    status: { ok: false, error },
    worker: null,
    stoerungen: [],
  });
  try {
    const client = fibuClient();
    if (!client) return null;
    const { daten, vertrag } = await client.health({ zeitlimitMs: 3000 });
    if (daten.datenbank !== 'ok') return fehler('fibu meldet einen Datenbankfehler.');
    const { status, zuletzt, stoerungen = [] } = daten.worker;
    return {
      status: erreichbar('fibu', start, vertrag),
      worker: { status, zuletzt },
      stoerungen,
    };
  } catch (e) {
    return fehler(dienstHealthFehler('fibu', FIBU_FEHLER, e));
  }
}

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const hostname = new URL(rawUrl).hostname.toLowerCase();
    return (
      hostname === 'localhost' ||
      hostname === '::1' ||
      hostname === '[::1]' ||
      hostname.startsWith('127.')
    );
  } catch {
    return false;
  }
}

export interface TsaCheck extends ServiceStatus {
  url?: string | null;
  source?: TsaSource;
}

/**
 * Tenant-spezifischer TSA-Check: bevorzugt `tenant_setting.evidence.tsa`,
 * fällt sonst auf ENV und danach auf den verifizierten GlobalSign-Default
 * zurück. Macht einen echten
 * RFC-3161-Roundtrip — sieht also auch, wenn der Server zwar erreichbar ist,
 * aber keinen granted UND gegen Hash/Trust-Roots verifizierbaren Response liefert.
 */
export async function checkTsaForTenant(tenantId: string): Promise<TsaCheck> {
  // RLS-Backstop: tenant_setting ist mandantenscharf — Read über
  // withTenantContext, sonst gibt die App-Verbindung keine Zeilen aus.
  const value = await withTenantContext({ tenantId, actorId: null, actorType: 'SYSTEM' }, (tx) =>
    readTenantSettingValue(tx, tenantId, TSA_SETTING_KEY),
  );
  return roundtripTsa(selectTsa(value, env.TIMESTAMP_AUTHORITY_URL));
}

async function roundtripTsa({ url, source }: SelectedTsa): Promise<TsaCheck> {
  const start = Date.now();
  try {
    // SSRF: kein separater Pre-Check mehr nötig — der RFC-3161-Adapter geht über
    // safeFetch, das die (DB-konfigurierte) TSA-URL genau EINMAL auflöst, jede
    // IP gegen die Block-Listen prüft und die Connection auf die geprüfte
    // Adresse pinnt. Ein vorgelagertes assertPublicHost hätte nur einen zweiten,
    // unabhängigen DNS-Lookup erzeugt (TOCTOU-Fenster) ohne Schutzgewinn.
    // Die Factory bindet zusaetzlich die operatorseitig hinterlegten Roots ein;
    // der nackte Konstruktor wuerde nur dem eingebetteten GlobalSign-Root trauen.
    const adapter = createRfc3161Adapter(url, 5_000);
    const payload = randomBytes(32);
    const stamp = await adapter.timestamp(payload);
    const response = stamp.tsaResponseBlob ? Buffer.from(stamp.tsaResponseBlob) : null;
    if (!(await adapter.verify(payload, response))) {
      throw new Error(
        'TSA-Antwort ist nicht an den Test-Hash oder an einen konfigurierten Trust-Anchor gebunden.',
      );
    }
    return { ok: true, latencyMs: Date.now() - start, url, source };
  } catch (e) {
    return { ok: false, error: (e as Error).message, url, source };
  }
}
