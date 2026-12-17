// Fachkatalog: FIBU-ELSTER-USTVA-001
//
// `ustva` der eric-bridge (`/v1/ustva`): lokale Vorprüfung der Angaben, nur
// VALIDATE (validieren) und TEST (testversand), keine Echtübermittlung.
// Quellstand feat/fibu-modul @ 76ca3380, übernommen mit F6 (ADR 0016 Punkt 5:
// fibu friert die Kennzahlen ein, die Konsole übermittelt).
import { describe, expect, it, vi } from 'vitest';
import { ElsterBridgeClient, ElsterUstvaInputError } from '../client';
import type { UstvaAngaben } from '../schema';

const CONFIG = { url: 'http://eric-bridge:8085', token: 'test-token-1234567890' };

const ANGABEN: UstvaAngaben = {
  art: 'UStVA',
  periode: '2026-03',
  steuernummer: '9198012345670',
  kennzahlen: { '81': '1000', '66': '50.00', '83': '140.00' },
  datenLieferant: {
    name: 'Test-Datenlieferant',
    strasse: 'Teststraße 1',
    plz: '12345',
    ort: 'Teststadt',
  },
  unternehmer: {
    bezeichnung: 'Beispiel GmbH',
    strasse: 'Testweg 2',
    plz: '54321',
    ort: 'Musterdorf',
  },
  erstellungsdatum: '20260410',
};

const OK = {
  ok: true,
  returnCode: 0,
  errorText: null,
  result: '<Erfolg/>',
  serverantwort: null,
  meldungen: [],
  modus: 'validieren',
  datenartVersion: 'UStVA_2026',
  nutzdatenTicket: 'a1b2c3',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('FIBU-ELSTER-USTVA-001: ustva (Anmeldungssteuern über die Bridge)', () => {
  it('validiert ohne PIN und ohne Testmerker gegen /v1/ustva', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(OK));
    const client = new ElsterBridgeClient({ config: CONFIG, fetchImpl });

    const response = await client.ustva(ANGABEN, { art: 'validieren' });

    expect(response.ok).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://eric-bridge:8085/v1/ustva');
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${CONFIG.token}`);
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ modus: 'validieren', art: 'UStVA', periode: '2026-03' });
    expect(body).not.toHaveProperty('pin');
    expect(body).not.toHaveProperty('testmerker');
    expect(body).not.toHaveProperty('echtfall');
  });

  it('reicht beim Testversand Testmerker und PIN durch', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ ...OK, modus: 'testversand' }));
    const client = new ElsterBridgeClient({ config: CONFIG, fetchImpl });

    await client.ustva(ANGABEN, { art: 'testversand', testmerker: '700000004', pin: '1234' });

    const body = JSON.parse(fetchImpl.mock.calls[0]![1].body as string);
    expect(body).toMatchObject({ modus: 'testversand', testmerker: '700000004', pin: '1234' });
  });

  it.each([
    ['Steuernummer ohne Null an fünfter Stelle', { steuernummer: '9198112345670' }],
    ['Kennzahl mit drei Nachkommastellen', { kennzahlen: { '83': '1.000' } }],
    ['negatives Null', { kennzahlen: { '83': '-0.00' } }],
    ['Kennzahl mit Buchstaben', { kennzahlen: { K83: '1.00' } }],
    ['Steuerzeichen im Namen', { datenLieferant: { ...ANGABEN.datenLieferant, name: 'A<B' } }],
    ['Jahr statt Monat für UStVA', { periode: '2026' }],
    ['Monat für SVZ', { art: 'SVZ' as const }],
    ['unbekanntes Feld', { echtfall: true }],
  ])('lehnt lokal ab: %s', async (_name, patch) => {
    const fetchImpl = vi.fn();
    const client = new ElsterBridgeClient({ config: CONFIG, fetchImpl });
    await expect(
      client.ustva({ ...ANGABEN, ...patch } as UstvaAngaben, { art: 'validieren' }),
    ).rejects.toBeInstanceOf(ElsterUstvaInputError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('lehnt einen Testversand ohne neunstelligen Testmerker vor dem Aufruf ab', async () => {
    const fetchImpl = vi.fn();
    const client = new ElsterBridgeClient({ config: CONFIG, fetchImpl });
    await expect(
      client.ustva(ANGABEN, { art: 'testversand', testmerker: '1', pin: '1234' }),
    ).rejects.toBeInstanceOf(ElsterUstvaInputError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('prüft die Antwort der Bridge gegen das Schema', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ ok: true, returnCode: 0 }));
    const client = new ElsterBridgeClient({ config: CONFIG, fetchImpl });
    await expect(client.ustva(ANGABEN, { art: 'validieren' })).rejects.toThrow();
  });
});
