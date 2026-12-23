// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: FIBU-DIENST-001
//
// Server-Actions der Gesellschafter (C1): je Action der Endpunkt des Vertrags, die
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
  gesellschafterAendernAction,
  gesellschafterAnlegenAction,
  gesellschafterAustragenAction,
} from '../_aktionen/gesellschafter';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const PERSON = '22222222-2222-4222-8222-222222222222';

/** Einziger Dienstaufruf der Action, gegen den Vertrag geprüft. */
function einzigerAufruf() {
  expect(h.aufrufe).toHaveLength(1);
  const { endpunkt, eingabe } = h.aufrufe[0]!;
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
