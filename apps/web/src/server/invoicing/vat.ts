// =============================================================================
// USt je Position (iter86) — Gruppierung und Summenbildung.
//
// § 14 Abs. 4 Nr. 8 UStG verlangt den Ausweis des Entgelts AUFGESCHLÜSSELT
// nach Steuersätzen. Der Steuersatz lebt deshalb an der Position; Kopf-Summen
// und der E-Rechnungs-Steuerblock werden je Satz gruppiert gebildet.
// Rundung: USt je Satz-Gruppe auf 2 Stellen (nicht je Position — sonst
// akkumulieren Rundungsdifferenzen), Gesamt = Summe der Gruppen.
//
// EN-16931-Kategorie: Satz > 0 → "S" (Standard); Satz = 0 MIT Befreiungsgrund →
// "E" (exempt, BT-120 Pflicht), ohne Grund → "Z" (zero rated).
// =============================================================================

import { round2 } from '@/lib/fmt';

export interface VatPosition {
  netAmount: number;
  vatRate: number;
}

export interface VatGroup {
  rate: number;
  net: number;
  vat: number;
}

export interface VatTotals {
  groups: VatGroup[];
  netAmount: number;
  vatAmount: number;
  totalAmount: number;
  /** Einheitlicher Satz aller Positionen — oder null bei Mischsätzen. */
  uniformRate: number | null;
}

/** Gruppiert Positionen nach Steuersatz und bildet die Kopf-Summen. */
export function computeVatTotals(positions: VatPosition[]): VatTotals {
  const byRate = new Map<number, number>();
  for (const p of positions) {
    byRate.set(p.vatRate, round2((byRate.get(p.vatRate) ?? 0) + p.netAmount));
  }
  const groups: VatGroup[] = [...byRate.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([rate, net]) => ({ rate, net, vat: round2((net * rate) / 100) }));

  const netAmount = round2(groups.reduce((s, g) => s + g.net, 0));
  const vatAmount = round2(groups.reduce((s, g) => s + g.vat, 0));
  return {
    groups,
    netAmount,
    vatAmount,
    totalAmount: round2(netAmount + vatAmount),
    uniformRate: groups.length === 1 ? (groups[0]?.rate ?? null) : null,
  };
}

/** EN-16931-Steuerkategorie für einen Satz (s. Kopfkommentar). Reverse-Charge
 *  (§ 13b UStG) → "AE" (Steuerschuldnerschaft des Leistungsempfängers, 0 %).
 *  Bei 0 % mit hinterlegtem Befreiungsgrund → "E" (steuerbefreit), sonst "Z".
 *  Satz > 0 → "S". */
export function vatCategory(
  rate: number,
  hasExemptionReason = false,
  reverseCharge = false,
): 'S' | 'Z' | 'E' | 'AE' {
  if (reverseCharge) return 'AE';
  if (rate > 0) return 'S';
  return hasExemptionReason ? 'E' : 'Z';
}

/** Wortlaut des Grundes bei Reverse Charge (BT-120, Kategorie AE). */
const REVERSE_CHARGE_REASON = 'Steuerschuldnerschaft des Leistungsempfängers';

/** INV-VAT-TOTALS-001: Grund einer Steuergruppe ohne USt, gemeinsame Quelle für die
 *  XML (BT-120) und die lesbare PDF. `null`, wenn die Gruppe keinen Grund trägt. */
export function vatGroupReason(
  rate: number,
  invoice: { vatExemptionReason?: string | null; reverseCharge?: boolean },
): string | null {
  switch (vatCategory(rate, !!invoice.vatExemptionReason, !!invoice.reverseCharge)) {
    case 'AE':
      return REVERSE_CHARGE_REASON;
    case 'E':
      return invoice.vatExemptionReason ?? null;
    default:
      return null;
  }
}

/** In-App zulässige USt-Sätze (Regel-, ermäßigter und Nullsatz). */
export const IN_APP_VAT_RATES = [0, 7, 19] as const;

/**
 * Eingabe-Guard der In-App-Anlage (manuell, Stundenabrechnung, StBVV):
 * Satz-Whitelist, Reverse-Charge (§ 13b UStG) nur mit 0 %, 0 % ohne
 * Reverse-Charge nur mit Befreiungsgrund (§ 14 Abs. 4 Nr. 8 UStG).
 */
export function vatInputError(input: {
  vatRates: readonly number[];
  reverseCharge: boolean;
  vatExemptionReason: string | null;
}): string | null {
  if (input.vatRates.some((rate) => !(IN_APP_VAT_RATES as readonly number[]).includes(rate))) {
    return 'Ungültiger USt-Satz (zulässig: 0 %, 7 %, 19 %).';
  }
  // Reverse-Charge: eigener Kategorie-Grund (AE) — kein Befreiungsgrund-Text
  // nötig, dafür MUSS jede Position 0 % sein.
  if (input.reverseCharge && input.vatRates.some((rate) => rate !== 0)) {
    return 'Reverse-Charge (§ 13b UStG): alle Positionen müssen 0 % USt haben.';
  }
  if (!input.reverseCharge && !input.vatExemptionReason && input.vatRates.includes(0)) {
    return 'Bei 0 %-Positionen ist ein Befreiungsgrund erforderlich (z. B. „§ 19 UStG Kleinunternehmer", „steuerfrei nach § 4 …").';
  }
  return null;
}
