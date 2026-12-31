// =============================================================================
// CLI: pnpm verify:chain
//
// Rechnet die Hash-Chain für alle Tenants nach und gibt einen Bericht aus.
// Geeignet für Wirtschaftsprüfer/Revisoren, die unabhängig prüfen wollen.
//
// Erweitert: prüft zusätzlich die `audit_archive`-Einträge — lädt jede
// archivierte NDJSON-Datei aus dem Object-Store, prüft Datei-Hash und Zeitstempel,
// rechnet die Kette des Segments nach und vergleicht es mit seinem
// Verzeichniseintrag, dem vorigen Segment und den Zeilen in audit_log.
//
// Kette und Archiv werden mit dem letzten gespeicherten Prüfergebnis des Workers
// verglichen, soweit nur dieses ein gekürztes Ende oder ein gelöschtes Siegel
// erkennen lässt. Read-only: Die CLI schreibt kein Prüfergebnis.
//
// Exit-Code 0 bei OK, 1 bei Bruch, 2 bei abgebrochener Prüfung.
// =============================================================================

import { createHash } from 'node:crypto';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Readable } from 'node:stream';
// T-1: Bewusst Owner-Connection (BYPASSRLS) statt der App-Rolle. In Produktion
// liefert die App-Rolle ohne gesetzten `app.current_tenant_id` ein leeres
// `tenant.findMany()` zurück → CLI schlösse stillschweigend „grün" ab und
// würde Manipulationen nie entdecken. Compliance-blocker für die GoBD-
// Hash-Chain-Verifikation.
import { readTenantSettingValue } from '@taxtronik/db';
import { prismaOwner as prisma } from '@taxtronik/db/owner-client';
import { EvidenceService, LATE_TIMESTAMP_MS, type VerificationResult } from '../service.js';
import { genesisHash } from '../recorder.js';
import { LocalVerificationAdapter } from '../ports/timestamp.js';
import { createRfc3161Adapter } from '../ports/rfc3161-http.js';
import { TSA_SETTING_KEY, selectTsa, type SelectedTsa } from '../providers/tsa-providers.js';
import {
  archiveTimestampMeetsPolicy,
  parseArchive,
  verifyArchiveAgainstLog,
  verifyArchiveChain,
  verifyArchiveRecord,
  verifyArchiveTimestamp,
  type ChainCheckResult,
} from '../archive.js';
import { requiresExternalTsa } from '../tsa-policy.js';
import { AUDIT_VERIFY_RESULT_SETTING_KEY, type PersistedVerifyResult } from '../verify-status.js';

const s3 = new S3Client({
  endpoint: process.env['S3_ENDPOINT'],
  region: process.env['S3_REGION'] ?? 'us-east-1',
  credentials: {
    accessKeyId: process.env['S3_ACCESS_KEY'] ?? '',
    secretAccessKey: process.env['S3_SECRET_KEY'] ?? '',
  },
  forcePathStyle: true,
  // Ohne Zeitlimit wartete die Prüfung auf einen hängenden Object Store für immer.
  requestHandler: { connectionTimeout: 5_000, socketTimeout: 30_000 },
});

// Hard-Cap beim Laden eines Archiv-Objekts. Archiv-Segmente sind kleine
// NDJSON-Dateien (KB–einstellige MB); ein Objekt in dieser Größenordnung ist
// nie legitim. Ohne Cap würde ein manipuliertes/ersetztes Riesen-Objekt die
// CLI beim Buffer-Concat in den OOM treiben, BEVOR der SHA-Vergleich es als
// gefälscht entlarvt.
const MAX_ARCHIVE_OBJECT_BYTES = 512 * 1024 * 1024;

function printRollingAnchorSummary(result: VerificationResult): void {
  process.stdout.write(`  Rolling-Anker geprüft : ${result.anchorsChecked}\n`);
  process.stdout.write(
    `  Lokal noch unverankert: ${result.unanchoredEntries}` +
      (result.oldestUnanchoredAt
        ? ` (ältester: ${result.oldestUnanchoredAt.toISOString()})\n`
        : `\n`),
  );
  if (result.tsaMode !== 'rfc3161' || result.anchorsChecked === 0) return;
  const mark = result.anchorsTrustAnchored < result.anchorsChecked ? '⚠' : '✓';
  process.stdout.write(
    `  ${mark} Anchor-Trust           : ${result.anchorsTrustAnchored}/${result.anchorsChecked}\n`,
  );
}

function printAnchorBreaks(result: VerificationResult): void {
  for (const broken of result.anchorBreaks) {
    process.stdout.write(
      `  ✗ ANCHOR-BRUCH bei Anchor-ID ${broken.anchorId} / Audit-ID ${broken.topAuditId}: ${broken.reason}\n`,
    );
  }
}

function verifyPersistedAnchorMonotonicity(
  result: VerificationResult,
  persisted: PersistedVerifyResult | null,
): boolean {
  const previous = persisted?.lastAnchorId ? BigInt(persisted.lastAnchorId) : null;
  if (previous === null) return true;
  if (result.lastAnchorId === null) {
    process.stdout.write(
      `  ✗ ANCHOR-MONOTONIE: externe Kette ist leer, obwohl der letzte Prüf-Lauf bis Anchor-ID ${previous} kam.\n`,
    );
    return false;
  }
  if (result.lastAnchorId < previous) {
    process.stdout.write(
      `  ✗ ANCHOR-MONOTONIE: höchste Anchor-ID ${result.lastAnchorId} liegt unter dem letzten Prüf-Lauf (${previous}).\n`,
    );
    return false;
  }
  process.stdout.write(
    `  ✓ Anchor-Monotonie: höchste Anchor-ID ${result.lastAnchorId} ≥ letzter Prüf-Lauf (${previous})\n`,
  );
  return true;
}

async function fetchObjectBytes(bucket: string, key: string): Promise<Buffer> {
  const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const body = result.Body as Readable;
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as ArrayBuffer);
    total += buf.length;
    if (total > MAX_ARCHIVE_OBJECT_BYTES) {
      body.destroy();
      throw new Error(
        `Objekt überschreitet ${MAX_ARCHIVE_OBJECT_BYTES / 1024 / 1024} MB — kein legitimes Archiv-Segment (Manipulationsverdacht).`,
      );
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

/**
 * Prüfports einer Kanzlei, Auswahl wie Worker und Web (selectTsa). Vorhandene
 * Token werden immer kryptografisch gegen die Trust-Roots geprüft (Default und
 * TSA_TRUSTED_ROOTS_FILE); die URL wird dabei nicht angefragt. Siegel ohne Token
 * gelten nur außerhalb der Produktion und ohne gewählte TSA als lokale Evidenz.
 */
async function verificationPorts(tenantId: string, requireExternalTsa: boolean) {
  const tsa = selectTsa(
    await readTenantSettingValue(prisma, tenantId, TSA_SETTING_KEY),
    process.env['TIMESTAMP_AUTHORITY_URL'],
  );
  const external = createRfc3161Adapter(tsa.url);
  const localSeals =
    !requireExternalTsa &&
    tsa.source === 'default' &&
    (await prisma.auditSeal.findFirst({
      where: { tenantId, tsaResponseBlob: null },
      select: { id: true },
    })) !== null;
  return { tsa, external, chain: localSeals ? new LocalVerificationAdapter(external) : external };
}

const TSA_SOURCE_LABEL: Record<SelectedTsa['source'], string> = {
  tenant: 'Kanzlei-Einstellung',
  env: 'TIMESTAMP_AUTHORITY_URL',
  default: 'Standardvorgabe',
};

/** Adapter-Modus IMMER ausweisen — die App-Uhr darf nie als „TSA-Zeit" durchgehen. */
function printTsaMode(result: VerificationResult, tsa: SelectedTsa): void {
  process.stdout.write(
    `  TSA-Modus             : ${
      result.tsaMode === 'rfc3161'
        ? `rfc3161 (externe TSA: ${tsa.label}, ${TSA_SOURCE_LABEL[tsa.source]})`
        : 'local (Self-Timestamp — kein Drittnachweis)'
    }\n`,
  );
}

async function reportArchiveTimestamp(input: {
  port: ReturnType<typeof createRfc3161Adapter>;
  archiveId: bigint;
  fromAuditId: bigint;
  toAuditId: bigint;
  actualFileSha256: Buffer;
  tsaResponseBlob: Uint8Array | null;
  /** F-12: STAMPED, PENDING oder STAMPED_LATE (nachträglicher Stempel). */
  tsaStatus: string;
  tsaStampedAt: Date | null;
  requireExternalTsa: boolean;
}): Promise<boolean> {
  let status: Awaited<ReturnType<typeof verifyArchiveTimestamp>>;
  try {
    status = await verifyArchiveTimestamp(
      input.port,
      input.actualFileSha256,
      input.tsaResponseBlob,
    );
  } catch (error) {
    process.stdout.write(
      `  ✗ Archiv ${input.archiveId} (${String(input.fromAuditId)}-${String(input.toAuditId)}): RFC-3161-Prüfung fehlgeschlagen — ${(error as Error).message}\n`,
    );
    return false;
  }
  if (status === 'valid') {
    // Ein nachträglicher Stempel belegt die Existenz erst ab seiner genTime.
    const late =
      input.tsaStatus === 'STAMPED_LATE'
        ? ` Nachträglich gestempelt${input.tsaStampedAt ? ` am ${input.tsaStampedAt.toISOString()}` : ''}.`
        : '';
    process.stdout.write(
      `  ✓ Archiv ${input.archiveId}: RFC-3161-Token ist an den tatsächlichen Datei-Hash und einen Trust-Anchor gebunden.${late}\n`,
    );
    return true;
  }
  if (status === 'missing') {
    process.stdout.write(
      `  ${input.requireExternalTsa ? '✗' : '⚠'} Archiv ${input.archiveId}: kein externer RFC-3161-Nachweis` +
        (input.tsaStatus === 'PENDING' ? ', Nachstempel durch audit-rotate ausstehend' : '') +
        (input.requireExternalTsa ? ' (externe TSA ist per Policy verpflichtend).\n' : '.\n'),
    );
    return archiveTimestampMeetsPolicy(status, input.requireExternalTsa);
  }
  process.stdout.write(
    `  ✗ Archiv ${input.archiveId}: RFC-3161-Token ist untrusted oder nicht an den tatsächlichen Datei-Hash gebunden.\n`,
  );
  return false;
}

/** Trust-Verankerung der Tagessiegel; nur mit externer Zeitstempelstelle aussagekräftig. */
function printSealTrust(result: VerificationResult): void {
  if (result.tsaMode !== 'rfc3161' || result.sealsChecked === 0) return;
  const anchored = result.sealsTrustAnchored ?? 0;
  const complete = anchored >= result.sealsChecked;
  process.stdout.write(
    `  ${complete ? '✓' : '⚠'} Trust-verankert       : ${anchored}/${result.sealsChecked}` +
      (complete
        ? `\n`
        : ` — übrige ungültig (passenden TSA-Root via TSA_TRUSTED_ROOTS_FILE hinterlegen)\n`),
  );
}

/**
 * Spät ausgestellte Token sind kein Bruch, weil auch ein Ausfall der
 * Zeitstempelstelle dazu führt. Eine umgeschriebene und neu gestempelte Kette
 * ist aber nur daran zu erkennen.
 */
function printLateTimestamps(result: VerificationResult): void {
  const late = result.lateTimestamps;
  if (!late) return;
  process.stdout.write(
    `  ⚠ Spät ausgestellt      : ${late.count} Zeitstempel mehr als ` +
      `${LATE_TIMESTAMP_MS / 3_600_000} Stunden nach dem Eintrag (größter Abstand: Eintrag vom ` +
      `${late.largest.occurredAt.toISOString()}, bestätigt ${late.largest.genTime.toISOString()}). ` +
      `Für die Zeit dazwischen belegen sie die Unverändertheit nicht.\n`,
  );
}

function printChainVerdict(result: VerificationResult): void {
  if (result.ok) {
    // N-3: Eine leere Kette ist KEIN Integritätsnachweis. Ohne persistierten
    // Monotonie-Anker (den nur der Worker führt) kann die CLI einen kompletten
    // Wipe nicht von einem frischen Tenant unterscheiden — daher explizit
    // warnen statt "intakt" zu melden.
    process.stdout.write(
      result.checked === 0
        ? `  ⚠ Kette leer — keine Einträge geprüft (kein Integritätsnachweis; bei erwarteten Daten Wipe-Verdacht)\n`
        : `  ✓ Kette intakt\n`,
    );
    return;
  }
  for (const pb of result.policyBreaks) process.stdout.write(`  ✗ POLICY: ${pb}\n`);
  if (result.firstBreak) {
    process.stdout.write(`  ✗ HASH-CHAIN-BRUCH bei Audit-ID ${result.firstBreak.auditId}\n`);
    process.stdout.write(`    Zeitpunkt:  ${result.firstBreak.occurredAt.toISOString()}\n`);
    process.stdout.write(`    Erwartet:   ${result.firstBreak.expectedHash}\n`);
    process.stdout.write(`    Vorgefunden:${result.firstBreak.actualHash}\n`);
  }
  for (const b of result.sealBreaks) {
    process.stdout.write(
      `  ✗ TSA-Bruch am ${b.sealDate.toISOString().slice(0, 10)}: ${b.reason}\n`,
    );
  }
  printAnchorBreaks(result);
}

/**
 * Letzter Prüflauf des Workers mit Befund oder Fehler. Er vergleicht mit seinem
 * eigenen Prüfstand und erkennt dadurch Eingriffe, nach denen die Kette wieder
 * schlüssig ist. Nur ein Hinweis: Der Exit-Code beschreibt diese Prüfung.
 */
function printLastWorkerRun(persisted: PersistedVerifyResult | null): void {
  if (!persisted || persisted.ok) return;
  const findings = [
    persisted.firstBreak && `Bruch bei Audit-ID ${persisted.firstBreak.auditId}`,
    persisted.sealBreaks > 0 && `${persisted.sealBreaks} Siegel mit Befund`,
    (persisted.anchorBreaks ?? 0) > 0 && `${persisted.anchorBreaks} Anker mit Befund`,
    ...persisted.policyBreaks,
  ].filter((finding): finding is string => Boolean(finding));
  const state = persisted.error
    ? `fehlgeschlagen — ${persisted.error}`
    : `${persisted.recovered ? 'historischer Befund abgegrenzt' : 'mit Befund'} — ${findings.join('; ')}`;
  process.stdout.write(`  ⚠ Letzter Prüflauf      : ${persisted.checkedAt} ${state}\n`);
}

/**
 * Tail-Truncation-Anker: die höchste Audit-ID darf gegenüber dem letzten
 * Worker-Prüf-Lauf (tenant_setting `audit_verify_result`) NICHT schrumpfen —
 * audit_log ist append-only, die Archiv-Rotation entfernt nur die ÄLTESTEN
 * IDs. Ein konsistent gekürzter Chain-Schwanz (prev_hash-Links intakt) wäre
 * sonst für die CLI unsichtbar; nur der persistierte Anker entlarvt ihn.
 */
function verifyPersistedAuditMonotonicity(
  result: VerificationResult,
  persisted: PersistedVerifyResult | null,
): boolean {
  const previous = persisted?.lastAuditId ? BigInt(persisted.lastAuditId) : null;
  if (previous === null) {
    process.stdout.write(
      `  ⚠ Kein Monotonie-Anker vorhanden (noch kein Worker-Prüf-Lauf persistiert) — Tail-Truncation nicht ausschließbar.\n`,
    );
    return true;
  }
  if (result.lastAuditId === null) {
    process.stdout.write(
      `  ✗ MONOTONIE: Kette ist leer, obwohl der letzte Prüf-Lauf bis Audit-ID ${previous} kam — Spitzen-Einträge gelöscht (Tail-Truncation).\n`,
    );
    return false;
  }
  if (result.lastAuditId < previous) {
    process.stdout.write(
      `  ✗ MONOTONIE: höchste Audit-ID ${result.lastAuditId} liegt UNTER dem Anker des letzten Prüf-Laufs (${previous}) — die neuesten Einträge wurden gelöscht (Tail-Truncation).\n`,
    );
    return false;
  }
  process.stdout.write(
    `  ✓ Monotonie-Anker: höchste Audit-ID ${result.lastAuditId} ≥ letzter Prüf-Lauf (${previous})\n`,
  );
  return true;
}

/**
 * Tagessiegel sind append-only; ein gelöschtes Siegel hinterlässt keinen Bruch.
 * Nach einem Hash-Bruch werden Siegel nicht gezählt, der Vergleich entfällt.
 */
function verifyPersistedSealMonotonicity(
  result: VerificationResult,
  persisted: PersistedVerifyResult | null,
): boolean {
  const previous = persisted?.sealsChecked ?? 0;
  if (result.firstBreak || result.sealsChecked >= previous) return true;
  process.stdout.write(
    `  ✗ SIEGEL-MONOTONIE: ${result.sealsChecked} Tagesversiegelungen statt mindestens ${previous} aus dem letzten Prüf-Lauf — Siegel gelöscht.\n`,
  );
  return false;
}

type ArchiveRow = Awaited<ReturnType<typeof prisma.auditArchive.findMany>>[number];

/**
 * Dateiinhalt gegen Verzeichniseintrag, voriges Segment und audit_log. Hash und
 * Token der Datei allein genügen nicht: Wer den Verzeichniseintrag ändern kann,
 * kann auch eine nachgemachte Datei neu stempeln lassen.
 */
async function checkArchiveContent(
  archive: ArchiveRow,
  bytes: Buffer,
  expectedPrevHash: Buffer,
): Promise<ChainCheckResult> {
  const rows = parseArchive(bytes);
  const recorded = verifyArchiveRecord(rows, archive);
  if (!recorded.ok) return recorded;
  const chain = verifyArchiveChain(rows, {
    firstPrevHash: Buffer.from(archive.firstPrevHash),
    lastThisHash: Buffer.from(archive.lastThisHash),
  });
  if (!chain.ok) return chain;
  if (!Buffer.from(archive.firstPrevHash).equals(expectedPrevHash)) {
    return {
      ok: false,
      brokenAtId: archive.fromAuditId,
      reason: 'schließt nicht an das vorige Segment an (Segment fehlt oder wurde ersetzt)',
    };
  }
  const live = await prisma.auditLog.findMany({
    where: {
      tenantId: archive.tenantId,
      id: { gte: archive.fromAuditId, lte: archive.toAuditId },
    },
    select: { id: true, thisHash: true },
  });
  // Nur eine HARD-Rotation (derzeit nicht implementiert) dürfte Zeilen entfernen.
  if (archive.mode === 'HARD' && live.length === 0) return { ok: true };
  return verifyArchiveAgainstLog(rows, live);
}

async function verifyArchiveSegment(
  archive: ArchiveRow,
  expectedPrevHash: Buffer,
  port: ReturnType<typeof createRfc3161Adapter>,
  requireExternalTsa: boolean,
): Promise<boolean> {
  const range = `${String(archive.fromAuditId)}-${String(archive.toAuditId)}`;
  try {
    const bytes = await fetchObjectBytes(archive.storageBucket, archive.storageKey);
    const actualSha = createHash('sha256').update(bytes).digest();
    if (!actualSha.equals(Buffer.from(archive.fileSha256))) {
      process.stdout.write(`  ✗ Archiv ${archive.id} (${range}): Datei-SHA-256 stimmt nicht!\n`);
      return false;
    }
    const stamped = await reportArchiveTimestamp({
      port,
      archiveId: archive.id,
      fromAuditId: archive.fromAuditId,
      toAuditId: archive.toAuditId,
      actualFileSha256: actualSha,
      tsaResponseBlob: archive.tsaResponseBlob,
      tsaStatus: archive.tsaStatus,
      tsaStampedAt: archive.tsaStampedAt,
      requireExternalTsa,
    });
    const check = await checkArchiveContent(archive, bytes, expectedPrevHash);
    if (!check.ok) {
      process.stdout.write(
        `  ✗ Archiv ${archive.id} (${range}): ${check.reason}` +
          (check.brokenAtId ? ` bei ID ${check.brokenAtId}` : '') +
          '\n',
      );
      return false;
    }
    process.stdout.write(
      `  ✓ Archiv ${range} (${archive.entryCount} Einträge, ${archive.mode}, ${(Number(archive.fileSizeBytes) / 1024).toFixed(1).replace('.', ',')} KB)\n`,
    );
    return stamped;
  } catch (e) {
    process.stdout.write(
      `  ✗ Archiv ${archive.id} (${range}): Datei nicht lesbar — ${(e as Error).message}\n`,
    );
    return false;
  }
}

/** Alle Archivsegmente einer Kanzlei in ID-Reihenfolge, das erste ab Genesis. */
async function verifyArchives(
  tenantId: string,
  port: ReturnType<typeof createRfc3161Adapter>,
  requireExternalTsa: boolean,
): Promise<boolean> {
  const archives = await prisma.auditArchive.findMany({
    where: { tenantId },
    orderBy: { fromAuditId: 'asc' },
  });
  process.stdout.write(`  Archiv-Segmente: ${archives.length === 0 ? 'keine' : archives.length}\n`);
  let ok = true;
  let expectedPrevHash = genesisHash(tenantId);
  for (const archive of archives) {
    if (!(await verifyArchiveSegment(archive, expectedPrevHash, port, requireExternalTsa))) {
      ok = false;
    }
    expectedPrevHash = Buffer.from(archive.lastThisHash);
  }
  return ok;
}

async function verifyTenant(tenantId: string, requireExternalTsa: boolean): Promise<boolean> {
  const ports = await verificationPorts(tenantId, requireExternalTsa);
  // Vergleichswert VOR dem Nachrechnen lesen: Schreibt der Worker währenddessen
  // ein neueres Ergebnis, sähe die eben geprüfte Kette sonst gekürzt aus.
  const persisted = ((await readTenantSettingValue(
    prisma,
    tenantId,
    AUDIT_VERIFY_RESULT_SETTING_KEY,
  )) ?? null) as PersistedVerifyResult | null;
  const result = await new EvidenceService(ports.chain).verifyChain(prisma, tenantId, {
    requireExternalTsa,
  });
  printTsaMode(result, ports.tsa);
  process.stdout.write(`  Audit-Einträge geprüft: ${result.checked}\n`);
  printRollingAnchorSummary(result);
  process.stdout.write(`  Tages-Stempel geprüft : ${result.sealsChecked}\n`);
  printSealTrust(result);
  printLateTimestamps(result);
  printChainVerdict(result);
  printLastWorkerRun(persisted);
  return [
    result.ok,
    verifyPersistedAuditMonotonicity(result, persisted),
    // Das Entfernen eines mittleren Anchors bricht die Vorgängerverkettung; das
    // Entfernen nur der letzten Spitze braucht den persistierten Höchststand.
    verifyPersistedAnchorMonotonicity(result, persisted),
    verifyPersistedSealMonotonicity(result, persisted),
    await verifyArchives(tenantId, ports.external, requireExternalTsa),
  ].every(Boolean);
}

async function main() {
  // Produktivmodus → externe TSA verpflichtend (Self-Timestamp = harter Fail).
  const requireExternalTsa = requiresExternalTsa(
    process.env['NODE_ENV'],
    process.env['EVIDENCE_REQUIRE_TSA'],
  );

  const tenants = await prisma.tenant.findMany({ select: { id: true, name: true, slug: true } });

  let allOk = true;
  for (const t of tenants) {
    process.stdout.write(`\n=== Tenant ${t.slug} (${t.name}) ===\n`);
    if (!(await verifyTenant(t.id, requireExternalTsa))) allOk = false;
  }

  await prisma.$disconnect();
  process.exit(allOk ? 0 : 1);
}

main().catch((err) => {
  console.error('verify:chain fehlgeschlagen:', err);
  process.exit(2);
});
