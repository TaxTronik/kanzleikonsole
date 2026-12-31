import { withTenantContext } from '@taxtronik/db';
import { canStaffReviewGwgTx } from '@/server/gwg/professional-review';
import { findCleanGwgEvidenceDocumentsTx } from '@/server/gwg/evidence-documents';
import { isPrivacyConfigComplete, readPrivacyConfigTx } from '@/server/privacy/notice';
import { isDestroyedGwgInvite } from '@/server/gwg-onboarding/invite-availability';
import { loadMailDeliveryTx } from '@/server/mail/delivery-status';

export async function loadGwgPageData({
  tenantId,
  clientId,
  staffId,
}: {
  tenantId: string;
  clientId: string;
  staffId: string;
}) {
  // Vor dem ersten Lesen: Eine danach gespeicherte Änderung kann diesem Stand fehlen.
  const loadedAt = Date.now();
  return await withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, async (tx) => {
    const client = await tx.client.findUnique({ where: { id: clientId } });
    if (!client) return null;
    const [check, clientDocuments, allInvites, contacts, canVerify, checkHistory] =
      await Promise.all([
        tx.gwgCheck.findFirst({
          where: { clientId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: {
            beneficialOwners: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
            representatives: { orderBy: [{ position: 'asc' }, { id: 'asc' }] },
            idDocuments: {
              orderBy: { createdAt: 'asc' },
              include: {
                document: {
                  select: {
                    id: true,
                    title: true,
                    createdAt: true,
                    tenantId: true,
                    clientId: true,
                    classification: true,
                    deletedAt: true,
                    gwgDestructionRequestedAt: true,
                    gwgDestroyedAt: true,
                    versions: {
                      orderBy: { versionNo: 'desc' },
                      take: 1,
                      select: { scanStatus: true, scanCompletedAt: true },
                    },
                  },
                },
              },
            },
          },
        }),
        findCleanGwgEvidenceDocumentsTx(tx, {
          tenantId,
          clientId,
          // Kleine Startmenge für schnelle GwG-Seite; der Dateimanager
          // durchsucht ältere Belege bei Eingabe serverseitig vollständig.
          limit: 50,
        }),
        tx.gwgOnboardingInvite.findMany({
          where: { clientId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: { gwgCheck: { select: { destroyedAt: true } } },
        }),
        tx.clientContact.findMany({
          where: { clientId, active: true },
          select: { id: true, fullName: true, email: true, role: true },
          orderBy: { fullName: 'asc' },
        }),
        canStaffReviewGwgTx(tx, { tenantId, clientId, staffId }),
        tx.gwgCheck.findMany({
          where: { clientId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            status: true,
            changeScope: true,
            predecessorCheckId: true,
            createdAt: true,
            reviewSubmittedAt: true,
            verifiedAt: true,
            destroyedAt: true,
          },
        }),
      ]);
    const invites = allInvites.filter((invite) => !isDestroyedGwgInvite(invite));
    // F-08: Zustellstatus der Einladungsmail je Einladung.
    const inviteMail = await loadMailDeliveryTx(tx, {
      resourceType: 'gwg_onboarding_invite',
      resourceIds: invites.map((invite) => invite.id),
    });
    // C4: Zustellstatus der Begrüßungsmail nach der Freischaltung (an der
    // freigebenden Prüfung; nur die Erstfreigabe löst sie aus).
    const activationMail = await loadMailDeliveryTx(tx, {
      resourceType: 'gwg_check',
      resourceIds: checkHistory.map((entry) => entry.id),
    });
    return {
      loadedAt,
      tenantId,
      client,
      check,
      clientDocuments,
      invites,
      latestInviteId: allInvites[0]?.id ?? null,
      inviteMail,
      // Jüngste Prüfung mit Begrüßungsmail (checkHistory ist absteigend sortiert).
      activationMail:
        checkHistory
          .map((entry) => activationMail.get(entry.id))
          .find((summaries) => summaries && summaries.length > 0) ?? [],
      contacts,
      canVerify,
      checkHistory,
      privacyComplete: isPrivacyConfigComplete(await readPrivacyConfigTx(tx, tenantId)),
    };
  });
}

export type GwgPageData = NonNullable<Awaited<ReturnType<typeof loadGwgPageData>>>;
export type GwgPageCheck = NonNullable<GwgPageData['check']>;
