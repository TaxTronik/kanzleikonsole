import type { TxClient } from '@taxtronik/db';
import { ActionError } from '@/server/actions/action-error';

/** Der Mandant hat keine gültige GwG-Freigabe; die Meldung ist UI-tauglich. */
export class GwgReviewPendingError extends ActionError {
  constructor() {
    super(
      'Die GwG-Prüfung dieses Mandanten steht aus. Dokumente lassen sich erst nach der ' +
        'GwG-Freigabe ablegen.',
    );
    this.name = 'GwgReviewPendingError';
  }
}

/**
 * Fachkatalog: GWG-ACTIVATION-GATE-001
 * Sagt vor dem Speichern, was die Datenbank beim Anlegen des Dokuments entschiede
 * (app.enforce_client_active_for_document); durchgesetzt wird die Schranke weiterhin nur dort.
 * Ohne diese Vorprüfung fiel die Ablehnung erst nach dem Object-Write, bei geschützten
 * Dokumenten also mit einer unlöschbaren Datei. Zugriff und Existenz prüft der Aufrufer.
 */
export async function assertDocumentReleaseTx(
  tx: TxClient,
  input: { clientId: string; classification: string },
): Promise<void> {
  const { clientId } = input;
  const client = await tx.client.findFirst({
    where: { id: clientId },
    select: { allowActive: true },
  });
  if (client?.allowActive) return;
  if (input.classification === 'GWG_EVIDENCE' && (await hasOpenGwgProcessTx(tx, clientId))) return;
  throw new GwgReviewPendingError();
}

/** Offene Einladung oder Prüfung: Nur dann nimmt die Datenbank Nachweise vor der Freigabe an. */
async function hasOpenGwgProcessTx(tx: TxClient, clientId: string): Promise<boolean> {
  const invite = await tx.gwgOnboardingInvite.findFirst({
    where: { clientId, status: { in: ['PENDING', 'STARTED'] }, expiresAt: { gt: new Date() } },
    select: { id: true },
  });
  if (invite) return true;
  const check = await tx.gwgCheck.findFirst({
    where: { clientId, status: { in: ['DRAFT', 'IN_REVIEW'] }, destroyedAt: null },
    select: { id: true },
  });
  return check !== null;
}
