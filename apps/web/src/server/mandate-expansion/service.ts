import type { ClientKind, Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { containsIgnoringCase } from '@taxtronik/db/like-pattern';
import type { StaffSession } from '@/server/auth/staff';
import { ActionError, assertClientAccessTx, ForbiddenError } from '@/server/auth/rbac';
import { clientPickerWhereTx, loadClientPickerOptionTx } from '@/server/clients/picker';
import { evidenceService } from '@/server/container';
import { StructureSchema, structureHash, type StructureInput } from './model';
import {
  dependencyCycleErrorTx,
  describeWorkflowStepsTx,
  listDependenciesTx,
} from './dependencies';

/** So viele Schritte bietet die Abhängigkeitsübersicht je Auswahlfeld an. */
export const DEPENDENCY_ITEM_LIMIT = 1000;

/**
 * Ein sichtbarer, nicht anonymisierter Mandant (gleiche Regel wie
 * `visibleMandatesWhereTx`). Die Auswahlseiten laden nur den gewählten
 * Mandanten; früher war ab Mandant 1.001 keiner erreichbar.
 */
export async function visibleMandateTx(
  tx: TxClient,
  session: StaffSession,
  clientId: string,
): Promise<{ id: string; name: string } | null> {
  const option = await loadClientPickerOptionTx(tx, session, clientId, ['notAnonymized']);
  return option ? { id: option.id, name: option.name } : null;
}

/**
 * Sichtbare, nicht anonymisierte Mandanten als Relationsfilter: Tenant der
 * Session, `accessibleClientsWhereFor` (Admin/Partner, OPEN + vertraulich,
 * RESTRICTED) und `anonymizedAt: null`. PostgreSQL wertet die Regel über
 * `client` und `client_responsibility` aus; die App lädt den Bestand nicht.
 * Früher lud `visibleMandatesTx` die ersten 1.000 Mandanten nach Namen und
 * hängte ihre IDs als IN-Liste an: Schritte ab Mandant 1.001 fehlten (P-02).
 */
export async function visibleMandatesWhereTx(
  tx: TxClient,
  session: StaffSession,
): Promise<Prisma.ClientWhereInput> {
  return clientPickerWhereTx(tx, session, ['notAnonymized']);
}

const ANONYMISIERTER_MANDANT = 'Anonymisierter Mandant';

/** MANDATE-STRUCTURE-001: Neue Nachweise nennen, was die bearbeitende Person sieht. */
export const STRUKTUR_ANONYMISIERT =
  'Ein verknüpfter Mandant wurde anonymisiert. Bitte zuerst eine neue Strukturversion speichern.';

/**
 * Ersetzt anonymisierte Mandanten durch neutrale Knoten ohne Aktenbezug. Die
 * gespeicherte Version bleibt unverändert; ihre frühere Bezeichnung verlässt den
 * Server nicht, auch nicht über Vermerke, die sie wörtlich nennen. Eine neue
 * Version übernimmt den neutralen Knoten und ist damit wieder vollständig nutzbar.
 */
function neutraleStruktur(
  input: StructureInput,
  anonymisiert: ReadonlyMap<string, ClientKind>,
): StructureInput {
  const frueher = new Map(
    input.nodes.flatMap((n) => {
      const art = n.linkedClientId ? anonymisiert.get(n.linkedClientId) : undefined;
      return art ? [[n.key, { art, label: n.label }] as const] : [];
    }),
  );
  if (frueher.size === 0) return input;
  const namen = [...frueher.values()]
    .sort((a, b) => b.label.length - a.label.length)
    .map(({ label }) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const nennung = new RegExp(`(?<![\\p{L}\\p{N}])(?:${namen})(?![\\p{L}\\p{N}])`, 'giu');
  const ohneNamen = (text: string) => text.replace(nennung, ANONYMISIERTER_MANDANT);
  return {
    ...input,
    note: ohneNamen(input.note),
    nodes: input.nodes.map((n) => {
      const knoten = frueher.get(n.key);
      if (!knoten) return n.linkedClientId ? n : { ...n, label: ohneNamen(n.label) };
      return {
        ...n,
        kind: knoten.art === 'NATPERS' ? 'PERSON' : 'ORGANIZATION',
        label: ANONYMISIERTER_MANDANT,
        linkedClientId: null,
      };
    }),
    edges: input.edges.map((e) => ({
      ...e,
      note: frueher.has(e.from) || frueher.has(e.to) ? '' : ohneNamen(e.note),
    })),
  };
}

export async function loadStructureTx(
  tx: TxClient,
  session: StaffSession,
  clientId: string,
  versionId?: string,
) {
  await assertClientAccessTx(tx, session, clientId);
  if (
    !(await tx.client.findFirst({
      where: { id: clientId, tenantId: session.user.tenantId, anonymizedAt: null },
      select: { id: true },
    }))
  )
    throw new ActionError('Mandant nicht verfügbar.');
  const version = await tx.mandateStructureVersion.findFirst({
    where: { tenantId: session.user.tenantId, clientId, ...(versionId ? { id: versionId } : {}) },
    include: { nodes: true, edges: true },
    orderBy: { revision: 'desc' },
  });
  if (!version) return null;
  // Full-snapshot read is all-or-nothing. Hidden nodes cannot leak through labels, counts or paths.
  // Only the former name of an anonymized mandate is replaced; missing access still hides all.
  // Asked first: the database hides those nodes, and the incomplete rest would look tampered with.
  const [structure] = await tx.$queryRaw<Array<{ accessible: boolean }>>`
    SELECT app.mandate_structure_accessible(${version.id}::uuid) AS accessible`;
  if (structure?.accessible !== true)
    throw new ForbiddenError('Kein Zugriff auf einen verknüpften Mandanten.');
  const anonymisiert = new Map<string, ClientKind>();
  for (const id of new Set(
    version.nodes.flatMap((n) => (n.linkedClientId ? [n.linkedClientId] : [])),
  )) {
    await assertClientAccessTx(tx, session, id);
    const verknuepft = await tx.client.findFirst({
      where: { id, tenantId: session.user.tenantId },
      select: { kind: true, anonymizedAt: true },
    });
    if (!verknuepft) throw new ActionError('Verknüpfte Akte nicht verfügbar.');
    if (verknuepft.anonymizedAt) anonymisiert.set(id, verknuepft.kind);
  }
  const keys = new Map(version.nodes.map((n) => [n.id, n.nodeKey]));
  const input: StructureInput = {
    clientId,
    expectedRevision: version.revision,
    note: version.note,
    nodes: version.nodes.map((n) => ({
      key: n.nodeKey,
      kind: n.kind as StructureInput['nodes'][number]['kind'],
      label: n.label,
      linkedClientId: n.linkedClientId,
      x: n.x,
      y: n.y,
    })),
    edges: version.edges.map((e) => ({
      from: keys.get(e.fromNodeId)!,
      to: keys.get(e.toNodeId)!,
      kind: e.kind as StructureInput['edges'][number]['kind'],
      percentage: e.percentage === null ? null : Number(e.percentage),
      note: e.note,
    })),
  };
  if (structureHash(input) !== version.contentHash)
    throw new ActionError(
      'Der gespeicherte Strukturstand stimmt nicht mit seinem Quellenhash überein. Keine Ausgabe oder Übernahme.',
    );
  return {
    id: version.id,
    revision: version.revision,
    contentHash: version.contentHash,
    createdAt: version.createdAt.toISOString(),
    input: neutraleStruktur(input, anonymisiert),
    /** Diese Version enthält einen inzwischen anonymisierten Mandanten. */
    anonymisiert: anonymisiert.size > 0,
  };
}
export async function saveStructureTx(tx: TxClient, session: StaffSession, raw: unknown) {
  const parsed = StructureSchema.safeParse(raw);
  if (!parsed.success)
    throw new ActionError(parsed.error.issues[0]?.message ?? 'Ungültige Struktur.');
  const input = parsed.data;
  await assertClientAccessTx(tx, session, input.clientId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mandate-structure:${input.clientId}`},0))`;
  const previous = await loadStructureTx(tx, session, input.clientId);
  if ((previous?.revision ?? 0) !== input.expectedRevision)
    throw new ActionError('Die Struktur wurde inzwischen geändert. Bitte neu laden.');
  for (const node of input.nodes)
    if (node.linkedClientId) {
      await assertClientAccessTx(tx, session, node.linkedClientId);
      const c = await tx.client.findFirst({
        where: { id: node.linkedClientId, tenantId: session.user.tenantId, anonymizedAt: null },
        select: { name: true },
      });
      if (!c)
        throw new ActionError(
          'Ein verknüpfter Mandant ist nicht mehr verfügbar oder wurde anonymisiert. Bitte neu laden.',
        );
      node.label = c.name;
    }
  const hash = structureHash(input);
  const version = await tx.mandateStructureVersion.create({
    data: {
      tenantId: session.user.tenantId,
      clientId: input.clientId,
      revision: input.expectedRevision + 1,
      contentHash: hash,
      note: input.note,
      createdBy: session.user.staffId,
    },
  });
  const nodes = new Map<string, string>();
  for (const node of input.nodes) {
    const row = await tx.mandateStructureNode.create({
      data: {
        tenantId: session.user.tenantId,
        versionId: version.id,
        nodeKey: node.key,
        kind: node.kind,
        label: node.label,
        linkedClientId: node.linkedClientId,
        x: node.x,
        y: node.y,
      },
    });
    nodes.set(node.key, row.id);
  }
  for (const edge of input.edges)
    await tx.mandateStructureEdge.create({
      data: {
        tenantId: session.user.tenantId,
        versionId: version.id,
        fromNodeId: nodes.get(edge.from)!,
        toNodeId: nodes.get(edge.to)!,
        kind: edge.kind,
        percentage: edge.percentage,
        note: edge.note,
      },
    });
  await evidenceService.record(tx, {
    tenantId: session.user.tenantId,
    actorType: 'STAFF',
    actorId: session.user.staffId,
    action: 'mandate.structure.save',
    resourceType: 'client',
    resourceId: input.clientId,
    after: { revision: version.revision, contentHash: hash },
  });
  return version.id;
}
export async function changeDependencyTx(
  tx: TxClient,
  session: StaffSession,
  from: string,
  to: string,
  remove = false,
) {
  if (from === to) throw new ActionError('Zwei unterschiedliche Workflow-Schritte auswählen.');
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`workflow-dependencies:${session.user.tenantId}`},0))`;
  const items = await tx.workflowItem.findMany({
    where: { id: { in: [from, to] }, instance: { tenantId: session.user.tenantId } },
    include: { instance: true },
  });
  if (items.length !== 2)
    throw new ActionError(
      'Mindestens ein ausgewählter Workflow-Schritt wurde nicht gefunden. Bitte neu laden.',
    );
  for (const item of items) await assertClientAccessTx(tx, session, item.instance.clientId);
  if (items[0]!.instance.clientId === items[1]!.instance.clientId)
    throw new ActionError('Diese Verbindung ist für Schritte verschiedener Mandanten vorgesehen.');
  if (remove) {
    const { count } = await tx.workflowDependency.deleteMany({
      where: { tenantId: session.user.tenantId, predecessorItemId: from, successorItemId: to },
    });
    if (count === 0) throw new ActionError('Diese Verbindung besteht nicht mehr. Bitte neu laden.');
  } else {
    if (
      items.some((item) => item.instance.assessmentYear === null) ||
      items[0]!.instance.assessmentYear !== items[1]!.instance.assessmentYear
    )
      throw new ActionError(
        'Beide Workflowvorgänge müssen ausdrücklich demselben Veranlagungsjahr zugeordnet sein.',
      );
    const cycle = await dependencyCycleErrorTx(tx, from, to);
    if (cycle) throw new ActionError(cycle);
    const { count } = await tx.workflowDependency.createMany({
      data: {
        tenantId: session.user.tenantId,
        predecessorItemId: from,
        successorItemId: to,
        createdBy: session.user.staffId,
      },
      skipDuplicates: true,
    });
    // Bestand sie schon, ist nichts hinzugekommen, was zu protokollieren wäre.
    if (count === 0) return;
  }
  await evidenceService.record(tx, {
    tenantId: session.user.tenantId,
    actorType: 'STAFF',
    actorId: session.user.staffId,
    action: remove ? 'workflow.dependency.remove' : 'workflow.dependency.add',
    resourceType: 'workflow_item',
    resourceId: to,
    after: { predecessorItemId: from, successorItemId: to },
  });
}
const DEPENDENCY_STEP_SELECT = {
  id: true,
  title: true,
  doneAt: true,
  createdAt: true,
  instanceId: true,
  instance: {
    select: {
      clientId: true,
      name: true,
      status: true,
      assessmentYear: true,
      client: { select: { name: true } },
    },
  },
} satisfies Prisma.WorkflowItemSelect;

/** Jedes Wort der Suche muss Mandant, Vorgang, Schritt oder Veranlagungsjahr treffen. */
function dependencyStepSearch(search: string): Prisma.WorkflowItemWhereInput[] {
  return search
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((word) => {
      const text = containsIgnoringCase(word);
      return {
        OR: [
          { title: text },
          { instance: { name: text } },
          { instance: { client: { name: text } } },
          ...(/^\d{4}$/.test(word) ? [{ instance: { assessmentYear: Number(word) } }] : []),
        ],
      };
    });
}

/**
 * WORKFLOW-DEPENDENCY-001: alle Verbindungen, deren abhängigen Schritt die Person
 * sieht, dazu je Auswahlfeld die neuesten Schritte, die zu seiner Suche passen.
 * Nicht zugängliche Vorleistungen kommen nur mit ihrer Bezeichnung, Schritte
 * anonymisierter Mandanten ohne jede Angabe.
 */
export async function loadDependenciesTx(
  tx: TxClient,
  session: StaffSession,
  search: { from?: string; to?: string } = {},
) {
  // Mengenbasiert statt über eine Mandanten-ID-Liste: Schritte aller sichtbaren
  // Mandanten, unabhängig von deren Anzahl.
  const visible = {
    instance: {
      tenantId: session.user.tenantId,
      client: await visibleMandatesWhereTx(tx, session),
    },
  } satisfies Prisma.WorkflowItemWhereInput;
  const loadOptions = async (term = '') => {
    const rows = await tx.workflowItem.findMany({
      where: { AND: [visible, ...dependencyStepSearch(term)] },
      select: DEPENDENCY_STEP_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: DEPENDENCY_ITEM_LIMIT + 1,
    });
    return {
      rows: rows.slice(0, DEPENDENCY_ITEM_LIMIT),
      truncated: rows.length > DEPENDENCY_ITEM_LIMIT,
    };
  };
  const from = await loadOptions(search.from);
  const to = search.to === search.from ? from : await loadOptions(search.to);

  const existing = await listDependenciesTx(tx);
  const loadSteps = async (ids: string[]) => {
    const rows = await tx.workflowItem.findMany({
      where: { AND: [visible, { id: { in: ids } }] },
      select: DEPENDENCY_STEP_SELECT,
    });
    return new Map(rows.map((step) => [step.id, step]));
  };
  const successors = await loadSteps(existing.map((d) => d.successorItemId));
  const connections = existing.flatMap((d) => {
    const successor = successors.get(d.successorItemId);
    return successor ? [{ ...d, successor }] : [];
  });
  const visiblePredecessors = await loadSteps(existing.map((d) => d.predecessorItemId));
  // Schritte zugänglicher, aber anonymisierter Mandanten. Fehlten ihre Verbindungen, könnte sie
  // niemand entfernen, und das Jahr des anderen Vorgangs stünde für immer fest.
  const anonymizedSteps = await tx.workflowItem.findMany({
    where: {
      id: {
        in: existing
          .flatMap((d) => [d.predecessorItemId, d.successorItemId])
          .filter((id) => !successors.has(id) && !visiblePredecessors.has(id)),
      },
      instance: {
        tenantId: session.user.tenantId,
        client: {
          AND: [await clientPickerWhereTx(tx, session, []), { anonymizedAt: { not: null } }],
        },
      },
    },
    select: { id: true },
  });
  const anonymized = new Set(anonymizedSteps.map((step) => step.id));
  const anonymizedDependencies = existing.filter(
    (d) =>
      (anonymized.has(d.predecessorItemId) && successors.has(d.successorItemId)) ||
      (anonymized.has(d.successorItemId) && visiblePredecessors.has(d.predecessorItemId)),
  );
  const hidden = connections.filter((c) => !visiblePredecessors.has(c.predecessorItemId));
  // Ist der abhängige Vorgang abgebrochen, wartet niemand mehr: Vorleistung ohne Namen.
  const waiting = hidden.filter((c) => c.successor.instance.status !== 'CANCELLED');
  const labels = await describeWorkflowStepsTx(
    tx,
    waiting.map((c) => c.predecessorItemId),
  );
  const hiddenLabels = new Map(waiting.map((c) => [c.id, labels.get(c.predecessorItemId)]));

  const steps = new Map(
    [
      ...from.rows,
      ...to.rows,
      ...connections.map((c) => c.successor),
      ...visiblePredecessors.values(),
    ].map((step) => [step.id, step]),
  );
  // Namensverzeichnis der Mandanten dieser Schritte (höchstens so viele wie Schritte).
  const names = new Map<string, string>();
  const items = [...steps.values()]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map(({ instance: { client, ...instance }, ...item }) => {
      names.set(instance.clientId, client.name);
      return { ...item, instance };
    });
  return {
    clients: [...names].map(([id, name]) => ({ id, name })),
    items,
    predecessorOptions: from.rows.map((step) => step.id),
    successorOptions: to.rows.map((step) => step.id),
    truncated: from.truncated || to.truncated,
    dependencies: connections.flatMap(({ id, predecessorItemId, successorItemId }) => {
      const predecessor = visiblePredecessors.get(predecessorItemId);
      return predecessor ? [{ id, predecessorItemId, successorItemId, predecessor }] : [];
    }),
    // Never infer readiness by silently dropping a hidden prerequisite.
    hiddenDependencies: hidden.map(({ id, successorItemId }) => ({
      id,
      successorItemId,
      label: hiddenLabels.get(id) ?? 'Vorleistung',
    })),
    /** Verbindungen zwischen einem sichtbaren Schritt und einem anonymisierten Mandanten. */
    anonymizedDependencies: anonymizedDependencies.map((d) => ({
      ...d,
      waits: successors.has(d.successorItemId),
    })),
  };
}
