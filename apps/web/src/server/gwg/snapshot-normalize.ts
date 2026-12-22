// Gemeinsame Darstellung der GwG-Vergleichsstände (Formular-Revisionen,
// Berufsträger-Bestätigung, Bindung offener Einladungen). Die Ergebnisse
// stehen als Hash in der Datenbank und in offenen Formularen: Eine Änderung
// hier braucht in den Aufrufern eine neue Fassungskennung. Auch im Browser
// verwendbar, deshalb ohne Node-Module.

export function snapshotInstant(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

export function snapshotDate(value: Date | string | null | undefined): string | null {
  return snapshotInstant(value)?.slice(0, 10) ?? null;
}

/** Prisma.Decimal, Zahl oder Text als Text; leere Werte als null. */
export function snapshotDecimal(value: unknown): string | null {
  return value === null || value === undefined || value === '' ? null : String(value);
}

export function snapshotBytes(value: Uint8Array): string {
  return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function normalized(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return snapshotBytes(value);
  if (Array.isArray(value)) return value.map(normalized);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, normalized(entry)]),
    );
  }
  return value ?? null;
}

/** JSON-Text mit sortierten Schlüsseln, unabhängig von der Ladereihenfolge. */
export function snapshotJson(value: unknown): string {
  return JSON.stringify(normalized(value));
}
