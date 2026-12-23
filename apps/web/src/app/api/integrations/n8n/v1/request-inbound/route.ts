import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  authenticateN8nCallback,
  n8nCallbackRejectResponse,
  runReservedN8nCallback,
} from '@/server/n8n/callback-auth';
import { handleInboundRequestEmail } from '@/server/n8n/operations';
import {
  getCompletedN8nCallbackReceipt,
  N8N_CALLBACK_OPERATIONS,
  N8nCallbackReceiptConflictError,
} from '@/server/n8n/callback-receipts';
import { INBOUND_MAIL_FIELDS, N8N_CALLBACK_MAX_BODY_BYTES } from '@/server/n8n/callback-schemas';
import { readRequestTextBounded } from '@/server/http/bounded-form-data';
import { log } from '@/server/logger';

const InboundSchema = z.object(INBOUND_MAIL_FIELDS).strict();

export async function POST(request: NextRequest) {
  const auth = await authenticateN8nCallback(request, 'inbound-mail:write');
  if (!auth.ok) {
    log.warn(
      { component: 'n8n-callback', reason: auth.reason, status: auth.status },
      'n8n callback rejected',
    );
    return n8nCallbackRejectResponse(auth);
  }

  let body: unknown;
  try {
    body = JSON.parse(await readRequestTextBounded(request, N8N_CALLBACK_MAX_BODY_BYTES));
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  const parsed = InboundSchema.safeParse(body);
  if (!parsed.success) {
    // Feldgenaue Details wie bei research-result — siehe Kommentar dort.
    return NextResponse.json(
      {
        error: 'validation_error',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.') || '(root)',
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }

  const callbackReceipt = {
    tenantId: auth.tenantId,
    connectionId: auth.connectionId,
    requestId: auth.requestId,
    operation: N8N_CALLBACK_OPERATIONS.inboundMail,
  };
  const completedReplayResponse = async () =>
    (await getCompletedN8nCallbackReceipt(callbackReceipt))
      ? NextResponse.json({ ok: true, duplicate: true })
      : null;
  const writeInboundResponse = async () => {
    const completedReplay = await completedReplayResponse();
    if (completedReplay) return completedReplay;

    try {
      const result = await handleInboundRequestEmail(auth.tenantId, parsed.data, callbackReceipt);
      if (result.status !== 200) {
        return NextResponse.json({ error: result.error }, { status: result.status });
      }
      return NextResponse.json({ ok: true, duplicate: result.duplicate });
    } catch (error) {
      if (error instanceof N8nCallbackReceiptConflictError) {
        return NextResponse.json({ error: 'duplicate_request' }, { status: 409 });
      }
      throw error;
    }
  };

  return runReservedN8nCallback(auth, writeInboundResponse, {
    onReplay: completedReplayResponse,
  });
}
