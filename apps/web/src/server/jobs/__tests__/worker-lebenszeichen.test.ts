// E3 (K-T11, fibu D-64): Lebenszeichen der Worker für /staff/admin/jobs –
// Konsole-Worker aus Redis (Frist, ungültige Werte, Ausfall), fibu-Worker aus
// GET /v1/health (nicht bereitgestellt, Ausfall); nie Meldungen von Redis oder
// vom Dienst im Ergebnis.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const m = vi.hoisted(() => ({ client: null as unknown, warn: vi.fn() }));
vi.mock('@/server/logger', () => ({ log: { warn: m.warn, info: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/fibu/dienst', () => ({ fibuClient: () => m.client }));
vi.mock('../bullmq', () => ({ getWebRedis: () => null, WEB_QUEUE_TIMEOUT_MS: 2000 }));

import {
  fibuWorkerLebenszeichen,
  konsoleWorkerLebenszeichen,
  type LebenszeichenLeser,
} from '../worker-lebenszeichen';

const JETZT = Date.parse('2026-12-18T23:30:00.000Z');

function redis(werte: Record<string, string | null>, seiten = 1): LebenszeichenLeser {
  const schluessel = Object.keys(werte);
  let aufruf = 0;
  return {
    scan: vi.fn(async () => {
      aufruf += 1;
      const teil = schluessel.filter((_, i) => i % seiten === aufruf - 1);
      return [aufruf < seiten ? String(aufruf) : '0', teil] as [string, string[]];
    }),
    mget: vi.fn(async (...k: string[]) => k.map((s) => werte[s] ?? null)),
  };
}

const wert = (zuletzt: string) =>
  JSON.stringify({ gestartetAm: '2026-12-18T20:00:00.000Z', zuletzt });

beforeEach(() => {
  m.client = null;
  m.warn.mockClear();
});

describe('konsoleWorkerLebenszeichen', () => {
  it('AKTIV mit Zahl der Prozesse in der Frist und jüngster Meldung', async () => {
    const r = redis(
      {
        'taxtronik:worker:lebenszeichen:a:1': wert('2026-12-18T23:29:30.000Z'),
        'taxtronik:worker:lebenszeichen:b:2': wert('2026-12-18T23:00:00.000Z'),
      },
      2,
    );
    expect(await konsoleWorkerLebenszeichen(JETZT, r)).toEqual({
      status: 'AKTIV',
      zuletzt: new Date('2026-12-18T23:29:30.000Z'),
      letzterDurchlauf: null,
      aktiv: 1,
      nichtLesbar: false,
    });
    expect(r.scan).toHaveBeenCalledWith(
      '0',
      'MATCH',
      'taxtronik:worker:lebenszeichen:*',
      'COUNT',
      100,
    );
  });

  it('UEBERFAELLIG, wenn alle Meldungen älter als die Frist sind; ungültige Werte zählen nicht', async () => {
    const r = redis({
      'taxtronik:worker:lebenszeichen:a:1': wert('2026-12-18T23:27:59.000Z'),
      'taxtronik:worker:lebenszeichen:b:2': 'kein json',
      'taxtronik:worker:lebenszeichen:c:3': JSON.stringify({ zuletzt: 'gestern' }),
      'taxtronik:worker:lebenszeichen:d:4': null,
    });
    expect(await konsoleWorkerLebenszeichen(JETZT, r)).toMatchObject({
      status: 'UEBERFAELLIG',
      zuletzt: new Date('2026-12-18T23:27:59.000Z'),
      aktiv: 0,
      nichtLesbar: false,
    });
  });

  it('UNBEKANNT ohne Meldung; Redis-Ausfall „nicht lesbar“ ohne Meldung im Log', async () => {
    expect(await konsoleWorkerLebenszeichen(JETZT, redis({}))).toMatchObject({
      status: 'UNBEKANNT',
      nichtLesbar: false,
    });
    const kaputt: LebenszeichenLeser = {
      scan: async () => Promise.reject(new Error('redis://geheim:6379 nicht erreichbar')),
      mget: async () => [],
    };
    expect(await konsoleWorkerLebenszeichen(JETZT, kaputt)).toMatchObject({
      status: 'UNBEKANNT',
      nichtLesbar: true,
    });
    expect(JSON.stringify(m.warn.mock.calls)).not.toContain('geheim');
  });
});

describe('fibuWorkerLebenszeichen', () => {
  it('ohne bereitgestellten Dienst null', async () => {
    expect(await fibuWorkerLebenszeichen()).toBeNull();
  });

  it('übernimmt Stand und Zeitpunkte aus GET /v1/health', async () => {
    m.client = {
      health: vi.fn(async () => ({
        daten: {
          version: '0.1.0',
          datenbank: 'ok',
          worker: {
            status: 'UEBERFAELLIG',
            zuletzt: '2026-12-18T20:00:00.000Z',
            letzterDurchlauf: '2026-12-18T19:59:00.000Z',
            aktiv: 0,
          },
        },
        requestId: 'r',
        status: 200,
      })),
    };
    expect(await fibuWorkerLebenszeichen()).toEqual({
      status: 'UEBERFAELLIG',
      zuletzt: new Date('2026-12-18T20:00:00.000Z'),
      letzterDurchlauf: new Date('2026-12-18T19:59:00.000Z'),
      aktiv: 0,
      nichtLesbar: false,
    });
  });

  it('Dienst nicht erreichbar: „nicht lesbar“, ohne Meldung des Dienstes', async () => {
    m.client = { health: async () => Promise.reject(new Error('Text des Dienstes')) };
    expect(await fibuWorkerLebenszeichen()).toMatchObject({
      status: 'UNBEKANNT',
      nichtLesbar: true,
    });
    expect(JSON.stringify(m.warn.mock.calls)).not.toContain('Text des Dienstes');
  });
});
