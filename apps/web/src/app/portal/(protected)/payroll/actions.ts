'use server';
import { z } from 'zod';
import { portalAccess } from '@/server/actions/portal-access';
import { portalAction } from '@/server/actions/portal-action';
import { saveEmployer, issueEmployeeInvite } from '@/server/payroll/service';
import { PAYROLL_REVALIDATE_PATHS, payrollActionError } from '@/server/payroll/action-result';
import type { PayrollActionResult } from '@/components/payroll-action-form';
import { persistPortalPayrollFile } from '@/server/payroll/storage';
import { payrollUploadFromForm } from '@/server/payroll/upload-form';
import { checkPortalWriteLimit } from '@/server/rate-limit';

/**
 * Lohnvorgänge des Arbeitgebers im Portal: Gate (Modul), Schreib-Backstop, dann
 * die Arbeit mit dem Lohn-eigenen Fehler-Mapping und Revalidate.
 */
function payrollEmployerAction(
  work: () => Promise<Partial<PayrollActionResult> | void>,
): Promise<PayrollActionResult> {
  return portalAction({
    guard: { module: 'payrollIntake' },
    run: async (g) => {
      if (!(await checkPortalWriteLimit(g.contactId)).ok)
        return { ok: false, error: 'Zu viele Aktionen.' };
      return work();
    },
    revalidate: PAYROLL_REVALIDATE_PATHS,
    onError: payrollActionError,
  });
}
export async function saveEmployerAction(data: FormData) {
  return payrollEmployerAction(() => saveEmployer(portalAccess, data));
}
export async function issueEmployeeInviteAction(data: FormData) {
  return payrollEmployerAction(async () => ({
    link: await issueEmployeeInvite(portalAccess, data),
    message:
      'Neuer Einmallink. Frühere Links und Sessions sind widerrufen. Bitte ausschließlich an die betroffene Person übermitteln.',
  }));
}
export async function uploadEmployerPayrollAction(data: FormData) {
  return payrollEmployerAction(async () => {
    const id = z.uuid().parse(data.get('id'));
    const result = await persistPortalPayrollFile({
      access: portalAccess,
      intakeId: id,
      ...payrollUploadFromForm(data),
    });
    return { message: 'Anlage gespeichert: ' + result.filename };
  });
}
