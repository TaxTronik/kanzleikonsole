export type ListParam = string | string[] | null | undefined;

export function firstListParam(value: ListParam): string | undefined {
  return Array.isArray(value) ? value[0] : (value ?? undefined);
}

/** Längste Eingabe, nach der eine Liste sucht. */
const SEARCH_TERM_MAX_LENGTH = 200;

/**
 * Suchbegriff aus der Adresse: der erste Wert, ohne Leerraum am Rand und ohne
 * Nullbyte. An einem Nullbyte bricht PostgreSQL mit einem Fehler ab.
 */
export function searchTerm(value: ListParam, maxLength = SEARCH_TERM_MAX_LENGTH): string {
  return (firstListParam(value) ?? '').replaceAll('\0', '').trim().slice(0, maxLength);
}

export function parseListPage(value: ListParam): number {
  const raw = firstListParam(value);
  if (!raw || !/^\d+$/.test(raw)) return 1;
  const page = Number(raw);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

/** Zahl der Seiten, mindestens eine. */
export function listPageCount(totalCount: number, pageSize: number): number {
  return pageSize > 0 ? Math.max(1, Math.ceil(totalCount / pageSize)) : 1;
}

/** Vorhandene Seite zur angefragten; ohne brauchbare Angabe die erste. */
export function clampListPage(
  page: number | undefined,
  totalCount: number,
  pageSize: number,
): number {
  const requested = page !== undefined && Number.isSafeInteger(page) ? page : 1;
  return Math.min(Math.max(1, requested), listPageCount(totalCount, pageSize));
}
