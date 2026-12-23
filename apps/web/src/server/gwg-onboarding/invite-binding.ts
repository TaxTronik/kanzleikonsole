import type { TxClient } from '@taxtronik/db';
import { lockGwgCheckLifecycleTx } from '@/server/gwg/reverification';
import { gwgInviteBlocker, type GwgInviteBlocker } from './invite-availability';
import {
  gwgInviteClientBaselineHash,
  gwgInviteDraftRevisionHash,
  hasRunningMandateTx,
  loadGwgInviteClientBaselineTx,
  loadLatestGwgInviteDraftTx,
} from './invite-draft-revision';

export type GwgInviteBindingResult =
  | {
      ok: true;
      gwgCheckId: string | null;
      boundCheckRevision: string | null;
      boundClientRevision: string | null;
    }
  | { ok: false; error: string; errorCode: 'CONFLICT' };

/** Die Seite bietet Einladungen nur an, wo sie möglich sind: Jede Abweisung ist ein alter Stand. */
function outdated(error: string): GwgInviteBindingResult {
  return { ok: false, error, errorCode: 'CONFLICT' };
}

const INVITE_NOT_SENT = 'Es wurde keine Einladung versendet; der aktuelle Stand wird nachgeladen.';

const NO_DRAFT = `Es gibt keinen aktuellen bearbeitbaren GwG-Entwurf. ${INVITE_NOT_SENT} Bitte zuerst einen neuen Prüfzyklus starten.`;
const BLOCKED: Record<GwgInviteBlocker, string> = {
  MANDATE_ENDED: `Das Mandat ist beendet. Eine GwG-Einladung setzt ein laufendes Mandat voraus. ${INVITE_NOT_SENT}`,
  DESTROYED: `Die letzte GwG-Prüfung wurde vernichtet. ${INVITE_NOT_SENT} Bitte zuerst eine neue Prüfung beginnen.`,
  IN_REVIEW: `Die GwG-Prüfung wurde inzwischen zur Freigabe eingereicht. ${INVITE_NOT_SENT} Änderungen müssen sie zuerst wieder in den Entwurf zurücksetzen.`,
  CLOSED: NO_DRAFT,
  AMBIGUOUS_IDENTITY: `Für mindestens eine Person sind mehrere aktuelle Ausweise hinterlegt. ${INVITE_NOT_SENT} Bitte zuerst nicht zugeordnete Ausweise ihrer Person zuordnen und je Person einen Ausweis als aktuell festlegen.`,
  TOO_MANY_IDENTITY_FILES: `Mindestens ein aktueller Ausweis hat mehr als zwei Dateien. ${INVITE_NOT_SENT} Bitte zuerst die Zuordnung der überzähligen Datei entfernen.`,
};

/**
 * Gemeinsamer Ausstellvertrag für direkte und Onboarding-Wizard-Einladungen.
 * Ungebunden ist nur die echte Ersteinladung ohne jeglichen Check. Ein DRAFT
 * wird kryptografisch gebunden; andere Zustände verlangen einen neuen Zyklus.
 */
export async function prepareGwgInviteBindingTx(
  tx: TxClient,
  input: {
    tenantId: string;
    clientId: string;
    requestedCheckId?: string;
    bindLatestDraft: boolean;
  },
): Promise<GwgInviteBindingResult> {
  await lockGwgCheckLifecycleTx(tx, input);
  if (!(await hasRunningMandateTx(tx, input))) return outdated(BLOCKED.MANDATE_ENDED);
  const latestCheck = await loadLatestGwgInviteDraftTx(tx, input);

  if (!latestCheck) {
    if (input.requestedCheckId) {
      return outdated(`Der vorbereitete GwG-Entwurf existiert nicht mehr. ${INVITE_NOT_SENT}`);
    }
    const client = await loadGwgInviteClientBaselineTx(tx, input);
    return client
      ? {
          ok: true,
          gwgCheckId: null,
          boundCheckRevision: null,
          boundClientRevision: gwgInviteClientBaselineHash(client),
        }
      : outdated(`Mandant nicht gefunden. ${INVITE_NOT_SENT}`);
  }

  if (!input.requestedCheckId && !input.bindLatestDraft) {
    return outdated(`Für diesen Mandanten gibt es inzwischen eine GwG-Prüfung. ${INVITE_NOT_SENT}`);
  }
  const blocker = gwgInviteBlocker(true, latestCheck.client, latestCheck);
  if (blocker) return outdated(BLOCKED[blocker]);
  if (input.requestedCheckId && latestCheck.id !== input.requestedCheckId) {
    return outdated(NO_DRAFT);
  }

  return {
    ok: true,
    gwgCheckId: latestCheck.id,
    boundCheckRevision: gwgInviteDraftRevisionHash(latestCheck),
    boundClientRevision: null,
  };
}
