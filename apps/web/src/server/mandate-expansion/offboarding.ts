import type { TaxNoticeStatus } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
import { ActionError, assertClientAccessTx, isStaffAdmin } from '@/server/auth/rbac';
import { evidenceService } from '@/server/container';
import { lockGwgCheckLifecycleTx } from '@/server/gwg/reverification';
import { cancelOpenGwgInvitesTx, GWG_INVITE_MANDATE_ENDED } from '@/server/gwg/open-invites';
import { QUELLE_LABELS } from '@/server/fristen/eintrag';
import { ladeOffeneBescheidfristen } from '@/server/fristen/kontrollbuch';
import { HANDOVER_MAX_DOCUMENTS, HANDOVER_MAX_TOTAL_MIB } from './handover-scope';
import { contentHash, parseEndDate } from './model';
import { assistanceSnapshotHash } from '@/server/client-assistance/snapshot';

export function handoverPreparationHash(run: {
  sourceHash: string;
  recipient: string;
  endDate: Date;
  handoverNote: string;
  retentionNote: string;
  documents: Array<{
    documentVersionId: string | null;
    approvedBy: string | null;
    approvedAt: Date | null;
    sensitiveApproved: boolean;
  }>;
}) {
  return assistanceSnapshotHash({
    sourceHash: run.sourceHash,
    recipient: run.recipient,
    endDate: run.endDate.toISOString(),
    handoverNote: run.handoverNote,
    retentionNote: run.retentionNote,
    documents: run.documents
      .map((d) => ({
        id: d.documentVersionId,
        approvedBy: d.approvedBy,
        approvedAt: d.approvedAt?.toISOString() ?? null,
        sensitiveApproved: d.sensitiveApproved,
      }))
      .sort((a, b) => (a.id ?? '').localeCompare(b.id ?? '')),
  });
}

export function sensitiveHandoverDocument(document: {
  classification: string;
  requiresPayrollAccess?: boolean;
}) {
  return (
    Boolean(document.requiresPayrollAccess) ||
    ['GWG_EVIDENCE', 'STAFF_PRIVATE', 'PERSONNEL'].includes(document.classification)
  );
}
export async function payrollHandoverAllowedTx(tx: TxClient, session: StaffSession) {
  const rows = await tx.$queryRaw<
    Array<{ allowed: boolean }>
  >`SELECT app.expansion_staff_permission(${session.user.tenantId}::uuid,${session.user.staffId}::uuid,'PAYROLL_MANAGE') AS allowed`;
  return rows?.[0]?.allowed === true;
}

const STAPEL = 500;

/** Liest einen nach ID geordneten Bestand vollständig, aber in begrenzten Abfragen. */
async function ladeStapelweise<T extends { id: string }>(
  lade: (stapel: { take: number; cursor?: { id: string }; skip?: number }) => Promise<T[]>,
): Promise<T[]> {
  const alle: T[] = [];
  for (;;) {
    const letzte = alle.at(-1);
    const stapel = await lade({
      take: STAPEL,
      ...(letzte ? { cursor: { id: letzte.id }, skip: 1 } : {}),
    });
    alle.push(...stapel);
    if (stapel.length < STAPEL) return alle;
  }
}

/** Rechtsbehelfsverfahren, die unabhängig von einer offenen Frist weiterlaufen. */
const LAUFENDE_VERFAHREN: ReadonlySet<TaxNoticeStatus> = new Set([
  'EINSPRUCH',
  'TEILABHILFE',
  'TEILEINSPRUCHSENTSCHEIDUNG',
  'ZURUECKGEWIESEN',
  'KLAGE',
]);

/**
 * TAX-CONTROL-STATUS-001: Welche Bescheidfrist offen ist, entscheidet allein das
 * Fristenkontrollbuch. Dazu kommen laufende Verfahren ohne offene Frist, die eine
 * Nachfolge ebenfalls kennen muss.
 */
async function offeneBescheideTx(tx: TxClient, tenantId: string, clientId: string) {
  const fristen = new Map<string, Array<{ art: string; datum: string | null }>>();
  for (const eintrag of await ladeOffeneBescheidfristen(tx, clientId)) {
    fristen.set(eintrag.id, [
      ...(fristen.get(eintrag.id) ?? []),
      {
        art: eintrag.artLabel ?? QUELLE_LABELS[eintrag.quelle],
        datum: eintrag.faelligAm?.toISOString().slice(0, 10) ?? null,
      },
    ]);
  }
  const bescheide = await ladeStapelweise((stapel) =>
    tx.taxNotice.findMany({
      where: { clientId, tenantId },
      select: { id: true, kind: true, period: true, status: true },
      orderBy: { id: 'asc' },
      ...stapel,
    }),
  );
  return bescheide
    .filter((n) => fristen.has(n.id) || LAUFENDE_VERFAHREN.has(n.status))
    .map((n) => ({ ...n, fristen: fristen.get(n.id) ?? [] }));
}

export async function offboardingSourceTx(tx: TxClient, session: StaffSession, clientId: string) {
  await assertClientAccessTx(tx, session, clientId);
  const client = await tx.client.findFirst({
    where: { id: clientId, tenantId: session.user.tenantId, anonymizedAt: null },
    select: { id: true, name: true, mandateEndedAt: true },
  });
  if (!client) throw new ActionError('Mandant nicht verfügbar.');
  const payrollAllowed = await payrollHandoverAllowedTx(tx, session);
  const [documents, deadlines, notices, requests, contacts, checks] = await Promise.all([
    ladeStapelweise((stapel) =>
      tx.document.findMany({
        where: {
          clientId,
          tenantId: session.user.tenantId,
          deletedAt: null,
          ...(!payrollAllowed
            ? { classification: { not: 'PERSONNEL' as const }, requiresPayrollAccess: false }
            : {}),
          gwgDestructionRequestedAt: null,
          gwgDestroyedAt: null,
          mandateArtifact: null,
          // Ungeprüfte Dokumente legt das Portal ohne Mengengrenze an (docs/adr/0027). Die
          // neueste Fassung entscheidet unten.
          versions: { some: { scanStatus: 'CLEAN' } },
        },
        include: { versions: { orderBy: { versionNo: 'desc' }, take: 1 } },
        orderBy: { id: 'asc' },
        ...stapel,
      }),
    ),
    ladeStapelweise((stapel) =>
      tx.taxDeadline.findMany({
        where: {
          clientId,
          tenantId: session.user.tenantId,
          status: { notIn: ['DONE', 'SKIPPED'] },
        },
        select: { id: true, kind: true, period: true, dueDate: true, status: true },
        orderBy: { id: 'asc' },
        ...stapel,
      }),
    ),
    offeneBescheideTx(tx, session.user.tenantId, clientId),
    ladeStapelweise((stapel) =>
      tx.request.findMany({
        where: {
          clientId,
          tenantId: session.user.tenantId,
          status: { in: ['OPEN', 'IN_PROGRESS', 'RESPONDED'] },
        },
        select: { id: true, title: true, status: true },
        orderBy: { id: 'asc' },
        ...stapel,
      }),
    ),
    tx.clientContact.findMany({
      where: { clientId, tenantId: session.user.tenantId, active: true },
      select: { id: true },
      orderBy: { id: 'asc' },
    }),
    tx.gwgCheck.findMany({
      where: { clientId, tenantId: session.user.tenantId, destroyedAt: null },
      select: { id: true, status: true },
      orderBy: { id: 'asc' },
    }),
  ]);
  const docs = documents
    .filter((d) => d.versions[0]?.scanStatus === 'CLEAN' && d.versions[0]?.scanCompletedAt)
    .map((d) => ({
      id: d.id,
      title: d.title,
      classification: d.classification,
      requiresPayrollAccess: d.requiresPayrollAccess,
      versionId: d.versions[0]!.id,
      sha256: Buffer.from(d.versions[0]!.sha256).toString('hex'),
      sizeBytes: d.versions[0]!.sizeBytes.toString(),
      retentionUntil: d.retentionUntil?.toISOString() ?? null,
    }));
  const snapshot = {
    clientId,
    clientName: client.name,
    documents: docs,
    deadlines: deadlines.map((d) => ({ ...d, dueDate: d.dueDate.toISOString() })),
    notices,
    requests,
    contactIds: contacts.map((c) => c.id),
    gwgChecks: checks,
  };
  return { client, snapshot, hash: contentHash(snapshot) };
}
export async function prepareOffboardingTx(
  tx: TxClient,
  session: StaffSession,
  input: {
    clientId: string;
    expectedHash: string;
    endDate: string;
    versionIds: string[];
    handoverNote: string;
    retentionNote: string;
    recipient: string;
    sensitiveVersionIds: string[];
  },
) {
  if (!isStaffAdmin(session))
    throw new ActionError('Nur ADMIN/PARTNER darf die Beendigung vorbereiten.');
  await tx.$queryRaw`SELECT id FROM client WHERE id=${input.clientId}::uuid AND tenant_id=${session.user.tenantId}::uuid FOR UPDATE`;
  const source = await offboardingSourceTx(tx, session, input.clientId);
  if (source.client.mandateEndedAt) throw new ActionError('Das Mandat ist bereits beendet.');
  if (source.hash !== input.expectedHash)
    throw new ActionError('Die Akte hat sich geändert. Bitte neu laden und erneut prüfen.');
  if (input.recipient.trim().length < 10)
    throw new ActionError('Empfänger mit Name und eindeutiger Zustell-/Kontaktangabe bestätigen.');
  let endDate: Date;
  try {
    endDate = parseEndDate(input.endDate);
  } catch (e) {
    throw new ActionError((e as Error).message);
  }
  const ids = [...new Set(input.versionIds)];
  if (ids.length > HANDOVER_MAX_DOCUMENTS)
    throw new ActionError(
      `Ein Übergabepaket umfasst höchstens ${HANDOVER_MAX_DOCUMENTS} Dokumentfassungen. Bitte die Auswahl verkleinern.`,
    );
  const bestand = new Map(source.snapshot.documents.map((d) => [d.versionId, d]));
  const auswahl = ids.flatMap((id) => bestand.get(id) ?? []);
  if (auswahl.length !== ids.length)
    throw new ActionError(
      'Eine ausgewählte Dokumentfassung ist nicht mehr freigegeben oder verfügbar.',
    );
  if (
    auswahl.some(
      (d) => sensitiveHandoverDocument(d) && !input.sensitiveVersionIds.includes(d.versionId),
    )
  )
    throw new ActionError(
      'Jede ausgewählte sensible Fassung benötigt eine zusätzliche ausdrückliche Herausgabefreigabe für den Empfänger.',
    );
  if (auswahl.some((d) => BigInt(d.sizeBytes) > 24n * 1024n * 1024n))
    throw new ActionError(
      'Eine Dokumentfassung überschreitet 24 MiB. Für diesen Umfang ist ein gesonderter Übergabeweg erforderlich.',
    );
  if (
    auswahl.reduce((sum, d) => sum + BigInt(d.sizeBytes), 0n) >
    BigInt(HANDOVER_MAX_TOTAL_MIB) * 1024n * 1024n
  )
    throw new ActionError(
      `Das Übergabepaket darf höchstens ${HANDOVER_MAX_TOTAL_MIB} MiB umfassen.`,
    );
  const existing = await tx.mandateOffboarding.findFirst({
    where: { clientId: input.clientId, tenantId: session.user.tenantId, completedAt: null },
  });
  const data = {
    endDate,
    sourceHash: source.hash,
    sourceSnapshot: source.snapshot,
    handoverNote: input.handoverNote,
    retentionNote: input.retentionNote,
    recipient: input.recipient.trim(),
  };
  const run = existing
    ? await tx.mandateOffboarding.update({ where: { id: existing.id }, data })
    : await tx.mandateOffboarding.create({
        data: {
          ...data,
          tenantId: session.user.tenantId,
          clientId: input.clientId,
          createdBy: session.user.staffId,
        },
      });
  await tx.mandateOffboardingDocument.deleteMany({
    where: { offboardingId: run.id, tenantId: session.user.tenantId },
  });
  if (ids.length)
    await tx.mandateOffboardingDocument.createMany({
      data: ids.map((documentVersionId) => ({
        tenantId: session.user.tenantId,
        offboardingId: run.id,
        documentVersionId,
        approvedBy: session.user.staffId,
        approvedAt: new Date(),
        sensitiveApproved: input.sensitiveVersionIds.includes(documentVersionId),
      })),
    });
  await evidenceService.record(tx, {
    tenantId: session.user.tenantId,
    actorType: 'STAFF',
    actorId: session.user.staffId,
    action: 'mandate.offboarding.prepare',
    resourceType: 'client',
    resourceId: input.clientId,
    after: { offboardingId: run.id, sourceHash: source.hash, selectedDocuments: ids.length },
  });
  return run.id;
}
export async function finishOffboardingTx(
  tx: TxClient,
  session: StaffSession,
  id: string,
  expectedHash: string,
) {
  if (!isStaffAdmin(session)) throw new ActionError('Nur ADMIN/PARTNER darf das Mandat beenden.');
  const run = await tx.mandateOffboarding.findFirst({
    where: { id, tenantId: session.user.tenantId },
  });
  if (!run) throw new ActionError('Übergabe nicht gefunden.');
  await assertClientAccessTx(tx, session, run.clientId);
  // Wie Ausstellen und Absenden einer GwG-Einladung: Sperre vor der Mandantenzeile.
  await lockGwgCheckLifecycleTx(tx, { tenantId: session.user.tenantId, clientId: run.clientId });
  await tx.$queryRaw`SELECT id FROM client WHERE id=${run.clientId}::uuid AND tenant_id=${session.user.tenantId}::uuid FOR UPDATE`;
  const current = await tx.mandateOffboarding.findFirst({
    where: { id, tenantId: session.user.tenantId, completedAt: null },
    include: { documents: true },
  });
  if (!current) throw new ActionError('Diese Übergabe wurde bereits abgeschlossen.');
  const source = await offboardingSourceTx(tx, session, run.clientId);
  if (source.client.mandateEndedAt || source.hash !== current.sourceHash)
    throw new ActionError('Akte oder Mandatsstatus geändert. Übergabe erneut vorbereiten.');
  if (handoverPreparationHash(current) !== expectedHash)
    throw new ActionError(
      'Empfänger oder Freigabestand wurde geändert. Vor dem Abschluss neu laden und erneut prüfen.',
    );
  const artifacts = await tx.mandateArtifact.findMany({
    where: { offboardingId: id, sourceHash: handoverPreparationHash(current) },
    include: { documentVersion: { include: { document: true } } },
  });
  if (
    !artifacts.some((a) => a.groupKey === 'PROTOCOL') ||
    artifacts.some(
      (a) =>
        a.status !== 'READY' ||
        !a.documentVersion ||
        a.documentVersion.scanStatus !== 'CLEAN' ||
        !a.documentVersion.scanCompletedAt ||
        a.documentVersion.document.deletedAt ||
        a.documentVersion.document.gwgDestroyedAt ||
        a.documentVersion.document.gwgDestructionRequestedAt,
    )
  )
    throw new ActionError(
      'Zuerst das PDF-Protokoll und sämtliche ZIP-Teile dieses Freigabestands vollständig archivieren und prüfen.',
    );
  const completedAt = new Date();
  await tx.client.update({
    where: { id: run.clientId },
    data: { mandateEndedAt: current.endDate },
  });
  const cancelledGwgInvites = await cancelOpenGwgInvitesTx(tx, {
    tenantId: session.user.tenantId,
    clientId: run.clientId,
    cancelledByStaff: session.user.staffId,
    cancellationReason: GWG_INVITE_MANDATE_ENDED,
  });
  await tx.mandateOffboarding.update({ where: { id }, data: { completedAt } });
  await evidenceService.record(tx, {
    tenantId: session.user.tenantId,
    actorType: 'STAFF',
    actorId: session.user.staffId,
    action: 'client.mandate.end',
    resourceType: 'client',
    resourceId: run.clientId,
    after: {
      offboardingId: id,
      mandateEndedAt: current.endDate.toISOString(),
      cancelledGwgInvites,
      sourceHash: current.sourceHash,
      portalAccess: 'blocked_by_mandate_state',
      retentionDecision: 'manual_review_only',
    },
  });
  return { clientId: run.clientId };
}
