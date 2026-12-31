// Fachkatalog: ACCESS-SEARCH-SCOPE-001
import { describe, expect, it } from 'vitest';
import {
  containsIgnoringCase,
  equalsIgnoringCase,
  escapeLikePattern,
  startsWithLiteral,
} from '../like-pattern';

describe('Suchtext in LIKE/ILIKE', () => {
  it('maskiert Prozentzeichen, Unterstrich und Backslash', () => {
    expect(escapeLikePattern('50%_A\\B')).toBe('50\\%\\_A\\\\B');
    expect(escapeLikePattern('Max Beispiel GmbH')).toBe('Max Beispiel GmbH');
  });

  it('baut die Prisma-Filter mit maskiertem Text', () => {
    expect(containsIgnoringCase('kunde_1')).toEqual({
      contains: 'kunde\\_1',
      mode: 'insensitive',
    });
    expect(equalsIgnoringCase('50%')).toEqual({ equals: '50\\%', mode: 'insensitive' });
    expect(startsWithLiteral('$2_')).toEqual({ startsWith: '$2\\_' });
  });
});
