/**
 * Erwarteter Saldo einer Steuererklärung: Erstattung minus Nachzahlung, also
 * positiv bei Erstattung und negativ bei Nachzahlung. Eine fehlende Angabe zählt
 * wie 0; `null` nur, wenn beide fehlen. „0,00 €“ in einem Feld verdeckt den
 * Betrag im anderen damit nicht.
 */
export function erwarteterSaldo(
  erstattung: number | null,
  nachzahlung: number | null,
): number | null {
  if (erstattung === null && nachzahlung === null) return null;
  return (erstattung ?? 0) - (nachzahlung ?? 0);
}

/** Textfarbe des Saldos: grün bei Erstattung, rot bei Nachzahlung, sonst neutral. */
export function saldoFarbe(saldo: number | null): string {
  if (!saldo) return 'text-primary';
  return saldo > 0 ? 'text-emerald-700' : 'text-red-700';
}

/**
 * Erstattung und Nachzahlung laut Bescheid. Die Kanzlei erfasst einen Betrag mit
 * Vorzeichen (`payAmount`, negativ = Erstattung). `refundAmount` wird nicht mehr
 * geschrieben und zählt nur, wo der Betrag selbst keine Erstattung ausweist.
 */
export function bescheidErgebnis(
  payAmount: number | null,
  refundAmount: number | null,
): { erstattung: number | null; nachzahlung: number | null } {
  return payAmount !== null && payAmount < 0
    ? { erstattung: -payAmount, nachzahlung: null }
    : { erstattung: refundAmount, nachzahlung: payAmount };
}
