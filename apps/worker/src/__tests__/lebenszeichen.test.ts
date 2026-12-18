// E3 (K-T11/D-64): Lebenszeichen des Konsole-Workers in Redis – Schlüssel je
// Prozess, Ablauf, nur Zeitpunkte im Wert, unbedenkliche Kennung.
import { describe, expect, it } from 'vitest';
import { WORKER_LEBENSZEICHEN } from '@taxtronik/config/job-queues';
import { schreibeLebenszeichen, workerKennung } from '../lebenszeichen';

describe('Lebenszeichen des Konsole-Workers', () => {
  it('schreibt je Prozess einen Schlüssel mit Ablauf und nur Zeitpunkten', async () => {
    const aufrufe: unknown[][] = [];
    await schreibeLebenszeichen(
      { set: async (...args) => void aufrufe.push(args) },
      {
        workerId: 'worker-1:42',
        gestartetAm: new Date('2026-12-18T22:00:00.000Z'),
        jetzt: new Date('2026-12-18T23:30:00.000Z'),
      },
    );
    expect(aufrufe).toEqual([
      [
        'taxtronik:worker:lebenszeichen:worker-1:42',
        JSON.stringify({
          gestartetAm: '2026-12-18T22:00:00.000Z',
          zuletzt: '2026-12-18T23:30:00.000Z',
        }),
        'EX',
        WORKER_LEBENSZEICHEN.ablaufS,
      ],
    ]);
    expect(WORKER_LEBENSZEICHEN.ablaufS).toBe(604_800);
    expect(WORKER_LEBENSZEICHEN.fristMs).toBeGreaterThanOrEqual(3 * WORKER_LEBENSZEICHEN.taktMs);
  });

  it('Kennung nur aus Host und Prozessnummer, ohne Sonderzeichen', () => {
    expect(workerKennung('taxtronik-worker', 7)).toBe('taxtronik-worker:7');
    expect(workerKennung('host mit/leer*zeichen', 9)).toBe('host-mit-leer-zeichen:9');
    expect(workerKennung('', 1)).toBe('worker:1');
    expect(workerKennung('x'.repeat(200), 2)).toBe(`${'x'.repeat(80)}:2`);
  });

  it('Fehler von Redis gehen an den Aufrufer (der Heartbeat protokolliert nur)', async () => {
    await expect(
      schreibeLebenszeichen(
        { set: async () => Promise.reject(new Error('Redis weg')) },
        { workerId: 'w:1', gestartetAm: new Date() },
      ),
    ).rejects.toThrow('Redis weg');
  });
});
