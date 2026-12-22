import { z } from 'zod';
import type { TxClient } from '@taxtronik/db';
import {
  calculateStbvv,
  FeeInputError,
  STBVV_VERSION,
  type ExpenseKind,
  type FeeCalculation,
  type FeeCalculationInput,
} from '@taxtronik/tax';
import { screeningJson } from '@taxtronik/tax/screening/persistence';
import { ActionError } from '@/server/actions/staff-action';
import {
  checkDraftInvoice,
  createDraftInvoiceTx,
  type DraftInvoiceHeader,
} from '@/server/invoicing/create-draft';
import { evidenceService } from '@/server/container';
import { lockFeeQuoteExportTx } from './lock';
import { lockInvoiceArchiveTx } from '@/server/invoicing/archive-lock';
const number = z.number().finite().nonnegative();
const line = z
  .object({
    id: z.string().min(1).max(100),
    feeId: z.string().min(1).max(40),
    matter: z.string().min(1).max(160),
    rate: number,
    rawValue: z.number().finite().optional(),
    weightedHectares: number.optional(),
    quantity: number.optional(),
    minutes: number.optional(),
    consumerFirstConsultation: z.boolean().optional(),
    nonNaturalPerson: z.boolean().optional(),
    manualAmount: number.optional(),
    justification: z.string().min(10).max(4000),
    creditFromLineId: z.string().max(100).optional(),
  })
  .strict();
const expense = z
  .object({
    id: z.string().min(1).max(100),
    matter: z.string().min(1).max(160),
    kind: z.enum([
      'POST_PERCENT',
      'POST_ACTUAL',
      'DOCUMENTS',
      'ELECTRONIC_DOCUMENTS',
      'TRAVEL_KM',
      'ABSENCE',
      'ACTUAL',
    ]),
    justification: z.string().min(10).max(4000),
    amount: number.optional(),
    pagesBw: number.optional(),
    pagesColor: number.optional(),
    files: number.optional(),
    scanEquivalentCents: number.optional(),
    km: number.optional(),
    hours: number.optional(),
    foreignUplift: z.boolean().optional(),
  })
  .strict();
const calculation = z
  .object({
    lawVersion: z.literal(STBVV_VERSION),
    currentLawConfirmed: z.literal(true),
    matterReviewConfirmed: z.literal(true),
    lines: z.array(line).min(1).max(100),
    expenses: z.array(expense).max(100),
    vatRate: z.union([z.literal(0), z.literal(19)]),
    vatExemptionReason: z.string().max(500).optional(),
  })
  .strict();
export function validateFeeCalculation(raw: unknown): {
  input: FeeCalculationInput;
  result: FeeCalculation;
} {
  const parsed = calculation.safeParse(raw);
  if (!parsed.success)
    throw new ActionError(
      'Kalkulationsdaten unvollständig oder ungültig. Rechtsstand und fachliche Prüfungen bestätigen.',
    );
  try {
    return { input: parsed.data, result: calculateStbvv(parsed.data) };
  } catch (e) {
    if (e instanceof FeeInputError) throw new ActionError(e.message);
    throw e;
  }
}
type FeeLine = FeeCalculation['lines'][number];

/** Bezeichnung der Auslagen auf dem Beleg. Die Begründung aus der Kalkulation ist
 *  ein interner Nachweis und wird nicht gedruckt. */
const EXPENSE_LABELS: Record<ExpenseKind, string> = {
  POST_PERCENT: 'Postpauschale (§ 16 StBVV)',
  POST_ACTUAL: 'Tatsächliche Postkosten (§ 16 StBVV)',
  DOCUMENTS: 'Dokumentenpauschale, Papierseiten (§ 17 StBVV, VV 7000 RVG)',
  ELECTRONIC_DOCUMENTS: 'Dokumentenpauschale, elektronische Dateien (§ 17 StBVV, VV 7000 RVG)',
  TRAVEL_KM: 'Fahrtkosten (§ 18 StBVV)',
  ABSENCE: 'Abwesenheit (§ 18 StBVV)',
  ACTUAL: 'Tatsächliche Auslagen',
};

/** Frühere Fassungen des erzeugten Positionstexts: zuerst mit Pfeil, dann mit
 *  „ergibt“, beide mit Dezimalpunkt. Daran werden Bestandsentwürfe erkannt. */
type LegacyDescription = 'arrow' | 'decimal_point';

/** Der Nachweis speichert Zahlen in Rohform; auf dem Beleg steht ein Dezimalkomma. */
function decimalComma(text: string): string {
  return text.replace(/(\d)\.(?=\d)/g, '$1,');
}

/** Interne Positionskennungen im Rechenweg durch die gedruckte Positionsnummer ersetzen. */
function withPositionNumbers(trace: string, lines: readonly FeeLine[]): string {
  return lines.reduce(
    (text, line, index) =>
      text.replaceAll(`Beratung ${line.id} nach`, `Beratung (Position ${index + 1}) nach`),
    trace,
  );
}

function feeLineDescription(
  l: FeeLine,
  lines: readonly FeeLine[],
  legacy?: LegacyDescription,
): string {
  const rawTrace = l.trace.join(' ');
  const trace = legacy === 'arrow' ? rawTrace : rawTrace.replaceAll('→', 'ergibt');
  const amounts = `${l.value === null ? '' : `Gegenstandswert: ${l.value} EUR; `}${l.rate}/${l.denominator}; Anzahl ${l.quantity}; Gebühr vor Anrechnung ${(l.beforeCreditCents / 100).toFixed(2)} EUR; Anrechnung ${(l.creditCents / 100).toFixed(2)} EUR.`;
  const calculation = legacy
    ? `${amounts}\n${trace}`
    : decimalComma(`${amounts}\n${withPositionNumbers(trace, lines)}`);
  return `${l.description} · ${l.provision} · ${l.matter}\n${calculation}\n${l.source}`;
}

interface FeePosition {
  description: string;
  netCents: number;
  /** Früher erzeugte Fassungen desselben Texts. */
  legacy: string[];
}

function feePositions(result: FeeCalculation, input: FeeCalculationInput): FeePosition[] {
  const kinds = new Map(input.expenses.map((e) => [e.id, e.kind]));
  return [
    ...result.lines.map((l) => ({
      description: feeLineDescription(l, result.lines),
      netCents: l.netCents,
      legacy: [
        feeLineDescription(l, result.lines, 'arrow'),
        feeLineDescription(l, result.lines, 'decimal_point'),
      ],
    })),
    ...result.expenses.map((e) => ({
      description: `Auslagen · ${e.matter} · ${EXPENSE_LABELS[kinds.get(e.id) ?? 'ACTUAL']}`,
      netCents: e.netCents,
      legacy: [`Auslagen · ${e.matter} · ${e.description}`],
    })),
  ];
}

/** Bestandsentwürfe stellt die Migration 20261222109002 um; hier nur der alte
 *  beleglose PDF-Entwurf, dessen Format die erneute Übernahme repariert. */
async function repairLegacyFeeDescriptions(
  tx: TxClient,
  invoiceId: string,
  positions: readonly FeePosition[],
): Promise<number> {
  let repaired = 0;
  for (const [index, { description, legacy }] of positions.entries()) {
    for (const before of new Set(legacy)) {
      if (before === description) continue;
      const updated = await tx.invoicePosition.updateMany({
        // Exact old generated text only: never replace arbitrary user text.
        where: { invoiceId, position: index + 1, description: before },
        data: { description },
      });
      repaired += updated.count;
    }
  }
  return repaired;
}

export async function createFeeInvoice(
  tx: TxClient,
  tenantId: string,
  staffId: string,
  clientId: string,
  quoteId: string,
  issueDate: string,
  dueDate: string,
  servicePeriod: { start: string; end: string } | null,
) {
  await lockFeeQuoteExportTx(tx, quoteId);
  const quote = await tx.stbvvQuote.findFirst({
    where: { id: quoteId, tenantId, clientId },
    include: { invoiceExport: true },
  });
  if (!quote) throw new ActionError('Kalkulation nicht gefunden.');
  if (quote.invoiceExport) {
    const invoiceId = quote.invoiceExport.invoiceId;
    // STBVV-CALCULATION-001 / INV-LIFECYCLE-FREEZE-001: Nur den alten,
    // beleglosen PDF-Entwurf reparieren. Archivierung und Versand teilen
    // denselben Lock; der CAS schließt bereits ausgestellte Belege aus.
    await lockInvoiceArchiveTx(tx, invoiceId);
    const repaired = await tx.invoice.updateMany({
      where: {
        id: invoiceId,
        tenantId,
        clientId,
        status: 'DRAFT',
        sentAt: null,
        format: 'PDF',
        documentId: null,
        xrechnungDocumentId: null,
      },
      data: { format: 'XRECHNUNG' },
    });
    if (repaired.count > 0) {
      const repairedDescriptions = await repairLegacyFeeDescriptions(
        tx,
        invoiceId,
        feePositions(
          quote.result as unknown as FeeCalculation,
          quote.inputs as unknown as FeeCalculationInput,
        ),
      );
      await evidenceService.record(tx, {
        tenantId,
        actorId: staffId,
        actorType: 'STAFF',
        action: 'stbvv.invoice.draft',
        resourceType: 'invoice',
        resourceId: invoiceId,
        before: { format: 'PDF' },
        after: {
          clientId,
          quoteId,
          format: 'XRECHNUNG',
          repairedDraftFormat: true,
          repairedDescriptions,
        },
      });
    }
    return { invoiceId, existing: true };
  }
  const client = await tx.client.findFirst({
    where: { tenantId, id: clientId, allowActive: true, anonymizedAt: null, mandateEndedAt: null },
    select: { id: true },
  });
  if (!client) throw new ActionError('Mandat ist nicht aktiv oder beendet.');
  const result = quote.result as unknown as FeeCalculation,
    input = quote.inputs as unknown as FeeCalculationInput;
  if (result.lawVersion !== quote.lawVersion)
    throw new ActionError('Rechtsstand des gespeicherten Nachweises ist inkonsistent.');
  const positions = feePositions(result, input).map((p) => ({
    description: p.description,
    quantity: 1,
    unitPrice: p.netCents / 100,
    unit: 'Position',
    vatRate: input.vatRate,
  }));
  const header: DraftInvoiceHeader = {
    clientId,
    subject: quote.title,
    issueDate: new Date(issueDate),
    dueDate: new Date(dueDate),
    servicePeriodStart: servicePeriod ? new Date(servicePeriod.start) : null,
    servicePeriodEnd: servicePeriod ? new Date(servicePeriod.end) : null,
    vatExemptionReason: input.vatExemptionReason || null,
    reverseCharge: false,
    // STBVV-CALCULATION-001: Der In-App-Entwurf muss den regulären
    // Archiv-/Versandpfad nutzen können; PDF ist nur für externe Uploads.
    format: 'XRECHNUNG',
    // Hinweise werden auf PDF und XML gedruckt. Die Herkunft steht im Audit-Eintrag,
    // der Prüfvermerk auf der Detailseite des Entwurfs.
    notes: null,
  };
  const checked = checkDraftInvoice(header, positions);
  if (!checked.ok) throw new ActionError(checked.error);
  if (Math.round(checked.totals.totalAmount * 100) !== result.grossCents)
    throw new ActionError('Rechnungssummen weichen vom Nachweis ab. Übernahme gesperrt.');
  // Gemeinsamer Anlageservice: Nummernkreis, Umsatzsteuerfunktion, Claim der
  // Kalkulation (stbvvQuoteExport) und Audit wie jede In-App-Rechnung.
  const invoice = await createDraftInvoiceTx(tx, { tenantId, staffId }, header, positions, {
    kind: 'stbvv_quote',
    quoteId,
  });
  return { invoiceId: invoice.id, existing: false };
}
export { screeningJson as feeJson };
