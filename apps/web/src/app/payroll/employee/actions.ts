'use server';
import { z } from 'zod';
import { withEmptyContext } from '@taxtronik/db/tenant-context';
import {
  guardPayrollEmployeeEntry,
  guardPayrollEmployee,
  guardPayrollEmployeeLogout,
} from '@/server/payroll/capability';
import { ANMELDEGRENZEN } from '@/lib/anfragegrenzen';
import { formularPasst } from '@/server/actions/form-data';
import { payrollAction } from '@/server/payroll/action-result';
import { payrollAnswers } from '@/server/payroll/service';
import { OPEN_UPLOAD_MESSAGE, validatePayrollAnswers } from '@/server/payroll/definition';
import { persistPortalPayrollFile } from '@/server/payroll/storage';
import { payrollUploadFromForm } from '@/server/payroll/upload-form';
import { ActionError } from '@/server/actions/action-error';
import { revalidatePath } from 'next/cache';
export async function enterEmployeeAction(data: FormData) {
  return payrollAction(async () => {
    if (
      !formularPasst(data, ANMELDEGRENZEN) ||
      !(await guardPayrollEmployeeEntry(data.get('token')))
    )
      throw new ActionError(
        'Link ungültig, verbraucht oder abgelaufen. Bitte einen neuen Link anfordern.',
      );
    return { message: 'Einzelvorgang geöffnet. Die Sitzung gilt höchstens acht Stunden.' };
  });
}
export async function saveEmployeeAction(data: FormData) {
  return payrollAction(async () => {
    const { hash, item } = await guardPayrollEmployee(data);
    const revision = z.coerce.number().int().nonnegative().parse(data.get('revision'));
    const submit = data.get('submit') === '1';
    const answers = payrollAnswers(data, item.schema);
    const errors = validatePayrollAnswers('employee', answers, submit, item.schema);
    if (submit && data.get('confirmed') !== 'on')
      errors.push('Eigene Angaben vor Abgabe bestätigen.');
    if (submit && item.attachments.some((attachment) => attachment.status === 'PENDING'))
      errors.push(OPEN_UPLOAD_MESSAGE);
    if (errors.length) throw new ActionError(errors.join(' '));
    const saved = await withEmptyContext(
      async (tx) =>
        (
          await tx.$queryRaw<
            Array<{ saved: boolean }>
          >`SELECT app.payroll_guest_save(${hash},${revision},${JSON.stringify(answers)}::jsonb,${submit}) AS saved`
        )[0]?.saved,
    );
    if (!saved)
      throw new ActionError('Vorgang wurde geändert, abgegeben oder geschlossen. Bitte neu laden.');
    return { revision: String(revision + 1) };
  });
}
export async function uploadEmployeeAction(data: FormData) {
  return payrollAction(async () => {
    const { item } = await guardPayrollEmployee(data);
    const result = await persistPortalPayrollFile({
      access: 'employee',
      intakeId: item.id,
      ...payrollUploadFromForm(data),
    });
    return { message: 'Anlage gespeichert: ' + result.filename };
  });
}
export async function leaveEmployeeAction() {
  await guardPayrollEmployeeLogout();
  revalidatePath('/payroll/employee');
}
