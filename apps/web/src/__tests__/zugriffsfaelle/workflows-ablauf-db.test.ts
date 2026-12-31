// Fachkatalog: ACCESS-CLIENT-MODE-001, WORKFLOW-LIFECYCLE-001
import type { Prisma } from '@prisma/client';
import { fall, pruefeZugriff } from './pruefe';
import {
  addItemCommentAction,
  addItemToInstanceAction,
  cancelInstanceAction,
  completeItemWithoutExecutionAction,
  deleteCancelledInstanceAction,
  executeItemAction,
  handoverItemAction,
  pauseInstanceAction,
  restoreInstanceAction,
  resumeInstanceAction,
  setItemAssigneeAction,
  setItemDueDateAction,
  setWorkflowMembersAction,
  startInstanceAction,
  toggleItemDoneAction,
} from '@/app/staff/(protected)/clients/[id]/workflows/actions';
import { quickStartWorkflowAction } from '@/app/staff/(protected)/workflows/actions';
import { GEHEIM, type Kanzlei } from './kanzlei';

type Schritt = Partial<Prisma.WorkflowItemUncheckedCreateWithoutInstanceInput>;

/** Laufender Workflow mit einem Schritt, den `zustaendig` bearbeitet. */
const ablauf =
  (daten: Partial<Prisma.WorkflowInstanceUncheckedCreateInput> = {}, schritt: Schritt = {}) =>
  async (k: Kanzlei) => {
    const { id: instanceId, items } = await k.owner.workflowInstance.create({
      data: {
        tenantId: k.tenantId,
        clientId: k.vertraulich.id,
        name: `Ablauf ${GEHEIM}`,
        startedByStaff: k.personen.zustaendig,
        items: {
          create: {
            position: 0,
            title: `Schritt ${GEHEIM}`,
            assigneeStaffId: k.personen.zustaendig,
            ...schritt,
          },
        },
        ...daten,
      },
      include: { items: true },
    });
    return { instanceId, itemId: items[0]!.id };
  };

const abgebrochen = { status: 'CANCELLED', completedAt: new Date() } as const;

pruefeZugriff('Workflows', [
  fall(startInstanceAction)({
    angaben: (_k, _v, clientId) => [{ clientId, name: 'Eigener Ablauf' }],
  }),
  fall(startInstanceAction)({
    variante: 'zu einem Sachverhalt',
    vorbereiten: (k) =>
      k.owner.riskAnalysis.create({
        data: {
          tenantId: k.tenantId,
          clientId: k.vertraulich.id,
          title: `Sachverhalt ${GEHEIM}`,
          sourceText: 'Beispiel',
          textHash: 'a'.repeat(64),
          katalogVersion: '1',
          engineVersion: '1',
          createdById: k.personen.zustaendig,
        },
      }),
    fremderMandant: true,
    angaben: (_k, { id }, clientId) => [{ clientId, name: 'Eigener Ablauf', analysisId: id }],
  }),
  fall(quickStartWorkflowAction)({
    vorbereiten: (k) =>
      k.owner.workflowTemplate.create({
        data: {
          tenantId: k.tenantId,
          name: 'Vorlage',
          createdByStaff: k.personen.leitung,
          steps: { create: { position: 0, title: 'Belege prüfen' } },
        },
      }),
    angaben: (_k, { id }, clientId) => [{ templateId: id, clientId }],
  }),
  fall(setWorkflowMembersAction)({
    vorbereiten: ablauf(),
    angaben: (k, { instanceId }) => [
      { instanceId, memberIds: [k.personen.leitung], loadedMemberIds: [] },
    ],
  }),
  fall(addItemToInstanceAction)({
    vorbereiten: ablauf(),
    angaben: (k, { instanceId }) => [
      { instanceId, title: 'Weiterer Schritt', assigneeStaffId: k.personen.zustaendig },
    ],
  }),
  fall(pauseInstanceAction)({
    vorbereiten: ablauf(),
    angaben: (_k, { instanceId }) => [{ instanceId, reason: 'Rückfrage offen', until: null }],
  }),
  fall(resumeInstanceAction)({
    vorbereiten: ablauf({ status: 'PAUSED' }),
    angaben: (_k, { instanceId }) => [{ instanceId }],
  }),
  fall(cancelInstanceAction)({
    vorbereiten: ablauf(),
    angaben: (_k, { instanceId }) => [{ instanceId, reason: 'Entfällt' }],
  }),
  fall(restoreInstanceAction)({
    vorbereiten: ablauf(abgebrochen),
    angaben: (_k, { instanceId }) => [{ instanceId }],
  }),
  fall(deleteCancelledInstanceAction)({
    vorbereiten: ablauf(abgebrochen),
    angaben: (_k, { instanceId }) => [{ instanceId }],
  }),
]);

pruefeZugriff('Workflow-Schritte', [
  fall(toggleItemDoneAction)({
    vorbereiten: ablauf({}, { n8nEvent: 'workflow.step.beispiel' }),
    angaben: (_k, { itemId }) => [{ id: itemId, done: true }],
  }),
  fall(completeItemWithoutExecutionAction)({
    vorbereiten: ablauf({}, { kind: 'CLIENT_REQUEST', config: { requestTitle: 'Belege' } }),
    angaben: (_k, { itemId }) => [{ id: itemId, reason: 'Unterlagen liegen vor' }],
  }),
  fall(executeItemAction)({
    variante: 'E-Mail an den Mandanten',
    vorbereiten: ablauf(
      {},
      { kind: 'CLIENT_EMAIL', config: { subject: 'Unterlagen', bodyMd: 'Bitte einreichen.' } },
    ),
    angaben: (_k, { itemId }) => [{ id: itemId }],
  }),
  fall(setItemDueDateAction)({
    vorbereiten: ablauf(),
    angaben: (_k, { itemId }) => [{ id: itemId, dueDate: '2027-02-01' }],
  }),
  fall(setItemAssigneeAction)({
    vorbereiten: ablauf(),
    angaben: (k, { itemId }) => [{ id: itemId, staffId: k.personen.leitung }],
  }),
  fall(handoverItemAction)({
    vorbereiten: ablauf(),
    angaben: (k, { itemId }) => [{ itemId, toStaffId: k.personen.leitung, note: 'Bitte weiter.' }],
  }),
  fall(addItemCommentAction)({
    vorbereiten: ablauf(),
    angaben: (_k, { itemId }) => [{ itemId, body: 'Unterlagen angefordert.' }],
  }),
]);
