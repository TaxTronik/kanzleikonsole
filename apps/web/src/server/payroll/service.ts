import 'server-only';
import { z } from 'zod';
import { portalBaseUrl } from '@taxtronik/config';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import type { PayrollIntake } from '@prisma/client';
import { ActionError } from '@/server/actions/action-error';
import type { SurfaceAccess, SurfaceSession } from '@/server/actions/surface-access';
import { formEntries, formText } from '@/server/actions/form-data';
import { evidenceService } from '@/server/container';
import {
  PAYROLL_SCHEMA,
  answerRecord,
  validatePayrollAnswers,
  type PayrollField,
  OPEN_UPLOAD_MESSAGE,
} from './definition';
import { hashToken } from '@/server/auth/token-hash';
import { newPayrollToken } from './capability';
/** Sitzung der Oberfläche mit eingeschaltetem Modul; in der Kanzlei mit `PAYROLL_MANAGE`. */
export async function payrollGuard(access: SurfaceAccess): Promise<SurfaceSession> {
  const g = await access.guard({ module: 'payrollIntake', staffPermission: 'PAYROLL_MANAGE' });
  if (!g.ok) throw new ActionError(g.error);
  return g;
}
/** Sperrt den Vorgang eines aktiven Mandats, auf das die Sitzung zugreifen darf. */
export async function payrollItemTx(
  tx: TxClient,
  g: SurfaceSession,
  id: string,
): Promise<PayrollIntake> {
  await tx.$queryRaw`SELECT id FROM public.payroll_intake WHERE id=${id}::uuid FOR UPDATE`;
  const item = await tx.payrollIntake.findUnique({ where: { id } });
  if (!item) throw new ActionError('Personalvorgang nicht verfügbar.');
  await g.assertClientTx(tx, item.clientId);
  const client = await tx.client.findFirst({
    where: {
      id: item.clientId,
      tenantId: g.tenantId,
      allowActive: true,
      anonymizedAt: null,
      mandateEndedAt: null,
    },
    select: { id: true },
  });
  if (!client) throw new ActionError('Mandat nicht aktiv.');
  return item;
}
export async function payrollTx<T>(
  access: SurfaceAccess,
  id: string,
  fn: (tx: TxClient, item: PayrollIntake, g: SurfaceSession) => Promise<T>,
): Promise<T> {
  const g = await payrollGuard(access);
  return withTenantContext(g.ctx, async (tx) => fn(tx, await payrollItemTx(tx, g, id), g));
}
export async function capturePayrollRevision(tx: TxClient, id: string) {
  await tx.$executeRaw`SELECT app.payroll_capture_authorized_revision(${id}::uuid)`;
}
export function payrollAnswers(data: FormData, fields: PayrollField[]): Record<string, string> {
  return answerRecord.parse(Object.fromEntries(fields.map((f) => [f.key, formText(data, f.key)])));
}
function assertEditable(item: PayrollIntake) {
  if (
    !['DRAFT', 'RETURNED'].includes(item.status) ||
    item.revokedAt ||
    item.expiresAt <= new Date()
  )
    throw new ActionError(
      'Vorgang ist nicht mehr bearbeitbar. Für Korrekturen eine Rückgabe anfordern.',
    );
}
export async function saveEmployer(access: SurfaceAccess, data: FormData) {
  const input = z
    .object({
      id: z.uuid(),
      revision: z.coerce.number().int().nonnegative(),
      submit: z.enum(['0', '1']),
    })
    .parse(formEntries(data));
  return payrollTx(access, input.id, async (tx, item) => {
    assertEditable(item);
    if (item.employerConfirmedAt)
      throw new ActionError(
        'Arbeitgeberteil bereits bestätigt. Für Korrekturen Rückgabe anfordern.',
      );
    if (item.revision !== input.revision)
      throw new ActionError('Zwischenzeitlich geändert. Bitte neu laden.');
    const fields = (item.schemaSnapshot as unknown as typeof PAYROLL_SCHEMA).employer;
    const answers = payrollAnswers(data, fields);
    const errors = validatePayrollAnswers('employer', answers, input.submit === '1', fields);
    if (input.submit === '1' && access.surface !== 'portal')
      errors.push(
        'Die Beschäftigungs-/Vergütungsbestätigung muss vom ausgewählten Arbeitgeberkontakt im Portal erfolgen.',
      );
    if (input.submit === '1' && data.get('confirmed') !== 'on')
      errors.push('Beschäftigungs- und Vergütungsangaben ausdrücklich bestätigen.');
    if (
      input.submit === '1' &&
      (await tx.payrollAttachment.count({
        where: { intakeId: item.id, audience: 'EMPLOYER', status: 'PENDING' },
      })) > 0
    )
      errors.push(OPEN_UPLOAD_MESSAGE);
    if (errors.length) throw new ActionError(errors.join(' '));
    await tx.payrollIntake.update({
      where: { id: item.id },
      data: {
        revision: item.revision + 1,
        employerAnswers: answers,
        employerConfirmedAt: input.submit === '1' ? new Date() : null,
        status: input.submit === '1' && item.employeeSubmittedAt ? 'SUBMITTED' : 'DRAFT',
      },
      select: { id: true },
    });
    await capturePayrollRevision(tx, item.id);
    return { revision: String(item.revision + 1) };
  });
}
/**
 * Vorgänge, zu denen Angaben oder Anlagen der arbeitnehmenden Person gespeichert
 * sind. Der Arbeitgeberkontakt erfährt nur dieses Merkmal, nicht den Inhalt.
 */
export async function startedEmployeeParts(tx: TxClient, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM payroll_intake
     WHERE id = ANY(${ids}::uuid[]) AND app.payroll_employee_part_started(id)`;
  return new Set(rows.map((row) => row.id));
}
export async function issueEmployeeInvite(access: SurfaceAccess, data: FormData) {
  const id = z.uuid().parse(data.get('id'));
  return payrollTx(access, id, async (tx, item, g) => {
    assertEditable(item);
    if (item.employeeSubmittedAt)
      throw new ActionError('Arbeitnehmerangaben bereits eingereicht. Zuerst Korrektur anfordern.');
    // Der Link öffnet den gespeicherten Stand. Dieselbe Grenze setzt der Trigger
    // `payroll_employee_invite_guard` in der Datenbank.
    const started = (await startedEmployeeParts(tx, [id])).has(id);
    if (access.surface === 'portal' && started)
      throw new ActionError(
        'Die arbeitnehmende Person hat bereits Angaben gespeichert. Einen neuen Link stellt jetzt nur noch die Lohnbearbeitung aus.',
      );
    await tx.payrollEmployeeInvite.updateMany({
      where: { intakeId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const token = newPayrollToken();
    await tx.payrollEmployeeInvite.create({
      data: {
        tenantId: g.tenantId,
        intakeId: id,
        tokenHash: hashToken(token),
        expiresAt: item.expiresAt,
      },
      select: { id: true },
    });
    await evidenceService.record(tx, {
      tenantId: g.tenantId,
      actorType: g.ctx.actorType,
      actorId: g.ctx.actorId,
      action: 'payroll.invite_issued',
      resourceType: 'payroll_intake',
      resourceId: id,
      after: { revision: item.revision, employeePartStarted: started },
    });
    // Auch von der Kanzlei-Domain aus auf die Portal-Domain: Die Kanzleioberfläche kann
    // nur im Kanzleinetz erreichbar sein (docs/operations/subdomain-trennung.md).
    return `${portalBaseUrl}/payroll/employee#invite=${token}`;
  });
}
