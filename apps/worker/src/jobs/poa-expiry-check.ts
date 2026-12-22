// Ablaufkontrolle signierter Vollmachten: Warnung bis 30 Tage vor dem inklusiven
// Gültigkeitstag; EXPIRED erst am Folgetag. POA-LIFECYCLE-001.
//
// Ist das Vollmachtenmodul der Kanzlei abgeschaltet (poaMode OFF), läuft der
// Statuswechsel weiter; Hinweise entfallen, weil die verlinkten Seiten gesperrt
// sind. Dasselbe gilt für beendete und anonymisierte Mandate
// (CLIENT-MANDATE-LIFECYCLE-001). Eine gescheiterte Vollmacht oder Kanzlei hält
// die übrigen nicht auf; der Lauf scheitert danach (tenant-run.ts).

import { createWorker } from '../worker-factory';
import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { withSystemContext } from '@taxtronik/db';
import { isModeTenantModuleEnabled } from '@taxtronik/db/tenant-modules';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { connection, type ChecksJob } from '../queues';
import { log } from '../logger';
import { prismaOwner } from '../prisma-owner';
import { notify } from '../notify';
import { resolveClientWarningRecipientsTx } from '../notification-recipients';
import { berlinTodayUtcMidnight, formatBerlinDate, wholeDaysBetween } from '../date-util';
import { TenantRun } from '../tenant-run';

const evidence = new EvidenceService(new LocalTimestampAdapter());
const WARN_DAYS_SOON = 30;
const NO_NOTIFICATIONS = { soon: 0, expired: 0 };

async function processPoa(
  tenantId: string,
  poaId: string,
  todayMidnight: Date,
  moduleEnabled: boolean,
) {
  // S-01: über die App-Rolle im SYSTEM-Kontext des Tenants (RLS).
  return withSystemContext(tenantId, async (tx) => {
    // Serialize with revocation/other lifecycle changes and re-read after the lock.
    // Status, evidence, warning resolution and every notification commit together.
    await tx.$queryRaw`
      SELECT id FROM power_of_attorney
      WHERE id = ${poaId}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE
    `;
    const poa = await tx.powerOfAttorney.findFirst({
      where: { id: poaId, tenantId, status: 'SIGNED' },
      include: {
        client: {
          select: {
            name: true,
            mandateEndedAt: true,
            anonymizedAt: true,
            responsibilities: {
              where: { role: { in: ['HAUPTBEARBEITER', 'BERUFSTRAEGER'] } },
              select: { staffId: true },
            },
          },
        },
      },
    });
    if (!poa || poa.status !== 'SIGNED' || !poa.validUntil) return NO_NOTIFICATIONS;
    const daysLeft = wholeDaysBetween(todayMidnight, poa.validUntil);
    if (daysLeft > WARN_DAYS_SOON) return NO_NOTIFICATIONS;
    const isExpired = daysLeft < 0;

    // ACCESS-NOTIFICATION-RECIPIENT-001: historical assignments alone do not
    // establish an active recipient. Fall back only after the current access filter.
    // CLIENT-MANDATE-LIFECYCLE-001: Nach dem Mandatsende entsteht kein neuer Hinweis.
    const mandateOver = poa.client.mandateEndedAt != null || poa.client.anonymizedAt != null;
    const recipients =
      moduleEnabled && !mandateOver
        ? await resolveClientWarningRecipientsTx(tx, {
            tenantId,
            clientId: poa.clientId,
            staffIds: poa.client.responsibilities.map((entry) => entry.staffId),
          })
        : [];

    if (isExpired) {
      const updated = await tx.powerOfAttorney.updateMany({
        where: { id: poa.id, tenantId, status: 'SIGNED', validUntil: { lt: todayMidnight } },
        data: { status: 'EXPIRED' },
      });
      if (updated.count !== 1) return NO_NOTIFICATIONS;
      await resolveNotificationsTx(tx, {
        tenantId,
        resources: [{ resourceType: 'power_of_attorney', resourceId: poa.id }],
        kinds: ['POA_EXPIRY_SOON'],
      });
      await evidence.record(tx, {
        tenantId,
        actorType: 'SYSTEM',
        actorId: null,
        action: 'poa.expire',
        resourceType: 'power_of_attorney',
        resourceId: poa.id,
        before: { status: 'SIGNED' },
        after: { status: 'EXPIRED', validUntil: poa.validUntil },
      });
    }

    const title = isExpired
      ? `Vollmacht abgelaufen — ${poa.client.name}`
      : daysLeft === 0
        ? `Vollmacht läuft heute ab — ${poa.client.name}`
        : `Vollmacht läuft in ${daysLeft} Tag${daysLeft === 1 ? '' : 'en'} ab — ${poa.client.name}`;
    const body = `„${poa.subject}“ (${poa.signerName}), gültig bis ${formatBerlinDate(poa.validUntil)}.${
      isExpired ? ' Bitte bei Bedarf eine neue Vollmacht einholen.' : ''
    }`;
    await notify(
      tx,
      recipients.map((staffId) => ({
        tenantId,
        staffId,
        kind: isExpired ? ('POA_EXPIRED' as const) : ('POA_EXPIRY_SOON' as const),
        title,
        body,
        href: `/staff/poa/${poa.id}`,
        resourceType: 'power_of_attorney',
        resourceId: poa.id,
      })),
    );
    return isExpired
      ? { soon: 0, expired: recipients.length }
      : { soon: recipients.length, expired: 0 };
  });
}

export const poaExpiryWorker = createWorker<ChecksJob>(
  JOB_QUEUES.poaExpiry.name,
  async (job) => {
    // S-01: Die mandantenübergreifende Tenant-Liste (nur IDs) liest der Owner-Client.
    const tenantIds = job.data.tenantId
      ? [job.data.tenantId]
      : (await prismaOwner.tenant.findMany({ select: { id: true } })).map((tenant) => tenant.id);
    let soon = 0;
    let expired = 0;
    const run = new TenantRun('poa-expiry-check');
    await run.forEachTenant(tenantIds, async (tenantId) => {
      const now = new Date();
      const todayMidnight = berlinTodayUtcMidnight(now);
      const soonCutoff = new Date(now.getTime() + WARN_DAYS_SOON * 24 * 60 * 60 * 1000);
      const { candidates, moduleEnabled } = await withSystemContext(tenantId, async (tx) => ({
        candidates: await tx.powerOfAttorney.findMany({
          where: { tenantId, status: 'SIGNED', validUntil: { not: null, lte: soonCutoff } },
          select: { id: true },
        }),
        moduleEnabled: await isModeTenantModuleEnabled(tx, tenantId, 'poa'),
      }));
      for (const candidate of candidates) {
        const result = await run.step(
          { tenantId, poaId: candidate.id },
          () => processPoa(tenantId, candidate.id, todayMidnight, moduleEnabled),
          'Vollmacht fehlgeschlagen',
        );
        if (!result.ok) continue;
        soon += result.value.soon;
        expired += result.value.expired;
      }
    });
    log.info({ soon, expired }, 'poa-expiry: done');
    run.throwIfFailed();
    return { soon, expired };
  },
  { connection, concurrency: 1 },
);
