// =============================================================================
// Selbstbeschreibende GoBD-Verfahrensdokumentation.
//
// Jede Kanzlei braucht eine Verfahrensdokumentation (GoBD Tz. 10.1) — und sie
// veraltet in dem Moment, in dem sie geschrieben wird. TaxTronik WEISS aber,
// was reingehört: aktive Module, Versionsstand, Backup-/Drill-Status,
// Audit-Chain-Zustand, TSA-Konfiguration, Rollen, Aufbewahrungslogik. Dieses
// Modul sammelt den IST-Zustand (collect…) und rendert daraus ein datiertes
// Markdown-Dokument (build…, pure Funktion → testbar). Die Erzeugung selbst
// wird in der Audit-Chain verankert (Route-Handler).
//
// Bewusst Markdown statt PDF: revisionssicher ablegen kann die Kanzlei das
// Dokument als Dokument-Upload (GoBD-Schutzstufe); fürs Layouten reicht jeder
// Markdown-Konverter. Statische Architektur-Aussagen hier müssen mit der
// Realität des Repos übereinstimmen — bei Architekturänderungen mitpflegen.
// =============================================================================

import type { BackupStatus } from '@prisma/client';
import { getFibuConfig, getTcmsConfig } from '@taxtronik/config/env-schema';
import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { BACKUP_MAX_AGE_MS, BACKUP_STALE_RUNNING_MS } from '@taxtronik/db/backup-limits';
import { BOOLEAN_MODULE_KEYS, type BooleanTenantModuleKey } from '@taxtronik/db/tenant-modules';
import { readTenantSettingValue } from '@taxtronik/db/tenant-settings';
import {
  AUDIT_VERIFY_RESULT_SETTING_KEY,
  BACKUP_DRILL_RESULT_SETTING_KEY,
  type PersistedDrillResult,
  type PersistedVerifyResult,
  type SelectedTsa,
} from '@taxtronik/evidence';
import {
  readModules,
  type InvoiceMode,
  type ModuleConfig,
  type PoaMode,
} from '@/server/settings/modules';
import { fmtBytes } from '@/lib/fmt';
import { readTsaSettings } from '@/server/settings/tsa';
import { log } from '@/server/logger';

/** Betriebsart eines angebundenen Dienstes (TCMS_DEPLOYMENT, FIBU_DEPLOYMENT). */
type Deployment = 'managed' | 'external' | 'disabled';

export interface VerfahrensdokuData {
  tenantName: string;
  generatedAt: string; // ISO
  generatedBy: string; // Name des Erzeugers
  appVersion: string;
  gitSha: string;
  deployChannel: 'release' | 'source' | 'nicht erfasst';
  modules: ModuleConfig;
  deployments: { tcms: Deployment; fibu: Deployment };
  /** Tatsächlich genutzte Zeitstempelstelle; `null`, wenn die Einstellung nicht lesbar war. */
  tsa: Pick<SelectedTsa, 'label' | 'source'> | null;
  /** Letzter Sicherungslauf unabhängig vom Ergebnis. */
  lastBackupRun: { at: string; status: BackupStatus } | null;
  lastSuccessfulBackup: { at: string; finishedAt: string; sizeBytes: number | null } | null;
  drill: PersistedDrillResult | null;
  auditVerify: PersistedVerifyResult | null;
  counts: {
    staffActive: number;
    clients: number;
    portalContactsActive: number;
    documents: number;
    auditEntries: number;
    archiveSegments: number;
  };
}

export async function collectVerfahrensdokuData(
  ctx: TenantContext,
  generatedBy: string,
): Promise<VerfahrensdokuData> {
  const [tenant, modules, tsa] = await Promise.all([
    withTenantContext(ctx, (tx) =>
      tx.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId }, select: { name: true } }),
    ),
    readModules(ctx),
    readTsaSettings(ctx, process.env['TIMESTAMP_AUTHORITY_URL']).catch((error: unknown) => {
      // F-05: Das Dokument nennt die Stelle dann als nicht ermittelbar; warum, steht im Log.
      log.warn(
        {
          component: 'verfahrensdoku',
          err: error instanceof Error ? error.message : String(error),
        },
        'verfahrensdoku: TSA-Konfiguration nicht lesbar',
      );
      return null;
    }),
  ]);

  const [lastRun, lastSuccess, drillSetting, verifySetting, ...counts] = await withTenantContext(
    ctx,
    (tx) =>
      Promise.all([
        tx.backupRecord.findFirst({ orderBy: { startedAt: 'desc' } }),
        tx.backupRecord.findFirst({
          where: { status: 'SUCCESS' },
          orderBy: { startedAt: 'desc' },
        }),
        readTenantSettingValue(tx, ctx.tenantId, BACKUP_DRILL_RESULT_SETTING_KEY),
        readTenantSettingValue(tx, ctx.tenantId, AUDIT_VERIFY_RESULT_SETTING_KEY),
        tx.staffUser.count({ where: { active: true } }),
        tx.client.count(),
        tx.clientContact.count({ where: { active: true } }),
        tx.document.count({ where: { deletedAt: null } }),
        tx.auditLog.count(),
        tx.auditArchive.count(),
      ]),
  );

  const configuredDeployChannel = process.env['TAXTRONIK_DEPLOY_CHANNEL'];
  const deployChannel: VerfahrensdokuData['deployChannel'] =
    configuredDeployChannel === 'release' || configuredDeployChannel === 'source'
      ? configuredDeployChannel
      : 'nicht erfasst';

  return {
    tenantName: tenant.name,
    generatedAt: new Date().toISOString(),
    generatedBy,
    appVersion: process.env['APP_VERSION'] ?? 'dev',
    gitSha: process.env['GIT_SHA'] ?? 'unknown',
    deployChannel,
    modules,
    deployments: {
      tcms: getTcmsConfig()?.deployment ?? 'disabled',
      fibu: getFibuConfig()?.deployment ?? 'disabled',
    },
    tsa: tsa?.active ?? null,
    lastBackupRun: lastRun ? { at: lastRun.startedAt.toISOString(), status: lastRun.status } : null,
    lastSuccessfulBackup: lastSuccess
      ? {
          at: lastSuccess.startedAt.toISOString(),
          finishedAt: (lastSuccess.finishedAt ?? lastSuccess.startedAt).toISOString(),
          sizeBytes: lastSuccess.sizeBytes === null ? null : Number(lastSuccess.sizeBytes),
        }
      : null,
    drill: (drillSetting ?? null) as PersistedDrillResult | null,
    auditVerify: (verifySetting ?? null) as PersistedVerifyResult | null,
    counts: {
      staffActive: counts[0],
      clients: counts[1],
      portalContactsActive: counts[2],
      documents: counts[3],
      auditEntries: counts[4],
      archiveSegments: counts[5],
    },
  };
}

// Vollständig über BooleanTenantModuleKey: Ein neues Modul ohne Bezeichnung
// kompiliert nicht und fehlt deshalb nie unbemerkt im Dokument.
const MODULE_LABEL: Record<BooleanTenantModuleKey, string> = {
  bwa: 'BWA-Auswertungen',
  knowledge: 'Wissensdatenbank',
  timeTracking: 'Zeiterfassung',
  phoneNotes: 'Telefonzettel',
  taxNotices: 'Bescheide & Steuertermine',
  workflows: 'Workflows',
  forms: 'Formular-Builder',
  reminders: 'Wiedervorlagen',
  binders: 'Pendelordner',
  handovers: 'Anlieferungen',
  appointments: 'Kanzleikalender',
  rssReader: 'RSS-Reader',
  inboundMail: 'E-Mail-Eingang (n8n)',
  risk: 'Subsumtion / TCMS',
  signalEngine: 'Signal-Engine',
  knowledgeContext: 'Wiki im Bearbeitungskontext',
  yearEndCampaigns: 'Jahreswechselkampagnen',
  noticeDecisions: 'Bescheidentscheidungen',
  smartMailbox: 'Smart-Mailbox',
  payrollIntake: 'Personalfragebogen',
  expenseAssistance: 'Bewirtung und Eigenbelege',
  clientProcedures: 'Mandanten-Verfahrensdokumentation',
  feedbackSurveys: 'Mandantenfeedback',
  mandateStructure: 'Beteiligungsstruktur',
  workflowDependencies: 'Workflow-Abhängigkeiten',
  mandateOffboarding: 'Mandats-Offboarding',
  vdbPreparation: 'VDB-Vorbereitung',
  sanctionsScreening: 'Sanktions- und PEP-Prüfung',
  feeCalculator: 'StBVV-Honorarvorschläge',
  tcms: 'Tax-CMS',
  fibu: 'Finanzbuchführung (fibu)',
};

const INVOICE_MODE_LABEL: Record<InvoiceMode, string> = {
  OFF: 'ausgeschaltet',
  IN_APP: 'In-App (Erstellung mit XRechnung/ZUGFeRD)',
  EXTERNAL: 'extern erstellt, Versand als PDF-Anhang',
};

const POA_MODE_LABEL: Record<PoaMode, string> = {
  OFF: 'ausgeschaltet',
  MARKDOWN_OTP: 'In-App (Signatur per E-Mail-Code)',
  PDF_TEMPLATE: 'externe PDF-Vorlage, Versand als PDF-Anhang',
};

const DEPLOYMENT_LABEL: Record<Deployment, string> = {
  managed: 'Dienst in der Installation mitbetrieben (managed)',
  external: 'Dienst außerhalb der Installation betrieben (external)',
  disabled: 'Dienst nicht eingerichtet (disabled)',
};

const TSA_SOURCE_LABEL: Record<SelectedTsa['source'], string> = {
  tenant: 'Einstellung der Kanzlei',
  env: 'Vorgabe der Betriebsumgebung',
  default: 'Standardvorgabe',
};

const SERVICE_MODULES = ['tcms', 'fibu'] as const;

/** Wirksam ist ein angebundener Dienst nur mit Modulschalter und Einrichtung. */
function isActive(data: VerfahrensdokuData, key: BooleanTenantModuleKey): boolean {
  if (data.modules[key] !== true) return false;
  return (key !== 'tcms' && key !== 'fibu') || data.deployments[key] !== 'disabled';
}

function serviceLine(data: VerfahrensdokuData, key: (typeof SERVICE_MODULES)[number]): string {
  const state = data.modules[key] === true ? 'eingeschaltet' : 'ausgeschaltet';
  return `- ${MODULE_LABEL[key]}: Modul ${state}, ${DEPLOYMENT_LABEL[data.deployments[key]]}`;
}

function backupLines(data: VerfahrensdokuData): string {
  const run = data.lastBackupRun;
  if (!run) return '- Letzte Sicherung: NOCH KEINE — Backup-Einrichtung prüfen!';
  const success = data.lastSuccessfulBackup;
  const size = success?.sizeBytes ? ` (${fmtBytes(success.sizeBytes)})` : '';
  const lines = [
    success
      ? `- Letzte erfolgreiche Sicherung: ${d(success.at)}${size}.`
      : '- Letzte erfolgreiche Sicherung: NOCH KEINE — Maßnahme erforderlich!',
  ];
  const now = Date.parse(data.generatedAt);
  if (success && now - Date.parse(success.finishedAt) > BACKUP_MAX_AGE_MS) {
    const hours = BACKUP_MAX_AGE_MS / 3_600_000;
    lines.push(
      `- Die letzte erfolgreiche Sicherung ist älter als ${hours} Stunden. Maßnahme erforderlich!`,
    );
  }
  if (run.status === 'FAILED') {
    lines.push(`- Letzter Sicherungslauf: ${d(run.at)} — FEHLGESCHLAGEN. Maßnahme erforderlich!`);
  } else if (run.status === 'RUNNING') {
    lines.push(
      now - Date.parse(run.at) < BACKUP_STALE_RUNNING_MS
        ? `- Letzter Sicherungslauf: ${d(run.at)} — läuft noch, Ergebnis offen.`
        : `- Letzter Sicherungslauf: ${d(run.at)} — OHNE ABSCHLUSS. Maßnahme erforderlich!`,
    );
  }
  return lines.join('\n');
}

function d(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
}

/** Reines Rendering — keine IO, vollständig testbar. */
export function buildVerfahrensdoku(data: VerfahrensdokuData): string {
  const activeModules = BOOLEAN_MODULE_KEYS.filter((key) => isActive(data, key))
    .map((key) => MODULE_LABEL[key])
    .join(', ');

  const tsaText = data.tsa
    ? `**${data.tsa.label}** (${TSA_SOURCE_LABEL[data.tsa.source]})`
    : 'eine beim Erzeugen NICHT ERMITTELBARE Zeitstempelstelle (Einstellung nicht lesbar)';

  const drillLine = data.drill
    ? data.drill.ok
      ? `Letzter Wiederherstellungstest (Restore-Drill): ${d(data.drill.checkedAt)} — ERFOLGREICH; ${data.drill.auditChecked} Audit-Einträge auf der wiederhergestellten Datenbank verifiziert (Backup: ${data.drill.backupKey ?? '—'}).`
      : `Letzter Wiederherstellungstest (Restore-Drill): ${d(data.drill.checkedAt)} — FEHLGESCHLAGEN (${data.drill.error ?? 'unbekannt'}). Maßnahme erforderlich!`
    : 'Wiederherstellungstest (Restore-Drill): noch kein Lauf — der Test läuft automatisch monatlich am 1.';

  const verifyLine = data.auditVerify
    ? data.auditVerify.ok
      ? `Letzte Integritätsprüfung: ${d(data.auditVerify.checkedAt)} — Ketten intakt (${data.auditVerify.checked} Einträge, ${data.auditVerify.anchorsChecked ?? 0} Rolling-Anker, ${data.auditVerify.sealsChecked} Tagesversiegelungen).`
      : `Letzte Integritätsprüfung: ${d(data.auditVerify.checkedAt)} — BRUCH FESTGESTELLT. Sofortige Prüfung erforderlich!`
    : 'Integritätsprüfung: noch kein persistiertes Ergebnis (täglicher Prüfjob, 02:45 UTC).';

  const deploymentLine =
    data.deployChannel === 'release'
      ? 'Release-Kanal: Der Betreiber bezieht laut erfasster Konfiguration signierte, digest-gepinnte Release-Artefakte. Manifest, Tag, Commit und laufende Image-Digests sind für den konkreten Stand zusätzlich gegenzuprüfen.'
      : data.deployChannel === 'source'
        ? 'Source-Kanal: Die Installation wird lokal aus einem Checkout gebaut. Sie ist damit nicht automatisch identisch mit einem in CI gebauten Release-Artefakt; Checkout, Buildumgebung, Digests und Tests müssen gesondert dokumentiert werden.'
        : 'Auslieferungskanal nicht erfasst: Ob dieser Stand aus signierten Release-Artefakten oder einem lokalen Source-Build stammt, muss der Betreiber ergänzen.';

  return `# Verfahrensdokumentation nach GoBD

**Kanzlei:** ${data.tenantName}
**Stand:** ${d(data.generatedAt)} (automatisch aus dem laufenden System erzeugt)
**Erstellt durch:** ${data.generatedBy}
**Systemversion:** TaxTronik ${data.appVersion} (Commit ${data.gitSha})
**Erfasster Auslieferungskanal:** ${data.deployChannel}

> Dieses Dokument wurde von TaxTronik aus den technisch erfassten Teilen der
> Systemkonfiguration und versionierten Herstellertexten generiert. Nicht jede
> betriebliche Einstellung oder organisatorische Durchführung wird automatisch
> erhoben. Die Erzeugung ist als Ereignis in der Audit-Hash-Chain
> protokolliert. Es ergänzt die organisatorische
> Verfahrensdokumentation der Kanzlei (Arbeitsanweisungen, Zuständigkeiten)
> um den technischen Teil — es ersetzt sie nicht.

## 1. Allgemeine Beschreibung des Verfahrens

TaxTronik verarbeitet Mandanten-Stammdaten, Dokumente/Belege, Kommunikation
über das Mandantenportal, Fristen sowie Compliance-Workflows (GwG, DSGVO,
Vollmachten/eIDAS). Datenbank und Dokumentenspeicher werden in der
konfigurierten Betriebsumgebung geführt. Daraus folgt **nicht**, dass jeder
Datenfluss rein On-Premise bleibt: Je nach Installation können insbesondere
SMTP, RFC-3161-TSA, n8n, Signal/Risk-Layer, Update-/Registry-Dienste oder ein
extern betriebener S3-Endpunkt Daten beziehungsweise Metadaten empfangen. Die
tatsächlich aktiven Ziele, übertragenen Kategorien und Verträge sind in der
kanzleieigenen Verfahrensdokumentation und im VVT installationsbezogen zu
ergänzen.

Aktive Module: ${activeModules || '—'}.

Betriebsmodi:

- Rechnungen: ${INVOICE_MODE_LABEL[data.modules.invoiceMode]}
- Vollmachten: ${POA_MODE_LABEL[data.modules.poaMode]}
${SERVICE_MODULES.map((key) => serviceLine(data, key)).join('\n')}

Mengengerüst (Stand ${d(data.generatedAt)}): ${data.counts.clients} Mandanten,
${data.counts.documents} Dokumente, ${data.counts.staffActive} aktive
Mitarbeiter-Konten, ${data.counts.portalContactsActive} aktive Portal-Zugänge.

## 2. Technische Systemdokumentation

### 2.1 Zugriffsschutz und Mandantentrennung

- Mitarbeiter-Anmeldung mit Passwort **und TOTP-Zweitfaktor** (verpflichtend);
  Mandanten-Zugang über zeitlich begrenzte Einmal-Anmeldelinks (Magic-Link).
- Mandantentrennung ist **doppelt** erzwungen: applikationsseitige
  Zugriffsprüfungen UND Postgres **Row-Level-Security** als Datenbank-Backstop.
- Rollenmodell (Admin/Partner/Mitarbeiter) mit Tätigkeitsbereichen; Mandanten-
  und Kanzlei-Oberfläche sind technisch getrennte Anmeldekontexte.

### 2.2 Unveränderbarkeit und Protokollierung (GoBD Tz. 8, 10.1)

- Jede compliance-relevante Aktion wird in einer **kryptografischen
  Audit-Hash-Chain** protokolliert (SHA-256-verkettete Einträge, nur anfügbar).
  Aktuell ${data.counts.auditEntries} Einträge, ${data.counts.archiveSegments} unveränderlich archivierte Segmente.
- Eine zweite, dünne und ebenfalls nur anfügbare Anchor-Kette verankert
  committete lokale Spitzenstände im Regelfall binnen Sekunden über
  ${tsaText}. Die Verankerung läuft asynchron und blockiert keine
  Fachänderung; ein externer Aufruf findet nur bei einer externen TSA statt.
  Eine vertrauenswürdige TSA-Zeit kann den spätesten Existenzzeitpunkt des
  verankerten Präfixes belegen, nicht die exakte lokale Ereigniszeit.
- Die tägliche Versiegelung bleibt als zusätzlicher Nachweis; ihre externe
  Beweiskraft hängt von der tatsächlich konfigurierten und verifizierten TSA
  samt Vertrauenskette ab.
- ${verifyLine}
- Steuerlich relevante Dokumente werden für **Object Lock im COMPLIANCE-Modus**
  mit dokumenttypabhängig 6/8/10 Jahren (Rechnungen 8 Jahre) geschrieben. Die
  tatsächliche Bucket-Konfiguration und bestätigte Retention jedes
  Prüfungsobjekts müssen betriebsseitig verifiziert werden; erst dann trägt der
  Speicher den zugesagten technischen Löschschutz. GwG-Unterlagen: grundsätzlich
  5 Jahre, mögliche längere gesetzliche Pflichten werden geprüft und spätestens
  nach 10 Jahren wird vernichtet (§ 8 Abs. 4 GwG). Jeder Upload durchläuft vor
  Annahme einen Virenscan (ClamAV); nicht bestandene Dateien werden nicht
  gespeichert.

### 2.3 Datensicherung und Wiederherstellbarkeit (GoBD Tz. 10.2)

- Der Worker plant eine tägliche Datenbanksicherung (pg_dump, komprimiert,
  SHA-256-geprüft) in den konfigurierten Backup-Bucket. Ob der Lauf tatsächlich
  ausgeführt wurde und wie lange er aufbewahrt wird, ergibt sich aus dem
  folgenden Ist-Status und dem Backup-Konzept der Kanzlei.
${backupLines(data)}
- ${drillLine}
- Wiederherstellungsverfahren ist dokumentiert (Disaster-Recovery-Runbook)
  und wird zusätzlich bei jeder Software-Änderung automatisiert im
  CI-Selbsttest (Backup→Restore-Roundtrip inkl. Chain-Verifikation) geprüft.

### 2.4 Datenschutz (DSGVO)

- Automatisierte Fristenlöschung läuft täglich (Benachrichtigungen,
  Telefonnotizen, Login-Metadaten) gemäß Löschkonzept.
- Lösch- und Auskunftsanfragen (Art. 15/17) werden im System geführt;
  GwG-Pflichtlöschung und Mandanten-Anonymisierung sind als geführte
  Admin-Prozesse umgesetzt.

## 3. Betriebsdokumentation / Internes Kontrollsystem

- **Updates:** ${deploymentLine} Das Einspielen erfolgt durch den Betreiber
  (kein Auto-Update). Vor jeder Migration wird automatisch gesichert; das
  Rollback-Verfahren ist dokumentiert.
- **Überwachung:** Tägliche automatische Integritätsprüfung beider Audit-Ketten;
  Betriebsalarm bei anhaltendem Rückstand der externen Verankerung;
  monatlicher automatischer Wiederherstellungstest; optionaler E-Mail-Alarm
  bei Ausfall von Datenbank, Queue, Dokumentenspeicher oder Virenscanner.
- **Fachliche Freigaben:** Regeln im Fachkatalog dürfen nur durch einen
  dokumentierten Berufsträger-Review freigegeben werden. Dieses Dokument
  erhebt nicht automatisch, ob alle betroffenen Regeln tatsächlich geprüft
  sind; technische Validatoren oder KI-Ausgaben gelten nicht als Fachfreigabe.

### 3.1 Mitgeltende Herstellerdokumentation

Die folgenden, mit der Software versionierten Dokumente ergänzen dieses
Dokument (Verzeichnis \`docs/\` der Installation, Stand = installierte
Version):

- Softwareentwicklungs-, Wartungs- und Freigabeverfahren
  (\`docs/development/entwicklungsverfahren.md\`)
- Test- und Abnahmekonzept inkl. Testnachweis-Kette
  (\`docs/development/testkonzept.md\`)
- Änderungsdokumentation / Vor-Release-Journal (\`CHANGELOG.md\`)
- Assurance-Modell, Threat Model und Known Limits (\`docs/assurance/\`)
- Release-/Update-Prozess und Rollback (\`docs/operations/release.md\`)
- Day-2 Operations und Secret-Rotation (\`docs/operations/day-2-operations.md\`,
  \`docs/operations/secret-rotation.md\`)
- Disaster-Recovery-Runbook (\`docs/operations/disaster-recovery.md\`)
- Anwenderdokumentation (\`docs/anwenderdoku/\`)
- Fachkatalog mit regelweisem Prüfstatus (\`docs/fachkatalog/\`)

---
*Generiert von TaxTronik ${data.appVersion}. Dieses Dokument bei wesentlichen
Konfigurationsänderungen neu erzeugen und revisionssicher ablegen.*
`;
}
