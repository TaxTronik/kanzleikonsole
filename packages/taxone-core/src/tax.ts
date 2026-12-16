// =============================================================================
// Summenbildung eines Belegs.
//
// Fachregel TX1-SUM-001 (docs/fachregeln.md): Das Entgelt wird nach
// Steuersätzen aufgeschlüsselt (§ 14 Abs. 4 Satz 1 Nr. 7 und 8 UStG). Die
// Steuer wird je Satz-Gruppe gerundet, nicht je Position.
//
// Zwei Preismodi:
//   net   – Katalogpreise sind Nettopreise (üblich unter Unternehmern).
//           Steuer = Gruppen-Netto x Satz.
//   gross – Katalogpreise sind Endpreise (üblich gegenüber Privatleuten).
//           Die Steuer wird aus der Gruppen-Bruttosumme herausgerechnet, damit
//           der vereinbarte Endpreis auf den Cent stehen bleibt. Die
//           Positions-Nettobeträge werden so verteilt, dass ihre Summe exakt
//           das Gruppen-Netto ergibt (EN 16931 BR-CO-10, BR-S-08).
// =============================================================================

import {
  multiply,
  netFromGross,
  normalizeQuantity,
  percentOf,
  roundHalfAway,
  type Cents,
} from './money';
import type {
  DocumentLine,
  EInvoiceVat,
  LineAmounts,
  PriceMode,
  Totals,
  VatCategory,
  VatGroup,
  VatTreatment,
} from './types';

/** Kategorie nach EN 16931; Z und AE nur aus der E-Rechnung der Konsole (TX1-ERE-002). */
export function vatCategory(vat: EInvoiceVat): VatCategory {
  switch (vat.kind) {
    case 'taxable':
      return 'S';
    case 'exempt':
      return 'E';
    case 'zero':
      return 'Z';
    case 'reverse-charge':
      return 'AE';
  }
}

export function vatRate(vat: EInvoiceVat): number {
  return vat.kind === 'taxable' ? vat.ratePercent : 0;
}

function groupKey(vat: VatTreatment): string {
  return vat.kind === 'taxable' ? `S:${vat.ratePercent}` : 'E';
}

/** Kurzbeschreibung der steuerlichen Behandlung in einfacher Sprache. */
export function describeVat(vat: EInvoiceVat | null): string {
  if (!vat) return 'Steuer noch nicht festgelegt';
  if (vat.kind === 'exempt') return 'ohne Umsatzsteuer';
  if (vat.kind === 'zero') return '0 % Umsatzsteuer';
  if (vat.kind === 'reverse-charge') return 'Steuerschuldnerschaft des Leistungsempfängers';
  return `${String(vat.ratePercent).replace('.', ',')} % Umsatzsteuer`;
}

type Line = Pick<DocumentLine, 'id' | 'quantity' | 'unitPriceCents' | 'vat'>;

interface Bucket {
  vat: VatTreatment;
  lines: Array<{ line: Line; amount: Cents }>;
  reasons: string[];
}

export function computeTotals(lines: readonly Line[], priceMode: PriceMode): Totals {
  const buckets = new Map<string, Bucket>();
  for (const line of lines) {
    const key = groupKey(line.vat);
    const bucket = buckets.get(key) ?? { vat: line.vat, lines: [], reasons: [] };
    bucket.lines.push({ line, amount: multiply(line.unitPriceCents, line.quantity) });
    if (line.vat.kind === 'exempt' && !bucket.reasons.includes(line.vat.reason)) {
      bucket.reasons.push(line.vat.reason);
    }
    buckets.set(key, bucket);
  }

  const lineAmounts = new Map<string, LineAmounts>();
  const groups: VatGroup[] = [];

  for (const bucket of buckets.values()) {
    const rate = vatRate(bucket.vat);
    const sum = bucket.lines.reduce((total, entry) => total + entry.amount, 0);
    // Netto- oder steuerfreie Preise sind schon Nettopreise: Der Einzelpreis
    // steht dann so in der E-Rechnung, wie er vereinbart ist, auch bei
    // gebrochenen Mengen.
    const agreedNet = priceMode === 'net' || rate === 0;
    let netCents: Cents;
    let vatCents: Cents;
    let nets: Cents[];

    if (agreedNet) {
      nets = bucket.lines.map((entry) => entry.amount);
      netCents = sum;
      vatCents = percentOf(netCents, rate);
    } else {
      netCents = netFromGross(sum, rate);
      vatCents = sum - netCents;
      nets = distribute(
        bucket.lines.map((entry) => entry.amount),
        rate,
        netCents,
      );
    }

    bucket.lines.forEach((entry, index) => {
      const net = nets[index] ?? 0;
      const gross = priceMode === 'gross' ? entry.amount : net + percentOf(net, rate);
      lineAmounts.set(entry.line.id, {
        lineId: entry.line.id,
        netCents: net,
        grossCents: gross,
        netUnitPrice: agreedNet
          ? Math.abs(entry.line.unitPriceCents) / 100
          : netUnitPrice(net, normalizeQuantity(entry.line.quantity)),
      });
    });

    groups.push({
      category: vatCategory(bucket.vat),
      ratePercent: rate,
      netCents,
      vatCents,
      grossCents: netCents + vatCents,
      ...(bucket.reasons.length ? { exemptionReason: bucket.reasons.join('; ') } : {}),
    });
  }

  groups.sort((a, b) => b.ratePercent - a.ratePercent);
  const netCents = groups.reduce((total, group) => total + group.netCents, 0);
  const vatCents = groups.reduce((total, group) => total + group.vatCents, 0);
  return {
    lines: lines.map((line) => lineAmounts.get(line.id)!),
    groups,
    netCents,
    vatCents,
    grossCents: netCents + vatCents,
  };
}

/**
 * Verteilt das Gruppen-Netto auf die Positionen: jede Position bekommt ihren
 * gerundeten Anteil, ein Rest von wenigen Cent geht an die betragsmäßig
 * größten Positionen.
 */
function distribute(grossAmounts: Cents[], rate: number, targetNet: Cents): Cents[] {
  const nets = grossAmounts.map((gross) => netFromGross(gross, rate));
  let rest = targetNet - nets.reduce((total, net) => total + net, 0);
  const order = grossAmounts
    .map((gross, index) => ({ index, size: Math.abs(gross) }))
    .sort((a, b) => b.size - a.size || a.index - b.index);
  for (let i = 0; rest !== 0 && order.length > 0; i++) {
    const target = order[i % order.length]!.index;
    const step = rest > 0 ? 1 : -1;
    nets[target] = (nets[target] ?? 0) + step;
    rest -= step;
  }
  return nets;
}

function netUnitPrice(netCents: Cents, quantity: number): number {
  if (quantity === 0) return 0;
  return Math.abs(roundHalfAway((netCents / quantity) * 100) / 10000);
}
