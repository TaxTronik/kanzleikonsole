const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Kanonische UUID in beliebiger Version; `@db.Uuid` lehnt anderen Text mit P2023 ab. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
