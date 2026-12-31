import { fmtDateTimeShort } from '@/lib/fmt';
import type {
  FibuDienstStand,
  FibuWorkerStoerung,
  N8nTenantStatus,
  ServiceStatus,
} from '@/server/health/checks';

export interface AttentionStatus {
  attention: true;
  label: string;
  reason: string;
}

export type IntegrationRowStatus =
  ServiceStatus | { skipped: true; reason: string } | AttentionStatus;

export interface N8nHealthPresentation {
  endpoint: string;
  status: IntegrationRowStatus;
  hint: string;
  action: { href: string; label: string };
}

export function presentN8nHealth(n8n: N8nTenantStatus): N8nHealthPresentation {
  const isLegacy = n8n.source === 'env' || n8n.source === 'legacy-setting';
  const status: IntegrationRowStatus = n8n.legacyMigrationRequired
    ? {
        attention: true,
        label: 'Migration nötig',
        reason:
          'Alte Loopback-Vorgabe erkannt: localhost beziehungsweise ::1 bezeichnet im App-Container nicht die n8n-Instanz. Bitte über die geführte Einrichtung eine erreichbare Instanz und konkrete Workflow-URLs speichern.',
      }
    : n8n.source === 'none'
      ? { skipped: true, reason: 'Keine n8n-Verbindung — in den Einstellungen einrichten' }
      : n8n.error === 'n8n-Integration bewusst deaktiviert'
        ? { skipped: true, reason: n8n.error }
        : n8n;

  const hint =
    n8n.source === 'tenant'
      ? 'Konfiguriert unter Einstellungen → Automatisierungen mit n8n.'
      : n8n.source === 'legacy-setting'
        ? 'Alte Kanzlei-Konfiguration — bitte in die workflow-spezifische n8n-Einrichtung migrieren.'
        : n8n.source === 'env'
          ? 'Legacy-ENV-Vorgabe — wird nur noch als Fallback gelesen und sollte migriert werden.'
          : 'Workflow-Engine für Reminder-Mails, Eskalationen, externe Webhooks.';

  return {
    endpoint: isLegacy ? `Legacy-Vorgabe: ${n8n.url}` : (n8n.url ?? '— nicht gesetzt —'),
    status,
    hint,
    action: {
      href: '/staff/admin/settings/n8n',
      label: isLegacy
        ? 'Legacy-Konfiguration migrieren'
        : n8n.source === 'none'
          ? 'n8n einrichten'
          : 'n8n verwalten',
    },
  };
}

/** Erreichbar, aber Dienst und Konsole haben verschiedene Vertragsstände: Hinweis statt „Erreichbar“. */
export function mitVertragshinweis(status: ServiceStatus): ServiceStatus | AttentionStatus {
  return status.ok && status.hinweis !== undefined
    ? { attention: true, label: 'Vertragsstand abweichend', reason: status.hinweis }
    : status;
}

const FIBU_BEREICH: Record<FibuWorkerStoerung['bereich'], string> = {
  PLANER: 'Planung von Aufträgen',
  LAEUFER: 'Ausführung von Aufträgen',
};

/** Codes, bei denen der Betreiber sofort weiß, wo er suchen muss; sonst steht der Code allein. */
const FIBU_STOERUNG_TEXTE: Readonly<Record<string, string>> = {
  DATENBANK_GESTOERT: 'Datenbank nicht erreichbar oder ausgelastet',
  ZEITLIMIT: 'Zeitlimit überschritten',
};

function stoerungstext(s: FibuWorkerStoerung): string {
  const versuche = s.versuche === 1 ? '1 Fehlversuch' : `${s.versuche} Fehlversuche`;
  // 0 heißt im Vertrag: der ganze Bereich ist gestört, nicht nur einzelne Kanzleien.
  const kanzleien =
    s.kanzleien === 0
      ? 'alle Kanzleien'
      : s.kanzleien === 1
        ? '1 Kanzlei'
        : `${s.kanzleien} Kanzleien`;
  const ursache = Object.hasOwn(FIBU_STOERUNG_TEXTE, s.code)
    ? `${FIBU_STOERUNG_TEXTE[s.code]}, `
    : '';
  return (
    `${FIBU_BEREICH[s.bereich]} gestört seit ${fmtDateTimeShort(new Date(s.seit))} ` +
    `(${versuche} in Folge, ${kanzleien} betroffen, ${ursache}Code ${s.code}).`
  );
}

/** Schweigt der Worker, nennt der Dienst keine neuen Störungen mehr; `null`, solange er sich meldet. */
function stillstandstext(worker: FibuDienstStand['worker']): string | null {
  if (!worker || worker.status === 'AKTIV') return null;
  const seit = worker.zuletzt
    ? `Der Worker von fibu hat sich zuletzt am ${fmtDateTimeShort(new Date(worker.zuletzt))} gemeldet.`
    : 'Von fibu liegt kein Lebenszeichen seines Workers vor.';
  return `${seit} Bis er wieder läuft, bleiben seine Aufträge liegen, etwa Tagessiegel, Importe und Exporte.`;
}

export interface FibuHealthPresentation {
  endpoint: string;
  status: IntegrationRowStatus;
  hint: string;
  action?: { href: string; label: string };
}

/**
 * fibu: Ein erreichbarer Dienst, dessen Worker steht oder anhaltend gestört ist, ist nicht
 * „Erreichbar“, sondern ein Hinweis. `null` heißt: kein Dienst konfiguriert.
 *
 * Fachkatalog: FIBU-DIENST-001.
 */
export function presentFibuHealth(stand: FibuDienstStand | null): FibuHealthPresentation {
  const hint =
    'Dienst für Finanzbuchführung und Rechnungen (taxone). Geprüft werden Erreichbarkeit, Dienst-Token, Datenbank und Vertragsstand des Dienstes sowie Lebenszeichen und anhaltende Störungen seines Workers.';
  if (!stand) {
    return {
      endpoint: '— nicht konfiguriert —',
      status: {
        skipped: true,
        reason:
          'Modul aktiv, aber kein Dienst konfiguriert — FIBU_DEPLOYMENT in der Server-.env setzen.',
      },
      hint,
    };
  }
  const stillstand = stillstandstext(stand.worker);
  const gruende = [...(stillstand ? [stillstand] : []), ...stand.stoerungen.map(stoerungstext)];
  const { hinweis } = stand.status;
  return {
    endpoint: 'Dienst (über FIBU_URL)',
    status:
      stand.status.ok && gruende.length > 0
        ? {
            attention: true,
            label: stillstand ? 'Worker meldet sich nicht' : 'Worker gestört',
            reason: [...gruende, ...(hinweis === undefined ? [] : [hinweis])].join(' '),
          }
        : mitVertragshinweis(stand.status),
    hint,
    action: { href: '/staff/admin/jobs', label: 'Lebenszeichen der Worker' },
  };
}
