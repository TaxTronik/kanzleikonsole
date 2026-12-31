// Fachkatalog: GWG-SELF-ONBOARDING-001
// `uploadIdImageAction` übernahm ihr erstes Argument mit `...input`, bevor es geprüft war. Ein Text
// statt eines Objekts wird dabei Zeichen für Zeichen zu Eigenschaften: 950.000 Zeichen hielten das
// Portal ohne Anmeldung je Aufruf rund eine halbe Sekunde an, 1,99 MB über eine Sekunde.
import { expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock('@taxtronik/storage', () => ({ MAX_UPLOAD_BYTES: 25 * 1024 * 1024 }));
vi.mock('@taxtronik/db/tenant-context', () => import('./gast-datenbank'));
vi.mock('@/server/auth/rbac', async () => ({
  ...(await import('@/server/actions/to-action-error')),
}));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ ok: true })),
  checkIpOrGlobalLimit: vi.fn(async () => ({ ok: true })),
  getClientIp: () => '192.0.2.1',
}));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn() } }));

import { uploadIdImageAction } from '../actions';

const HOECHSTENS_MS = 100;
type Eingabe = Parameters<typeof uploadIdImageAction>[0];

it('lehnt einen Text als Eingabe ab, ohne ihn in Eigenschaften zu zerlegen', async () => {
  const text = 'a'.repeat(1_900_000) as unknown as Eingabe;
  const dauern: number[] = [];
  for (let i = 0; i < 3; i++) {
    const beginn = performance.now();
    const ergebnis = await uploadIdImageAction(text, new FormData());
    dauern.push(performance.now() - beginn);
    expect(ergebnis.ok).toBe(false);
  }
  expect(Math.min(...dauern)).toBeLessThan(HOECHSTENS_MS);
});
