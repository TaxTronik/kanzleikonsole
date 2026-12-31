// =============================================================================
// GET|POST /api/staff/clients/[id]/subsumtion/[analysisId]/export?format=docx|pdf
//
// Lädt das Report-Modell (tenant-scoped, per-Mandant autorisiert) und streamt
// den annotierten Sachverhalt + die Markierungs-Tabelle als DOCX oder PDF.
// GET liefert den ganzen Bericht, POST nur die Markierungen aus dem JSON-Körper
// (`markingIds`): Eine lange Auswahl passt nicht in die Adresse.
// =============================================================================

import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { env } from '@taxtronik/config';
import { getClientIp, checkStaffExportLimit } from '@/server/rate-limit';
import { staffAuth } from '@/server/auth/staff';
import { requireSubsumtionAccess } from '@/server/auth/staff-gate';
import { canWriteClientTx, ForbiddenError, UnauthorizedError } from '@/server/auth/rbac';
import { withTenantContext, type TenantContext } from '@taxtronik/db';
import { bytesResponseBody, sanitizeFilenameForHeader } from '@taxtronik/storage';
import { evidenceService } from '@/server/container';
import { readModules } from '@/server/settings/modules';
import { buildReportModel, type ReportModel } from '@/server/risk/export/report-model';
import { renderDocx } from '@/server/risk/export/to-docx';
import { renderPdf } from '@/server/risk/export/to-pdf';
import { UnsupportedPdfTextError } from '@/server/documents/pdf-fonts';
import { assertSameOrigin } from '@/server/http/assert-same-origin';
import { isUuid } from '@/lib/uuid';
import {
  isRequestBodyTooLargeError,
  readRequestBodyBounded,
} from '@/server/http/bounded-form-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function safeFilename(title: string, ext: string): string {
  const base =
    Array.from((title || 'Subsumtion').replace(/[^\p{L}\p{N} _.-]+/gu, '_'))
      .slice(0, 80)
      .join('')
      .trim() || 'Subsumtion';
  return `${base}.${ext}`;
}

/** Zeichen außerhalb der eingebetteten PDF-Schriften (z. B. Emoji) sperren den
 *  PDF-Export ausdrücklich; der Grund geht an den Nutzer statt eines generischen 500. */
async function renderReport(model: ReportModel, isPdf: boolean): Promise<Buffer | NextResponse> {
  try {
    return isPdf ? await renderPdf(model) : await renderDocx(model);
  } catch (error) {
    if (!(error instanceof UnsupportedPdfTextError)) throw error;
    return NextResponse.json(
      { error: 'unsupported_text', message: error.message },
      { status: 422 },
    );
  }
}

/** Rund 25.000 Markierungs-IDs; mehr trägt keine Analyse. */
const MAX_SELECTION_BYTES = 1024 * 1024;
const SelectionSchema = z.object({ markingIds: z.array(z.string().uuid()).min(1) });

type RouteProps = { params: Promise<{ id: string; analysisId: string }> };

/**
 * Gewählte Markierungen; `undefined` steht für alle. Eine unlesbare Auswahl wird
 * abgelehnt; sonst enthielte der Bericht ungewollt alle Stellen.
 */
async function readSelection(
  req: NextRequest,
  partial: boolean,
): Promise<string[] | undefined | NextResponse> {
  if (!partial) {
    if (!req.nextUrl.searchParams.has('marks')) return undefined;
    // Eine vor dem Update geöffnete Seite nennt ihre Auswahl noch in der Adresse.
    return NextResponse.json(
      { error: 'validation', message: 'Bitte die Seite neu laden und erneut exportieren.' },
      { status: 400 },
    );
  }
  try {
    const body = await readRequestBodyBounded(req, MAX_SELECTION_BYTES);
    return SelectionSchema.parse(JSON.parse(new TextDecoder().decode(body))).markingIds;
  } catch (error) {
    const tooLarge = isRequestBodyTooLargeError(error);
    if (!tooLarge && !(error instanceof SyntaxError) && !(error instanceof z.ZodError)) throw error;
    return NextResponse.json(
      {
        error: 'validation',
        message: tooLarge
          ? 'Die Auswahl der Markierungen ist zu groß.'
          : 'Die Auswahl der Markierungen ist ungültig.',
      },
      { status: tooLarge ? 413 : 400 },
    );
  }
}

export function GET(req: NextRequest, props: RouteProps) {
  return exportReport(req, props);
}

export async function POST(req: NextRequest, props: RouteProps) {
  return assertSameOrigin(req, env.NEXTAUTH_URL) ?? (await exportReport(req, props, true));
}

/** Prüft Mandant, Zugriff und Vertraulichkeit; `null`, wenn exportiert werden darf. */
async function denyExport(
  ctx: TenantContext,
  id: string,
  analysisId: string,
): Promise<NextResponse | null> {
  // Mandant aus der Analyse ableiten + gegen die URL prüfen (IDOR-Schutz), dann
  // per-Mandant autorisieren (nicht über die clientId aus der URL).
  const a = await withTenantContext(ctx, (tx) =>
    tx.riskAnalysis.findUnique({
      where: { id: analysisId },
      select: { clientId: true, vertraulich: true },
    }),
  );
  if (!a?.clientId || a.clientId !== id)
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  let accessSession: Awaited<ReturnType<typeof requireSubsumtionAccess>>;
  try {
    accessSession = await requireSubsumtionAccess(a.clientId);
  } catch (e) {
    if (e instanceof ForbiddenError)
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    if (e instanceof UnauthorizedError)
      return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    throw e;
  }

  // Vertrauliche Analyse: der Report rendert den GANZEN Sachverhalt samt aller
  // Markierungen. Eine gekürzte Fassung wäre als „Subsumtions-Report" irreführend
  // (Hash, Zählungen und Fundstellen bezögen sich auf ein anderes Dokument), also
  // bleibt der Export denen vorbehalten, die den Sachverhalt ohnehin sehen.
  if (a.vertraulich) {
    const darfSchreiben = await withTenantContext(ctx, (tx) =>
      canWriteClientTx(tx, accessSession, a.clientId!),
    );
    if (!darfSchreiben) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  return null;
}

async function exportReport(req: NextRequest, { params }: RouteProps, partial = false) {
  const { id, analysisId } = await params;

  const session = await staffAuth();
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { tenantId, staffId } = session.user;
  const ctx: TenantContext = { tenantId, actorId: staffId, actorType: 'STAFF' };

  // Per-User-Rate-Limit (Defense in Depth): Report-Rendering (DOCX/PDF) ist
  // teuer + datenreich — gleiches Muster wie die übrigen Export-Routen.
  const exportRl = await checkStaffExportLimit('subsumtion', staffId);
  if (!exportRl.ok) {
    return NextResponse.json(
      { error: 'rate_limited', retryAfter: exportRl.retryAfter },
      { status: 429 },
    );
  }

  const modules = await readModules(ctx);
  if (!modules.risk) return NextResponse.json({ error: 'not found' }, { status: 404 });

  if (!isUuid(analysisId)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const denied = await denyExport(ctx, id, analysisId);
  if (denied) return denied;

  // Teilauswahl: nur diese Markierungen exportieren. Fremde IDs filtert
  // buildReportModel über die Schnittmenge weg (RLS-scoped).
  const markingIds = await readSelection(req, partial);
  if (markingIds instanceof NextResponse) return markingIds;

  const model = await buildReportModel(ctx, analysisId, markingIds ? { markingIds } : undefined);
  if (!model) return NextResponse.json({ error: 'not found' }, { status: 404 });

  const format = req.nextUrl.searchParams.get('format') === 'pdf' ? 'pdf' : 'docx';
  const isPdf = format === 'pdf';
  const buf = await renderReport(model, isPdf);
  if (buf instanceof NextResponse) return buf; // ohne erzeugten Report kein Audit-Eintrag
  const filename = safeFilename(model.title, isPdf ? 'pdf' : 'docx');

  // Audit-Eintrag erst nach erfolgreichem Aufbau (Compliance: wer hat wann
  // welchen Report exportiert) — analog client.belege.export.
  await withTenantContext(ctx, async (tx) => {
    await evidenceService.record(tx, {
      tenantId,
      actorType: 'STAFF',
      actorId: staffId,
      action: 'subsumtion.report.export',
      resourceType: 'risk_analysis',
      resourceId: analysisId,
      after: { clientId: id, format, markings: markingIds?.length ?? null },
      ip: getClientIp(req.headers),
      userAgent: req.headers.get('user-agent'),
    });
  });

  return new NextResponse(bytesResponseBody(buf), {
    status: 200,
    headers: {
      'content-type': isPdf
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'content-disposition': `attachment; filename="${sanitizeFilenameForHeader(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'cache-control': 'no-store',
    },
  });
}
