import type { TenantContext } from '@taxtronik/db';
import type { N8nConfig } from '@/server/settings/n8n';
import { defaultN8nCallbackBase } from '@/server/settings/n8n';
import {
  grantN8nCallbackScopes,
  recordN8nCallbackSync,
  rotateN8nCallbackCredential,
  type N8nCallbackSyncOutcome,
  type RotatedN8nCallbackCredential,
} from '@/server/n8n/callback-credentials';
import {
  N8nApiClient,
  type N8nCredentialBinding,
  type N8nCredentialSummary,
} from '@/server/n8n/client';

export interface N8nCallbackCredentialDisplay {
  keyId: string;
  token: string;
  baseUrl: string;
  scopes: string[];
}

export interface N8nCallbackImportSetup {
  binding: N8nCredentialBinding | null;
  configured: boolean;
  credential?: N8nCallbackCredentialDisplay;
  warning?: string;
}

export function managedCallbackCredentialName(callbackKeyId: string): string {
  return `TaxTronik Rückkanal ${callbackKeyId}`;
}

function callbackBaseUrl(cfg: N8nConfig): string {
  return `${(cfg.callbackBaseUrl || defaultN8nCallbackBase(cfg.kind)).replace(/\/$/, '')}/api/integrations/n8n/v1`;
}

/** Von TaxTronik angelegtes Credential; bei Namensgleichheit das zuletzt geänderte. */
async function findManagedCredential(
  client: N8nApiClient,
  callbackKeyId: string,
): Promise<N8nCredentialSummary | null> {
  const name = managedCallbackCredentialName(callbackKeyId);
  const [found] = (await client.listCredentials())
    .filter((credential) => credential.name === name && credential.type === 'httpHeaderAuth')
    .sort((left, right) => (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''));
  return found ?? null;
}

export interface N8nCallbackCredentialSync {
  outcome: N8nCallbackSyncOutcome;
  binding: N8nCredentialBinding | null;
  /** Hinweis, wenn eine gleichzeitige Rotation dieses Token schon ersetzt hat. */
  superseded?: string;
}

/** Schreibt das Token in das verwaltete Credential; legt es nur auf Wunsch neu an. */
async function writeManagedCredential(
  client: N8nApiClient,
  { token, connection }: RotatedN8nCallbackCredential,
  createIfAbsent: boolean,
): Promise<N8nCallbackCredentialSync> {
  const input = {
    name: managedCallbackCredentialName(connection.callbackKeyId),
    type: 'httpHeaderAuth',
    data: { name: 'Authorization', value: `Bearer ${connection.callbackKeyId}.${token}` },
  };
  try {
    const existing = await findManagedCredential(client, connection.callbackKeyId).catch(
      (error: unknown) => {
        // Ohne Leserecht legt der erste Import trotzdem an.
        if (createIfAbsent) return null;
        throw error;
      },
    );
    if (existing) {
      return { outcome: 'updated', binding: await client.updateCredential(existing.id, input) };
    }
    if (!createIfAbsent) return { outcome: 'absent', binding: null };
    return { outcome: 'created', binding: await client.createCredential(input) };
  } catch {
    return { outcome: 'failed', binding: null };
  }
}

/**
 * Zieht das Token im verwalteten Credential der n8n-Instanz nach und vermerkt
 * das Ergebnis. Von der Kanzlei angelegte Credentials bleiben unberührt.
 */
export async function syncN8nCallbackCredential(
  ctx: TenantContext,
  client: N8nApiClient,
  rotated: RotatedN8nCallbackCredential,
  { createIfAbsent }: { createIfAbsent: boolean },
): Promise<N8nCallbackCredentialSync> {
  const written = await writeManagedCredential(client, rotated, createIfAbsent);
  if (!(await recordN8nCallbackSync(ctx, rotated, written.outcome))) return written;
  return {
    ...written,
    superseded:
      'Das Callback-Token wurde gleichzeitig ein weiteres Mal erneuert; das hier erzeugte gilt deshalb nicht mehr. Bitte in Abschnitt 2 noch einmal rotieren.',
  };
}

/** Hinweis, wenn das zugeordnete Credential älter ist als das gültige Token. */
function outdatedCredentialWarning(
  credential: N8nCredentialSummary,
  unsyncedSince: Date | null | undefined,
): string | undefined {
  if (!unsyncedSince) return undefined;
  // Ohne Änderungszeit bleibt offen, ob jemand das Token von Hand eingetragen hat.
  if (Date.parse(credential.updatedAt ?? '') > unsyncedSince.getTime()) return undefined;
  return `Das Credential „${credential.name}“ in n8n wurde seit der letzten Erneuerung des Callback-Tokens nicht geändert; TaxTronik weist die Rückrufe damit ab. Bitte das Token in Abschnitt 2 erneut rotieren; kann TaxTronik das Credential nicht selbst aktualisieren, das Token dort eintragen.`;
}

/**
 * Richtet den TaxTronik-Rückkanal beim Import möglichst vollständig ein.
 * Fehlt dem n8n-API-Key `credential:create`, bleibt der Import erlaubt und der
 * Klartext wird einmalig für die manuelle Header-Auth-Anlage zurückgegeben.
 */
export async function prepareN8nCallbackImport(
  ctx: TenantContext,
  cfg: N8nConfig,
  client: N8nApiClient,
  requiredScopes: string[],
): Promise<N8nCallbackImportSetup> {
  if (requiredScopes.length === 0) return { binding: null, configured: cfg.callbackConfigured };
  const scopes = [...new Set([...cfg.callbackScopes, ...requiredScopes])].sort();

  if (cfg.callbackConfigured) {
    if (scopes.some((scope) => !cfg.callbackScopes.includes(scope))) {
      await grantN8nCallbackScopes(ctx, scopes);
    }
    try {
      const credential = await findManagedCredential(client, cfg.callbackKeyId);
      return {
        binding: credential && { id: credential.id, name: credential.name, type: credential.type },
        configured: true,
        warning: credential
          ? outdatedCredentialWarning(credential, cfg.callbackUnsyncedSince)
          : 'Das bestehende Callback-Credential konnte nicht automatisch zugeordnet werden. Bitte in n8n an den importierten HTTP-Request-Nodes auswählen.',
      };
    } catch {
      return {
        binding: null,
        configured: true,
        warning:
          'Der API-Key darf n8n-Credentials nicht auflisten. Die Vorlagen wurden ohne automatische Credential-Zuordnung importiert.',
      };
    }
  }

  const rotated = await rotateN8nCallbackCredential(ctx, scopes);
  const { binding, superseded } = await syncN8nCallbackCredential(ctx, client, rotated, {
    createIfAbsent: true,
  });
  if (binding) return { binding, configured: true, warning: superseded };
  return {
    binding: null,
    configured: true,
    credential: {
      keyId: rotated.connection.callbackKeyId,
      token: rotated.token,
      baseUrl: callbackBaseUrl(cfg),
      scopes,
    },
    warning:
      'Der n8n-API-Key besitzt kein credential:create- oder credential:update-Recht, oder n8n lehnte das Credential ab. Das Callback-Token wird deshalb einmalig zur manuellen Anlage angezeigt.',
  };
}
