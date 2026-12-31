// Gemeinsamer Schutzschalter je Mandant: Fehler eines Mandanten sperren andere nicht.
import { describe, expect, it } from 'vitest';
import { MandantenSchutzschalter } from '../mandanten-schutzschalter';
import { CircuitOpenError } from '../resilience';

class OhneAntwort extends Error {}
class Absage extends Error {}

function aufbau(schwelle = 3) {
  const uhr = { jetzt: 0 };
  const schalter = new MandantenSchutzschalter({
    haeltAuf: (fehler) => fehler instanceof OhneAntwort || fehler instanceof Absage,
    ohneAntwort: (fehler) => fehler instanceof OhneAntwort,
    schwelle,
    pauseMs: 1_000,
    jetzt: () => uhr.jetzt,
  });
  /** `gesperrt`, wenn der Dienst gar nicht erst gefragt wurde. */
  const frage = async (mandant: string, fehler?: Error) => {
    let gefragt = false;
    try {
      await schalter.ausfuehren(mandant, async () => {
        gefragt = true;
        if (fehler) throw fehler;
      });
      return 'ok';
    } catch (error) {
      if (error instanceof CircuitOpenError) {
        expect(gefragt).toBe(false);
        return 'gesperrt';
      }
      expect(error).toBe(fehler);
      return 'fehler';
    }
  };
  return { uhr, frage };
}

describe('MandantenSchutzschalter', () => {
  it('pausiert nur den Mandanten, dessen Aufrufe nacheinander ohne Ergebnis bleiben', async () => {
    const { uhr, frage } = aufbau();
    for (let i = 0; i < 3; i++) expect(await frage('a', new Absage())).toBe('fehler');
    expect(await frage('a')).toBe('gesperrt');
    expect(await frage('b')).toBe('ok');
    uhr.jetzt = 1_000;
    // Ein Probeaufruf; scheitert er, beginnt die Pause von vorn.
    expect(await frage('a', new Absage())).toBe('fehler');
    expect(await frage('a')).toBe('gesperrt');
    uhr.jetzt = 2_000;
    expect(await frage('a')).toBe('ok');
    expect(await frage('a')).toBe('ok');
  });

  it('beginnt nach jeder Antwort neu zu zählen', async () => {
    const { frage } = aufbau();
    for (let i = 0; i < 2; i++) await frage('a', new OhneAntwort());
    expect(await frage('a', new Error('fachlich'))).toBe('fehler');
    for (let i = 0; i < 2; i++) expect(await frage('a', new OhneAntwort())).toBe('fehler');
    expect(await frage('a')).toBe('ok');
  });

  it('pausiert alle erst, wenn genug verschiedene Mandanten keine Antwort bekamen', async () => {
    const { uhr, frage } = aufbau();
    await frage('a', new OhneAntwort());
    await frage('a', new OhneAntwort());
    await frage('b', new OhneAntwort());
    // Eine Absage ist eine Antwort: Der Dienst läuft, die gemeinsame Zählung beginnt neu.
    await frage('c', new Absage());
    await frage('d', new OhneAntwort());
    await frage('e', new OhneAntwort());
    expect(await frage('f')).toBe('ok');
    for (const mandant of ['d', 'e', 'g']) await frage(mandant, new OhneAntwort());
    expect(await frage('h')).toBe('gesperrt');
    uhr.jetzt = 1_000;
    expect(await frage('h')).toBe('ok');
  });

  it('lässt nach der Pause genau einen Versuch durch, auch während er noch läuft', async () => {
    const { uhr, frage } = aufbau();
    for (let i = 0; i < 3; i++) await frage('a', new OhneAntwort());
    uhr.jetzt = 999;
    expect(await frage('a')).toBe('gesperrt');
    uhr.jetzt = 1_000;
    const versuch = frage('a', new OhneAntwort());
    expect(await frage('a')).toBe('gesperrt');
    expect(await versuch).toBe('fehler');
    expect(await frage('a')).toBe('gesperrt');
  });

  it('nach der gemeinsamen Pause sperrt ein einzelner Mandant nicht wieder alle', async () => {
    const { uhr, frage } = aufbau();
    for (const mandant of ['a', 'b', 'c']) await frage(mandant, new OhneAntwort());
    expect(await frage('d')).toBe('gesperrt');
    uhr.jetzt = 1_000;
    for (let i = 0; i < 2; i++) expect(await frage('a', new OhneAntwort())).toBe('fehler');
    expect(await frage('a')).toBe('gesperrt');
    expect(await frage('d')).toBe('ok');
  });
});
