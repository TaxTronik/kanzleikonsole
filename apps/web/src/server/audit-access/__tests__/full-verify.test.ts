// Fachkatalog: AUDIT-VERIFY-ALERT-001
//
// Durchgänge der öffentlichen Prüfseite: gleichzeitige Aufrufe teilen sich eine
// laufende Vollprüfung; ein abgeschlossenes, gescheitertes oder verlassenes
// Ergebnis wird nie wiederverwendet.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ order: [] as string[], started: 0, failAt: 0 }));

vi.mock('@/server/container', () => ({ evidenceService: {} }));
vi.mock('@taxtronik/db', () => ({
  withSystemContext: async (tenantId: string, work: (tx: object) => unknown) => {
    h.order.push(`tx:${tenantId}`);
    return work({});
  },
}));
vi.mock('@taxtronik/db/tenant-settings', () => ({
  readTenantSettingValue: async (_tx: object, _tenant: string, key: string) => {
    h.order.push(`read:${key}`);
    return undefined;
  },
}));
vi.mock('@taxtronik/evidence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/evidence')>()),
  verifyChainStepwise: async function* () {
    const run = ++h.started;
    h.order.push('verify');
    for (let checked = 1; checked <= 3; checked++) {
      if (checked === h.failAt) throw new Error('Datenbank nicht erreichbar');
      yield { checked, anchorsChecked: checked * 10 };
    }
    return { ok: true, run };
  },
}));

import { fullVerifyRunFor } from '../full-verify';

beforeEach(() => {
  h.order.length = 0;
  h.started = 0;
  h.failAt = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('fullVerifyRunFor', () => {
  it('liest das persistierte Prüfergebnis vor dem Nachrechnen', async () => {
    const outcome = await fullVerifyRunFor('a').advance(1_000);
    expect(outcome).toMatchObject({ result: { ok: true }, persisted: null, checkpoint: null });
    expect(h.order).toEqual([
      'tx:a',
      'read:audit_verify_result',
      'read:audit_recovery_checkpoint',
      'verify',
    ]);
  });

  it('gibt nach Ablauf der Wartezeit den Zwischenstand frei und prüft danach weiter', async () => {
    const run = fullVerifyRunFor('b');
    expect(await run.advance(0)).toBeNull();
    expect(run.progress).toEqual({ checked: 1, anchorsChecked: 10 });
    expect(await run.advance(1_000)).toMatchObject({ result: { ok: true } });
  });

  it('gleichzeitige Aufrufe einer Kanzlei teilen sich einen Durchgang, andere Kanzleien nicht', async () => {
    const [first, second, other] = [
      fullVerifyRunFor('c'),
      fullVerifyRunFor('c'),
      fullVerifyRunFor('d'),
    ];
    expect(second).toBe(first);
    expect(other).not.toBe(first);
    const outcomes = await Promise.all([first.advance(1_000), second.advance(1_000)]);
    expect(outcomes[0]).toBe(outcomes[1]);
    expect(h.started).toBe(1);
  });

  it('verwendet kein abgeschlossenes Ergebnis wieder', async () => {
    const done = fullVerifyRunFor('e');
    await done.advance(1_000);
    const next = fullVerifyRunFor('e');
    expect(next).not.toBe(done);
    expect(await next.advance(1_000)).toMatchObject({ result: { run: 2 } });
  });

  it('meldet den Fehler auch einem Aufruf, der erst danach weiterprüft', async () => {
    // Zwei Prüfer teilen sich den Durchgang: Beim einen endet die Wartezeit, beim
    // anderen scheitert der nächste Abschnitt, dann prüft der erste weiter.
    h.failAt = 2;
    const run = fullVerifyRunFor('g');
    expect(await run.advance(0)).toBeNull();
    await expect(run.advance(1_000)).rejects.toThrow('Datenbank nicht erreichbar');
    await expect(run.advance(200)).rejects.toThrow('Datenbank nicht erreichbar');
  });

  it('beginnt nach einem Fehler und nach einem verlassenen Durchgang neu', async () => {
    h.failAt = 2;
    const broken = fullVerifyRunFor('f');
    await expect(broken.advance(1_000)).rejects.toThrow('Datenbank nicht erreichbar');
    h.failAt = 0;
    const retry = fullVerifyRunFor('f');
    expect(retry).not.toBe(broken);
    await retry.advance(0);
    expect(fullVerifyRunFor('f')).toBe(retry);
    vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ['Date'] });
    expect(fullVerifyRunFor('f')).not.toBe(retry);
  });
});
