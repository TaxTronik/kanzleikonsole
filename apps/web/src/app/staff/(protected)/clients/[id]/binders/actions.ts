'use server';

import { z } from 'zod';
import { datensatzAktion, neuanlageAktion } from '@/server/actions/datensatz-aktion';
import {
  ersteMeldung,
  formDefault,
  parseActionInput,
  parseFormData,
} from '@/server/actions/form-data';
import type { ActionResult } from '@/server/actions/types';
import {
  legeOrdnerAnTx,
  loescheOrdnerTx,
  PENDELORDNER,
  setzeOrdnerstatusTx,
} from '@/server/binders/bearbeiten';

const StatusEnum = z.enum(['PREPARED', 'WITH_CLIENT', 'RETURNED', 'COMPLETED']);

const CreateSchema = z.object({
  clientId: z.string().uuid(),
  label: z.string().min(1).max(200),
  contents: formDefault('', z.string().max(4000).optional().or(z.literal(''))),
  expectedReturnAt: formDefault('', z.iso.date().optional().or(z.literal(''))),
});

export async function createBinderAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return neuanlageAktion(PENDELORDNER, {
    parse: () =>
      parseFormData(CreateSchema, formData, { absentAsNull: true, errorMessage: ersteMeldung }),
    mandant: ({ clientId }) => clientId,
    anlegen: legeOrdnerAnTx,
  });
}

export async function updateBinderStatusAction(input: {
  id: string;
  status: z.infer<typeof StatusEnum>;
}): Promise<ActionResult> {
  return datensatzAktion(PENDELORDNER, {
    parse: () => parseActionInput(z.object({ id: z.string().uuid(), status: StatusEnum }), input),
    aendern: setzeOrdnerstatusTx,
  });
}

export async function deleteBinderAction(input: { id: string }): Promise<ActionResult> {
  return datensatzAktion(PENDELORDNER, {
    parse: () => parseActionInput(z.object({ id: z.string().uuid() }), input),
    aendern: loescheOrdnerTx,
  });
}
