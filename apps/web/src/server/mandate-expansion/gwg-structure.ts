import { z } from 'zod';
import type { TxClient } from '@taxtronik/db';
import { normalizeNewlines } from '@/lib/newlines';
import type { StaffSession } from '@/server/auth/staff';
import { ActionError, assertClientAccessTx } from '@/server/auth/rbac';
import { lockGwgCheckLifecycleTx } from '@/server/gwg/reverification';
import { assertGwgEditable, claimCheckMutation } from '@/server/gwg/check-mutation';
import { assertShownClientKind, ShownClientKindSchema } from '@/server/gwg/shown-client-kind';
import { evidenceService } from '@/server/container';
import { loadStructureTx, STRUKTUR_ANONYMISIERT } from './service';

export const BindGwgStructureInput = z.object({
  clientId: z.uuid(),
  checkId: z.uuid(),
  shownClientKind: ShownClientKindSchema.optional(),
  versionId: z.uuid(),
  expectedBindingRevision: z.number().int().nonnegative(),
  note: z.string().trim().min(10).max(3000),
  confirmed: z.literal(true),
});

/**
 * Nummer der letzten Übernahme dieser Prüfung. Zeilen, deren Struktur einen unzugänglichen
 * Mandanten verknüpft, verbirgt die Datenbank; ihre Nummern sind trotzdem vergeben.
 */
export async function loadGwgStructureRevisionTx(tx: TxClient, checkId: string): Promise<number> {
  const [row] = await tx.$queryRaw<Array<{ revision: number }>>`
    SELECT app.gwg_structure_binding_revision(${checkId}::uuid) AS revision`;
  return row?.revision ?? 0;
}

export async function bindGwgStructureTx(tx: TxClient, session: StaffSession, raw: unknown) {
  const input = BindGwgStructureInput.parse(raw);
  const tenantId = session.user.tenantId;
  await assertClientAccessTx(tx, session, input.clientId);
  await lockGwgCheckLifecycleTx(tx, { tenantId, clientId: input.clientId });
  const check = await tx.gwgCheck.findFirst({
    where: { tenantId, clientId: input.clientId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { client: { select: { kind: true } } },
  });
  // `CONFLICT`: Das Formular lädt den aktuellen Stand nach und behält den Vermerk.
  if (!check || check.id !== input.checkId || check.destroyedAt)
    throw new ActionError(
      'Nur die neueste offene GwG-Prüfung kann eine Strukturversion übernehmen. Es wurde nichts gespeichert; der aktuelle Stand wird nachgeladen.',
      'CONFLICT',
    );
  assertShownClientKind(input.shownClientKind, check.client.kind);
  assertGwgEditable(check.status);
  const structure = await loadStructureTx(tx, session, input.clientId, input.versionId);
  if (!structure) throw new ActionError('Strukturversion nicht verfügbar.');
  if (structure.anonymisiert) throw new ActionError(STRUKTUR_ANONYMISIERT);
  const latest = await tx.gwgStructureBinding.findFirst({
    where: { gwgCheckId: input.checkId },
    orderBy: { revision: 'desc' },
  });
  const revision = await loadGwgStructureRevisionTx(tx, input.checkId);
  if (revision !== input.expectedBindingRevision)
    throw new ActionError(
      'Die Strukturübernahme wurde zwischenzeitlich geändert. Es wurde nichts gespeichert; der aktuelle Stand wird nachgeladen.',
      'CONFLICT',
    );
  // Nur die letzte Übernahme zählt; ist sie verborgen, liegt ihr eine andere Struktur zugrunde.
  // Ältere Vermerke sind mit CRLF gespeichert.
  if (
    latest?.revision === revision &&
    latest.structureVersionId === input.versionId &&
    normalizeNewlines(latest.note ?? '') === normalizeNewlines(input.note)
  )
    throw new ActionError('Diese Strukturversion mit diesem Vermerk ist bereits gebunden.');
  // Same mutation claim as existing GwG forms: a changed working basis needs a fresh submission.
  await claimCheckMutation(tx, {
    checkId: check.id,
    clientId: input.clientId,
    expectedStatus: check.status,
  });
  const binding = await tx.gwgStructureBinding.create({
    data: {
      tenantId,
      clientId: input.clientId,
      gwgCheckId: check.id,
      structureVersionId: structure.id,
      structureHash: structure.contentHash,
      revision: input.expectedBindingRevision + 1,
      note: input.note,
      createdBy: session.user.staffId,
    },
  });
  await evidenceService.record(tx, {
    tenantId,
    actorType: 'STAFF',
    actorId: session.user.staffId,
    action: 'gwg.structure.bind',
    resourceType: 'gwg_check',
    resourceId: check.id,
    after: {
      bindingId: binding.id,
      bindingRevision: binding.revision,
      structureVersionId: structure.id,
      structureHash: structure.contentHash,
      reviewStatus: 'DRAFT',
      manualInterpretationRequired: true,
    },
  });
  return binding.id;
}

export async function loadGwgStructureHistoryTx(
  tx: TxClient,
  session: StaffSession,
  clientId: string,
) {
  await assertClientAccessTx(tx, session, clientId);
  const bindings = await tx.gwgStructureBinding.findMany({
    where: { tenantId: session.user.tenantId, clientId, destroyedAt: null },
    include: {
      check: { select: { id: true, status: true, createdAt: true } },
      creator: { select: { fullName: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  const result = [];
  for (const binding of bindings) {
    if (!binding.structureVersionId) continue;
    try {
      const version = await loadStructureTx(tx, session, clientId, binding.structureVersionId);
      if (version && version.contentHash === binding.structureHash)
        result.push({ binding, version });
    } catch {
      /* No partial labels, counts or paths from inaccessible structure versions. */
    }
  }
  return result;
}
