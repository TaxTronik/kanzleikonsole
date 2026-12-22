// =============================================================================
// Synthetischer Verbindungstest gegen n8n (`taxtronik.ping`).
//
// Gemeinsame Bausteine für den manuellen Routentest in den Einstellungen und
// den regelmäßigen Ende-zu-Ende-Test des Workers (`n8n-connection-probe`).
// Beide senden denselben Umschlag und werten die Antwort gleich aus, damit
// „Test bestanden“ in der Oberfläche und im Betriebsalarm dasselbe bedeutet.
// =============================================================================
import { N8N_EVENT_CATALOG } from './index';

/** Nebenwirkungsfreies Event des mitgelieferten Verbindungstest-Workflows. */
export const N8N_PING_EVENT = 'taxtronik.ping';

/** Antwort-Challenge, die der Verbindungstest-Workflow nach gültiger Signatur liefert. */
export const N8N_PING_CHALLENGE = 'taxtronik-connection-ok';

/** Body eines synthetischen Test-Events (Beispiel-Payload des Event-Katalogs). */
export function syntheticN8nTestEvent(input: {
  eventId: string;
  deliveryId: string;
  event: string;
  tenantId: string;
  occurredAt: Date;
}): string {
  const catalogEntry = N8N_EVENT_CATALOG.find((entry) => entry.name === input.event);
  return JSON.stringify({
    schemaVersion: 1,
    eventId: input.eventId,
    deliveryId: input.deliveryId,
    event: input.event,
    tenantId: input.tenantId,
    occurredAt: input.occurredAt.toISOString(),
    payload: {
      ...(catalogEntry?.examplePayload ?? { from: 'taxtronik-settings-ui' }),
      synthetic: true,
    },
  });
}

/** taxtronik.ping verlangt die TaxTronik-Challenge in der Antwort, andere Events nicht. */
export function pingChallengeOk(event: string, responseBody: string): boolean {
  if (event !== N8N_PING_EVENT) return true;
  try {
    const parsedResponse = JSON.parse(responseBody) as { challenge?: unknown; event?: unknown };
    return (
      parsedResponse.challenge === N8N_PING_CHALLENGE && parsedResponse.event === N8N_PING_EVENT
    );
  } catch {
    return false;
  }
}

/**
 * Prüfergebnis einer Webhook-Antwort als Meldung; `null` = bestätigt. Die
 * Meldung wird gespeichert, NUL-Zeichen der Antwort lehnt PostgreSQL ab.
 */
export function webhookVerificationError(
  response: { ok: boolean; status: number },
  responseBody: string,
  challengeOk: boolean,
): string | null {
  return !response.ok
    ? `HTTP ${response.status}: ${responseBody.replaceAll('\0', '') || 'leere Antwort'}`
    : !challengeOk
      ? 'Antwort enthält nicht die erwartete TaxTronik-Challenge.'
      : null;
}
