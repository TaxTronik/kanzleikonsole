// Fachkatalog: FIBU-PORTAL-001
// F6 (ADR 0016): Bausteine der taxone-Aktionen. Entscheidung F6 zu
// TAXONE_ABGELEHNT: nur dieser Konfliktgrund zeigt die Meldung des Dienstes,
// bereinigt; jeder andere Fehler bleibt beim festen Mapping. Eingaben des Kerns
// gehen als JSON (ohne `undefined`) und nur als Objekt durch.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));

import {
  FibuKonflikt,
  FibuNichtBerechtigt,
  FibuNichtVerfuegbar,
  FibuUngueltig,
} from '@taxtronik/fibu-client';
import { FIBU_KONFLIKT_TEXTE } from '../../zustand';
import { jsonWert, taxoneAbgelehnt, taxoneEingabe } from '../aktion';
import { bereinigteMeldung } from '../meldung';

describe('taxoneAbgelehnt (Entscheidung F6)', () => {
  it('zeigt bei TAXONE_ABGELEHNT die Meldung des Kerns', () => {
    const fehler = new FibuKonflikt({
      status: 409,
      konflikt: 'TAXONE_ABGELEHNT',
      meldung: 'Bitte einen Stornogrund angeben.',
    });
    expect(taxoneAbgelehnt(fehler)).toEqual({
      ok: false,
      error: 'Bitte einen Stornogrund angeben.',
      errorCode: 'CONFLICT',
    });
  });

  it('fällt ohne lesbare Meldung auf den festen Text zurück', () => {
    for (const meldung of [null, '', '   ', '‮\u0000']) {
      const fehler = new FibuKonflikt({ status: 409, konflikt: 'TAXONE_ABGELEHNT', meldung });
      expect(taxoneAbgelehnt(fehler)?.error).toBe(FIBU_KONFLIKT_TEXTE.TAXONE_ABGELEHNT);
    }
  });

  it('Gegenprobe: andere Gründe und Fehlerarten zeigen nie Texte des Dienstes', () => {
    const andere = [
      new FibuKonflikt({ status: 409, konflikt: 'STATUS_UNPASSEND', meldung: 'Dienst' }),
      new FibuUngueltig({}, { status: 400, meldung: 'Dienst' }),
      new FibuNichtBerechtigt({ status: 403, grund: 'PORTAL_GESPERRT', meldung: 'Dienst' }),
      new FibuNichtVerfuegbar('STATUS', { status: 503, meldung: 'Dienst' }),
      new Error('Dienst'),
    ];
    for (const fehler of andere) expect(taxoneAbgelehnt(fehler)).toBeNull();
  });
});

describe('bereinigteMeldung', () => {
  it('entfernt Steuer- und Richtungszeichen, fasst Leerraum zusammen, kürzt auf 500', () => {
    expect(bereinigteMeldung('  Zeile\n\teins‮ zwei\u0007 ')).toBe('Zeile eins zwei');
    const lang = bereinigteMeldung('x'.repeat(800))!;
    expect(lang).toHaveLength(500);
    expect(lang.endsWith('…')).toBe(true);
    expect(bereinigteMeldung(undefined)).toBeNull();
  });
});

describe('taxoneEingabe', () => {
  it('nimmt Objekte als JSON (ohne undefined, Datum als Text)', () => {
    const datum = new Date('2027-01-01T00:00:00.000Z');
    const ergebnis = taxoneEingabe({ a: 1, b: undefined, c: datum, d: { e: [1, 'x'] } });
    expect(ergebnis).toEqual({
      ok: true,
      data: { a: 1, c: '2027-01-01T00:00:00.000Z', d: { e: [1, 'x'] } },
    });
  });

  it('weist Listen, Text und nicht Serialisierbares ab', () => {
    expect(taxoneEingabe([1, 2]).ok).toBe(false);
    expect(taxoneEingabe('Text').ok).toBe(false);
    expect(taxoneEingabe({ n: BigInt(1) }).ok).toBe(false);
    expect(jsonWert({ n: BigInt(1) })).toBeUndefined();
  });

  it('weist zu tiefe Objekte ab (Grenze des Vertrags)', () => {
    let tief: Record<string, unknown> = { ende: true };
    for (let i = 0; i < 20; i += 1) tief = { tiefer: tief };
    expect(taxoneEingabe(tief).ok).toBe(false);
  });
});
