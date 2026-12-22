// Die Felder eines Eingangsbelegs in der Einzelansicht (TX1-EIN-009). Der Beleg
// kann sich ändern, während sie offen ist: Der Lesedienst trägt nach, was er
// gelesen hat. Jedes Feld folgt dann dem neuen Stand, solange niemand darin
// etwas eingetragen hat; eine eigene Angabe bleibt stehen.

import type { InboundInvoice } from '@taxone/core/client';

const euroInput = (cents: number | null | undefined) =>
  cents === null || cents === undefined ? '' : (cents / 100).toFixed(2).replace('.', ',');

const fieldsOf = (invoice: InboundInvoice) => ({
  unitId: invoice.businessUnitId ?? '',
  supplierName: invoice.supplierName,
  invoiceNumber: invoice.invoiceNumber,
  invoiceDate: invoice.invoiceDate ?? '',
  dueDate: invoice.dueDate ?? '',
  docType: invoice.docType,
  gross: euroInput(invoice.grossCents),
  vat: euroInput(invoice.vatCents),
  iban: invoice.iban ?? '',
  note: invoice.note ?? '',
});

export type InboundFields = ReturnType<typeof fieldsOf>;
export type InboundField = keyof InboundFields;

export interface InboundForm {
  fields: InboundFields;
  /** Felder mit einer eigenen, noch nicht gespeicherten Angabe. */
  touched: readonly InboundField[];
  /** Stand des Belegs, auf dem die Felder beruhen; geht beim Speichern als `baseUpdatedAt` mit. */
  base: string;
}

export const openInboundForm = (invoice: InboundInvoice): InboundForm => ({
  fields: fieldsOf(invoice),
  touched: [],
  base: invoice.updatedAt,
});

export const editInboundForm = (form: InboundForm, patch: Partial<InboundFields>): InboundForm => ({
  ...form,
  fields: { ...form.fields, ...patch },
  touched: [...new Set([...form.touched, ...(Object.keys(patch) as InboundField[])])],
});

/** Der Beleg kam mit einem neuen Stand: Unberührte Felder übernehmen ihn. */
export function followInbound(form: InboundForm, invoice: InboundInvoice): InboundForm {
  if (invoice.updatedAt === form.base) return form;
  const kept = Object.fromEntries(form.touched.map((field) => [field, form.fields[field]]));
  return { ...form, fields: { ...fieldsOf(invoice), ...kept }, base: invoice.updatedAt };
}

/** Diese Angaben sind gespeichert; was seitdem getippt wurde, bleibt eine eigene Angabe. */
export const inboundFormSaved = (form: InboundForm, sent: InboundFields): InboundForm => ({
  ...form,
  touched: form.touched.filter((field) => form.fields[field] !== sent[field]),
});

export { euroInput };
