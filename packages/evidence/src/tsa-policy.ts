/**
 * AUDIT-RFC3161-ANCHOR-001: Produktion oder ausdrückliche Vorgabe
 * (EVIDENCE_REQUIRE_TSA=true) verlangen eine externe Zeitstempelstelle; ein
 * Self-Timestamp ist dort ein Fehler. Gilt gleich für Anker, tägliche Prüfung,
 * Restore-Drill und verify:chain.
 */
export function requiresExternalTsa(nodeEnv: string | undefined, explicitFlag?: string): boolean {
  return nodeEnv === 'production' || explicitFlag === 'true';
}
