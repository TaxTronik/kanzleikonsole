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
