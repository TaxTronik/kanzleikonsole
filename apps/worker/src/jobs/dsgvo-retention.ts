// =============================================================================
// DSGVO-Retention-Worker
//
// Setzt die maximalen Aufbewahrungsfristen aus docs/compliance/dsgvo-konzept.md
// (Abschnitt 2.2) durch — automatische Löschung/Pseudonymisierung von
// personenbezogenen Daten:
//
//   - notification          → 1 Jahr nach Erstellung  (löschen)
//   - tax_deadline_notification_history → max. 1 Jahr nach Archivierung
//                             (pseudonymen technischen Nachweis löschen)
//   - phone_note            → 3 Jahre nach Erstellung  (löschen)
//   - client_contact.lastLoginAt → 2 Jahre nach letztem Login (Feld nullen,
//                             Kontakt selbst bleibt — nur der Zeitstempel ist
//                             das personenbezogene Datum)
//   - request (+ response)  → grundsätzlich 6 Jahre; bei referenzierten
//                             GoBD-Dokumenten gilt die längste zugehörige
//                             Dokumenttyp-Frist (6, 8 oder 10 Jahre).
//                             Rechnungen werden acht Jahre aufbewahrt.
//
// Request-Löschung: RequestResponse hängt per onDelete:Cascade am Request und
// geht automatisch mit. Das referenzierte Dokument bleibt (eigene Object-Lock-
// Retention). tax_deadline.request_id und form_submission.request_id sind lose
// Spalten ohne FK — sie würden sonst verwaisen, daher werden sie pro Batch in
// derselben Transaktion zuerst genullt. Bei einer bereits terminalisierten
// Auto-Benachrichtigung ist tax_deadline.request_id schon leer; ihre stabile
// Herkunft wird vor dem Request-Delete über request.tax_deadline_id aufgelöst.
//
// Fristen leap-year-korrekt über setFullYear (nicht n*365 Tage). Bei den
// Request-Klassen zählt das Kalenderjahr des Ankers in Europe/Berlin
// (@taxtronik/config/retention-calendar, wie die übrigen Aufbewahrungspfade).
// Idempotent: doppelte Ausführung pro Tag ist ein no-op (zweiter Lauf findet
// nichts mehr jenseits des Cutoffs). prismaOwner, weil systemweite Wartung
// über alle Tenants (wie magic-link-cleanup) — bewusst BYPASSRLS. S-01: Die
// Purge-Funktion app.purge_tax_deadline_request_links darf nur der Owner
// ausführen, und auf tax_deadline_notification_history hat die App-Rolle keine
// Rechte.
//
// Audit-Nachweis: Datenvernichtung braucht einen Vernichtungsvermerk in der
// Hash-Chain (Art. 5 Abs. 2 — analog gwg.check.destroy: nur Zähler, keine
// Personendaten). Die Löschungen laufen daher PRO TENANT; hat ein Lauf für
// einen Tenant etwas vernichtet, schreibt er EIN zusammenfassendes Event
// 'dsgvo.retention.run' (Zähler je Datenklasse + Cutoffs) in dessen Chain.
// Läufe ohne Treffer schreiben kein Event (kein tägliches Chain-Rauschen).
// Bricht ein Schritt ab, hält das Event die bis dahin committeten Löschungen
// fest (`aborted: true`). Die übrigen Tenants laufen weiter; der Job scheitert
// danach, damit der Abbruch in Queue-Status und Logs sichtbar bleibt.
// =============================================================================

import { createWorker } from '../worker-factory';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { dueRetentionAnchorCutoff } from '@taxtronik/config/retention-calendar';
import { Prisma } from '@prisma/client';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { connection, type ChecksJob } from '../queues';
import { log } from '../logger';
import { prismaOwner } from '../prisma-owner';
import { withWorkerTenantContext } from '../tenant-context';

// RF-8: record() braucht nur den Tx — gleiches Muster wie poa-expiry-check.ts.
const evidence = new EvidenceService(new LocalTimestampAdapter());

const NOTIFICATION_RETENTION_YEARS = 1;
const PHONE_NOTE_RETENTION_YEARS = 3;
const LAST_LOGIN_RETENTION_YEARS = 2;
const REQUEST_RETENTION_YEARS = 6;
const REQUEST_GOBD_INVOICE_RETENTION_YEARS = 8;
const REQUEST_GOBD_LONG_RETENTION_YEARS = 10;
const REQUEST_PURGE_BATCH = 500;

/** Datum vor `years` Jahren (schaltjahr-korrekt). Für Fristen OHNE
 *  Kalenderjahres-Anker (Notifications, Phone-Notes, lastLoginAt). */
function yearsAgo(years: number): Date {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  return d;
}

/**
 * Cutoff für aufbewahrungspflichtige Requests: § 147 Abs. 4 AO — die Frist
 * beginnt mit SCHLUSS DES maßgeblichen KALENDERJAHRES. Ein terminal
 * abgeschlossener Vorgang aus dem Jahr Y ist bis 31.12.(Y+years)
 * aufzubewahren und erst ab dem 1.1.(Y+years+1) löschbar.
 *
 * DSGVO-OPERATIONAL-RETENTION-001: Das Jahr Y des Ankers (closedAt, updatedAt,
 * jüngste Antwort) zählt in Europe/Berlin, wie bei den übrigen
 * Aufbewahrungspfaden. Ein Abschluss am 31.12. ab 23:00 UTC liegt in Berlin
 * bereits im Folgejahr und bleibt ein Jahr länger. Die Freigabe erfolgt
 * unverändert am 1. Januar um 00:00 UTC.
 */
function requestPurgeCutoff(years: number): Date {
  return dueRetentionAnchorCutoff(new Date(), years);
}

function linkedDocument(where: Prisma.DocumentWhereInput): Prisma.RequestWhereInput {
  return { responses: { some: { document: where } } };
}

// Der explizite Datei-Typ hat Vorrang vor der Carrier-Klassifikation. Eigene
// GoBD-Typen tragen als Carrier z. B. GOBD_TAX, können fachlich aber sechs oder
// acht Jahre haben. Nur Altbestand ohne documentTypeId fällt auf das Enum zurück.
const GOBD_EIGHT_YEAR_LINKED: Prisma.RequestWhereInput = linkedDocument({
  OR: [
    { documentType: { tier: 'GOBD', retentionYears: REQUEST_GOBD_INVOICE_RETENTION_YEARS } },
    { documentTypeId: null, classification: 'GOBD_INVOICE' },
  ],
});

const GOBD_TEN_YEAR_LINKED: Prisma.RequestWhereInput = linkedDocument({
  OR: [
    {
      documentType: {
        tier: 'GOBD',
        // Fail-safe für Alt-/Übergangsbestand: Ein GoBD-Typ ohne gepflegte
        // Frist wird nicht vorzeitig gelöscht.
        OR: [{ retentionYears: REQUEST_GOBD_LONG_RETENTION_YEARS }, { retentionYears: null }],
      },
    },
    {
      documentTypeId: null,
      classification: { in: ['GOBD_CONTRACT', 'GOBD_TAX'] },
    },
  ],
});

function terminalRequestAndResponsesBefore(cutoff: Date): Prisma.RequestWhereInput {
  return {
    // DSGVO-OPERATIONAL-RETENTION-001: these new evidentiary aggregates need
    // their own reviewed retention decision; a generic request purge must not
    // silently delete, detach or reset a personal answer or campaign snapshot.
    clientInteraction: { is: null },
    yearEndCampaignEntry: { is: null },
    status: { in: ['CLOSED', 'CANCELLED'] },
    OR: [
      { closedAt: { lt: cutoff } },
      // CANCELLED-Altbestand besitzt teils kein closedAt. updatedAt ist dann
      // der konservative Ersatz für das Abbruchdatum.
      { closedAt: null, updatedAt: { lt: cutoff } },
    ],
    // Eine später eingegangene Antwort darf nicht anhand des älteren
    // Abschluss-/Abbruchdatums zu früh mitgelöscht werden.
    responses: { none: { createdAt: { gte: cutoff } } },
  };
}

const SIX_YEAR_BUCKET: Prisma.RequestWhereInput = {
  // Ein expliziter GoBD-6-Jahres-Typ läuft zusammen mit Anforderungen ohne
  // GoBD-Bezug; nur die längeren Klassen werden hier ausgeschlossen.
  NOT: { OR: [GOBD_EIGHT_YEAR_LINKED, GOBD_TEN_YEAR_LINKED] },
};

const EIGHT_YEAR_BUCKET: Prisma.RequestWhereInput = {
  ...GOBD_EIGHT_YEAR_LINKED,
  // Bei mehreren Anhängen gewinnt immer die längste einschlägige Frist.
  NOT: GOBD_TEN_YEAR_LINKED,
};

const TEN_YEAR_BUCKET: Prisma.RequestWhereInput = {
  ...GOBD_TEN_YEAR_LINKED,
};

/**
 * Löscht Requests (Cascade auf responses) in Batches. Tax-Deadline-Verweise
 * werden vorher genullt. Bei Formularen bleibt bzw. entsteht dagegen bewusst
 * ein nicht auflösbarer request_id-Tombstone: PENDING/DRAFT darf nach der
 * Retention eines terminalen Requests niemals wieder als stand-alone offen
 * erscheinen. Portal, Actions und SQL-Discard behandeln den fehlenden
 * expliziten Request deshalb einheitlich fail-closed.
 *
 * Jeder Batch committet für sich. `onDeleted` erhält deshalb die Zahl je Batch,
 * damit der Vernichtungsvermerk auch bei einem späteren Abbruch stimmt.
 */
async function purgeRequests(
  tenantId: string,
  where: Prisma.RequestWhereInput,
  onDeleted: (count: number) => void,
): Promise<void> {
  for (;;) {
    const batch = await prismaOwner.request.findMany({
      where,
      select: { id: true },
      take: REQUEST_PURGE_BATCH,
    });
    if (batch.length === 0) break;
    const ids = batch.map((r) => r.id);
    const deletedCount = await prismaOwner.$transaction(async (tx) => {
      // Portal-Formularaktionen sperren Submission → Request. Dieselbe
      // Reihenfolge verhindert einen Deadlock, wenn Retention und ein letzter
      // Portalzugriff gleichzeitig laufen. Sowohl der explizite request_id-
      // Link als auch der ältere Request-Rücklink werden berücksichtigt.
      await tx.$queryRaw(
        Prisma.sql`
          SELECT submission."id"
            FROM "form_submission" AS submission
           WHERE submission."request_id" IN (
                   ${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}
                 )
              OR submission."id" IN (
                   SELECT request."form_submission_id"
                     FROM "request" AS request
                    WHERE request."id" IN (
                            ${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}
                          )
                      AND request."form_submission_id" IS NOT NULL
                 )
           ORDER BY submission."id"
           FOR UPDATE
        `,
      );
      // Fail-closed gegen neue Antworten zwischen Kandidatensuche und Delete:
      // der FK-Check einer Response benötigt einen kollidierenden Key-Share-
      // Lock und wartet, bis diese Transaktion abgeschlossen ist.
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "request" WHERE "id" IN (${Prisma.join(
          ids.map((id) => Prisma.sql`${id}::uuid`),
        )}) FOR UPDATE`,
      );

      const stillEligible = await tx.request.findMany({
        where: { AND: [where, { id: { in: ids } }] },
        // Die Request-Zeilen sind bereits FOR UPDATE gesperrt. Damit ist auch
        // taxDeadlineId bis zum Delete stabil und kann eine zuvor vom Worker
        // nach ORPHANED entkoppelte Deadline weiterhin sicher identifizieren.
        select: { id: true, taxDeadlineId: true },
      });
      const eligibleIds = stillEligible.map((r) => r.id);
      if (eligibleIds.length === 0) return 0;
      const eligibleTaxDeadlineIds = Array.from(
        new Set(
          stillEligible
            .map((request) => request.taxDeadlineId)
            .filter((id): id is string => typeof id === 'string'),
        ),
      );

      // Pointer-Zeilen und bereits ORPHANED gewordene Ursprungszeilen werden
      // in fester Reihenfolge gesperrt. So kann zwischen Recheck,
      // Neutralisierung und Request-Delete weder ein Worker-Abschluss noch
      // eine neue Verknüpfung denselben Deadline-Zustand umhängen.
      const originDeadlineFilter =
        eligibleTaxDeadlineIds.length > 0
          ? Prisma.sql`OR deadline."id" IN (${Prisma.join(
              eligibleTaxDeadlineIds.map((id) => Prisma.sql`${id}::uuid`),
            )})`
          : Prisma.sql``;
      await tx.$queryRaw(
        Prisma.sql`
          SELECT deadline."id"
            FROM "tax_deadline" AS deadline
           WHERE deadline."request_id" IN (
                   ${Prisma.join(eligibleIds.map((id) => Prisma.sql`${id}::uuid`))}
                 )
              ${originDeadlineFilter}
           ORDER BY deadline."id"
           FOR UPDATE
        `,
      );

      // TAX-DEADLINE-AUTOREQUEST-001: Beim DSGVO-Purge verschwindet die
      // fachliche Request-Verknuepfung. Der davon getrennte technische
      // Benachrichtigungszustand muss in derselben Transaktion neutralisiert
      // werden; sonst bliebe eine Provider-Aussage ohne Bezugsobjekt stehen.
      // Neutralisiert werden noch bestehende technische Pointer und bereits
      // terminal nach ORPHANED gelöste Ursprungszeilen: Request.taxDeadlineId
      // bewahrt bis zum Purge die stabile Herkunft; nur dieser explizite
      // Zustand wird über die asymmetrische Relation neutralisiert.
      // Der Unlink-Trigger akzeptiert die vollständige Neutralisierung nur mit
      // expliziter Purge-Freigabe unter dem Tabellen-Owner. Die Worker-
      // Verbindung ist seit S-01 kein Superuser mehr; die SECURITY-DEFINER-
      // Funktion setzt Freigabe und Identität nur für genau dieses UPDATE.
      // Ein laufender UNKNOWN-Versandclaim bleibt auch dann fail-closed gesperrt.
      const [neutralizedDeadlines] = await tx.$queryRaw<Array<{ count: number }>>(
        Prisma.sql`
          SELECT app.purge_tax_deadline_request_links(
                   ${tenantId}::uuid,
                   ${eligibleIds}::uuid[],
                   ${eligibleTaxDeadlineIds}::uuid[]
                 ) AS "count"
        `,
      );
      if ((neutralizedDeadlines?.count ?? 0) < eligibleTaxDeadlineIds.length) {
        // Jede stabile Auto-Request-Herkunft muss vor dem Delete entweder als
        // Pointer- oder als ORPHANED-Zeile vollständig neutralisiert worden
        // sein. Bei inkonsistentem Altbestand wird der gesamte Batch
        // zurückgerollt, statt die letzte Zuordnung zur Versandhistorie zu
        // vernichten.
        throw new Error('RETENTION_TAX_DEADLINE_NEUTRALIZATION_CHANGED');
      }
      if (eligibleTaxDeadlineIds.length > 0) {
        const neutralizedOrigins = await tx.taxDeadline.findMany({
          where: { id: { in: eligibleTaxDeadlineIds } },
          select: {
            id: true,
            requestId: true,
            autoRequestNotificationStatus: true,
            autoRequestNotificationAttemptCount: true,
            autoRequestNotificationLastAttemptAt: true,
            autoRequestNotificationNextAttemptAt: true,
            autoRequestNotificationAcceptedAt: true,
            autoRequestNotificationLastError: true,
            autoRequestNotificationEscalatedAt: true,
          },
        });
        const originById = new Map(neutralizedOrigins.map((deadline) => [deadline.id, deadline]));
        const everyStableOriginNeutralized = eligibleTaxDeadlineIds.every((deadlineId) => {
          const deadline = originById.get(deadlineId);
          return (
            deadline?.requestId === null &&
            deadline.autoRequestNotificationStatus === 'NOT_REQUIRED' &&
            deadline.autoRequestNotificationAttemptCount === 0 &&
            deadline.autoRequestNotificationLastAttemptAt === null &&
            deadline.autoRequestNotificationNextAttemptAt === null &&
            deadline.autoRequestNotificationAcceptedAt === null &&
            deadline.autoRequestNotificationLastError === null &&
            deadline.autoRequestNotificationEscalatedAt === null
          );
        });
        if (!everyStableOriginNeutralized) {
          // Ein aggregierter Update-Count kann einen verfehlten Ursprung durch
          // eine zusätzlich aktualisierte Legacy-Pointer-Zeile verdecken. Erst
          // der vollständige Nachzustand jedes stabilen Origins autorisiert den
          // anschließenden Request-Delete.
          throw new Error('RETENTION_TAX_DEADLINE_NEUTRALIZATION_CHANGED');
        }
      }
      // Legacy-Submissions besaßen teils nur den Rücklink
      // request.form_submission_id. Vor dem Delete wird deterministisch eine
      // der gelöschten UUIDs als Tombstone übernommen; ein schon vorhandener
      // expliziter request_id bleibt unverändert.
      await tx.$queryRaw(
        Prisma.sql`
          WITH purged_form_links AS (
            SELECT "form_submission_id",
                   min("id"::text)::uuid AS "request_id"
              FROM "request"
             WHERE "id" IN (${Prisma.join(eligibleIds.map((id) => Prisma.sql`${id}::uuid`))})
               AND "form_submission_id" IS NOT NULL
             GROUP BY "form_submission_id"
          )
          UPDATE "form_submission" AS submission
             SET "request_id" = links."request_id"
            FROM purged_form_links AS links
           WHERE submission."id" = links."form_submission_id"
             AND submission."request_id" IS NULL
          RETURNING submission."id"
        `,
      );
      const deleted = await tx.request.deleteMany({
        where: { AND: [where, { id: { in: eligibleIds } }] },
      });
      if (deleted.count !== eligibleIds.length) {
        // Ein verknüpfter Dokumenttyp kann sich trotz Request-Row-Lock ändern.
        // Dann alles zurückrollen statt Referenzen zu nullen oder zu früh zu löschen.
        throw new Error('RETENTION_RECHECK_CHANGED');
      }
      return deleted.count;
    });
    onDeleted(deletedCount);
    if (batch.length < REQUEST_PURGE_BATCH) break;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const dsgvoRetentionWorker = createWorker<ChecksJob>(
  JOB_QUEUES.dsgvoRetention.name,
  async (job) => {
    const notifCutoff = yearsAgo(NOTIFICATION_RETENTION_YEARS);
    const phoneCutoff = yearsAgo(PHONE_NOTE_RETENTION_YEARS);
    const loginCutoff = yearsAgo(LAST_LOGIN_RETENTION_YEARS);
    const requestCutoff = requestPurgeCutoff(REQUEST_RETENTION_YEARS);
    const requestGobdInvoiceCutoff = requestPurgeCutoff(REQUEST_GOBD_INVOICE_RETENTION_YEARS);
    const requestGobdLongCutoff = requestPurgeCutoff(REQUEST_GOBD_LONG_RETENTION_YEARS);

    const tenantIds = job.data.tenantId
      ? [job.data.tenantId]
      : (await prismaOwner.tenant.findMany({ select: { id: true } })).map((t) => t.id);

    const failures: Array<{ tenantId: string; error: unknown }> = [];

    for (const tenantId of tenantIds) {
      // Die Schritte committen einzeln. Die Zähler wachsen deshalb mit jedem
      // Schritt, damit der Vermerk auch nach einem Abbruch den Stand trägt.
      const counts = {
        notificationsDeleted: 0,
        taxDeadlineNotificationHistoryDeleted: 0,
        phoneNotesDeleted: 0,
        lastLoginCleared: 0,
        requestsDeletedSixYear: 0,
        requestsDeletedEightYear: 0,
        requestsDeletedTenYear: 0,
      };
      let failure: { error: unknown } | null = null;
      try {
        const notifications = await prismaOwner.notification.deleteMany({
          where: { tenantId, createdAt: { lt: notifCutoff } },
        });
        counts.notificationsDeleted = notifications.count;
        const taxDeadlineNotificationHistory =
          await prismaOwner.taxDeadlineNotificationHistory.deleteMany({
            // TAX-DEADLINE-AUTOREQUEST-001: Der beim Rematerialisieren bewusst
            // pseudonym gehaltene technische Versandnachweis ist kein
            // Dauerarchiv. Maximal ein Jahr nach archivedAt wird er strikt
            // tenantgebunden entfernt.
            where: { tenantId, archivedAt: { lt: notifCutoff } },
          });
        counts.taxDeadlineNotificationHistoryDeleted = taxDeadlineNotificationHistory.count;
        const phoneNotes = await prismaOwner.phoneNote.deleteMany({
          where: { tenantId, createdAt: { lt: phoneCutoff } },
        });
        counts.phoneNotesDeleted = phoneNotes.count;
        const lastLogins = await prismaOwner.clientContact.updateMany({
          where: { tenantId, lastLoginAt: { lt: loginCutoff } },
          data: { lastLoginAt: null },
        });
        counts.lastLoginCleared = lastLogins.count;

        // Requests werden nach der längsten Frist ihrer verknüpften Datei-Typen
        // klassifiziert. Der Response-Cutoff verhindert, dass eine jüngere
        // Antwort zusammen mit einem alten Request vorzeitig gelöscht wird.
        await purgeRequests(
          tenantId,
          {
            tenantId,
            AND: [terminalRequestAndResponsesBefore(requestCutoff), SIX_YEAR_BUCKET],
          },
          (count) => {
            counts.requestsDeletedSixYear += count;
          },
        );
        await purgeRequests(
          tenantId,
          {
            tenantId,
            AND: [terminalRequestAndResponsesBefore(requestGobdInvoiceCutoff), EIGHT_YEAR_BUCKET],
          },
          (count) => {
            counts.requestsDeletedEightYear += count;
          },
        );
        await purgeRequests(
          tenantId,
          {
            tenantId,
            AND: [terminalRequestAndResponsesBefore(requestGobdLongCutoff), TEN_YEAR_BUCKET],
          },
          (count) => {
            counts.requestsDeletedTenYear += count;
          },
        );
      } catch (error) {
        failure = { error };
      }
      const totalAffected = Object.values(counts).reduce((a, b) => a + b, 0);

      // Vernichtungsvermerk: ein Event pro Lauf+Tenant. Nachgelagert (nicht in
      // einer Tx mit den Löschungen): purgeRequests ist über mehrere Batch-Txen
      // verteilt, die Zähler stehen erst nach Abschluss fest. Auch nach einem
      // Abbruch: Die bis dahin committeten Löschungen brauchen ihren Vermerk.
      if (totalAffected > 0) {
        const aborted = failure !== null;
        try {
          await withWorkerTenantContext(tenantId, async (tx) => {
            await evidence.record(tx, {
              tenantId,
              actorType: 'SYSTEM',
              actorId: null,
              action: 'dsgvo.retention.run',
              resourceType: 'tenant',
              resourceId: tenantId,
              after: {
                ...counts,
                ...(aborted ? { aborted: true } : {}),
                notifCutoff: notifCutoff.toISOString(),
                taxDeadlineNotificationHistoryCutoff: notifCutoff.toISOString(),
                phoneCutoff: phoneCutoff.toISOString(),
                loginCutoff: loginCutoff.toISOString(),
                requestCutoff: requestCutoff.toISOString(),
                requestGobdInvoiceCutoff: requestGobdInvoiceCutoff.toISOString(),
                requestGobdLongCutoff: requestGobdLongCutoff.toISOString(),
              },
            });
          });
        } catch (auditError) {
          // Löschungen ohne Vermerk: mit Zählern loggen. Der Abbruch der
          // Löschschritte bleibt, falls vorhanden, die gemeldete Ursache.
          log.error(
            { tenantId, ...counts, err: errorMessage(auditError) },
            'dsgvo-retention: Vernichtungsvermerk nicht geschrieben',
          );
          failure ??= { error: auditError };
        }
      }

      if (failure) {
        failures.push({ tenantId, error: failure.error });
        log.error(
          { tenantId, ...counts, err: errorMessage(failure.error) },
          'dsgvo-retention: Tenant abgebrochen',
        );
        continue;
      }

      log.info(
        {
          tenantId,
          ...counts,
          notifCutoff: notifCutoff.toISOString(),
          taxDeadlineNotificationHistoryCutoff: notifCutoff.toISOString(),
          phoneCutoff: phoneCutoff.toISOString(),
          loginCutoff: loginCutoff.toISOString(),
          requestCutoff: requestCutoff.toISOString(),
          requestGobdInvoiceCutoff: requestGobdInvoiceCutoff.toISOString(),
          requestGobdLongCutoff: requestGobdLongCutoff.toISOString(),
        },
        'dsgvo-retention',
      );
    }

    // Alle Tenants sind bearbeitet. Ein Abbruch darf den Lauf nicht als
    // erfolgreich abschließen (wie gwg-expiry-check).
    if (failures.length > 0) {
      throw new Error(
        `dsgvo-retention: ${failures.length} von ${tenantIds.length} Tenants fehlgeschlagen (${failures
          .map(({ tenantId, error }) => `${tenantId}: ${errorMessage(error)}`)
          .join('; ')})`,
        { cause: failures[0]!.error },
      );
    }
  },
  { connection },
);
