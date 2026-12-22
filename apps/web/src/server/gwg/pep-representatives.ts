/** Angabe einer gesetzlichen Vertretung, soweit sie für den Hinweis zählt. */
interface PepRepresentative {
  fullName: string;
  isPep: boolean | null;
}

/**
 * GWG-RISK-REVIEW-001, GWG-REPRESENTATIVE-AUTHORITY-001: Vertretungen mit
 * PEP-Angabe. Sie sperren die Freigabe nicht und ändern die Risikostufe nicht;
 * ob sie das sollen, ist fachlich offen. Steht der PEP-Faktor auf „Keine PEP“,
 * weist die Oberfläche vor der Freigabe auf den Widerspruch hin.
 */
export function pepRepresentativeNames(representatives: readonly PepRepresentative[]): string[] {
  return representatives.filter((entry) => entry.isPep === true).map((entry) => entry.fullName);
}

/** Der gespeicherte oder gewählte PEP-Faktor verneint eine PEP. */
export function pepFactorDenied(riskAnswers: unknown): boolean {
  return (
    riskAnswers !== null &&
    typeof riskAnswers === 'object' &&
    'pep' in riskAnswers &&
    riskAnswers.pep === 0
  );
}
