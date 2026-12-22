// Fachkatalog: FIBU-PORTAL-001
// F6 (ADR 0016): Sichten des taxone-Kerns an der Grenze. Geprüft: richtiger
// Endpunkt, Hülle `wert` bei Listen und `null`, Vertragsbruch (Liste ohne
// Hülle) wird „nicht erreichbar“ statt einer leeren Liste, 404 bei der Kanzlei
// ergibt `null` (keine Buchhaltung), Fehlerzustände bleiben unverändert.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  fibuLesen: vi.fn(),
  fibuLesenOptional: vi.fn(),
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('@/server/fibu/seite', () => ({
  fibuLesen: (...args: unknown[]) => m.fibuLesen(...args),
  fibuLesenOptional: (...args: unknown[]) => m.fibuLesenOptional(...args),
}));

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { alsSicht, taxoneLesen, taxoneLesenOptional } from '../sichten';

const SEITE = { ok: true, art: 'PORTAL', mandantId: '33333333-3333-4333-8333-333333333333' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('alsSicht', () => {
  it('packt Listen aus `wert` aus und lässt Objekte unverändert', () => {
    expect(alsSicht('portalLeistungenLesen', { wert: [{ id: 'a' }] })).toEqual([{ id: 'a' }]);
    expect(alsSicht('portalUebersichtLesen', { settings: {} })).toEqual({ settings: {} });
  });

  it('TX1-LST-001: Kunden, Belege und Suchen kommen als Seite, nicht als Liste', () => {
    const seite = { page: 2, pages: 3, total: 120, customers: [], text: '', all: 120 };
    expect(alsSicht('portalKundenLesen', seite)).toEqual(seite);
    expect(alsSicht('portalBelegeLesen', { page: 1, documents: [] })).toEqual({
      page: 1,
      documents: [],
    });
    expect(alsSicht('portalEingangssucheLesen', { items: [], total: 0 })).toEqual({
      items: [],
      total: 0,
    });
  });

  it('`null` des Kerns nur dort, wo der Kern null liefert', () => {
    expect(alsSicht('portalUnterwegsLesen', { wert: null })).toBeNull();
    expect(alsSicht('portalUnterwegsLesen', { startedAt: 'x' })).toEqual({ startedAt: 'x' });
  });

  it('Liste ohne Hülle ist ein Vertragsbruch', () => {
    expect(() => alsSicht('portalBetriebeLesen', { items: [] })).toThrow(/Hülle/);
  });
});

describe('taxoneLesen', () => {
  it('liest den passenden Endpunkt mit Parametern und Query der Seite', async () => {
    const belege = { page: 1, pages: 1, total: 0, documents: [] };
    m.fibuLesen.mockResolvedValue({ ok: true, daten: belege, requestId: 'r-1' });
    const ergebnis = await taxoneLesen(SEITE as never, 'portalBelegeLesen', {
      query: { kind: 'offer' },
    });
    expect(ergebnis).toEqual({ ok: true, daten: belege, requestId: 'r-1' });
    expect(m.fibuLesen).toHaveBeenCalledWith(SEITE, ENDPUNKTE.portalBelegeLesen, {
      query: { kind: 'offer' },
    });
  });

  it('gibt Fehlerzustände unverändert weiter', async () => {
    const zustand = { art: 'KEIN_ZUGRIFF', neuAnmelden: false };
    m.fibuLesen.mockResolvedValue({ ok: false, zustand });
    expect(await taxoneLesen(SEITE as never, 'portalKundenLesen')).toEqual({ ok: false, zustand });
  });

  it('Vertragsbruch → „nicht erreichbar“ mit Vorgangsnummer, protokolliert', async () => {
    m.fibuLesen.mockResolvedValue({ ok: true, daten: { liste: [] }, requestId: 'r-2' });
    expect(await taxoneLesen(SEITE as never, 'portalBetriebeLesen')).toEqual({
      ok: false,
      zustand: { art: 'NICHT_ERREICHBAR', requestId: 'r-2' },
    });
    expect(m.log.info).toHaveBeenCalled();
  });
});

describe('taxoneLesenOptional (Kanzlei)', () => {
  it('404 (keine Buchhaltung) ergibt null, sonst die Sicht', async () => {
    m.fibuLesenOptional.mockResolvedValueOnce({ ok: true, daten: null, requestId: null });
    expect(await taxoneLesenOptional(SEITE as never, 'taxoneLeistungenLesen')).toEqual({
      ok: true,
      daten: null,
      requestId: null,
    });
    m.fibuLesenOptional.mockResolvedValueOnce({ ok: true, daten: { wert: [1] }, requestId: null });
    expect(await taxoneLesenOptional(SEITE as never, 'taxoneLeistungenLesen')).toMatchObject({
      ok: true,
      daten: [1],
    });
    expect(m.fibuLesenOptional).toHaveBeenLastCalledWith(
      SEITE,
      ENDPUNKTE.taxoneLeistungenLesen,
      {},
    );
  });
});
