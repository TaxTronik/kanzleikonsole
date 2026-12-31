import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';

// =============================================================================
// Zuordnung Upload → GwG-Einladung (Review-Finding D-08)
//
// Einzige Quelle ist der Fremdschlüssel document.gwg_onboarding_invite_id. Der
// Upload setzt ihn beim Eintrag der ungeprüften Version (PENDING); CLEAN setzt
// der Worker, wenn er sie geprüft und abgelegt hat. Verwendbar ist ein Upload
// erst danach. Für den Gast bestimmt app.gwg_guest_document_ids diese Menge.
//
// Upload, Verwerfen und Vernichtung pflegen zusätzlich die JSON-Liste
// gwg_onboarding_invite.uploaded_document_ids. Gelesen wird sie nicht; sie hält
// einen App-Rollback auf das vorige Release möglich (Expand/Contract,
// docs/operations/release.md).
// =============================================================================

/** Finalisierter Upload; immer zusammen mit `gwgOnboardingInviteId` verwenden. */
const FINALIZED_INVITE_UPLOAD = {
  versions: { some: { scanStatus: 'CLEAN' } },
} satisfies Prisma.DocumentWhereInput;

/**
 * Hochgeladene Unterlagen einer Einladung für die Kanzleiansicht. Vernichtete
 * Belege bleiben aus: Die Vernichtung einer GwG-Prüfung leert die JSON-Liste
 * ihrer Einladungen, die Ansicht zeigte danach keine Einträge; der
 * Fremdschlüssel bleibt dagegen auch an vernichteten Belegen stehen.
 */
export function loadInviteUploadedDocumentsTx(
  tx: TxClient,
  input: { clientId: string; inviteId: string },
) {
  return tx.document.findMany({
    where: {
      clientId: input.clientId,
      gwgOnboardingInviteId: input.inviteId,
      gwgDestroyedAt: null,
      ...FINALIZED_INVITE_UPLOAD,
    },
    select: { id: true, title: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });
}
