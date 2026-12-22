import { randomBytes } from 'node:crypto';
import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { hashToken } from '@/server/auth/token-hash';
import { evidenceService } from '@/server/container';

export interface RotatedN8nCallbackCredential {
  token: string;
  connection: {
    id: string;
    callbackKeyId: string;
    callbackScopes: string[];
    callbackBaseUrl: string | null;
    kind: 'BUNDLED' | 'SELF_HOSTED' | 'CLOUD';
  };
}

/**
 * Rotiert Token-Hash und Scopes zusammen mit dem Audit-Eintrag in genau einer
 * Tenant-Transaktion. Der Klartext verlaesst die Funktion erst, nachdem die
 * Transaktion inklusive Evidence-Write erfolgreich committed wurde.
 */
export async function rotateN8nCallbackCredential(
  ctx: TenantContext,
  callbackScopes: string[],
): Promise<RotatedN8nCallbackCredential> {
  return withTenantContext(ctx, async (tx) => {
    const token = `ttn8n_${randomBytes(36).toString('base64url')}`;
    const connection = await tx.n8nConnection.update({
      where: { tenantId: ctx.tenantId },
      data: {
        callbackTokenHash: hashToken(token),
        callbackScopes,
        // Bis das Token in n8n steht, enthält das Credential dort das alte.
        callbackUnsyncedSince: new Date(),
      },
      select: {
        id: true,
        callbackKeyId: true,
        callbackScopes: true,
        callbackBaseUrl: true,
        kind: true,
      },
    });

    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      action: 'tenant.settings.n8n.callback_token.rotate',
      resourceType: 'n8n_connection',
      resourceId: connection.id,
      after: {
        callbackKeyId: connection.callbackKeyId,
        scopes: connection.callbackScopes,
        token: '***',
      },
    });

    return { token, connection };
  });
}

export type N8nCallbackSyncOutcome = 'created' | 'updated' | 'absent' | 'failed';

/**
 * Vermerkt, ob das Token im Credential der n8n-Instanz steht. `true`: Eine
 * weitere Rotation hat das übergebene Token inzwischen ersetzt. Wurde es
 * trotzdem noch geschrieben, kann es im Credential das gültige verdrängt haben;
 * der Abgleich gilt dann wieder als offen.
 */
export async function recordN8nCallbackSync(
  ctx: TenantContext,
  { token, connection }: RotatedN8nCallbackCredential,
  outcome: N8nCallbackSyncOutcome,
): Promise<boolean> {
  return withTenantContext(ctx, async (tx) => {
    let superseded = false;
    if (outcome === 'created' || outcome === 'updated') {
      const synced = await tx.n8nConnection.updateMany({
        where: { tenantId: ctx.tenantId, callbackTokenHash: hashToken(token) },
        data: { callbackUnsyncedSince: null },
      });
      superseded = synced.count === 0;
      if (superseded) {
        await tx.n8nConnection.updateMany({
          where: { tenantId: ctx.tenantId, callbackTokenHash: { not: null } },
          data: { callbackUnsyncedSince: new Date() },
        });
      }
    }
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      action: 'tenant.settings.n8n.callback_credential.sync',
      resourceType: 'n8n_connection',
      resourceId: connection.id,
      after: { callbackKeyId: connection.callbackKeyId, outcome },
    });
    return superseded;
  });
}

/** Erweitert Berechtigungen eines bestehenden Tokens, ohne es zu rotieren. */
export async function grantN8nCallbackScopes(
  ctx: TenantContext,
  callbackScopes: string[],
): Promise<void> {
  await withTenantContext(ctx, async (tx) => {
    const connection = await tx.n8nConnection.update({
      where: { tenantId: ctx.tenantId },
      data: { callbackScopes },
      select: { id: true, callbackKeyId: true },
    });
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      action: 'tenant.settings.n8n.callback_scope.update',
      resourceType: 'n8n_connection',
      resourceId: connection.id,
      after: { callbackKeyId: connection.callbackKeyId, scopes: callbackScopes },
    });
  });
}
