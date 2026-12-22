// FP-A5-06: Zeitlicher Ablauf der Pausen; wer wann pausiert, prüft client.test.ts
// gegen einen echten Server.
import { describe, expect, it, vi } from 'vitest';
import { FibuNichtVerfuegbar } from '../fehler';
import { Schutzschalter } from '../schutzschalter';

const PAUSE_MS = 30_000;
const haengt = () => Promise.reject(new FibuNichtVerfuegbar('ZEITLIMIT'));
const antwortet = () => Promise.resolve('ok');

function aufbau() {
  let zeit = 1_000_000;
  const schalter = new Schutzschalter({ schwelle: 3, pauseMs: PAUSE_MS, jetzt: () => zeit });
  const grund = (mandant: string, aufruf: () => Promise<unknown>) =>
    schalter.ausfuehren(mandant, aufruf).then(
      () => 'ok',
      (fehler: FibuNichtVerfuegbar) => fehler.grund,
    );
  return { grund, vergehe: (ms: number) => (zeit += ms) };
}

describe('Schutzschalter (FP-A5-06)', () => {
  it('lässt nach der Pause eines Mandanten genau einen Versuch durch', async () => {
    const { grund, vergehe } = aufbau();
    for (let i = 0; i < 3; i++) expect(await grund('a', haengt)).toBe('ZEITLIMIT');
    vergehe(PAUSE_MS - 1);
    expect(await grund('a', antwortet)).toBe('BREAKER');
    vergehe(1);
    const zweiter = vi.fn(antwortet);
    // Während der Versuch läuft, wartet kein weiterer Aufruf mit.
    const versuch = grund('a', haengt);
    expect(await grund('a', zweiter)).toBe('BREAKER');
    expect(zweiter).not.toHaveBeenCalled();
    expect(await versuch).toBe('ZEITLIMIT');
    expect(await grund('a', antwortet)).toBe('BREAKER');
    vergehe(PAUSE_MS);
    expect(await grund('a', antwortet)).toBe('ok');
    // Danach zählt er wieder von vorn.
    expect(await grund('a', haengt)).toBe('ZEITLIMIT');
    expect(await grund('a', antwortet)).toBe('ok');
  });

  it('nach der gemeinsamen Pause sperrt ein einzelner Mandant nicht wieder alle', async () => {
    const { grund, vergehe } = aufbau();
    for (const mandant of ['a', 'b', 'c']) expect(await grund(mandant, haengt)).toBe('ZEITLIMIT');
    expect(await grund('d', antwortet)).toBe('BREAKER');
    vergehe(PAUSE_MS);
    for (let i = 0; i < 2; i++) expect(await grund('a', haengt)).toBe('ZEITLIMIT');
    expect(await grund('a', haengt)).toBe('BREAKER');
    expect(await grund('d', antwortet)).toBe('ok');
  });
});
