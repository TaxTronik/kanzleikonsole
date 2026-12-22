// =============================================================================
// workflow-auto-resume — zeitgesteuertes Fortsetzen pausierter Workflows.
//
// F-13: Vorher setzte erst das Rendern der Workflow-Seite eines Mandanten
// (autoResumePausedWorkflows) fällige Instanzen des ganzen Tenants auf ACTIVE —
// bis dahin blieben sie in Übersicht, Dashboard und Arbeitskorb pausiert, und
// ein Seitenaufruf schrieb unter dem Audit-Lock. Jetzt läuft das alle 5 Minuten
// hier: je Instanz eine kurze Transaktion im Tenant-Kontext (CAS + Evidence),
// damit der Audit-Lock nie über mehrere Instanzen gehalten wird.
// =============================================================================

// Fachkatalog: WORKFLOW-LIFECYCLE-001.
import { randomUUID } from 'node:crypto';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { withSystemContext } from '@taxtronik/db';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { resumeElapsedPausedWorkflowTx } from '@taxtronik/db/workflow-lifecycle';
import { createWorker } from '../worker-factory';
import { connection } from '../queues';
import { prismaOwner } from '../prisma-owner';
import { isWorkerTenantModuleEnabled } from '../module-gate';
import { log } from '../logger';
import { TenantRun } from '../tenant-run';

const evidence = new EvidenceService(new LocalTimestampAdapter());

/** Obergrenze bearbeiteter Instanzen je Lauf; ein Rest folgt im nächsten Lauf. */
const BATCH = 500;

export async function runWorkflowAutoResume(now = new Date()) {
  const moduleEnabled = new Map<string, boolean>();
  const run = new TenantRun('workflow-auto-resume');
  // S-01: Die mandantenübergreifende Kandidatensuche (nur ID und Tenant) liest der
  // Owner-Client; jede Instanz wird danach über die App-Rolle fortgesetzt.
  const candidates = await prismaOwner.workflowInstance.findMany({
    where: { status: 'PAUSED', pausedUntil: { not: null, lte: now } },
    select: { id: true, tenantId: true },
    orderBy: [{ tenantId: 'asc' }, { pausedUntil: 'asc' }, { id: 'asc' }],
  });
  const due = candidates.length;
  let budget = BATCH,
    resumed = 0,
    unchanged = 0,
    moduleDisabled = 0,
    failed = 0;
  // Eine Zeile, die sich nicht fortsetzen lässt, bleibt PAUSED und fällig. In
  // fester Reihenfolge stünden solche Zeilen in jedem Lauf wieder vorn und
  // hielten alle späteren auf; in zufälliger kommt jede an die Reihe.
  for (const candidate of due > BATCH ? shuffled(candidates) : candidates) {
    if (budget === 0) break;
    // Eine fehlerhafte Instanz blockiert die übrigen nicht; der nächste Lauf
    // versucht sie erneut.
    const step = await run.step(
      { tenantId: candidate.tenantId, workflowId: candidate.id },
      () => resumeCandidate(candidate, now, moduleEnabled),
      'Fortsetzen fehlgeschlagen',
    );
    const result = step.ok ? step.value : 'failed';
    if (result === 'moduleDisabled') {
      moduleDisabled += 1;
      continue;
    }
    // Die Obergrenze zählt nur Instanzen, die der Lauf tatsächlich anfasst.
    budget -= 1;
    if (result === 'resumed') resumed += 1;
    else if (result === 'unchanged') unchanged += 1;
    else failed += 1;
  }
  const result = { due, resumed, unchanged, moduleDisabled, failed };
  if (due > 0) log.info(result, 'workflow-auto-resume: done');
  run.throwIfFailed();
  return result;
}

function shuffled<T>(items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, key: randomUUID() }))
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map(({ item }) => item);
}

async function resumeCandidate(
  candidate: { id: string; tenantId: string },
  now: Date,
  moduleEnabled: Map<string, boolean>,
): Promise<'resumed' | 'unchanged' | 'moduleDisabled'> {
  const { tenantId } = candidate;
  if (!moduleEnabled.has(tenantId)) {
    moduleEnabled.set(tenantId, await isWorkerTenantModuleEnabled(tenantId, 'workflows'));
  }
  // Ausgeschaltetes Workflow-Modul: keine Hintergrundänderung; nach dem
  // Wiedereinschalten setzt der nächste Lauf fort.
  if (!moduleEnabled.get(tenantId)) {
    return 'moduleDisabled';
  }
  const after = await withSystemContext(tenantId, async (tx) => {
    const state = await resumeElapsedPausedWorkflowTx(tx, {
      tenantId,
      instanceId: candidate.id,
      now,
    });
    // Parallel verlängert oder abgebrochen: weder überschreiben noch auditieren.
    if (!state) return null;
    await evidence.record(tx, {
      tenantId,
      actorType: 'SYSTEM',
      actorId: null,
      action: 'workflow.instance.auto_resume',
      resourceType: 'workflow_instance',
      resourceId: candidate.id,
      after: state,
    });
    return state;
  });
  return after ? 'resumed' : 'unchanged';
}

export const workflowAutoResumeWorker = createWorker<Record<string, never>>(
  JOB_QUEUES.workflowAutoResume.name,
  async () => {
    await runWorkflowAutoResume();
  },
  { connection, concurrency: 1 },
);
