import {
  Database,
  FileSearch,
  HardDrive,
  Zap,
  Scale,
  ShieldCheck,
  Workflow,
  RadioTower,
  Clock,
  AlertCircle,
  CheckCircle2,
  Loader2,
  BookOpen,
} from 'lucide-react';
import Link from 'next/link';
import { requireStaffPage } from '@/server/auth/staff-page';
import { env, riskLayerConfig } from '@taxtronik/config';
import { tsaDisplayUrl } from '@taxtronik/evidence';
import { RiskLayerClient, type EmbeddingStatusResponse } from '@taxtronik/risk-layer';
import { getSmtpStatus } from '@/server/settings/smtp';
import {
  checkPostgres,
  checkRedis,
  checkObjectStore,
  checkClamAV,
  checkLesedienst,
  checkN8nForTenant,
  checkTsaForTenant,
  checkSignalEngine,
  checkTcms,
  fibuDienstStand,
  type FibuDienstStand,
  type ServiceStatus,
} from '@/server/health/checks';
import { readModules } from '@/server/settings/modules';
import { SectionCard } from '../section-card';
import {
  mitVertragshinweis,
  presentFibuHealth,
  presentN8nHealth,
  type AttentionStatus,
  type IntegrationRowStatus,
} from './presentation';
import { SignalEmbeddingCard } from './signal-embedding-card';
import { log } from '@/server/logger';

interface Row {
  icon: typeof Database;
  label: string;
  endpoint: string;
  status: IntegrationRowStatus;
  hint?: string;
  action?: { href: string; label: string };
}

/** Von Geheimnissen der Server-Umgebung wird nur angezeigt, ob sie gesetzt sind. */
function secretState(value: string | undefined): string {
  return value ? 'gesetzt' : '— nicht gesetzt —';
}

/** Tax-CMS: mit konfiguriertem Dienst immer; ohne Dienst nur bei aktivem Modul. */
function tcmsZeile(status: ServiceStatus | null, modulAktiv: boolean): Row[] {
  if (!status && !modulAktiv) return [];
  return [
    {
      icon: Scale,
      label: 'Tax-CMS',
      endpoint: status ? 'Dienst (über TCMS_URL)' : '— nicht konfiguriert —',
      status: status
        ? mitVertragshinweis(status)
        : {
            skipped: true,
            reason:
              'Modul aktiv, aber kein Dienst konfiguriert — TCMS_DEPLOYMENT in der Server-.env setzen.',
          },
      hint: 'Dienst für Risiken, Kontrollen und Nachweise des Steuer-Compliance-Managements. Geprüft werden Erreichbarkeit, Dienst-Token, Datenbank und Vertragsstand des Dienstes.',
    },
  ];
}

/** fibu wie Tax-CMS: mit konfiguriertem Dienst immer; ohne Dienst nur bei aktivem Modul. */
function fibuZeile(stand: FibuDienstStand | null, modulAktiv: boolean): Row[] {
  if (!stand && !modulAktiv) return [];
  return [{ icon: BookOpen, label: 'Finanzbuchführung (fibu)', ...presentFibuHealth(stand) }];
}

export default async function IntegrationsSettingsPage() {
  const session = await requireStaffPage({ admin: true });
  const { tenantId, staffId } = session.user;

  const [
    pg,
    redis,
    objectStore,
    clamav,
    lesedienst,
    n8n,
    tsa,
    smtp,
    modules,
    signalEngine,
    tcms,
    fibu,
  ] = await Promise.all([
    checkPostgres(),
    checkRedis(),
    checkObjectStore(),
    checkClamAV(),
    checkLesedienst(),
    checkN8nForTenant(tenantId),
    checkTsaForTenant(tenantId),
    getSmtpStatus({ tenantId, actorId: staffId, actorType: 'STAFF' }),
    readModules({ tenantId, actorId: staffId, actorType: 'STAFF' }),
    checkSignalEngine(),
    checkTcms(),
    fibuDienstStand(),
  ]);

  // S3-Endpoint hostname-only zur Anzeige
  const s3Host = (() => {
    try {
      return new URL(env.S3_ENDPOINT).host;
    } catch {
      return env.S3_ENDPOINT;
    }
  })();
  // Nur Host und Port: Die Adresse trägt in Produktion das Passwort des Webdienstes.
  const { hostname, port } = new URL(env.REDIS_URL);
  const redisHost = `${hostname}:${port || 6379}`;

  const n8nPresentation = presentN8nHealth(n8n);
  let embeddingStatus: EmbeddingStatusResponse | null = null;
  let embeddingStatusUnavailable = false;

  if (modules.signalEngine) {
    if (!riskLayerConfig || signalEngine?.ok !== true) {
      embeddingStatusUnavailable = true;
    } else {
      try {
        embeddingStatus = await new RiskLayerClient().embeddingStatus();
      } catch (error) {
        // Defensiv: Die Integrationsseite bleibt auch bei einer gestörten oder
        // älteren Signal-Engine erreichbar und gibt keine Transportdetails aus;
        // die stehen nur im Log (F-05).
        log.warn(
          {
            component: 'integrations-page',
            errName: error instanceof Error ? error.name : typeof error,
            err: error instanceof Error ? error.message : String(error),
          },
          'integrations: Embedding-Status der Signal-Engine nicht lesbar',
        );
        embeddingStatusUnavailable = true;
      }
    }
  }

  const rows: Row[] = [
    {
      icon: Database,
      label: 'PostgreSQL',
      endpoint: 'DB-Server (über DATABASE_URL)',
      status: pg,
      hint: 'Quelldatenbank, hash-versiegelter Audit-Log, RLS-Backstop.',
    },
    {
      icon: HardDrive,
      label: 'Object-Store (SeaweedFS)',
      endpoint: s3Host,
      status: objectStore,
      hint: 'S3-kompatibler Speicher mit Object-Lock COMPLIANCE und dokumenttypabhängiger Aufbewahrung (6, 8 oder 10 Jahre).',
    },
    {
      icon: Zap,
      label: 'Redis',
      endpoint: redisHost,
      status: redis,
      hint: 'BullMQ-Queue für Worker-Jobs (Scan, BWA, Versiegelung).',
    },
    {
      icon: ShieldCheck,
      label: 'ClamAV',
      endpoint: `${env.CLAMAV_HOST}:${env.CLAMAV_PORT}`,
      status: clamav,
      hint: 'Virenscan vor Object-Lock-Commit eines Uploads.',
    },
    {
      icon: FileSearch,
      label: 'Lesedienst',
      endpoint: 'Interner Dienst (LESEDIENST_URL)',
      status: lesedienst,
      hint: 'Liest Excel-, PDF-, Word- und Maildateien in einem eigenen Prozess. Fällt er aus, bleiben diese Dateien ungelesen.',
    },
    {
      icon: Workflow,
      label: 'n8n',
      ...n8nPresentation,
    },
    {
      icon: Clock,
      label: 'Zeitstempel-Behörde (TSA)',
      endpoint: tsa.url ? tsaDisplayUrl(tsa.url) : '— TSA nicht auflösbar —',
      status: tsa as ServiceStatus,
      hint:
        tsa.source === 'tenant'
          ? 'Konfiguriert in den Einstellungen → Zeitstempel (TSA). Versiegelt täglich den Tagesspitzen-Hash der Audit-Chain.'
          : tsa.source === 'env'
            ? 'Aus ENV-Vorgabe — kann in den Einstellungen → Zeitstempel überschrieben werden.'
            : 'Verifizierter GlobalSign-Standard. Eine kanzleispezifische TSA kann in den Einstellungen gewählt werden.',
    },
  ];

  // Signal-Engine nur zeigen, wenn das Modul für diese Kanzlei aktiv ist
  // (Merker 2026-06-07): Modul an + Engine konfiguriert → echter Bearer-Ping;
  // Modul an, aber nicht konfiguriert → „nicht konfiguriert"-Hinweis.
  if (modules.signalEngine) {
    rows.push({
      icon: RadioTower,
      label: 'Signal-Engine',
      endpoint: riskLayerConfig ? new URL(riskLayerConfig.url).host : '— nicht konfiguriert —',
      status: signalEngine ?? {
        skipped: true,
        reason:
          'Modul aktiv, aber keine Engine konfiguriert — RISK_LAYER_URL/-TOKEN in der Server-.env setzen.',
      },
      hint: 'API-Liveness der deterministischen Signal-Engine. Embedding- und LLM-Bereitschaft sind getrennte Fähigkeiten und werden in den jeweiligen Statusfeldern ausgewiesen.',
    });
  }

  rows.push(...tcmsZeile(tcms, modules.tcms));
  rows.push(...fibuZeile(fibu, modules.fibu));

  return (
    <div className="space-y-6">
      <SectionCard
        title="Integrationen"
        description="Status externer Dienste. Betreiberwerte kommen aus Docker/ENV; tenantfähige Integrationen wie n8n lassen sich in den jeweiligen Einstellungen verwalten."
      >
        <ul className="divide-y divide-border-subtle">
          {rows.map((r) => {
            const Icon = r.icon;
            const skipped = 'skipped' in r.status;
            const attention = 'attention' in r.status;
            const ok = !skipped && !attention && (r.status as ServiceStatus).ok;
            return (
              <li key={r.label} className="py-3 flex items-start gap-3">
                <Icon
                  className={
                    ok
                      ? 'h-5 w-5 mt-0.5 text-emerald-600'
                      : attention
                        ? 'h-5 w-5 mt-0.5 text-amber-600'
                        : skipped
                          ? 'h-5 w-5 mt-0.5 text-disabled'
                          : 'h-5 w-5 mt-0.5 text-red-600'
                  }
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-medium text-primary">{r.label}</p>
                    {ok ? (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Erreichbar
                        {(r.status as ServiceStatus).latencyMs != null && (
                          <span className="text-disabled ml-1">
                            ({(r.status as ServiceStatus).latencyMs} ms)
                          </span>
                        )}
                      </span>
                    ) : skipped ? (
                      <span className="inline-flex items-center gap-1 text-xs text-disabled">
                        <Loader2 className="h-3.5 w-3.5" />
                        Nicht konfiguriert
                      </span>
                    ) : attention ? (
                      <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                        <AlertCircle className="h-3.5 w-3.5" />
                        {(r.status as AttentionStatus).label}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-red-700 dark:text-red-400">
                        <AlertCircle className="h-3.5 w-3.5" />
                        Fehler
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted font-mono mt-0.5 truncate">{r.endpoint}</p>
                  {r.hint && <p className="text-xs text-muted mt-0.5">{r.hint}</p>}
                  {attention && (
                    <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
                      {(r.status as AttentionStatus).reason}
                    </p>
                  )}
                  {!ok && !skipped && !attention && (r.status as ServiceStatus).error && (
                    <p className="text-xs text-red-700 dark:text-red-400 mt-0.5">
                      {(r.status as ServiceStatus).error}
                    </p>
                  )}
                  {skipped && (
                    <p className="text-xs text-muted mt-0.5">
                      {(r.status as { skipped: true; reason: string }).reason}
                    </p>
                  )}
                  {r.action && (
                    <Link
                      href={r.action.href}
                      className="mt-1 inline-flex text-xs font-medium text-brand-700 hover:underline"
                    >
                      {r.action.label}
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </SectionCard>

      {modules.signalEngine && (
        <SignalEmbeddingCard
          status={embeddingStatus}
          statusUnavailable={embeddingStatusUnavailable}
          operatorConfigured={Boolean(riskLayerConfig?.operatorToken)}
        />
      )}

      <SectionCard
        title="Authentifizierung & Lizenz"
        description="Werte aus der Server-Umgebung, die das System beim Start liest."
      >
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
          <KvRow label="NEXTAUTH_URL" value={env.NEXTAUTH_URL} mono />
          <KvRow label="AUTH_SECRET" value={secretState(env.AUTH_SECRET)} />
          <KvRow label="LICENSE_KEY" value={secretState(env.LICENSE_KEY)} />
          <KvRow
            label="STAFF_COOKIE_DOMAIN"
            value={env.STAFF_COOKIE_DOMAIN ?? '— host-only —'}
            mono
          />
          <KvRow
            label="PORTAL_COOKIE_DOMAIN"
            value={env.PORTAL_COOKIE_DOMAIN ?? '— host-only —'}
            mono
          />
          <KvRow
            label="SMTP-Quelle"
            value={smtp.fromDb ? 'Kanzlei-Konfiguration (UI)' : 'ENV-Vorgabe'}
          />
        </dl>
      </SectionCard>
    </div>
  );
}

function KvRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <>
      <dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>
      <dd className={mono ? 'font-mono text-xs text-primary break-all' : 'text-primary'}>
        {value}
      </dd>
    </>
  );
}

// Erfordert ein Server-Side-Render bei jedem Request, damit die Statuswerte
// nicht zwischengespeichert werden.
