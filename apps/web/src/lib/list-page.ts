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

/**
 * Eine Liste aus zwei Teilen, Offenes zuerst: `skip` und `take` je Teil für eine
 * vorhandene Seite. `firstCount` ist die Zahl der Einträge im ersten Teil.
 */
export function splitListPage(page: number, pageSize: number, firstCount: number) {
  const start = (page - 1) * pageSize;
  const first = Math.min(Math.max(0, firstCount - start), pageSize);
  return {
    first: { skip: start, take: first },
    rest: { skip: Math.max(0, start - firstCount), take: pageSize - first },
  };
}

/** Eine geladene Seite einer Liste samt Gesamtzahl. */
export interface ListPage<T> {
  rows: T[];
  page: number;
  pageSize: number;
  totalCount: number;
}

type ListRange = { skip: number; take: number };

/** Lädt die angefragte Seite; liegt sie hinter dem Ende, die letzte vorhandene. */
export async function loadListPage<T>(
  requested: ListParam,
  pageSize: number,
  list: { count: () => Promise<number>; load: (range: ListRange) => Promise<T[]> },
): Promise<ListPage<T>> {
  const totalCount = await list.count();
  const page = clampListPage(parseListPage(requested), totalCount, pageSize);
  const rows = await list.load({ skip: (page - 1) * pageSize, take: pageSize });
  return { rows, page, pageSize, totalCount };
}

/**
 * Wie `loadListPage` für eine Liste, in der Offenes vor allem Übrigen steht. `load`
 * bekommt je Teil seine eigene Bedingung.
 */
export async function loadOpenFirstPage<T, Where>(
  requested: ListParam,
  pageSize: number,
  parts: { open: Where; rest: Where },
  list: {
    count: (where: Where) => Promise<number>;
    load: (where: Where, range: ListRange) => Promise<T[]>;
  },
): Promise<ListPage<T> & { openCount: number }> {
  const openCount = await list.count(parts.open);
  const totalCount = openCount + (await list.count(parts.rest));
  const page = clampListPage(parseListPage(requested), totalCount, pageSize);
  const range = splitListPage(page, pageSize, openCount);
  const rows = [
    ...(await list.load(parts.open, range.first)),
    ...(await list.load(parts.rest, range.rest)),
  ];
  return { rows, page, pageSize, totalCount, openCount };
}

/** Gesamtzahl zu den ersten Zeilen einer Liste; ein Ausschnitt, der nicht voll ist, enthält alle. */
export async function totalOfFirstRows(
  rows: readonly unknown[],
  limit: number,
  count: () => Promise<number>,
): Promise<number> {
  return rows.length < limit ? rows.length : count();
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
