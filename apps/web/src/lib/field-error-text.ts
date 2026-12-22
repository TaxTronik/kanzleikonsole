/**
 * Fehlermeldung für Oberflächen, die Feldfehler nicht am Feld zeigen: nennt Feld
 * und Grund statt „Bitte prüfen Sie die markierten Angaben.“. `labels` ordnet
 * Feldpfaden (`title`) die Beschriftung zu; für `snippets.0` gilt `snippets`.
 */
export function errorWithFields(
  failure: { error?: string; fieldErrors?: Record<string, string[] | undefined> },
  labels: Readonly<Record<string, string>>,
): string {
  const details = Object.entries(failure.fieldErrors ?? {}).flatMap(([path, messages]) => {
    const label = labels[path] ?? labels[path.split('.')[0]!];
    return label ? (messages ?? []).map((message) => `${label}: ${message}`) : [];
  });
  return details.length > 0 ? details.join(' ') : (failure.error ?? 'Fehler.');
}
