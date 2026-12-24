// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: FIBU-DIENST-001
//
// Server-Actions der Gesellschafter und Anlagegüter (C1, C2, C4): je Action der Endpunkt des Vertrags, die
// Kennung im Pfad, der Body nach dessen Schema und die erneute Anmeldung genau dort,
// wo der Vertrag sie verlangt. Gate, Akteur, Mandantenbezug und Fehlerabbildung prüft
// server/fibu/__tests__/aktion.test.ts; hier ersetzt ein Doppel `fibuKanzleiAktion`.
import type { Endpunkt } from '@taxtronik/fibu-contract';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  aufrufe: [] as Array<{ endpunkt: unknown; eingabe: unknown }>,
  erneuteAnmeldung: [] as Array<string | null>,
  mandanten: [] as Array<string | null>,
  antwort: {} as Record<string, unknown>,
}));

vi.mock('@/server/fibu/aktion', () => ({
  fibuKanzleiAktion: async (spec: {
    mandantId: string | null;
    erneuteAnmeldung?: string | ((data: unknown) => string | null);
    parse?: () => { ok: boolean; data?: unknown };
    aufruf: (dienst: unknown, data: unknown, vorbereitet: unknown) => Promise<unknown>;
  }) => {
    const geparst = spec.parse ? spec.parse() : { ok: true, data: undefined };
    if (!geparst.ok) return geparst;
    h.mandanten.push(spec.mandantId);
    h.erneuteAnmeldung.push(
      typeof spec.erneuteAnmeldung === 'function'
        ? spec.erneuteAnmeldung(geparst.data)
        : (spec.erneuteAnmeldung ?? null),
    );
    const dienst = {
      rufe: async (endpunkt: unknown, eingabe: unknown) => {
        h.aufrufe.push({ endpunkt, eingabe });
        return { daten: h.antwort, requestId: null };
      },
    };
    const daten = await spec.aufruf(dienst, geparst.data, undefined);
    return { ok: true, ...((daten as object | undefined) ?? {}) };
  },
}));

import {
  anlageAbgangErfassenAction,
  anlageAbgangWiderrufenAction,
  anlageAendernAction,
  anlageAnlegenAction,
  anlageLoeschenAction,
} from '../_aktionen/anlagen';
import {
  gesellschafterAendernAction,
  gesellschafterAnlegenAction,
  gesellschafterAustragenAction,
} from '../_aktionen/gesellschafter';

import { standDer } from '../anlagen/anlage-angaben';
import { anlagegut } from './anlagen-daten';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const PERSON = '22222222-2222-4222-8222-222222222222';
const BETRIEB = '33333333-3333-4333-8333-333333333333';
const ANLAGE = '44444444-4444-4444-8444-444444444444';
const GRUND = 'Berichtigung nach geprüfter EÜR 2026.';

/** Einziger Dienstaufruf der Action, gegen den Vertrag geprüft. */
function einzigerAufruf() {
  expect(h.aufrufe).toHaveLength(1);
  return letzterAufruf();
}

function letzterAufruf() {
  const { endpunkt, eingabe } = h.aufrufe.at(-1)!;
  const e = endpunkt as Endpunkt;
  const { params = {}, body } = (eingabe ?? {}) as {
    params?: Record<string, unknown>;
    body?: unknown;
  };
  expect(e.paramsSchema.safeParse({ ...params, mandantId: MANDANT }).success).toBe(true);
  expect(e.bodySchema?.safeParse(body).success).toBe(true);
  const verlangt = e.stp !== null && (e.stpBedingung?.(body) ?? true) ? e.stp : null;
  expect(h.erneuteAnmeldung).toEqual([verlangt]);
  expect(h.mandanten).toEqual([MANDANT]);
  return { endpunkt: e.name, params, body };
}

beforeEach(() => {
  h.aufrufe.length = 0;
  h.erneuteAnmeldung.length = 0;
  h.mandanten.length = 0;
  h.antwort = {};
});

describe('C1: Gesellschafter und Inhaber', () => {
  const ANGABEN = { code: '01', displayName: 'Anna Muster', validFrom: '2026-01-01' };

  it('erfasst eine Person', async () => {
    expect(await gesellschafterAnlegenAction(MANDANT, ANGABEN)).toEqual({ ok: true });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'gesellschafterAnlegen',
      params: {},
      body: ANGABEN,
    });
  });

  it('berichtigt die Person im Pfad', async () => {
    await gesellschafterAendernAction(MANDANT, { gesellschafterId: PERSON, body: ANGABEN });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'gesellschafterAendern',
      params: { gesellschafterId: PERSON },
      body: ANGABEN,
    });
  });

  it('trägt den Austritt mit dem letzten Tag ein', async () => {
    const body = { validTo: '2026-06-30' };
    await gesellschafterAustragenAction(MANDANT, { gesellschafterId: PERSON, body });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'gesellschafterAustragen',
      params: { gesellschafterId: PERSON },
      body,
    });
  });

  it('weist fehlende Angaben und fremde Kennungen ab, ohne fibu zu fragen', async () => {
    expect(await gesellschafterAnlegenAction(MANDANT, { ...ANGABEN, code: ' ' })).toMatchObject({
      ok: false,
      fieldErrors: { code: expect.any(Array) },
    });
    expect(
      await gesellschafterAendernAction(MANDANT, {
        gesellschafterId: PERSON,
        body: { ...ANGABEN, validFrom: '' },
      }),
    ).toMatchObject({ ok: false, fieldErrors: { 'body.validFrom': expect.any(Array) } });
    expect(
      await gesellschafterAustragenAction(MANDANT, {
        gesellschafterId: 'x',
        body: { validTo: '2026-06-30' },
      }),
    ).toMatchObject({ ok: false });
    expect(h.aufrufe).toHaveLength(0);
  });
});

describe('C2, C4: Anlagegüter', () => {
  const ANGABEN = {
    inventoryNumber: 'INV-1',
    name: 'Schreibtisch Muster',
    acquisitionDate: '2026-03-10',
    acquisitionCost: '1190.00',
    businessUsePercent: '100',
    usefulLifeMonths: 156,
    movable: true,
    independentlyUsable: true,
    evidence: 'AfA-Tabelle, Büromöbel',
    depreciation: { method: 'LINEAR' as const },
  };

  it('legt ein Anlagegut an und nennt es für den Weg zum AfA-Plan', async () => {
    h.antwort = { id: ANLAGE, lines: [] };
    const body = { businessUnitId: BETRIEB, ...ANGABEN };
    expect(await anlageAnlegenAction(MANDANT, body)).toEqual({ ok: true, anlageId: ANLAGE });
    expect(einzigerAufruf()).toEqual({ endpunkt: 'anlageAnlegen', params: {}, body });
  });

  const SCHRITTE = [
    ['anlageLoeschen', anlageLoeschenAction, { reason: 'Doppelt erfasst.' }],
    [
      'anlageAbgangErfassen',
      anlageAbgangErfassenAction,
      { disposedOn: '2026-11-30', kind: 'SALE', proceeds: '500.00', evidence: 'Kaufvertrag' },
    ],
    ['anlageAbgangWiderrufen', anlageAbgangWiderrufenAction, { reason: 'Falsches Anlagegut.' }],
  ] as const;

  it.each(SCHRITTE)('%s nennt das Anlagegut im Pfad', async (endpunkt, action, body) => {
    expect(await action(MANDANT, { anlageId: ANLAGE, body })).toEqual({ ok: true });
    expect(einzigerAufruf()).toEqual({ endpunkt, params: { anlageId: ANLAGE }, body });
  });

  it.each(SCHRITTE)(
    '%s verlangt mit Begründung die erneute Anmeldung',
    async (endpunkt, action, angaben) => {
      const body = { ...angaben, correctionReason: GRUND };
      await action(MANDANT, { anlageId: ANLAGE, body });
      expect(einzigerAufruf()).toEqual({ endpunkt, params: { anlageId: ANLAGE }, body });
      expect(h.erneuteAnmeldung).toEqual(['FIBU_PERIOD_CORRECTION']);
    },
  );

  describe('Ändern ersetzt alle Angaben', () => {
    const stand = standDer(anlagegut());
    const gelesen = () => (h.aufrufe[0]!.endpunkt as Endpunkt).name;

    it('schreibt auf dem geladenen Stand und nennt den neuen', async () => {
      h.antwort = anlagegut();
      const eingabe = { anlageId: ANLAGE, stand, body: ANGABEN };
      expect(await anlageAendernAction(MANDANT, eingabe)).toEqual({ ok: true, stand });
      expect(h.aufrufe).toHaveLength(2);
      expect(gelesen()).toBe('anlageLesen');
      expect(letzterAufruf()).toEqual({
        endpunkt: 'anlageAendern',
        params: { anlageId: ANLAGE },
        body: ANGABEN,
      });
    });

    it('verlangt mit Begründung die erneute Anmeldung', async () => {
      h.antwort = anlagegut();
      const body = { ...ANGABEN, correctionReason: GRUND };
      await anlageAendernAction(MANDANT, { anlageId: ANLAGE, stand, body });
      expect(letzterAufruf().body).toEqual(body);
      expect(h.erneuteAnmeldung).toEqual(['FIBU_PERIOD_CORRECTION']);
    });

    it('überschreibt keine Änderung, die nach dem Laden des Formulars dazukam', async () => {
      h.antwort = anlagegut({ usefulLifeMonths: 36 });
      expect(
        await anlageAendernAction(MANDANT, { anlageId: ANLAGE, stand, body: ANGABEN }),
      ).toMatchObject({
        ok: false,
        konflikt: 'ZWISCHENZEITLICH_GEAENDERT',
        error: expect.stringMatching(/inzwischen geändert.*nicht gespeichert.*Seite neu/),
      });
      expect(h.aufrufe).toHaveLength(1);
      expect(gelesen()).toBe('anlageLesen');
    });

    it('verlangt den Stand', async () => {
      expect(await anlageAendernAction(MANDANT, { anlageId: ANLAGE, body: ANGABEN })).toMatchObject(
        { ok: false },
      );
      expect(h.aufrufe).toHaveLength(0);
    });
  });

  it('verlangt sie auch beim Anlegen und nur mit Begründung', async () => {
    h.antwort = { id: ANLAGE, lines: [] };
    const body = { businessUnitId: BETRIEB, ...ANGABEN };
    await anlageAnlegenAction(MANDANT, body);
    await anlageAnlegenAction(MANDANT, { ...body, correctionReason: GRUND });
    expect(h.erneuteAnmeldung).toEqual([null, 'FIBU_PERIOD_CORRECTION']);
  });

  it('weist fehlenden Nachweis und zu kurze Begründung ab, ohne fibu zu fragen', async () => {
    expect(
      await anlageAnlegenAction(MANDANT, { businessUnitId: BETRIEB, ...ANGABEN, evidence: ' ' }),
    ).toMatchObject({ ok: false, fieldErrors: { evidence: expect.any(Array) } });
    expect(
      await anlageLoeschenAction(MANDANT, {
        anlageId: ANLAGE,
        body: { reason: 'Doppelt erfasst.', correctionReason: 'zu kurz' },
      }),
    ).toMatchObject({ ok: false, fieldErrors: { 'body.correctionReason': expect.any(Array) } });
    expect(h.aufrufe).toHaveLength(0);
  });
});
