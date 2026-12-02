// =============================================================================
// Verwaltetes n8n-Credential für die Outbound-Signatur (TaxTronik → n8n).
//
// Die mitgelieferten Webhook-Vorlagen rechnen die HMAC-Signatur in einem
// Crypto-Node mit dem Outbound-Signatur-Secret nach. TaxTronik legt dieses
// Credential beim Import über die Public API an (oder aktualisiert ein früher
// angelegtes) und ordnet es den Crypto-Nodes zu. Nach einem Secret-Wechsel
// aktualisiert es nur das eigene, am Namen erkannte Credential; von der
// Kanzlei selbst angelegte Credentials bleiben unberührt.
//
// Der Klartext verlässt TaxTronik ausschließlich in diesen Requests an die
// gespeicherte n8n-API und wird nie zurückgegeben oder protokolliert.
// =============================================================================
import type { N8nApiClient, N8nCredentialBinding } from '@/server/n8n/client';

const CRYPTO_CREDENTIAL_TYPE = 'crypto';

export function managedSigningCredentialName(connectionId: string): string {
  return `TaxTronik Outbound-Signatur ${connectionId}`;
}

async function findManagedSigningCredential(
  client: N8nApiClient,
  connectionId: string,
): Promise<N8nCredentialBinding | null> {
  const name = managedSigningCredentialName(connectionId);
  const found = (await client.listCredentials()).find(
    (credential) => credential.name === name && credential.type === CRYPTO_CREDENTIAL_TYPE,
  );
  return found ? { id: found.id, name: found.name, type: found.type } : null;
}

export interface N8nSigningCredentialSetup {
  binding: N8nCredentialBinding | null;
  /** `created`/`updated` = in n8n geschrieben; `skipped` = kein Secret oder keine Verbindung. */
  outcome: 'created' | 'updated' | 'skipped' | 'failed';
  warning?: string;
}

/**
 * Für den Vorlagenimport: verwaltetes Signatur-Credential anlegen bzw. auf das
 * aktuelle Secret bringen. Scheitert das (fehlendes Recht, alte n8n-Version),
 * läuft der Import ohne Zuordnung weiter und meldet den manuellen Schritt.
 */
export async function ensureN8nSigningCredential(
  client: N8nApiClient,
  connectionId: string | null,
  hmacSecret: string,
): Promise<N8nSigningCredentialSetup> {
  if (!connectionId || !hmacSecret) {
    return {
      binding: null,
      outcome: 'skipped',
      warning:
        'Ohne gespeichertes Outbound-Signatur-Secret wurde kein Signatur-Credential angelegt. Bitte das Secret in Abschnitt 1 speichern und den Crypto-Nodes danach in n8n ein Credential zuordnen.',
    };
  }
  const name = managedSigningCredentialName(connectionId);
  const input = { name, type: CRYPTO_CREDENTIAL_TYPE, data: { hmacSecret } };
  try {
    const existing = await findManagedSigningCredential(client, connectionId);
    if (existing) {
      return { binding: await client.updateCredential(existing.id, input), outcome: 'updated' };
    }
    return { binding: await client.createCredential(input), outcome: 'created' };
  } catch {
    return {
      binding: null,
      outcome: 'failed',
      warning:
        'Das Signatur-Credential konnte nicht automatisch angelegt werden (API-Key ohne credential:create, credential:update oder credential:list?). Bitte in n8n ein Crypto-Credential mit dem Outbound-Signatur-Secret anlegen und den Crypto-Nodes zuordnen.',
    };
  }
}

/**
 * Nach einem Secret-Wechsel: nur ein bereits von TaxTronik angelegtes
 * Credential nachziehen. `absent` = kein verwaltetes Credential vorhanden.
 */
export async function syncN8nSigningCredential(
  client: N8nApiClient,
  connectionId: string,
  hmacSecret: string,
): Promise<'updated' | 'absent' | 'failed'> {
  try {
    const existing = await findManagedSigningCredential(client, connectionId);
    if (!existing) return 'absent';
    await client.updateCredential(existing.id, {
      name: existing.name,
      type: CRYPTO_CREDENTIAL_TYPE,
      data: { hmacSecret },
    });
    return 'updated';
  } catch {
    return 'failed';
  }
}
