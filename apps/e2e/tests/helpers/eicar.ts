/** Harmlose Prüfdatei, die jeder Virenscanner meldet (EICAR). */
export function createEicarBuffer(): Buffer {
  return Buffer.from(
    'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
    'utf-8',
  );
}
