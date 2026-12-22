// Fachkatalog: AUDIT-RFC3161-ANCHOR-001
import { describe, expect, it } from 'vitest';
import { requiresExternalTsa } from '../tsa-policy';

describe('requiresExternalTsa', () => {
  it.each([
    ['production', undefined, true],
    ['production', 'false', true],
    ['development', 'true', true],
    ['development', undefined, false],
    ['test', '1', false],
    [undefined, undefined, false],
  ])('NODE_ENV %s, EVIDENCE_REQUIRE_TSA %s: %s', (nodeEnv, flag, expected) => {
    expect(requiresExternalTsa(nodeEnv, flag)).toBe(expected);
  });
});
