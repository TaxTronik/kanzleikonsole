// =============================================================================
// gwg-expiry-check-Worker
//
// Dreistufige Eskalation von ablaufenden GwG-Checks + Personalausweis-Ablauf-
// Check. Idempotent (eine Notification pro Empfänger und Stufe).
//
// GwG-Check-Stufen (gemessen an `validUntil`):
//   - 90 Tage vor Ablauf:  Stufe 1 — Bearbeiter (HAUPTBEARBEITER) informieren
//   - 30 Tage vor Ablauf:  Stufe 2 — zusätzlich Berufsträger informieren
//   - Bei/nach Ablauf:     Stufe 3 — alle ADMIN/PARTNER + Mandant deaktivieren
//
// Beendete (mandateEndedAt) und anonymisierte Mandate: Der Statuswechsel auf
// EXPIRED läuft weiter; Ablaufhinweise und Auto-Anforderungen entfallen, noch
// offene Hinweise werden geschlossen (CLIENT-MANDATE-LIFECYCLE-001).
//
// Der Hinweis der Stufe 3 gehört zur Transaktion des Statuswechsels: Danach ist
// die Prüfung EXPIRED und nie wieder Kandidat, ein verlorener Hinweis käme
// nicht mehr. Eine gescheiterte Prüfung oder Kanzlei hält die übrigen nicht
// auf; der Lauf scheitert danach (tenant-run.ts).
//
// Portal-Sessions des deaktivierten Mandanten (B7): Die Deaktivierung setzt in
// derselben Transaktion einen Widerrufsmarker am Mandanten; erst ein
// bestätigter Redis-Widerruf löscht ihn. Jeder Lauf, auch die BullMQ-
// Wiederholung eines fehlgeschlagenen, holt offene Marker vor allen anderen
// Schritten nach (packages/db/src/portal-session-revocation.ts).
//
// Empfänger (F-10, ACCESS-NOTIFICATION-RECIPIENT-001): Zuständige zählen nur,
// solange sie aktiv sind und den Mandanten aktuell sehen dürfen; bleibt niemand,
// gehen Stufe 1/2 und Ausweis-Hinweise an die aktiven ADMIN/PARTNER
// (notification-recipients.ts, gemeinsam mit poa-expiry-check).
//
// ID-Document-Ablauf:
//   - 60 Tage vor expiry_date: Auto-Anforderung an Mandant erzeugen
//     („Bitte neuen Personalausweis hochladen") + Notification an Bearbeiter
//   - Nur einmal pro Ausweissatz (idempotent über offene Request): Vorder- und
//     Rückseite in zwei Dateien sind ein Ausweis mit gemeinsamer documentSetId
//
// GwG-Lösch-Queue (§ 8 Abs. 1 und 4, DSGVO Art. 5 Abs. 1 lit. e):
//   - Sobald Belege/Aufzeichnungen beendeter Mandate löschreif sind, geht
//     täglich eine idempotente Notification (GWG_DELETION_DUE) an alle
//     ADMIN/PARTNER — die Review-Queue (/staff/admin/gwg-retention) war
//     vorher rein passiv. Tages-Dedupe über resource_id = Tenant-ID.
// =============================================================================

import { createWorker } from '../worker-factory';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { type NotificationKind } from '@prisma/client';
import { withSystemContext, type TxClient } from '@taxtronik/db';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import {
  clearPortalSessionRevocationPendingTx,
  listPendingPortalSessionRevocations,
  markPortalSessionRevocationPendingTx,
  type PendingPortalSessionRevocation,
} from '@taxtronik/db/portal-session-revocation';
import { advanceSessionRevocation } from '@taxtronik/crypto';
import {
  GWG_EXPIRY_NOTIFICATION_KIND,
  gwgCheckDaysLeft,
  gwgExpiryStage1Cutoff,
  gwgExpiryStageForDaysLeft,
  gwgIdDocumentWarnCutoff,
  responsibleStaffForGwgExpiryStage,
  type GwgExpiryStage,
} from '@taxtronik/gwg/expiry';
import { GWG_ID_DOCUMENT_TYPE_LABELS } from '@taxtronik/gwg/id-document-labels';
import { dueGwgCheckDeletionsWhere, dueGwgDeletionDocsWhere } from '@taxtronik/gwg/retention';
import { connection, type ChecksJob } from '../queues';
import { log } from '../logger';
import { prismaOwner } from '../prisma-owner';
import { notify } from '../notify';
import { resolveClientWarningRecipientsTx } from '../notification-recipients';
import { berlinTodayUtcMidnight, formatBerlinDate, wholeDaysBetween } from '../date-util';
import { TenantRun } from '../tenant-run';

// RF-8: record() braucht nur den Tx (der TimestampPort dient dem Versiegeln,
// nicht dem Schreiben) — gleiches Muster wie risk-analyse-llm.ts.
const evidence = new EvidenceService(new LocalTimestampAdapter());

// K-01: Stufengrenzen (90/30/0 Tage), Zuständige je Stufe und das
// Ausweis-Erinnerungsfenster (60 Tage) liegen als GwG-Regel in @taxtronik/gwg.

/** Vorwarnungen einer GwG-Prüfung vor dem Ablauf. */
const STAGE_WARNING_KINDS: NotificationKind[] = [
  'GWG_EXPIRY_SOON',
  'GWG_EXPIRY_90D',
  'GWG_EXPIRY_30D',
];

interface MandateState {
  mandateEndedAt?: Date | null;
  anonymizedAt?: Date | null;
}

/** Beendetes oder anonymisiertes Mandat: keine Hinweise, keine Anforderungen. */
function isMandateOver(client: MandateState): boolean {
  return client.mandateEndedAt != null || client.anonymizedAt != null;
}

/** Fachlicher DATE-Status; Ablaufdatum selbst ist noch ein gültiger Tag. */
export function idDocumentExpiryTitleSuffix(daysLeft: number): string {
  if (daysLeft < 0) return `seit ${-daysLeft} Tagen abgelaufen`;
  if (daysLeft === 0) return 'läuft heute ab';
  return `läuft in ${daysLeft} Tagen ab`;
}

/**
 * GWG-IDENTIFICATION-EVIDENCE-001: Zeilen mit gleicher documentSetId sind ein
 * Ausweis. Die DB hält Prüfung, Person und Ausweisdaten je Satz einheitlich.
 */
function groupByDocumentSet<T extends { documentSetId: string }>(docs: readonly T[]): T[][] {
  const sets = new Map<string, T[]>();
  for (const doc of docs) {
    const set = sets.get(doc.documentSetId);
    if (set) set.push(doc);
    else sets.set(doc.documentSetId, [doc]);
  }
  return [...sets.values()];
}

async function processExpiringIdDocuments(
  run: TenantRun,
  tenantId: string,
  now: Date,
  systemStaff: { id: string },
): Promise<{ idDocReminders: number; idDocRequests: number }> {
  let idDocReminders = 0;
  let idDocRequests = 0;
  const berlinToday = berlinTodayUtcMidnight(now);
  const idDocCutoff = gwgIdDocumentWarnCutoff(berlinToday);
  // S-01: Ausweise und offene Anforderungen über die App-Rolle im SYSTEM-Kontext
  // des Tenants (RLS), eine Transaktion.
  const { expiringDocs, existingIdDocRequests } = await withSystemContext(tenantId, async (tx) => {
    const allDocs = await tx.gwgIdDocument.findMany({
      where: {
        expiryDate: { not: null, lte: idDocCutoff },
        // GWG-IDENTIFICATION-EVIDENCE-001: Abgelöste Nachweise gehören nicht mehr
        // zum aktuellen Prüfsnapshot; für sie gibt es weder Ablaufhinweis noch
        // Auto-Anforderung (wie die Leser unter apps/web/src/server/gwg).
        supersededAt: null,
        check: {
          tenantId,
          status: { in: ['VERIFIED', 'IN_REVIEW'] },
        },
      },
      include: {
        check: {
          select: {
            clientId: true,
            client: {
              select: {
                name: true,
                allowActive: true,
                mandateEndedAt: true,
                anonymizedAt: true,
                responsibilities: {
                  where: { role: { in: ['HAUPTBEARBEITER', 'BERUFSTRAEGER'] } },
                  select: { staffId: true },
                },
              },
            },
          },
        },
      },
      // Die erste Zeile eines Satzes trägt Hinweis und Anforderung: stabil über alle Läufe.
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    const over = allDocs.filter((doc) => isMandateOver(doc.check.client));
    if (over.length > 0) {
      await resolveNotificationsTx(tx, {
        tenantId,
        resources: over.map((doc) => ({ resourceType: 'gwg_id_document', resourceId: doc.id })),
        kinds: ['GWG_ID_EXPIRY_SOON', 'GWG_ID_EXPIRED'],
      });
    }
    const expiringDocs = allDocs.filter((doc) => !isMandateOver(doc.check.client));

    const existingIdDocRequests = expiringDocs.length
      ? await tx.request.findMany({
          where: {
            tenantId,
            status: { in: ['OPEN', 'IN_PROGRESS', 'RESPONDED'] },
            // Auch eine Anforderung an der anderen Seite des Satzes zählt.
            linkedGwgIdDocument: {
              documentSetId: { in: expiringDocs.map((doc) => doc.documentSetId) },
            },
          },
          select: { linkedGwgIdDocument: { select: { documentSetId: true } } },
        })
      : [];
    return { expiringDocs, existingIdDocRequests };
  });
  const requestedDocumentSetIds = new Set(
    existingIdDocRequests.flatMap((request) =>
      request.linkedGwgIdDocument ? [request.linkedGwgIdDocument.documentSetId] : [],
    ),
  );

  const processDocumentSet = async (
    doc: (typeof expiringDocs)[number],
    otherPages: typeof expiringDocs,
  ): Promise<void> => {
    if (!doc.expiryDate) return;
    // expiry_date ist ein fachliches DATE und gilt einschließlich seines
    // Berliner Kalendertags. Ein Ausweis mit Ablaufdatum heute ist daher
    // noch nicht abgelaufen, unabhängig von UTC-Uhrzeit und Sommerzeit.
    const daysLeft = wholeDaysBetween(berlinToday, doc.expiryDate);
    const isExpired = daysLeft < 0;

    const titleSuffix = idDocumentExpiryTitleSuffix(daysLeft);
    const expiryDate = doc.expiryDate;
    // Notification an aktive, berechtigte Bearbeiter; sonst ADMIN/PARTNER
    // (F-10). R-11: Empfänger und Hinweise in derselben Tenant-Transaktion.
    const recipients = await withSystemContext(tenantId, async (tx) => {
      if (isExpired) {
        await resolveNotificationsTx(tx, {
          tenantId,
          resources: [{ resourceType: 'gwg_id_document', resourceId: doc.id }],
          kinds: ['GWG_ID_EXPIRY_SOON'],
        });
      }
      // Frühere Läufe legten je Seite einen eigenen Hinweis an.
      if (otherPages.length > 0) {
        await resolveNotificationsTx(tx, {
          tenantId,
          resources: otherPages.map((page) => ({
            resourceType: 'gwg_id_document',
            resourceId: page.id,
          })),
          kinds: ['GWG_ID_EXPIRY_SOON', 'GWG_ID_EXPIRED'],
        });
      }
      const staffIds = await resolveClientWarningRecipientsTx(tx, {
        tenantId,
        clientId: doc.check.clientId,
        staffIds: doc.check.client.responsibilities.map((r) => r.staffId),
      });
      await notify(
        tx,
        staffIds.map((staffId) => ({
          tenantId,
          staffId,
          kind: (isExpired ? 'GWG_ID_EXPIRED' : 'GWG_ID_EXPIRY_SOON') as NotificationKind,
          title: `Ausweis von ${doc.ownerName} ${titleSuffix} — ${doc.check.client.name}`,
          body: `${idDocTypeLabel(doc.type)}, gültig bis ${formatBerlinDate(expiryDate)}.`,
          href: `/staff/clients/${doc.check.clientId}/gwg`,
          resourceType: 'gwg_id_document',
          resourceId: doc.id,
        })),
      );
      return staffIds;
    });
    idDocReminders += recipients.length;

    // Auto-Anforderung an Mandant — U-5: exakter Idempotenz-Match per FK
    // statt Titel-Substring. Vorher: zwei BeneficialOwners „Muster" und
    // „Muster-Beispiel" teilten den `contains: ownerName`-Match — der
    // zweite Auto-Request wurde nie angelegt.
    if (!requestedDocumentSetIds.has(doc.documentSetId) && doc.check.client.allowActive) {
      const created = await withSystemContext(tenantId, (tx) =>
        tx.request.createMany({
          data: [
            {
              tenantId,
              clientId: doc.check.clientId,
              title: `Neuer ${idDocTypeLabel(doc.type)} von ${doc.ownerName} erforderlich`,
              description: `Der ${idDocTypeLabel(doc.type)} läuft am ${formatBerlinDate(
                expiryDate,
              )} ab. Bitte stellen Sie eine aktuelle Kopie (Vorder- und Rückseite) zur Verfügung.`,
              priority: isExpired ? 'HIGH' : 'NORMAL',
              createdByStaff: systemStaff.id,
              dueAt: isExpired ? new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000) : expiryDate,
              linkedGwgIdDocumentId: doc.id,
            },
          ],
          skipDuplicates: true,
        }),
      );
      requestedDocumentSetIds.add(doc.documentSetId);
      idDocRequests += created.count;
    }
  };

  for (const [doc, ...otherPages] of groupByDocumentSet(expiringDocs)) {
    if (!doc) continue;
    await run.step(
      { tenantId, gwgIdDocumentId: doc.id },
      () => processDocumentSet(doc, otherPages),
      'Ausweis-Erinnerung fehlgeschlagen',
    );
  }

  return { idDocReminders, idDocRequests };
}

/**
 * System-Staff für Auto-Anforderungen, Empfänger der Lösch-Queue und die
 * Prüfungen im Relevanz-Fenster. Den Fallback mandantenbezogener Hinweise löst
 * resolveClientWarningRecipientsTx je Mandant mit aktuellem Zugriffsstand auf.
 *
 * S-01: Admin/Partner und Kandidaten über die App-Rolle im SYSTEM-Kontext des
 * Tenants (RLS), eine Transaktion; ohne Admin/Partner wie zuvor keine Kandidaten.
 * RF-14: nur das Relevanz-Fenster laden (validUntil <= now + 90 Tage =
 * Stage-1-Grenze). Vorher zog die Query ALLE VERIFIED-Checks mit validUntil und
 * filterte erst im Speicher — unnötige Last, die mit dem Mandantenbestand
 * linear wächst.
 */
async function loadTenantCandidates(tenantId: string, now: Date) {
  const stage1Cutoff = gwgExpiryStage1Cutoff(now);
  return withSystemContext(tenantId, async (tx) => {
    const adminPartners = await tx.staffUser.findMany({
      where: {
        tenantId,
        active: true,
        roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } },
      },
      select: { id: true },
    });
    if (adminPartners.length === 0) return { adminPartners, candidates: [] };
    const candidates = await tx.gwgCheck.findMany({
      where: {
        tenantId,
        status: 'VERIFIED',
        // Vernichtete Prüfungen behalten ihren Status und sind unveränderlich.
        destroyedAt: null,
        validUntil: { not: null, lte: stage1Cutoff },
      },
      include: {
        client: {
          select: {
            id: true,
            name: true,
            mandateEndedAt: true,
            anonymizedAt: true,
            responsibilities: {
              where: { role: { in: ['HAUPTBEARBEITER', 'BERUFSTRAEGER'] } },
              select: { staffId: true, role: true },
            },
          },
        },
      },
    });
    return { adminPartners, candidates };
  });
}

type ExpiringCheck = Awaited<ReturnType<typeof loadTenantCandidates>>['candidates'][number];

/**
 * F-10/R-11: Empfänger und Hinweise einer Stufe auf dem aktuellen Stand der
 * übergebenen Transaktion. Liefert die Zahl der Empfänger.
 */
async function notifyStageTx(
  tx: TxClient,
  tenantId: string,
  check: ExpiringCheck,
  stage: GwgExpiryStage,
  daysLeft: number,
): Promise<number> {
  const staffIds = await resolveClientWarningRecipientsTx(tx, {
    tenantId,
    clientId: check.clientId,
    staffIds: responsibleStaffForGwgExpiryStage(stage, check.client.responsibilities),
    includeAdminPartners: stage === 'STAGE3',
  });
  const title = titleForStage(stage, daysLeft, check.client.name);
  const body = bodyForStage(stage, check.riskLevel ?? null);
  await notify(
    tx,
    staffIds.map((staffId) => ({
      tenantId,
      staffId,
      kind: GWG_EXPIRY_NOTIFICATION_KIND[stage],
      title,
      body,
      href: `/staff/clients/${check.clientId}/gwg`,
      resourceType: 'gwg_check',
      resourceId: check.id,
    })),
  );
  return staffIds.length;
}

/** Stufe 1 und 2: Vorwarnung; ein beendetes Mandat wird nicht mehr gemahnt. */
async function warnBeforeExpiry(
  tenantId: string,
  check: ExpiringCheck,
  stage: 'STAGE1' | 'STAGE2',
  daysLeft: number,
): Promise<number> {
  const mandateOver = isMandateOver(check.client);
  return withSystemContext(tenantId, async (tx) => {
    if (mandateOver || stage === 'STAGE2') {
      await resolveNotificationsTx(tx, {
        tenantId,
        resources: [{ resourceType: 'gwg_check', resourceId: check.id }],
        kinds: mandateOver ? STAGE_WARNING_KINDS : ['GWG_EXPIRY_SOON', 'GWG_EXPIRY_90D'],
      });
    }
    return mandateOver ? 0 : notifyStageTx(tx, tenantId, check, stage, daysLeft);
  });
}

/**
 * Stufe 3: Check auf EXPIRED, Mandant deaktivieren und Hinweis, alles in einer
 * Transaktion samt Audit (RF-8). Der Portal-Session-Widerruf folgt nach dem
 * Commit; dafür liefert die Funktion den Widerrufsmarker (B7).
 */
async function expireCheck(
  tenantId: string,
  check: ExpiringCheck,
  now: Date,
  daysLeft: number,
): Promise<{ recipients: number; pendingRevocation: PendingPortalSessionRevocation | null }> {
  const unchanged = { recipients: 0, pendingRevocation: null };
  return withSystemContext(tenantId, async (tx) => {
    const clientBefore = await tx.client.findUnique({
      where: { id: check.clientId },
      select: { allowActive: true, mandateEndedAt: true, anonymizedAt: true },
    });
    const checkRes = await tx.gwgCheck.updateMany({
      where: { id: check.id, status: 'VERIFIED', destroyedAt: null },
      data: { status: 'EXPIRED' },
    });
    // Ein anderer Vorgang hat den Status bereits fortgeschrieben.
    if (checkRes.count === 0) return unchanged;
    await evidence.record(tx, {
      tenantId,
      actorType: 'SYSTEM',
      actorId: null,
      action: 'gwg.check.expire',
      resourceType: 'gwg_check',
      resourceId: check.id,
      before: { status: 'VERIFIED' },
      after: { status: 'EXPIRED', validUntil: check.validUntil },
    });
    // Existiert für denselben Mandanten ein NEUERER, noch gültiger
    // VERIFIED-Check (Wiederholungsprüfung)? openCheckAction/
    // verifyCheckAction lösen alte Checks nicht ab, sodass mehrere
    // VERIFIED-Checks koexistieren. Dann darf der abgelaufene Alt-Check
    // den Mandanten NICHT deaktivieren und nicht eskalieren: Es besteht kein
    // Handlungsbedarf. Der eben auf EXPIRED gesetzte Check ist hier bereits
    // ausgeschlossen (status = VERIFIED).
    const stillValid = await tx.gwgCheck.findFirst({
      where: {
        clientId: check.clientId,
        status: 'VERIFIED',
        destroyedAt: null,
        validUntil: { gt: now },
      },
      select: { id: true },
    });
    if (stillValid) {
      await resolveNotificationsTx(tx, {
        tenantId,
        resources: [{ resourceType: 'gwg_check', resourceId: check.id }],
      });
      return unchanged;
    }
    const clientRes = await tx.client.updateMany({
      where: { id: check.clientId, allowActive: true },
      data: { allowActive: false },
    });
    const clientAfter = await tx.client.findUnique({
      where: { id: check.clientId },
      select: { allowActive: true },
    });
    let pendingRevocation: PendingPortalSessionRevocation | null = null;
    if (clientBefore?.allowActive === true && clientAfter?.allowActive === false) {
      // B7: Widerrufsmarker in derselben Transaktion wie die Deaktivierung.
      pendingRevocation = await markPortalSessionRevocationPendingTx(tx, {
        tenantId,
        clientId: check.clientId,
      });
      await evidence.record(tx, {
        tenantId,
        actorType: 'SYSTEM',
        actorId: null,
        action: 'client.deactivate.gwg_expired',
        resourceType: 'client',
        resourceId: check.clientId,
        before: { allowActive: true },
        after: {
          allowActive: false,
          gwgCheckId: check.id,
          deactivatedByDbTrigger: clientRes.count === 0,
        },
      });
    }
    await resolveNotificationsTx(tx, {
      tenantId,
      resources: [{ resourceType: 'gwg_check', resourceId: check.id }],
      kinds: STAGE_WARNING_KINDS,
    });
    const mandateOver = clientBefore !== null && isMandateOver(clientBefore);
    const recipients = mandateOver
      ? 0
      : await notifyStageTx(tx, tenantId, check, 'STAGE3', daysLeft);
    return { recipients, pendingRevocation };
  });
}

export const gwgExpiryWorker = createWorker<ChecksJob>(
  JOB_QUEUES.gwgExpiry.name,
  async (job) => {
    // B7: Offene Portal-Session-Widerrufe früherer Läufe zuerst nachholen, auch
    // in der Wiederholung eines fehlgeschlagenen Laufs und für Tenants, die
    // unten mangels ADMIN/PARTNER übersprungen werden.
    let portalRevocationFailures = await catchUpPendingPortalRevocations(job.data.tenantId);

    // S-01: Die mandantenübergreifende Tenant-Liste (nur IDs) liest der Owner-Client.
    const tenantIds = job.data.tenantId
      ? [job.data.tenantId]
      : (await prismaOwner.tenant.findMany({ select: { id: true } })).map((t) => t.id);

    let stage1 = 0;
    let stage2 = 0;
    let stage3 = 0;
    let idDocReminders = 0;
    let idDocRequests = 0;
    let deletionDueNotices = 0;

    const run = new TenantRun('gwg-expiry-check');
    await run.forEachTenant(tenantIds, async (tenantId) => {
      const now = new Date();
      const { adminPartners, candidates } = await loadTenantCandidates(tenantId, now);
      if (adminPartners.length === 0) {
        log.info({ tenantId }, 'gwg-expiry: keine Admin/Partner — skip');
        return;
      }
      const systemStaff = adminPartners[0]!;

      // ----------------------------------------------------------------------
      // 1. GwG-Check-Eskalation (Kandidaten oben, RF-14)
      // ----------------------------------------------------------------------
      const processCheck = async (check: (typeof candidates)[number]): Promise<void> => {
        const daysLeft = gwgCheckDaysLeft(check.validUntil!, now);
        const stage = gwgExpiryStageForDaysLeft(daysLeft);
        if (!stage) return;
        if (stage !== 'STAGE3') {
          const recipients = await warnBeforeExpiry(tenantId, check, stage, daysLeft);
          if (stage === 'STAGE1') stage1 += recipients;
          else stage2 += recipients;
          return;
        }
        const expired = await expireCheck(tenantId, check, now, daysLeft);
        stage3 += expired.recipients;
        // GwG-Schranke (§ 11 GwG): bestehende Portal-Sessions aller Kontakte
        // sofort beenden — sonst bliebe ein eingeloggter Kontakt bis zum
        // JWT-Ablauf (24 h) handlungsfähig. Nach dem Commit (Redis ist nicht
        // transaktional); nur beim tatsächlichen Übergang (der Check ist
        // danach EXPIRED und kein Kandidat mehr). B7: Scheitert der Widerruf,
        // bleibt der Marker aus der Transaktion für das Nachholen stehen.
        if (expired.pendingRevocation) {
          portalRevocationFailures += await revokePendingPortalSessions(expired.pendingRevocation);
        }
      };
      for (const check of candidates) {
        await run.step(
          { tenantId, gwgCheckId: check.id },
          () => processCheck(check),
          'GwG-Prüfung fehlgeschlagen',
        );
      }

      // ----------------------------------------------------------------------
      // 2. Personalausweis-Ablauf
      // ----------------------------------------------------------------------
      const idDocuments = await run.step(
        { tenantId },
        () => processExpiringIdDocuments(run, tenantId, now, systemStaff),
        'Ausweis-Erinnerungen fehlgeschlagen',
      );
      if (idDocuments.ok) {
        idDocReminders += idDocuments.value.idDocReminders;
        idDocRequests += idDocuments.value.idDocRequests;
      }

      // ----------------------------------------------------------------------
      // 3. GwG-Lösch-Queue (§ 8 Abs. 1 und 4, DSGVO-Speicherbegrenzung) — tägliche Notification an
      //    ADMIN/PARTNER, sobald Einträge löschreif sind.
      //
      //    Fristlogik und Filter gemeinsam mit der Web-Review-Queue
      //    (R-02/K-01, @taxtronik/gwg): fünf Jahre ab Mandatsende bzw. Feststellung
      //    bei nie zustande gekommener Beziehung. Auch die Höchstfrist beginnt
      //    erst an diesem fachlichen Startpunkt; das bloße Belegalter beendet
      //    keine laufende Geschäftsbeziehung.
      // ----------------------------------------------------------------------
      // S-01: Die Belegzählung bleibt beim Owner-Client: RLS blendet Belege in
      // Mandatsartefakten anonymisierter Mandanten oder mit nicht mehr vollständigen
      // Quellen aus (mandate_artifact_row_allowed, mandate_artifact_sources_valid);
      // die Löschprüfung muss sie mitzählen.
      // Welle 15: Diese Belege (in der Praxis GWG_EVIDENCE-Übergabeprotokolle und
      // -archive einer Mandatsübergabe, deren übergebene Quelle vernichtet, zur
      // Vernichtung angefordert oder gelöscht ist) sieht auch kein ADMIN/PARTNER
      // und der SYSTEM-Kontext nicht; Admin-Kachel und Review-Queue zählen sie
      // nicht (gwg-retention-visibility.test.ts). Der Hinweis nennt ihre Zahl
      // gesondert, damit die Abweichung zur Queue nicht als Fehler erscheint;
      // Titel und Anzahl bleiben kanzleiweit.
      const dueDocs = await prismaOwner.document.count({
        where: { tenantId, ...dueGwgDeletionDocsWhere(now) },
      });
      // Strukturierte Aufzeichnungen, Hinweis und Auflösung über die App-Rolle.
      deletionDueNotices += await withSystemContext(tenantId, async (tx) => {
        const dueChecks = await tx.gwgCheck.count({
          where: { tenantId, ...dueGwgCheckDeletionsWhere(now) },
        });
        // Für ADMIN/PARTNER wie für SYSTEM sichtbare Belege (RLS der App-Rolle).
        const visibleDocs = await tx.document.count({
          where: { tenantId, ...dueGwgDeletionDocsWhere(now) },
        });
        const hiddenDocs = Math.max(0, dueDocs - visibleDocs);
        const dueTotal = dueDocs + dueChecks;
        if (dueTotal === 0) {
          await resolveNotificationsTx(tx, {
            tenantId,
            resources: [{ resourceType: 'tenant', resourceId: tenantId }],
            kinds: ['GWG_DELETION_DUE'],
          });
          return 0;
        }
        const itemWord = dueTotal === 1 ? '1 Eintrag' : `${dueTotal} Einträge`;
        const hiddenNote =
          hiddenDocs === 0
            ? ''
            : ` Davon zeigt die Review-Queue ${hiddenDocs === 1 ? '1 Beleg' : `${hiddenDocs} Belege`} ` +
              'nicht an: Übergabe-Archive, deren Quelldokumente nicht mehr vollständig sind ' +
              'oder deren Mandant anonymisiert ist; dort lassen sie sich derzeit nicht vernichten.';
        // Idempotent: ungelesene Notification wird aktualisiert; der Daily-
        // Dedupe-Index (iter81) deckelt zusätzlich auf 1/Tag. resource_id =
        // Tenant-ID als stabiler Schlüssel für den Tages-Dedupe.
        await notify(
          tx,
          adminPartners.map((s) => ({
            tenantId,
            staffId: s.id,
            kind: 'GWG_DELETION_DUE' as NotificationKind,
            title: `GwG-Löschprüfung: ${itemWord} löschreif`,
            body:
              'Belege/Aufzeichnungen beendeter Mandate oder nie zustande gekommener Beziehungen, ' +
              'deren Aufbewahrungsfrist (§ 8 Abs. 4 GwG) abgelaufen ist — bitte Vernichtung in der Review-Queue bestätigen.' +
              hiddenNote,
            href: '/staff/admin/gwg-retention',
            resourceType: 'tenant',
            resourceId: tenantId,
          })),
        );
        return adminPartners.length;
      });
    });

    log.info(
      { stage1, stage2, stage3, idDocReminders, idDocRequests, deletionDueNotices },
      'gwg-expiry: done',
    );
    run.throwIfFailed();
    // Fail-closed (R-02): Ein nicht bestätigter Widerruf darf den Lauf nicht als
    // erfolgreich abschließen. Alle Tenants sind zu diesem Zeitpunkt bearbeitet;
    // der Fehler macht den Lauf in Queue-Status und Logs sichtbar.
    if (portalRevocationFailures > 0) {
      throw new Error(
        `gwg-expiry: ${portalRevocationFailures} Portal-Session-Widerruf(e) nicht bestätigt`,
      );
    }
    return { stage1, stage2, stage3, idDocReminders, idDocRequests, deletionDueNotices };
  },
  { connection, concurrency: 1 },
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Portal-Session-Widerruf (S11) — derselbe Kern wie die Web-App
// (`advanceSessionRevocation` aus @taxtronik/crypto, R-02): Key-Schema
// `revoke:portal:<contactId>`, monotones Lua-Skript (ein älterer Zeitstempel
// schiebt den Cutoff nie zurück, ACCESS-TENANT-RLS-001) und fail-closed. Der
// Worker schreibt über seine BullMQ-Redis-Verbindung (gleiche REDIS_URL, kein
// Key-Prefix). Vorher: eigene Kopie per `SET … EX`, Fehler nur geloggt.
//
// Ein Fehlschlag wird gezählt und lässt den Lauf nach allen Tenants
// fehlschlagen. Die Deaktivierung bleibt committed: Der Session-Callback in
// apps/web/src/server/auth/portal.ts prüft client.allowActive zusätzlich bei
// jedem Request (Defense in Depth). Der Widerrufsmarker (B7) sorgt dafür, dass
// der Widerruf trotzdem nachgeholt wird, bevor eine Reaktivierung vorher
// ausgestellte Sessions wieder gültig machen könnte.
async function revokePortalSessions(contactIds: string[]): Promise<number> {
  let failed = 0;
  for (const contactId of contactIds) {
    try {
      await advanceSessionRevocation(connection, 'portal', contactId);
    } catch (e) {
      failed += 1;
      const cause = (e as Error).cause as Error | undefined;
      log.error(
        { contactId, err: (cause ?? (e as Error)).message },
        'gwg-expiry: Portal-Session-Widerruf nicht bestätigt (fail-closed)',
      );
    }
  }
  return failed;
}

// B7: Erst ein bestätigter Widerruf aller aktiven Kontakte löscht den Marker
// der Deaktivierung (Compare-and-Set auf den gelesenen Wert). Scheitert der
// Widerruf, die Kontaktabfrage oder das Löschen, bleibt der Marker stehen und
// der Fehlschlag zählt: Der Lauf scheitert am Ende, die BullMQ-Wiederholung und
// jeder spätere Lauf holen den Widerruf zuerst nach. Der Cutoff ist der
// Zeitpunkt des Widerrufs, nicht der Deaktivierung, und erfasst damit sicher
// jede vor dem Commit ausgestellte Session; wer sich nach einer zwischen-
// zeitlichen Reaktivierung angemeldet hat, meldet sich einmal neu an.
async function revokePendingPortalSessions(
  pending: PendingPortalSessionRevocation,
): Promise<number> {
  try {
    // S-01: Kontakte und Marker über die App-Rolle im SYSTEM-Kontext des Tenants.
    const contacts = await withSystemContext(pending.tenantId, (tx) =>
      tx.clientContact.findMany({
        where: { tenantId: pending.tenantId, clientId: pending.clientId, active: true },
        select: { id: true },
      }),
    );
    const failed = await revokePortalSessions(contacts.map((c) => c.id));
    if (failed > 0) return failed;
    await withSystemContext(pending.tenantId, (tx) =>
      clearPortalSessionRevocationPendingTx(tx, pending),
    );
    return 0;
  } catch (e) {
    log.error(
      { tenantId: pending.tenantId, clientId: pending.clientId, err: (e as Error).message },
      'gwg-expiry: Portal-Session-Widerruf nicht abgeschlossen, Marker bleibt (fail-closed)',
    );
    return 1;
  }
}

async function catchUpPendingPortalRevocations(tenantId: string | undefined): Promise<number> {
  // S-01: Offene Widerrufsmarker aller Tenants (nur IDs und Zeitpunkt) liest der
  // Owner-Client; der Widerruf je Marker läuft danach über die App-Rolle.
  const pending = await listPendingPortalSessionRevocations(prismaOwner, tenantId);
  let failed = 0;
  for (const entry of pending) {
    failed += await revokePendingPortalSessions(entry);
  }
  if (pending.length > 0) {
    log.info(
      { pending: pending.length, failed },
      'gwg-expiry: ausstehende Portal-Session-Widerrufe nachgeholt',
    );
  }
  return failed;
}

function titleForStage(stage: GwgExpiryStage, daysLeft: number, clientName: string): string {
  if (stage === 'STAGE3') {
    return `GwG-Prüfung abgelaufen — ${clientName} deaktiviert`;
  }
  return `GwG-Prüfung läuft in ${daysLeft} Tagen ab — ${clientName}`;
}

function bodyForStage(stage: GwgExpiryStage, risk: string | null): string {
  if (stage === 'STAGE3') {
    return 'Mandant kann keine neuen Vorgänge mehr starten. Bitte erneute Identifizierung anstoßen.';
  }
  const riskNote = risk ? ` Risiko: ${risk}.` : '';
  if (stage === 'STAGE2')
    return `Wiederholungsprüfung erforderlich — letzte Eskalationsstufe vor Ablauf.${riskNote}`;
  return `Wiederholungsprüfung in den nächsten 90 Tagen einplanen.${riskNote}`;
}

const ID_DOC_TYPE_LABELS: Readonly<Record<string, string>> = {
  ...GWG_ID_DOCUMENT_TYPE_LABELS,
  // Steht im Satz („Neuer … von … erforderlich“), dort trägt „Sonstiges“ nicht.
  SONSTIGES: 'Identifizierungsdokument',
};

function idDocTypeLabel(type: string): string {
  return ID_DOC_TYPE_LABELS[type] ?? type;
}
