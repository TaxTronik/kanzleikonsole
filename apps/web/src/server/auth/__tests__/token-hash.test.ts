import { describe, expect, it } from 'vitest';
import { hashInviteToken } from '@/server/gwg-onboarding/service';
import { hashToken } from '../token-hash';

describe('hashToken', () => {
  it('SHA-256 hex — bekannter Vektor', () => {
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('deterministisch und 64 hex-Zeichen', () => {
    const h = hashToken('irgendein-token');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken('irgendein-token')).toBe(h);
    expect(hashToken('anderes-token')).not.toBe(h);
  });

  it('GWG-SELF-ONBOARDING-001: findet mit demselben Wert ausgestellte Einladungen', () => {
    expect(hashInviteToken('abc')).toBe(hashToken('abc'));
  });
});
