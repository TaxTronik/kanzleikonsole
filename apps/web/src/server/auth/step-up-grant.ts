// =============================================================================
// Step-up: Bindung an die Sitzung und Einlösen in der kritischen Aktion
//
// Fachkatalog: FIBU-AKTEUR-001 (Vertragsregel FIBU-POST-STEPUP-001 von fibu)
//
// Quelle: 76ca3380. Für fibu ruft server/fibu/aktion.ts requireStepUp in der
// Transaktion, in der es die Akteursbestätigung ausstellt, und schreibt die
// eingelöste Bestätigung als Claim `stp` (Aktion, ID, Zeitpunkt) hinein.
//
// `requireStepUp(tx, g, action)` ist der Guard für Server-Actions: Er löst in
// der Transaktion der kritischen Aktion genau eine offene, noch gültige
// Bestätigung derselben Person, Sitzung und Aktion ein und protokolliert das
// im selben Commit. Fehlt sie, wirft er StepUpRequiredError; das zentrale
// Fehler-Mapping liefert dann `{ ok: false, errorCode: 'STEP_UP_REQUIRED' }`,
// und die Oberfläche (Bestätigungsdialog, F6) holt die Bestätigung ein und
// wiederholt die Action einmal. Rollt die Aktion zurück, bleibt die Bestätigung
// offen.
//
// Bewusst schlank (keine WebAuthn-/TOTP-Imports), damit withStaff es bei
// Bedarf nachladen kann. Ausstellen: step-up.ts.
// =============================================================================

import { createHash } from 'node:crypto';
import type { TxClient } from '@taxtronik/db';
import {
  consumeStaffStepUpGrant,
  type ConsumedStaffStepUpGrant,
} from '@taxtronik/db/staff-step-up';
import { ActionError } from '@/server/actions/action-error';
import { audit } from '@/server/actions/audit';
import type { StaffCtx } from '@/server/actions/staff-action';
import { isStepUpAction, stepUpActionLabel, type StepUpAction } from '@/lib/step-up-catalog';
import type { StaffSession } from './staff';

const SESSION_REF_DOMAIN = 'taxtronik-step-up-session:v1';

/** Die kritische Aktion verlangt eine frische Bestätigung. Meldung ist UI-tauglich. */
export class StepUpRequiredError extends ActionError {
  readonly stepUpAction: StepUpAction;

  constructor(action: StepUpAction) {
    super(
      `Bitte bestätigen Sie „${stepUpActionLabel(action)}“ erneut mit Ihrem Anmeldeverfahren.`,
      'STEP_UP_REQUIRED',
    );
    this.name = 'StepUpRequiredError';
    this.stepUpAction = action;
  }
}

/**
 * Kennung der laufenden Sitzung: SHA-256 über Kanzlei, Person, ursprünglichen
 * Anmeldezeitpunkt (Redis-Uhr, über Erneuerungen stabil), Auth-Revision und
 * Anmeldeart. Eine neue Anmeldung, ein Modus- oder Faktorwechsel ergibt eine
 * andere Kennung. `null` für Sitzungen ohne präzisen Anmeldezeitpunkt
 * (Altbestand): Dort ist keine Bestätigung möglich, die Person meldet sich neu an.
 */
export function stepUpSessionRef(session: StaffSession): string | null {
  const { tenantId, staffId, sessionIssuedAtMs, authRevision, authMethod } = session.user;
  if (
    typeof sessionIssuedAtMs !== 'number' ||
    !Number.isSafeInteger(sessionIssuedAtMs) ||
    sessionIssuedAtMs <= 0 ||
    !tenantId ||
    !staffId
  ) {
    return null;
  }
  return createHash('sha256')
    .update(
      [
        SESSION_REF_DOMAIN,
        tenantId,
        staffId,
        String(sessionIssuedAtMs),
        String(authRevision ?? 0),
        authMethod ?? 'legacy',
      ].join('\0'),
    )
    .digest('hex');
}

/**
 * Guard für kritische Server-Actions (Vertragsregel FIBU-POST-STEPUP-001). Im Callback von
 * withStaff (oder in der ersten Transaktion einer staffAction) VOR der
 * eigentlichen Änderung aufrufen:
 *
 *   withStaff(async (tx, g) => {
 *     await requireStepUp(tx, g, 'FIBU_BATCH_POST');
 *     …
 *   }, { requirePermission: 'FIBU_POST' });
 *
 * oder deklarativ `withStaff(fn, { stepUp: 'FIBU_BATCH_POST' })`.
 */
export async function requireStepUp(
  tx: TxClient,
  g: StaffCtx,
  action: StepUpAction,
): Promise<ConsumedStaffStepUpGrant> {
  if (!isStepUpAction(action)) {
    throw new TypeError(`Unbekannte Step-up-Aktion: ${String(action)}`);
  }
  const sessionRef = stepUpSessionRef(g.session);
  if (!sessionRef) throw new StepUpRequiredError(action);
  const grant = await consumeStaffStepUpGrant(tx, {
    tenantId: g.tenantId,
    staffUserId: g.staffId,
    sessionRef,
    action,
  });
  if (!grant) throw new StepUpRequiredError(action);
  await audit(tx, g, {
    action: 'auth.step_up.consume',
    resourceType: 'staff_step_up_grant',
    resourceId: grant.id,
    after: { action, method: grant.method, confirmedAt: grant.confirmedAt.toISOString() },
  });
  return grant;
}
