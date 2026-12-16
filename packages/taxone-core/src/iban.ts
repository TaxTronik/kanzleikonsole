// =============================================================================
// IBAN prüfen, vereinheitlichen und lesbar schreiben (ISO 13616).
//
// Die Prüfziffer fängt fast jeden Tippfehler ab: eine falsche Ziffer immer,
// zwei vertauschte fast immer. Ob es das Konto gibt, weiß nur die Bank.
// Reine Fachlogik, läuft auch im Browser (./client.ts).
// =============================================================================

/** Ohne Leerzeichen und in Großbuchstaben, wie XML und GiroCode sie brauchen. */
export function normalizeIban(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase();
}

/** Länge deutscher IBANs. Bei anderen Ländern prüft taxone nur Aufbau und Prüfziffer. */
const LENGTH: Readonly<Record<string, number>> = { DE: 22 };

/** Aufbau und Prüfziffer (mod 97) stimmen. Leerzeichen und Kleinschreibung stören nicht. */
export function isValidIban(value: string): boolean {
  const iban = normalizeIban(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const length = LENGTH[iban.slice(0, 2)];
  if (length !== undefined && iban.length !== length) return false;
  // Ländercode und Prüfziffer ans Ende, Buchstaben als Zahlen (A = 10 … Z = 35).
  let rest = 0;
  for (const char of `${iban.slice(4)}${iban.slice(0, 4)}`) {
    const digit = Number.parseInt(char, 36);
    rest = (rest * (digit < 10 ? 10 : 100) + digit) % 97;
  }
  return rest === 1;
}

/**
 * In Vierergruppen, wie auf Kontoauszug und Rechnung: „DE02 1203 0000 …". Was
 * nicht wie eine IBAN aussieht, bleibt, wie es ist.
 */
export function formatIban(value: string): string {
  const iban = normalizeIban(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban)) return value.trim();
  return iban.replace(/(.{4})(?=.)/g, '$1 ');
}
