// =============================================================================
// Unit-Tests: TenantRun, der gemeinsame Weg für Läufe über alle Kanzleien.
// Ein Fehler hält die übrigen nicht auf, der Lauf endet danach als Fehler.
// =============================================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../logger', () => ({ log: h.log }));

import { TenantRun } from '../tenant-run';

beforeEach(() => vi.clearAllMocks());

describe('TenantRun', () => {
  it('bearbeitet alle Tenants und scheitert danach mit Tenant, Meldung und Ursache', async () => {
    const run = new TenantRun('beispiel');
    const cause = new Error('connection terminated');
    const seen: string[] = [];

    await run.forEachTenant(['t-a', 't-b', 't-c'], async (tenantId) => {
      seen.push(tenantId);
      if (tenantId === 't-a') throw cause;
    });

    expect(seen).toEqual(['t-a', 't-b', 't-c']);
    expect(run.failed).toBe(1);
    expect(run.failedTenantIds()).toEqual(['t-a']);
    expect(h.log.error).toHaveBeenCalledWith(
      { tenantId: 't-a', err: 'connection terminated' },
      'beispiel: Tenant fehlgeschlagen',
    );
    let thrown: unknown;
    try {
      run.throwIfFailed();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      message: 'beispiel: 1 von 3 Tenants fehlgeschlagen (t-a: connection terminated)',
      cause,
    });
  });

  it('ohne Fehler endet der Lauf regulär', async () => {
    const run = new TenantRun('beispiel');
    await run.forEachTenant(['t-a'], async () => undefined);
    expect(() => run.throwIfFailed()).not.toThrow();
    expect(run.failedTenantIds()).toEqual([]);
  });

  it('zählt je Tenant, auch wenn mehrere Datensätze eines Tenants scheitern', async () => {
    const run = new TenantRun('beispiel');
    await run.forEachTenant(['t-a', 't-b'], async (tenantId) => {
      for (const id of ['1', '2']) {
        await run.step({ tenantId, id }, async () => {
          if (tenantId === 't-b') throw new Error(`defekt ${id}`);
        });
      }
    });
    expect(run.failed).toBe(2);
    expect(() => run.throwIfFailed()).toThrow(
      'beispiel: 1 von 2 Tenants fehlgeschlagen (t-b: defekt 1; t-b: defekt 2)',
    );
  });

  it('liefert das Ergebnis eines Schritts und zählt ohne Tenant-Schleife Einträge', async () => {
    const run = new TenantRun('beispiel');
    await expect(run.step({ tenantId: 't-a' }, async () => 7)).resolves.toEqual({
      ok: true,
      value: 7,
    });
    await expect(
      run.step(
        { tenantId: null },
        () => Promise.reject(new Error('weg')),
        'Zustellung gescheitert',
      ),
    ).resolves.toMatchObject({ ok: false });
    expect(h.log.error).toHaveBeenCalledWith(
      { tenantId: null, err: 'weg' },
      'beispiel: Zustellung gescheitert',
    );
    expect(() => run.throwIfFailed()).toThrow(
      'beispiel: 1 Eintrag fehlgeschlagen (ohne Tenant: weg)',
    );
  });

  it('begrenzt die Meldung auf wenige gekürzte Einzelfehler', async () => {
    const run = new TenantRun('beispiel');
    for (let index = 0; index < 8; index += 1) {
      run.record({ tenantId: `t-${index}` }, new Error('x'.repeat(1_000)));
    }
    let message = '';
    try {
      run.throwIfFailed();
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('8 Einträge fehlgeschlagen');
    expect(message).toContain('3 weitere');
    expect(message.length).toBeLessThan(2_000);
  });
});
