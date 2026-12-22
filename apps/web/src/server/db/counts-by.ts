/**
 * Zähler je Elternzeile aus einem `groupBy`, das auf die geladenen IDs begrenzt
 * ist. Nicht `_count` in `findMany` verwenden: Prisma verbindet die Seite dann mit
 * einer Unterabfrage, die bei jedem Aufruf die ganze Kindtabelle gruppiert.
 *
 *   const zaehler = countsBy(
 *     await tx.document.groupBy({
 *       by: ['clientId'],
 *       where: { clientId: { in: clients.map((c) => c.id) }, deletedAt: null },
 *       _count: { _all: true },
 *     }),
 *     'clientId',
 *   );
 *   zaehler(client.id); // 0, wenn es keine Kindzeile gibt
 */
export function countsBy<K extends string>(
  rows: ReadonlyArray<Record<K, string | null> & { _count: { _all: number } }>,
  key: K,
): (id: string) => number {
  const byId = new Map<string | null, number>(rows.map((row) => [row[key], row._count._all]));
  return (id) => byId.get(id) ?? 0;
}

/** Eindeutige IDs der geladenen Zeilen für den Filter des `groupBy`. */
export const idsOf = (rows: ReadonlyArray<{ id: string }>): string[] => rows.map(({ id }) => id);
