import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantContext } from '@taxtronik/db';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import { bytesResponseBody } from '@taxtronik/storage';
import { ActionError } from '@/server/actions/action-error';
import type { SurfaceAccess } from '@/server/actions/surface-access';
import { toActionError } from '@/server/actions/to-action-error';
import { evidenceService } from '@/server/container';
import { checkStaffExportLimit, checkPortalReadLimit } from '@/server/rate-limit';
import { attachmentDisposition } from '@/server/storage/preview-mime';
import { StorageUnavailableError } from '@/server/storage/storage-failure';
import { assistanceAccess } from './service';
import {
  assistanceRevisionTx,
  assistanceVersionTx,
  checkAssistanceSourcesTx,
  readAssistanceBytes,
} from './outputs';
import { CASE_KINDS } from './definitions';
import { ASSISTANCE_GENERATOR } from './snapshot';

const Query = z.object({
  clientId: z.uuid(),
  kind: z.enum(CASE_KINDS),
  revision: z.coerce.number().int().positive(),
  format: z.enum(['pdf', 'docx', 'merged', 'manifest', 'original', 'external']),
  outputId: z.uuid().optional(),
});
export async function assistanceDownload(
  surfaceAccess: SurfaceAccess,
  request: Request,
  id: string,
) {
  const { surface } = surfaceAccess;
  try {
    z.uuid().parse(id);
    const input = Query.parse(Object.fromEntries(new URL(request.url).searchParams));
    const access = await assistanceAccess(surfaceAccess, input.kind, input.clientId);
    const { ctx } = access;
    const rate =
      surface === 'staff'
        ? await checkStaffExportLimit('client-assistance-download', ctx.actorId!)
        : await checkPortalReadLimit(ctx.actorId!);
    if (!rate.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
    const data = await withTenantContext(ctx, async (tx) => {
      await access.guardMutationTx(tx);
      const { row, snapshot } = await assistanceRevisionTx(
        tx,
        id,
        input.clientId,
        input.kind,
        input.revision,
      );
      await checkAssistanceSourcesTx(tx, surface, ctx.tenantId, input.clientId, snapshot);
      if (input.format === 'original' || input.format === 'external') {
        const versionId =
          input.format === 'original' ? snapshot.sourceVersionId : snapshot.externalVersionId;
        const hash = input.format === 'original' ? snapshot.sourceHash : snapshot.externalHash;
        if (!versionId) throw new ActionError('Keine solche Dokumentfassung zugeordnet.');
        return {
          snapshot,
          version: await assistanceVersionTx(
            tx,
            surface,
            ctx.tenantId,
            input.clientId,
            versionId,
            hash,
          ),
          manifest: null,
          outputId: null,
        };
      }
      const output = await tx.clientAssistanceOutput.findFirst({
        where: {
          revisionId: row.id,
          status: 'READY',
          ...(input.outputId
            ? { id: input.outputId }
            : { format: input.format, generatorVersion: ASSISTANCE_GENERATOR }),
        },
      });
      if (
        !output ||
        !output.documentVersionId ||
        output.snapshotHash !== row.snapshotHash ||
        (input.format !== 'manifest' && output.format !== input.format)
      )
        throw new ActionError(
          'Diese Ausgabe ist noch nicht vollständig abgelegt. Bitte die Ausgabe zuerst im Vorgang ablegen oder fortsetzen.',
        );
      const version = await assistanceVersionTx(
        tx,
        surface,
        ctx.tenantId,
        input.clientId,
        output.documentVersionId,
        output.outputHash,
      );
      return {
        snapshot,
        version,
        manifest: {
          ...(output.manifest as Record<string, unknown>),
          outputId: output.id,
          documentVersionId: version.id,
          outputHash: output.outputHash,
          bytes: version.sizeBytes.toString(),
          completedAt: output.completedAt?.toISOString(),
        },
        outputId: output.id,
      };
    });
    const manifest = input.format === 'manifest';
    const bytes = manifest
      ? Buffer.from(JSON.stringify(data.manifest, null, 2))
      : await readAssistanceBytes(data.version);
    await withTenantContext(ctx, async (tx) => {
      await access.guardMutationTx(tx);
      await checkAssistanceSourcesTx(tx, surface, ctx.tenantId, input.clientId, data.snapshot);
      await assistanceVersionTx(
        tx,
        surface,
        ctx.tenantId,
        input.clientId,
        data.version.id,
        Buffer.from(data.version.sha256).toString('hex'),
      );
      await evidenceService.record(tx, {
        tenantId: ctx.tenantId,
        actorType: ctx.actorType,
        actorId: ctx.actorId,
        action: 'client_assistance.download',
        resourceType: 'client_assistance_case',
        resourceId: id,
        after: {
          revision: input.revision,
          format: input.format,
          outputId: data.outputId,
          documentVersionId: data.version.id,
        },
      });
    });
    const mimeType = manifest
      ? 'application/json'
      : documentVersionMime(data.version.document, data.version);
    const file = manifest
      ? `vorgang-${id}-v${input.revision}-manifest.json`
      : data.version.document.title;
    return new NextResponse(bytesResponseBody(bytes), {
      headers: {
        'Content-Type': mimeType,
        'Content-Disposition': attachmentDisposition(file, mimeType),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'sandbox',
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: toActionError(error).error },
      { status: error instanceof StorageUnavailableError ? 503 : 403 },
    );
  }
}
