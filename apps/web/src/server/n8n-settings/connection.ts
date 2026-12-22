// =============================================================================
// n8n-Einstellungen: Verbindung speichern, zurücksetzen, Secrets und
// Rückkanal-Zugang (Review-Finding K-03).
//
// Secrets: Signatur-Secret und API-Key gehen nur verschlüsselt in die
// Datenbank (writeN8nConfigTx) und erscheinen im Audit ausschließlich als
// „***“. Ein neu erzeugtes Signatur-Secret bzw. Rückkanal-Token wird genau
// einmal an den anfragenden Admin zurückgegeben und nie geloggt.
// =============================================================================

import { randomBytes } from 'node:crypto';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { deleteTenantSettingValue } from '@taxtronik/db/tenant-settings';
import { ActionError } from '@/server/actions/action-error';
import { assertFormRevision, formRevision } from '@/server/actions/form-revision';
import { evidenceService } from '@/server/container';
import {
  cancelPendingN8nDeliveries,
  type CancelPendingN8nDeliveriesResult,
} from '@/server/n8n/deliveries';
import {
  rotateN8nCallbackCredential,
  type RotatedN8nCallbackCredential,
} from '@/server/n8n/callback-credentials';
import {
  syncN8nCallbackCredential,
  type N8nCallbackCredentialDisplay,
} from '@/server/n8n/callback-import-setup';
import { N8nApiClient } from '@/server/n8n/client';
import { syncN8nSigningCredential } from '@/server/n8n/signing-credential';
import { lockTenantSettingFormTx } from '@/server/settings/form-lock';
import {
  defaultN8nCallbackBase,
  resolveN8nConfig,
  resolveN8nConfigTx,
  writeN8nConfigTx,
  type N8nConfig,
} from '@/server/settings/n8n';
import {
  connectionChange,
  connectionFormValues,
  connectionSaveRejection,
  effectiveConnectionSecrets,
  normalizedConnectionConfig,
  type N8nConnectionInput,
} from './validation';
import {
  cancelledDeliveriesNote,
  n8nAdminErrorMessage,
  revalidateN8nSettings,
  validateStoredUrl,
  type N8nAdminContext,
  type N8nSettingsResult,
} from './shared';

/**
 * Feldgenaue SSRF-Prüfung mit eindeutigem "Nicht gespeichert"-Präfix: der
 * frühere nackte SSRF-Fehler ("Hostname löst auf eine private Adresse auf")
 * stand neben dem API-Test und wurde als Test-Ergebnis fehlgedeutet — der
 * Admin hielt den verworfenen Save für erfolgreich.
 */
async function connectionUrlRejection(data: N8nConnectionInput): Promise<string | null> {
  try {
    await validateStoredUrl(data.webhookBaseUrl, 'webhook');
  } catch (error) {
    return `Nicht gespeichert — Produktions-Webhook-Präfix: ${n8nAdminErrorMessage(error)} Tipp: Verwenden Sie die öffentliche n8n-Adresse hinter dem Reverse-Proxy — nie localhost oder den internen Compose-Service.`;
  }
  try {
    await validateStoredUrl(data.apiBaseUrl, 'api');
  } catch (error) {
    return `Nicht gespeichert — Public API: ${n8nAdminErrorMessage(error)}`;
  }
  return null;
}

/** Gespeicherter Stand der Verbindung; ein Formular aus einem älteren wird abgewiesen. */
async function currentConnectionTx(
  tx: TxClient,
  ctx: N8nAdminContext,
  data: N8nConnectionInput,
): Promise<N8nConfig> {
  const current = await resolveN8nConfigTx(tx, ctx.tenantId);
  assertFormRevision(
    data.expectedRevision,
    connectionFormValues(current),
    'Die Angaben zur n8n-Verbindung',
  );
  return current;
}

/** Zu speichernde Verbindung auf Grundlage des gespeicherten Stands; wirft bei Ablehnung. */
function plannedConnection(previous: N8nConfig, data: N8nConnectionInput): N8nConfig {
  const secrets = effectiveConnectionSecrets(previous, data);
  const rejection = connectionSaveRejection(previous, data, secrets);
  if (rejection) throw new ActionError(rejection);
  const callbackBaseUrl = data.callbackBaseUrl.trim() || defaultN8nCallbackBase(data.kind);
  return normalizedConnectionConfig(previous, data, secrets, callbackBaseUrl);
}

interface SavedConnection {
  previous: N8nConfig;
  cfg: N8nConfig;
  signingSecretChanged: boolean;
  cancelled: CancelPendingN8nDeliveriesResult;
  revision: string;
}

/**
 * Speichert Verbindung, Änderungsfolgen und Audit in einer Transaktion: bei
 * zustellrelevanten Änderungen werden wartende Zustellungen abgebrochen, bei
 * neuem Signatur-Secret alle Routen deaktiviert und zur Neuprüfung markiert.
 */
async function writeN8nConnectionTx(
  ctx: N8nAdminContext,
  data: N8nConnectionInput,
): Promise<SavedConnection> {
  return withTenantContext(ctx, async (tx) => {
    await lockTenantSettingFormTx(tx, ctx.tenantId, 'n8n');
    const previous = await currentConnectionTx(tx, ctx, data);
    const cfg = plannedConnection(previous, data);
    const { signingSecretChanged, deliveryConfigurationChanged, deliveriesAssignable } =
      connectionChange(previous, cfg);
    const connectionId = await writeN8nConfigTx(tx, ctx, cfg);
    const cancelled = deliveryConfigurationChanged
      ? await cancelPendingN8nDeliveries(tx, {
          tenantId: ctx.tenantId,
          reason: 'n8n-Verbindungs- oder Signaturkonfiguration wurde geändert',
          keepAssignable: deliveriesAssignable,
        })
      : { deliveryCount: 0, outboxIds: [], unroutedCount: 0 };
    if (signingSecretChanged) {
      await tx.n8nWebhookEndpoint.updateMany({
        where: { tenantId: ctx.tenantId },
        data: {
          enabled: false,
          verifiedAt: null,
          verificationOk: null,
          verificationError: 'Signatur-Secret geändert; Route muss erneut getestet werden.',
        },
      });
    }
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: 'STAFF',
      actorId: ctx.actorId,
      action: 'tenant.settings.n8n.update',
      resourceType: 'n8n_connection',
      resourceId: connectionId,
      after: {
        name: cfg.name,
        kind: cfg.kind,
        routingMode: cfg.routingMode,
        enabled: cfg.enabled,
        uiBaseUrl: cfg.uiBaseUrl || null,
        callbackBaseUrl: cfg.callbackBaseUrl,
        webhookBaseUrl: cfg.webhookBaseUrl || null,
        apiBaseUrl: cfg.apiBaseUrl || null,
        signingSecret: cfg.hmacSecret || cfg.hmacSecretUnreadable ? '***' : null,
        apiKey: cfg.apiKey || cfg.apiKeyUnreadable ? '***' : null,
        signingSecretChanged,
        cancelledPendingDeliveries: cancelled.deliveryCount,
      },
    });
    const stored = await resolveN8nConfigTx(tx, ctx.tenantId);
    const revision = formRevision(connectionFormValues(stored));
    return { previous, cfg, signingSecretChanged, cancelled, revision };
  });
}

/**
 * Nach einem neuen Signatur-Secret das von TaxTronik angelegte Crypto-
 * Credential in n8n nachziehen (best effort, außerhalb der Transaktion).
 * Ohne API-Zugang oder ohne verwaltetes Credential bleibt es beim Hinweis.
 */
async function syncSigningCredentialAfterRotation(
  ctx: N8nAdminContext,
  connectionId: string,
  cfg: N8nConfig,
): Promise<string> {
  if (!cfg.apiBaseUrl || !cfg.apiKey || !cfg.hmacSecret) {
    return ' Das Signatur-Credential in n8n bitte von Hand auf das neue Secret setzen.';
  }
  const outcome = await syncN8nSigningCredential(
    new N8nApiClient(cfg.apiBaseUrl, cfg.apiKey),
    connectionId,
    cfg.hmacSecret,
  );
  await withTenantContext(ctx, (tx) =>
    evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: 'STAFF',
      actorId: ctx.actorId,
      action: 'tenant.settings.n8n.signing_credential.sync',
      resourceType: 'n8n_connection',
      resourceId: connectionId,
      after: { outcome },
    }),
  );
  if (outcome === 'updated') return ' Das Signatur-Credential in n8n wurde aktualisiert.';
  if (outcome === 'absent') {
    return ' In n8n gibt es kein von TaxTronik angelegtes Signatur-Credential; ein eigenes Credential bitte von Hand auf das neue Secret setzen.';
  }
  return ' Das Signatur-Credential in n8n konnte nicht aktualisiert werden; bitte von Hand auf das neue Secret setzen.';
}

/**
 * Verbindung speichern: fachliche Prüfung, SSRF-Prüfung, Transaktion, Meldung.
 * Die Adressprüfung löst Namen auf und läuft deshalb vor der Transaktion; Stand
 * und fachliche Prüfung gelten dort erneut.
 */
export async function saveN8nConnection(
  ctx: N8nAdminContext,
  data: N8nConnectionInput,
): Promise<N8nSettingsResult> {
  plannedConnection(await withTenantContext(ctx, (tx) => currentConnectionTx(tx, ctx, data)), data);
  const urlRejection = await connectionUrlRejection(data);
  if (urlRejection) return { ok: false, error: urlRejection };

  const { previous, cfg, signingSecretChanged, cancelled, revision } = await writeN8nConnectionTx(
    ctx,
    data,
  );
  // Bei einer Erstanlage kann es noch kein von TaxTronik angelegtes Credential geben.
  const credentialNote =
    signingSecretChanged && previous.connectionId
      ? await syncSigningCredentialAfterRotation(ctx, previous.connectionId, cfg)
      : '';
  revalidateN8nSettings();
  return {
    ok: true,
    revision,
    message: `${
      signingSecretChanged
        ? 'Verbindung gespeichert; Routen müssen wegen des neuen Signatur-Secrets erneut getestet werden.'
        : 'Verbindung gespeichert.'
    }${cancelledDeliveriesNote(cancelled)}${credentialNote}`,
  };
}

/** Integration deaktivieren: Routen, Credentials und Legacy-Eintrag entfernen. */
export async function resetN8nConnection(ctx: N8nAdminContext): Promise<N8nSettingsResult> {
  const reset = await withTenantContext(ctx, async (tx) => {
    await lockTenantSettingFormTx(tx, ctx.tenantId, 'n8n');
    const current = await tx.n8nConnection.findUnique({
      where: { tenantId: ctx.tenantId },
      select: { id: true },
    });
    const cancelled = await cancelPendingN8nDeliveries(tx, {
      tenantId: ctx.tenantId,
      reason: 'n8n-Integration wurde deaktiviert und zurückgesetzt',
    });
    await tx.n8nWebhookEndpoint.deleteMany({ where: { tenantId: ctx.tenantId } });
    const connection = await tx.n8nConnection.upsert({
      where: { tenantId: ctx.tenantId },
      create: {
        tenantId: ctx.tenantId,
        name: 'TaxTronik n8n',
        kind: 'BUNDLED',
        routingMode: 'DISABLED',
        enabled: false,
      },
      update: {
        name: 'TaxTronik n8n',
        routingMode: 'DISABLED',
        enabled: false,
        uiBaseUrl: null,
        apiBaseUrl: null,
        webhookBaseUrl: null,
        callbackBaseUrl: null,
        apiKeyEncrypted: null,
        signingSecretEncrypted: null,
        callbackTokenHash: null,
        callbackUnsyncedSince: null,
        callbackScopes: [],
        healthCheckedAt: null,
        healthOk: null,
        healthError: null,
      },
      select: { id: true },
    });
    await deleteTenantSettingValue(tx, ctx.tenantId, 'integrations.n8n');
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: 'STAFF',
      actorId: ctx.actorId,
      action: 'tenant.settings.n8n.delete',
      resourceType: 'n8n_connection',
      resourceId: current?.id ?? connection.id,
      after: {
        disabled: true,
        routesRemoved: true,
        credentialsRemoved: true,
        cancelledPendingDeliveries: cancelled.deliveryCount,
      },
    });
    return cancelled;
  });
  revalidateN8nSettings();
  return {
    ok: true,
    message: `Integration deaktiviert; Credentials und Routen entfernt.${cancelledDeliveriesNote(reset)}`,
  };
}

/** Neues Signatur-Secret zum Eintragen im Formular (nicht gespeichert, nicht geloggt). */
export function generateN8nSigningSecret(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Nach der Rotation das beim Import angelegte Credential in n8n nachziehen
 * (best effort, außerhalb der Transaktion). Das neue Token gilt in jedem Fall.
 */
async function callbackCredentialNote(
  ctx: N8nAdminContext,
  rotated: RotatedN8nCallbackCredential,
): Promise<string> {
  const cfg = await resolveN8nConfig(ctx);
  if (!cfg.apiBaseUrl || !cfg.apiKey) return 'Das Token bitte in n8n von Hand eintragen.';
  const { outcome, superseded } = await syncN8nCallbackCredential(
    ctx,
    new N8nApiClient(cfg.apiBaseUrl, cfg.apiKey),
    rotated,
    { createIfAbsent: false },
  );
  if (superseded) return superseded;
  if (outcome === 'updated') return 'Das Rückkanal-Credential in n8n wurde aktualisiert.';
  if (outcome === 'absent') {
    return 'In n8n gibt es kein von TaxTronik angelegtes Rückkanal-Credential; das Token bitte dort von Hand eintragen.';
  }
  return 'Das Rückkanal-Credential in n8n konnte nicht aktualisiert werden; das Token bitte dort von Hand eintragen.';
}

/** Rotiert das Callback-Token. Der Klartext steht genau in diesem Ergebnis. */
export async function rotateN8nCallbackAccess(
  ctx: N8nAdminContext,
  scopes: string[],
): Promise<N8nSettingsResult & { credential?: N8nCallbackCredentialDisplay }> {
  let rotated: Awaited<ReturnType<typeof rotateN8nCallbackCredential>>;
  try {
    rotated = await rotateN8nCallbackCredential(ctx, scopes);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return {
      ok: false,
      error:
        code === 'P2025'
          ? 'Bitte zuerst die n8n-Verbindung speichern.'
          : 'Callback-Zugang konnte nicht atomar rotiert werden.',
    };
  }

  const { token, connection } = rotated;
  const credentialNote = await callbackCredentialNote(ctx, rotated);
  revalidateN8nSettings();
  return {
    ok: true,
    message: `Callback-Zugang neu erzeugt. ${credentialNote} Das Token wird nur jetzt angezeigt.`,
    credential: {
      keyId: connection.callbackKeyId,
      token,
      baseUrl: `${(connection.callbackBaseUrl || defaultN8nCallbackBase(connection.kind)).replace(
        /\/$/,
        '',
      )}/api/integrations/n8n/v1`,
      scopes: connection.callbackScopes,
    },
  };
}
