// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: FIBU-POST-STEPUP-001
// Fachkatalog: FIBU-POST-FOUREYES-001
// Fachkatalog: FIBU-PERIOD-LOCK-001
// Fachkatalog: FIBU-POST-IMMUTABLE-001
//
// Server-Actions des Bereichs Buchungen (_aktionen/buchen.ts, F6): je Action
// der Endpunkt des Vertrags, der Body nach dessen Schema, die Pfad-IDs
// (`batchId` → `stapelId`, `entryId` → `buchungId`) und die erneute Anmeldung
// genau dort, wo der Vertrag sie verlangt (`stp` des Endpunkts). Gate, Akteur,
// Einlösen der Anmeldung und Fehlerabbildung prüft server/fibu/__tests__/
// aktion.test.ts; hier ersetzt ein Doppel `fibuKanzleiAktion` mit derselben
// Reihenfolge (parse → erneute Anmeldung → aufruf).
import { ENDPUNKTE, type Endpunkt } from '@taxtronik/fibu-contract';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Aufruf {
  endpunkt: string;
  params: Record<string, unknown>;
  body: unknown;
}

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
    return { ok: true, ...(daten as object) };
  },
}));

import {
  arbeitspositionAuslagernAction,
  berichtigungBestaetigenAction,
  buchungErfassenAction,
  buchungLoeschenAction,
  buchungStornierenAction,
  stapelAnlegenAction,
  stapelBefuellenAction,
  stapelEinreichenAction,
  stapelFestschreibenAction,
  stapelLoeschenAction,
  stapelZurueckgebenAction,
  vorgangBuchenAction,
} from '../_aktionen/buchen';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const STAPEL = '22222222-2222-4222-8222-222222222222';
const BUCHUNG = '33333333-3333-4333-8333-333333333333';
const POSTEN = '44444444-4444-4444-8444-444444444444';
const BETRIEB = '55555555-5555-4555-8555-555555555555';
const DOKUMENT = '66666666-6666-4666-8666-666666666666';

/** Einziger Dienstaufruf der Action, gegen den Vertrag geprüft. */
function einzigerAufruf(): Aufruf {
  expect(h.aufrufe).toHaveLength(1);
  const { endpunkt, eingabe } = h.aufrufe[0]!;
  const e = endpunkt as Endpunkt;
  const { params = {}, body } = (eingabe ?? {}) as {
    params?: Record<string, unknown>;
    body?: unknown;
  };
  // Pfad und Body erfüllen die Schemas des Endpunkts (mandantId setzt der Helfer).
  expect(e.paramsSchema.safeParse({ ...params, mandantId: MANDANT }).success).toBe(true);
  if (e.bodySchema) expect(e.bodySchema.safeParse(body).success).toBe(true);
  // Die Action deklariert genau die erneute Anmeldung, die der Endpunkt verlangt.
  expect(h.erneuteAnmeldung).toEqual([e.stp]);
  expect(h.mandanten).toEqual([MANDANT]);
  return { endpunkt: e.name, params, body };
}

beforeEach(() => {
  h.aufrufe.length = 0;
  h.erneuteAnmeldung.length = 0;
  h.mandanten.length = 0;
  h.antwort = {};
});

describe('Stapel anlegen und befüllen (FIBU-UNIT-001)', () => {
  it('legt den Periodenstapel mit dem Body des Vertrags an, ohne erneute Anmeldung', async () => {
    h.antwort = { batchId: STAPEL, assignedWorkItems: 3 };
    const ergebnis = await stapelAnlegenAction(MANDANT, {
      businessUnitId: BETRIEB,
      fiscalYear: 2027,
      label: 'Buchungen Januar 2027',
      periodFrom: '2027-01-01',
      periodTo: '2027-01-31',
      autoPopulate: true,
    });
    expect(ergebnis).toEqual({ ok: true, batchId: STAPEL, assignedWorkItems: 3 });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'stapelAnlegen',
      params: {},
      body: {
        businessUnitId: BETRIEB,
        fiscalYear: 2027,
        label: 'Buchungen Januar 2027',
        periodFrom: '2027-01-01',
        periodTo: '2027-01-31',
        autoPopulate: true,
      },
    });
    expect(ENDPUNKTE.stapelAnlegen.stp).toBeNull();
  });

  it('befüllt den Stapel im Pfad mit der erwarteten Version', async () => {
    h.antwort = { version: 4, assignedWorkItems: 2 };
    await stapelBefuellenAction(MANDANT, { batchId: STAPEL, body: { expectedVersion: 3 } });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'stapelBefuellen',
      params: { stapelId: STAPEL },
      body: { expectedVersion: 3 },
    });
  });

  it('übernimmt Umsätze ohne Betrieb nur auf ausdrücklichen Wunsch', async () => {
    h.antwort = { version: 4, assignedWorkItems: 2 };
    const body = { expectedVersion: 3, includeUnassigned: true };
    await stapelBefuellenAction(MANDANT, { batchId: STAPEL, body });
    expect(einzigerAufruf()).toMatchObject({ endpunkt: 'stapelBefuellen', body });
  });

  it('löscht den Entwurf und stellt eine Transaktion zurück, je mit erwarteter Version', async () => {
    const body = { expectedVersion: 3 };
    await stapelLoeschenAction(MANDANT, { batchId: STAPEL, body });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'stapelLoeschen',
      params: { stapelId: STAPEL },
      body,
    });
    h.aufrufe.length = 0;
    h.erneuteAnmeldung.length = 0;
    h.mandanten.length = 0;
    await arbeitspositionAuslagernAction(MANDANT, { batchId: STAPEL, workItemId: POSTEN, body });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'arbeitspositionAuslagern',
      params: { stapelId: STAPEL, arbeitspositionId: POSTEN },
      body,
    });
    const ohneUuid = await arbeitspositionAuslagernAction(MANDANT, {
      batchId: STAPEL,
      workItemId: 'x',
      body,
    });
    expect(ohneUuid).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
  });

  it('weist eine Stapel-ID ohne UUID-Form und fremde Felder ab, ohne fibu zu rufen', async () => {
    const ohneUuid = await stapelBefuellenAction(MANDANT, {
      batchId: '../stapel',
      body: { expectedVersion: 3 },
    });
    expect(ohneUuid).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
    const fremdesFeld = await stapelEinreichenAction(MANDANT, {
      batchId: STAPEL,
      body: { expectedVersion: 3, status: 'POSTED' },
    });
    expect(fremdesFeld).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
    expect(h.aufrufe).toHaveLength(0);
  });
});

describe('Buchungen erfassen und löschen (FIBU-POST-BALANCE-001)', () => {
  it('bucht eine Transaktion über vorgangBuchen; Stapel im Pfad, Buchung im Body', async () => {
    h.antwort = {
      batchId: STAPEL,
      entryId: BUCHUNG,
      status: 'DRAFT',
      version: 5,
      missingRequiredFields: [],
      taxWarnings: [],
      taxPreview: [],
    };
    const body = {
      entryId: BUCHUNG,
      expectedVersion: 4,
      workItemId: POSTEN,
      postingDate: '2026-12-31',
      reference: 'RE-1',
      description: 'Internetkosten Dezember',
      mode: 'GUIDED',
      components: [{ accountCode: '4925', grossAmount: '119.00', purposeCode: 'INTERNET_COSTS' }],
      documentIds: [DOKUMENT],
      invoiceFields: { supplierName: 'Beispiel GmbH' },
    };
    await vorgangBuchenAction(MANDANT, { batchId: STAPEL, body });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'vorgangBuchen',
      params: { stapelId: STAPEL },
      body,
    });
  });

  it('erfasst eine manuelle Buchung ohne Pfad-IDs (Ziel im Body)', async () => {
    h.antwort = { batchId: STAPEL, entryId: BUCHUNG, status: 'DRAFT', version: 2, appended: true };
    const body = {
      businessUnitId: BETRIEB,
      target: { kind: 'BATCH', batchId: STAPEL },
      reference: 'UB-1',
      postingDate: '2026-12-31',
      euerRecognition: { rule: 'NON_CASH' },
      description: 'Umbuchung',
      lines: [
        { accountCode: '1200', debit: '10.00' },
        { accountCode: '1000', credit: '10.00' },
      ],
    };
    await buchungErfassenAction(MANDANT, body);
    const aufruf = einzigerAufruf();
    expect(aufruf.endpunkt).toBe('buchungErfassen');
    expect(aufruf.params).toEqual({});
    // Vorgaben des Vertrags (leere Listen, keine Bestätigung einer weiteren
    // Neubuchung) sind ergänzt.
    expect(aufruf.body).toEqual({
      ...body,
      invoiceFields: {},
      documentIds: [],
      sourceRecordIds: [],
      depreciationLineIds: [],
      confirmAdditionalCorrection: false,
    });
  });

  it('löscht eine Buchung mit Stapel und Buchung im Pfad', async () => {
    h.antwort = { batchId: STAPEL, status: 'DRAFT', version: 6 };
    await buchungLoeschenAction(MANDANT, {
      batchId: STAPEL,
      entryId: BUCHUNG,
      body: { expectedVersion: 5 },
    });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'buchungLoeschen',
      params: { stapelId: STAPEL, buchungId: BUCHUNG },
      body: { expectedVersion: 5 },
    });
  });
});

describe('Statuswechsel und Festschreiben (FIBU-POST-FOUREYES-001, FIBU-POST-STEPUP-001)', () => {
  it('reicht ein und gibt zurück ohne erneute Anmeldung', async () => {
    h.antwort = { batchId: STAPEL, status: 'REVIEW', version: 7 };
    await stapelEinreichenAction(MANDANT, { batchId: STAPEL, body: { expectedVersion: 6 } });
    expect(einzigerAufruf()).toMatchObject({
      endpunkt: 'stapelEinreichen',
      params: { stapelId: STAPEL },
    });
    expect(h.erneuteAnmeldung).toEqual([null]);

    h.aufrufe.length = 0;
    h.erneuteAnmeldung.length = 0;
    h.mandanten.length = 0;
    await stapelZurueckgebenAction(MANDANT, { batchId: STAPEL, body: { expectedVersion: 7 } });
    expect(einzigerAufruf()).toMatchObject({
      endpunkt: 'stapelZurueckgeben',
      params: { stapelId: STAPEL },
    });
    expect(h.erneuteAnmeldung).toEqual([null]);
  });

  it('schreibt nur mit FIBU_BATCH_POST fest und gibt die Antwort des Dienstes weiter', async () => {
    h.antwort = {
      status: 'POSTED',
      version: 8,
      selfApproved: true,
      taxFactCount: 2,
      journalNumbers: 3,
    };
    const ergebnis = await stapelFestschreibenAction(MANDANT, {
      batchId: STAPEL,
      body: { expectedVersion: 7 },
    });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'stapelFestschreiben',
      params: { stapelId: STAPEL },
      body: { expectedVersion: 7 },
    });
    expect(h.erneuteAnmeldung).toEqual(['FIBU_BATCH_POST']);
    expect(ergebnis).toMatchObject({ ok: true, selfApproved: true, journalNumbers: 3 });
  });
});

describe('Berichtigung und Storno (FIBU-PERIOD-LOCK-001, FIBU-POST-IMMUTABLE-001)', () => {
  it('bestätigt eine Berichtigung mit FIBU_PERIOD_CORRECTION', async () => {
    h.antwort = { batchId: STAPEL, batchVersion: 8, acknowledgementEventId: '42' };
    await berichtigungBestaetigenAction(MANDANT, {
      batchId: STAPEL,
      body: {
        batchVersion: 7,
        conflictKeys: ['VAT_ADVANCE:2026-11'],
        reason: 'Nachträglich eingegangene Rechnung für November.',
      },
    });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'berichtigungBestaetigen',
      params: { stapelId: STAPEL },
      body: {
        batchVersion: 7,
        conflictKeys: ['VAT_ADVANCE:2026-11'],
        reason: 'Nachträglich eingegangene Rechnung für November.',
      },
    });
    expect(h.erneuteAnmeldung).toEqual(['FIBU_PERIOD_CORRECTION']);
  });

  it('storniert mit FIBU_REVERSAL; ohne Datum geht keins an fibu (Berliner Tag im Dienst)', async () => {
    h.antwort = {
      batchId: STAPEL,
      reversalEntryId: BUCHUNG,
      postingDate: '2027-01-01',
      status: 'REVIEW',
    };
    await buchungStornierenAction(MANDANT, {
      batchId: STAPEL,
      entryId: BUCHUNG,
      body: { reason: 'Falsches Konto gebucht.' },
    });
    expect(einzigerAufruf()).toEqual({
      endpunkt: 'buchungStornieren',
      params: { stapelId: STAPEL, buchungId: BUCHUNG },
      body: { reason: 'Falsches Konto gebucht.' },
    });
    expect(h.erneuteAnmeldung).toEqual(['FIBU_REVERSAL']);
  });

  it('weist eine zu kurze Begründung vor dem Dienst ab (Schema des Vertrags)', async () => {
    const ergebnis = await buchungStornierenAction(MANDANT, {
      batchId: STAPEL,
      entryId: BUCHUNG,
      body: { reason: 'kurz' },
    });
    expect(ergebnis).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
    expect(h.aufrufe).toHaveLength(0);
  });
});
