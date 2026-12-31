import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { withTenantContext, type TxClient, type TenantContext } from '@taxtronik/db';
import { ActionError } from '@/server/actions/action-error';
import type { SurfaceAccess } from '@/server/actions/surface-access';
import { evidenceService } from '@/server/container';
import {
  CASE_DEFINITIONS,
  caseModule,
  validateCaseAnswers,
  type CaseKind,
  type CaseField,
  CASE_KINDS,
} from './definitions';
import {
  assistanceSnapshotHash,
  buildAssistanceSnapshot,
  caseFields,
  DOCX_VERSION_WHERE,
} from './snapshot';
import { checkPortalWriteLimit } from '@/server/rate-limit';

export type Surface = SurfaceAccess['surface'];
export function assistanceDocumentWhere(surface: Surface, tenantId: string, clientId: string) {
  return {
    tenantId,
    clientId,
    deletedAt: null,
    gwgDestroyedAt: null,
    gwgDestructionRequestedAt: null,
    requiresPayrollAccess: false,
    classification: {
      notIn: ['GWG_EVIDENCE', 'STAFF_PRIVATE', 'PERSONNEL'] as Array<
        'GWG_EVIDENCE' | 'STAFF_PRIVATE' | 'PERSONNEL'
      >,
    },
    ...(surface === 'portal' ? { sharedWithClientAt: { not: null } } : {}),
  };
}
const inputSchema = z.object({
  id: z.uuid().optional(),
  clientId: z.uuid(),
  kind: z.enum(CASE_KINDS),
  expectedRevision: z.number().int().nonnegative(),
  submit: z.boolean(),
  confirmed: z.boolean(),
  answers: z.record(z.string(), z.string().max(12000)),
  sourceVersionId: z.union([z.uuid(), z.literal('')]).optional(),
});
type AssistanceInput = z.infer<typeof inputSchema>;
export async function assistanceAccess(access: SurfaceAccess, kind: CaseKind, clientId: string) {
  const guard = await access.guard({ module: caseModule(kind) });
  if (!guard.ok) throw new ActionError(guard.error);
  const guardMutationTx = async (tx: TxClient) => {
    await guard.assertClientTx(tx, clientId);
    const client = await tx.client.findFirst({
      where: {
        id: clientId,
        tenantId: guard.ctx.tenantId,
        allowActive: true,
        anonymizedAt: null,
        mandateEndedAt: null,
      },
      select: { id: true },
    });
    if (!client) throw new ActionError('Mandat nicht aktiv.');
  };
  return { ctx: guard.ctx, guardMutationTx };
}
export async function withAssistance<T>(
  access: SurfaceAccess,
  kind: CaseKind,
  clientId: string,
  fn: (tx: TxClient, ctx: TenantContext) => Promise<T>,
): Promise<T> {
  const { ctx, guardMutationTx } = await assistanceAccess(access, kind, clientId);
  return withTenantContext(ctx, async (tx) => {
    await guardMutationTx(tx);
    return fn(tx, ctx);
  });
}
export async function recordRevisionTx(tx: TxClient, ctx: TenantContext, id: string) {
  const item = await tx.clientAssistanceCase.findUniqueOrThrow({ where: { id } });
  const occurredAt = new Date();
  const snapshot = buildAssistanceSnapshot(item, occurredAt);
  await tx.clientAssistanceRevision.create({
    data: {
      caseId: id,
      revision: item.revision,
      answers: item.answers as Record<string, string>,
      status: item.status,
      actorId: ctx.actorId!,
      actorType: ctx.actorType,
      occurredAt,
      snapshot,
      snapshotHash: assistanceSnapshotHash(snapshot),
      sourceVersionId: item.sourceDocumentVersionId,
      externalVersionId: item.externalDocumentVersionId,
    },
    select: { id: true },
  });
}

async function assertAssistanceWriteLimit(surface: Surface, actorId: string | null): Promise<void> {
  if (surface === 'portal' && !(await checkPortalWriteLimit(actorId!)).ok)
    throw new ActionError('Zu viele Änderungen. Bitte später erneut versuchen.');
}

async function selectedAssistanceSourceHashTx(
  tx: TxClient,
  surface: Surface,
  ctx: TenantContext,
  input: AssistanceInput,
): Promise<string | null> {
  if (!input.sourceVersionId) return null;
  const version = await tx.documentVersion.findFirst({
    where: {
      id: input.sourceVersionId,
      scanStatus: 'CLEAN',
      scanCompletedAt: { not: null },
      document: assistanceDocumentWhere(surface, ctx.tenantId, input.clientId),
    },
    select: { sha256: true },
  });
  if (!version) throw new ActionError('Originalbeleg nicht verfügbar oder nicht geprüft.');
  return Buffer.from(version.sha256).toString('hex');
}

/**
 * Hält den Vorgang bis zum Ende der Transaktion fest, damit die danach gelesene Fassung gilt.
 * Der Portalprozess darf `revision` im UPDATE nicht vergleichen (ACCESS-TENANT-RLS-001).
 */
async function lockAssistanceCaseTx(tx: TxClient, id: string): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM public.client_assistance_case WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
}

async function previousAssistanceCaseTx(tx: TxClient, ctx: TenantContext, input: AssistanceInput) {
  if (!input.id) return null;
  await lockAssistanceCaseTx(tx, input.id);
  const previous = await tx.clientAssistanceCase.findFirst({
    where: {
      id: input.id,
      tenantId: ctx.tenantId,
      clientId: input.clientId,
      kind: input.kind,
    },
  });
  if (!previous) throw new ActionError('Vorgang nicht gefunden.');
  return previous;
}

type AssistanceCase = NonNullable<Awaited<ReturnType<typeof previousAssistanceCaseTx>>>;

async function assertPreviousAssistanceSourceTx(
  tx: TxClient,
  surface: Surface,
  ctx: TenantContext,
  input: AssistanceInput,
  previous: AssistanceCase | null,
): Promise<void> {
  if (previous?.externalDocumentVersionId)
    throw new ActionError(
      'Für eine externe Word-Fassung bitte die korrigierte Datei als neue Fassung übernehmen. Strukturfelder werden nicht automatisch synchronisiert.',
    );
  if (!previous?.sourceDocumentVersionId) return;
  const source = await tx.documentVersion.findFirst({
    where: {
      id: previous.sourceDocumentVersionId,
      scanStatus: 'CLEAN',
      scanCompletedAt: { not: null },
      document: assistanceDocumentWhere(surface, ctx.tenantId, input.clientId),
    },
    select: { sha256: true },
  });
  if (!source || Buffer.from(source.sha256).toString('hex') !== previous.sourceHash)
    throw new ActionError('Der fest verbundene Originalbeleg ist nicht verfügbar.');
}

function assistanceFields(previous: AssistanceCase | null, input: AssistanceInput): CaseField[] {
  return previous ? caseFields(previous.schemaSnapshot) : CASE_DEFINITIONS[input.kind].fields;
}

function assistanceSourceId(
  previous: AssistanceCase | null,
  input: AssistanceInput,
): string | null {
  return previous?.sourceDocumentVersionId ?? input.sourceVersionId ?? null;
}

function assertAssistanceInput(
  input: AssistanceInput,
  previous: AssistanceCase | null,
  fields: CaseField[],
  sourceId: string | null,
): void {
  const errors = validateCaseAnswers(
    input.kind,
    input.answers,
    input.submit,
    input.confirmed,
    fields,
  );
  if (errors.length) throw new ActionError(errors.join(' '));
  if (previous && previous.revision !== input.expectedRevision)
    throw new ActionError('Der Vorgang wurde zwischenzeitlich geändert. Bitte neu laden.');
  if (previous && !['DRAFT', 'RETURNED'].includes(previous.status))
    throw new ActionError(
      'Zuerst eine Korrektur anfordern; eingereichte Fassungen bleiben unverändert.',
    );
  if (
    previous?.sourceDocumentVersionId &&
    input.sourceVersionId &&
    previous.sourceDocumentVersionId !== input.sourceVersionId
  )
    throw new ActionError('Der Originalbeleg ist bereits fest mit diesem Vorgang verbunden.');
  if (input.submit && input.kind === 'BEWIRTUNG' && !sourceId)
    throw new ActionError('Bitte einen geprüften Originalbeleg zuordnen.');
}

function assistanceMutation(
  surface: Surface,
  ctx: TenantContext,
  input: AssistanceInput,
  previous: AssistanceCase | null,
  sourceId: string | null,
  selectedSourceHash: string | null,
) {
  const revision = (previous?.revision ?? 0) + 1;
  return {
    revision,
    data: {
      answers: input.answers,
      revision,
      status: input.submit ? 'SUBMITTED' : 'DRAFT',
      sourceDocumentVersionId: sourceId || null,
      sourceHash: previous?.sourceHash ?? selectedSourceHash,
      confirmedAt: input.submit && input.confirmed ? new Date() : null,
      reviewedByStaff: null,
      reviewNote: null,
      submittedByContact:
        surface === 'portal' && input.submit ? ctx.actorId : (previous?.submittedByContact ?? null),
    },
  } as const;
}

async function persistAssistanceCaseTx(
  tx: TxClient,
  ctx: TenantContext,
  input: AssistanceInput,
  previous: AssistanceCase | null,
  data: ReturnType<typeof assistanceMutation>['data'],
): Promise<string> {
  if (previous) {
    await tx.clientAssistanceCase.update({
      where: { id: previous.id },
      data,
      select: { id: true },
    });
    return previous.id;
  }
  const created = await tx.clientAssistanceCase.create({
    data: {
      tenantId: ctx.tenantId,
      clientId: input.clientId,
      kind: input.kind,
      title: CASE_DEFINITIONS[input.kind].title,
      schemaSnapshot: JSON.parse(JSON.stringify(CASE_DEFINITIONS[input.kind])),
      ...data,
    },
    select: { id: true },
  });
  return created.id;
}

export async function saveAssistance(access: SurfaceAccess, raw: unknown): Promise<{ id: string }> {
  const { surface } = access;
  const input = inputSchema.parse(raw);
  return withAssistance(access, input.kind, input.clientId, async (tx, ctx) => {
    await assertAssistanceWriteLimit(surface, ctx.actorId);
    const sourceHash = await selectedAssistanceSourceHashTx(tx, surface, ctx, input);
    const previous = await previousAssistanceCaseTx(tx, ctx, input);
    await assertPreviousAssistanceSourceTx(tx, surface, ctx, input, previous);
    const sourceId = assistanceSourceId(previous, input);
    assertAssistanceInput(input, previous, assistanceFields(previous, input), sourceId);
    const mutation = assistanceMutation(surface, ctx, input, previous, sourceId, sourceHash);
    const id = await persistAssistanceCaseTx(tx, ctx, input, previous, mutation.data);
    await recordRevisionTx(tx, ctx, id);
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      action: 'client_assistance.' + (input.submit ? 'submitted' : 'saved'),
      resourceType: 'client_assistance_case',
      resourceId: id,
      after: {
        revision: mutation.revision,
        kind: input.kind,
        sourceHash: previous?.sourceHash ?? sourceHash,
        confirmed: input.confirmed,
      },
    });
    return { id };
  });
}
// Exakter Stringvergleich wie zuvor, aber in konstanter Zeit, damit
// Hashvergleiche einheitlich über timingSafeEqual laufen.
function sameStoredHash(candidate: string, stored: string | null): boolean {
  if (stored === null) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(stored, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function reimportAssistance(access: SurfaceAccess, raw: unknown) {
  const { surface } = access;
  const input = z
    .object({
      id: z.uuid(),
      clientId: z.uuid(),
      kind: z.literal('PROCEDURE'),
      expectedRevision: z.number().int().positive(),
      documentVersionId: z.uuid(),
      confirmed: z.literal(true),
    })
    .parse(raw);
  return withAssistance(access, input.kind, input.clientId, async (tx, ctx) => {
    if (surface === 'portal' && !(await checkPortalWriteLimit(ctx.actorId!)).ok)
      throw new ActionError('Zu viele Änderungen. Bitte später erneut versuchen.');
    await lockAssistanceCaseTx(tx, input.id);
    const item = await tx.clientAssistanceCase.findFirst({
      where: {
        id: input.id,
        clientId: input.clientId,
        kind: input.kind,
        revision: input.expectedRevision,
      },
    });
    if (!item) throw new ActionError('Vorgang wurde geändert. Bitte neu laden.');
    const version = await tx.documentVersion.findFirst({
      where: {
        id: input.documentVersionId,
        scanStatus: 'CLEAN',
        scanCompletedAt: { not: null },
        document: assistanceDocumentWhere(surface, ctx.tenantId, input.clientId),
        ...DOCX_VERSION_WHERE,
      },
      select: { id: true, sha256: true },
    });
    if (!version)
      throw new ActionError(
        'Eine geprüfte Word-Datei desselben Mandanten aus der Dokumentablage auswählen.',
      );
    const hash = Buffer.from(version.sha256).toString('hex');
    if (sameStoredHash(hash, item.externalDocumentHash))
      throw new ActionError('Diese unveränderten Word-Inhalte sind bereits die aktuelle Fassung.');
    await tx.clientAssistanceCase.update({
      where: { id: item.id },
      data: {
        revision: item.revision + 1,
        status: 'SUBMITTED',
        externalDocumentVersionId: version.id,
        externalDocumentHash: hash,
        reviewedByStaff: null,
        reviewNote: null,
        confirmedAt: new Date(),
        submittedByContact: surface === 'portal' ? ctx.actorId : item.submittedByContact,
      },
      select: { id: true },
    });
    await recordRevisionTx(tx, ctx, item.id);
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: ctx.actorType,
      actorId: ctx.actorId,
      action: 'client_assistance.word_reimported',
      resourceType: 'client_assistance_case',
      resourceId: item.id,
      after: {
        revision: item.revision + 1,
        externalDocumentVersionId: version.id,
        externalHash: hash,
        reviewRequired: true,
      },
    });
    return { id: item.id };
  });
}
