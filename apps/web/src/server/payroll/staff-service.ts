import 'server-only';
import { z } from 'zod';
import { withTenantContext } from '@taxtronik/db';
import type { Prisma } from '@prisma/client';
import { berlinDayEndUtc, isCalendarDay } from '@/lib/fmt';
import { ActionError } from '@/server/actions/action-error';
import { formEntries } from '@/server/actions/form-data';
import { staffAccess } from '@/server/actions/staff-access';
import { evidenceService } from '@/server/container';
import { DATEV_GATE_MESSAGE, PAYROLL_SCHEMA } from './definition';
import { capturePayrollRevision, payrollGuard, payrollTx } from './service';

// Personalvorgänge: Schritte, die nur die Kanzlei hat. Was auch der Arbeitgeberkontakt
// im Portal kann, steht in ./service.ts.

export async function createPayroll(data: FormData) {
  const input = z
    .object({
      clientId: z.uuid(),
      contactId: z.uuid(),
      label: z.string().trim().min(2).max(150),
      due: z.string().refine(isCalendarDay),
    })
    .parse(formEntries(data));
  const expiresAt = berlinDayEndUtc(input.due);
  if (!expiresAt || expiresAt <= new Date())
    throw new ActionError('Künftigen Zieltermin auswählen.');
  const g = await payrollGuard(staffAccess);
  return withTenantContext(g.ctx, async (tx) => {
    await g.assertClientTx(tx, input.clientId);
    const client = await tx.client.findFirst({
      where: { id: input.clientId, allowActive: true, mandateEndedAt: null, anonymizedAt: null },
    });
    const contact = await tx.clientContact.findFirst({
      where: { id: input.contactId, clientId: input.clientId, active: true },
    });
    if (!client || !contact)
      throw new ActionError(
        'Aktives Mandat und ausdrücklich ausgewählter Arbeitgeberkontakt erforderlich.',
      );
    const item = await tx.payrollIntake.create({
      data: {
        tenantId: g.tenantId,
        clientId: client.id,
        employeeLabel: input.label,
        schemaSnapshot: PAYROLL_SCHEMA as object,
        expiresAt,
        createdByStaff: g.ctx.actorId!,
      },
    });
    await tx.payrollEmployeeData.create({ data: { intakeId: item.id, tenantId: g.tenantId } });
    await tx.payrollEmployerGrant.create({
      data: { tenantId: g.tenantId, intakeId: item.id, contactId: contact.id },
    });
    await tx.payrollExternalTask.create({ data: { tenantId: g.tenantId, intakeId: item.id } });
    await capturePayrollRevision(tx, item.id);
    await evidenceService.record(tx, {
      tenantId: g.tenantId,
      actorType: 'STAFF',
      actorId: g.ctx.actorId,
      action: 'payroll.created',
      resourceType: 'payroll_intake',
      resourceId: item.id,
      after: { revision: 0 },
    });
    return item.id;
  });
}
/**
 * Begonnener Kanzlei-Upload, der noch keine Datei bindet; Prüfexporte zählen nicht dazu.
 * Uploads aus dem Portal schließt der Worker ab.
 */
const OPEN_UPLOAD = {
  status: 'PENDING',
  audience: 'STAFF',
  exports: { none: {} },
} satisfies Prisma.PayrollAttachmentWhereInput;
/**
 * Verwirft einen begonnenen Upload: Ohne die Originaldatei lässt er sich nicht abschließen und
 * hielte die Prüfung dauerhaft auf. Der Speicherschritt kann trotz Fehlermeldung gelungen sein;
 * die Bereinigung prüft den Speicherort später.
 */
export async function discardPayrollUpload(data: FormData) {
  const input = z
    .object({ id: z.uuid(), attachmentId: z.uuid() })
    .parse({ id: data.get('id'), attachmentId: data.get('attachmentId') });
  return payrollTx(staffAccess, input.id, async (tx, item, g) => {
    const upload = await tx.payrollAttachment.findFirst({
      where: { id: input.attachmentId, intakeId: item.id, ...OPEN_UPLOAD },
    });
    if (!upload) throw new ActionError('Der Upload ist abgeschlossen oder bereits verworfen.');
    // Die Policy verlangt den offenen Upload; das Journal liest nur der Systemprozess,
    // createMany gibt anders als create die Zeile nicht zurück.
    await tx.storageOrphan.createMany({
      data: [
        {
          tenantId: g.tenantId,
          source: 'payroll-upload-discarded',
          intent: true,
          storageBucket: upload.storageBucket,
          storageKey: upload.storageKey,
          sha256: new Uint8Array(Buffer.from(upload.sha256, 'hex')),
          sizeBytes: upload.sizeBytes,
          immutable: false,
        },
      ],
    });
    await tx.payrollAttachment.delete({ where: { id: upload.id } });
    await evidenceService.record(tx, {
      tenantId: g.tenantId,
      actorType: 'STAFF',
      actorId: g.ctx.actorId,
      action: 'payroll.upload_discarded',
      resourceType: 'payroll_intake',
      resourceId: item.id,
      after: { attachmentId: upload.id, revision: item.revision },
    });
  });
}
export async function reviewPayroll(data: FormData) {
  const input = z
    .object({
      id: z.uuid(),
      revision: z.coerce.number().int(),
      decision: z.enum(['REVIEWED', 'RETURNED', 'REVOKED']),
      note: z.string().trim().min(10).max(1500),
    })
    .parse(formEntries(data));
  return payrollTx(staffAccess, input.id, async (tx, item, g) => {
    if (item.revision !== input.revision) throw new ActionError('Zwischenzeitlich geändert.');
    if (input.decision === 'REVIEWED' && !['SUBMITTED', 'REVIEWED'].includes(item.status))
      throw new ActionError('Zuerst beide Teile einreichen lassen.');
    if (input.decision === 'RETURNED' && !item.employeeSubmittedAt && !item.employerConfirmedAt)
      throw new ActionError('Noch kein Teil abgegeben.');
    if (
      input.decision === 'REVIEWED' &&
      (await tx.payrollAttachment.count({
        where: { intakeId: item.id, ...OPEN_UPLOAD },
      })) > 0
    )
      throw new ActionError('Offene Kanzleiuploads zuerst abschließen oder verwerfen.');
    const change =
      input.decision === 'REVOKED'
        ? { revokedAt: new Date() }
        : input.decision === 'RETURNED'
          ? {
              status: 'RETURNED',
              employeeSubmittedAt: null,
              employerConfirmedAt: null,
              reviewedAt: null,
              reviewedByStaff: null,
              reviewNote: input.note,
            }
          : {
              status: 'REVIEWED',
              reviewedAt: new Date(),
              reviewedByStaff: g.ctx.actorId,
              reviewNote: input.note,
            };
    await tx.payrollIntake.update({
      where: { id: item.id },
      data: { ...change, revision: item.revision + 1 },
    });
    await capturePayrollRevision(tx, item.id);
    await evidenceService.record(tx, {
      tenantId: g.tenantId,
      actorType: 'STAFF',
      actorId: g.ctx.actorId,
      action: 'payroll.reviewed',
      resourceType: 'payroll_intake',
      resourceId: item.id,
      after: { revision: item.revision + 1, decision: input.decision },
    });
  });
}
export async function confirmPayrollNumbers(data: FormData) {
  const input = z
    .object({
      id: z.uuid(),
      revision: z.coerce.number().int(),
      advisorNumber: z.string().regex(/^\d{1,7}$/),
      clientNumber: z.string().regex(/^\d{1,7}$/),
      personnelNumber: z.string().regex(/^\d{1,10}$/),
      confirmed: z.literal('on'),
    })
    .parse(formEntries(data));
  return payrollTx(staffAccess, input.id, async (tx, item) => {
    if (item.revision !== input.revision) throw new ActionError('Zwischenzeitlich geändert.');
    await tx.payrollIntake.update({
      where: { id: item.id },
      data: {
        advisorNumber: input.advisorNumber,
        clientNumber: input.clientNumber,
        personnelNumber: input.personnelNumber,
        numbersConfirmedAt: new Date(),
        revision: item.revision + 1,
        ...(item.status === 'REVIEWED'
          ? { status: 'SUBMITTED', reviewedAt: null, reviewedByStaff: null }
          : {}),
      },
    });
    await capturePayrollRevision(tx, item.id);
    return { revision: String(item.revision + 1) };
  });
}
export async function recordImmediateRegistration(data: FormData) {
  const input = z
    .object({
      id: z.uuid(),
      revision: z.coerce.number().int(),
      status: z.enum(['NOT_REQUIRED', 'EVIDENCE_RECORDED']),
      evidence: z.string().trim().min(10).max(2000),
    })
    .parse(formEntries(data));
  return payrollTx(staffAccess, input.id, async (tx, item, g) => {
    if (item.revision !== input.revision || item.revokedAt)
      throw new ActionError('Vorgang zwischenzeitlich geändert oder widerrufen.');
    await tx.payrollExternalTask.update({
      where: { intakeId_kind: { intakeId: item.id, kind: 'SOFORTMELDUNG' } },
      data: {
        status: input.status,
        evidence: input.evidence,
        recordedByStaff: g.ctx.actorId,
        recordedAt: new Date(),
      },
    });
    await tx.payrollIntake.update({
      where: { id: item.id },
      data: {
        revision: item.revision + 1,
        ...(item.status === 'REVIEWED'
          ? { status: 'SUBMITTED', reviewedAt: null, reviewedByStaff: null }
          : {}),
      },
    });
    await capturePayrollRevision(tx, item.id);
    await evidenceService.record(tx, {
      tenantId: g.tenantId,
      actorType: 'STAFF',
      actorId: g.ctx.actorId,
      action: 'payroll.external_evidence',
      resourceType: 'payroll_intake',
      resourceId: item.id,
      after: { status: input.status, revision: item.revision + 1 },
    });
    return { revision: String(item.revision + 1) };
  });
}
export async function checkDatevGate(data: FormData) {
  const id = z.uuid().parse(data.get('id'));
  return payrollTx(staffAccess, id, async (tx, item, g) => {
    const blockers = [
      DATEV_GATE_MESSAGE,
      ...(item.status !== 'REVIEWED' ? ['Kanzleiprüfung fehlt.'] : []),
      ...(!item.numbersConfirmedAt
        ? ['Bestätigte Berater-/Mandanten-/Personalnummer fehlen.']
        : []),
    ];
    await tx.payrollExport.create({
      data: {
        tenantId: g.tenantId,
        intakeId: id,
        revision: item.revision,
        kind: 'DATEV_LUG',
        status: 'BLOCKED',
        explanation: blockers.join(' '),
        createdByStaff: g.ctx.actorId!,
      },
    });
    return blockers.join(' ');
  });
}
