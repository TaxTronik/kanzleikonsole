// Prisma übersetzt `contains` und `equals` mit `mode: 'insensitive'` in ILIKE und
// maskiert dessen Platzhalter nicht: „_“ träfe jedes Zeichen, „%“ jeden Text. Ein
// Vergleich fände damit fremde Datensätze und übersähe eigene mit „\“.

/** Eingabe, die in LIKE/ILIKE wörtlich gilt; „50%“ soll nur „50%“ treffen. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[%_\\]/g, (match) => `\\${match}`);
}

/** Prisma-Filter: wörtlich gleich, Groß- und Kleinschreibung unerheblich. */
export function equalsIgnoringCase(value: string) {
  return { equals: escapeLikePattern(value), mode: 'insensitive' as const };
}

/** Prisma-Filter: Teiltext wörtlich enthalten, Groß- und Kleinschreibung unerheblich. */
export function containsIgnoringCase(value: string) {
  return { contains: escapeLikePattern(value), mode: 'insensitive' as const };
}

/** Prisma-Filter: beginnt wörtlich so. */
export function startsWithLiteral(value: string) {
  return { startsWith: escapeLikePattern(value) };
}
