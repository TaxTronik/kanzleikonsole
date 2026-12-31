// Fachkatalog: FIBU-ELSTER-USTVA-001
// Fachkatalog: ELSTER-PRIVACY-NOTICE-001
//
// F6 (ADR 0016 Punkt 5): ELSTER-Übermittlung der Voranmeldung in der Konsole
// (server/fibu/elster.ts) mit gemocktem Dienst, gemockter eric-bridge und
// gemocktem Übermittlungsprotokoll. Geprüft: Reihenfolge (fibu eröffnet,
// Konsole protokolliert, Bridge außerhalb jeder Transaktion, Ergebnis ins
// Protokoll, dann an fibu, Rückmeldung ins Protokoll), Inhalt der
// Momentaufnahme, keine Steuernummer, kein Testmerker und keine PIN an fibu
// (auch nicht in Meldungstexten der Schnittstelle), Status je Betriebsart,
// Wiederholung der Meldung mit demselben Inhalt, Fehlerfälle (Bridge aus,
// Protokoll scheitert, fibu lehnt ab, fibu nicht erreichbar) und das
// Nachholen der Rückmeldung. Tagesgrenze: Erstellungsdatum am Berliner Tag
// (Uhr 31.12.2026 23:30 UTC).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  reihenfolge: [] as string[],
  offeneTx: 0,
  anlegen: vi.fn(),
  ergebnis: vi.fn(),
  rueckmeldung: vi.fn(),
  privacy: vi.fn(),
  seller: vi.fn(),
  rateLimit: vi.fn(),
  fibuFehler: vi.fn(),
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/elster/privacy-notice', () => ({
  requireElsterPrivacyAcknowledgementTx: (...args: unknown[]) => {
    m.reihenfolge.push('datenschutzhinweis');
    return m.privacy(...args);
  },
}));
vi.mock('@/server/settings/tenant-settings', () => ({
  readSellerInfoTx: (...args: unknown[]) => m.seller(...args),
}));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: (...args: unknown[]) => m.rateLimit(...args),
}));
vi.mock('../dienst', () => ({
  FibuInaktivError: class FibuInaktivError extends Error {},
}));
vi.mock('../zustand', () => ({
  protokolliereFibuFehler: (...args: unknown[]) => m.fibuFehler(...args),
}));
vi.mock('@taxtronik/db/elster-uebermittlung', async (original) => ({
  ...(await original<typeof import('@taxtronik/db/elster-uebermittlung')>()),
  legeElsterUebermittlungAn: async (...args: unknown[]) => {
    m.reihenfolge.push(`anlegen:tx=${m.offeneTx}`);
    return m.anlegen(...args);
  },
  protokolliereElsterErgebnis: async (...args: unknown[]) => {
    m.reihenfolge.push(`ergebnis:tx=${m.offeneTx}`);
    return m.ergebnis(...args);
  },
  protokolliereFibuRueckmeldung: async (...args: unknown[]) => {
    m.reihenfolge.push(`rueckmeldung:tx=${m.offeneTx}`);
    return m.rueckmeldung(...args);
  },
}));

import type { TxClient } from '@taxtronik/db';
import { ElsterBridgeHttpError, type UstvaResponse } from '@taxtronik/elster';
import { FibuKonflikt, FibuNichtVerfuegbar, FibuUngueltig } from '@taxtronik/fibu-client';
import { ENDPUNKTE, type Endpunkt } from '@taxtronik/fibu-contract';
import { ActionError } from '@/server/actions/action-error';
import type { FibuDienst } from '../aktion';
import {
  datenLieferantAusStammdaten,
  elsterDrosseln,
  elsterErgebnisAus,
  ElsterUebermittlungEingabeSchema,
  elsterRueckmeldungNachholen,
  elsterStatusFuer,
  elsterUebermitteln,
  elsterVorbereitenTx,
  ergebnisFuerFibu,
  istElsterSteuernummer,
  kennzahlenFuerBridge,
  offeneRueckmeldungTx,
  unternehmerAusStammdaten,
  type ElsterAblaufDeps,
  type ElsterUebermittlungEingabe,
  type ElsterVorbereitung,
  type OffeneRueckmeldung,
} from '../elster';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const ABGABE = '44444444-4444-4444-8444-444444444444';
const VORGANG = '55555555-5555-4555-8555-555555555555';
const UEBERMITTLUNG = '66666666-6666-4666-8666-666666666666';
const REGISTRIERUNG = '77777777-7777-4777-8777-777777777777';
const STEUERNUMMER = '9198011310010';
const TESTMERKER = '700000004';
const PIN = 'geheim-1234';
const SHA = 'a'.repeat(64);
const CTX = { tenantId: TENANT, actorId: STAFF, actorType: 'STAFF' as const };
/** 31.12.2026 23:30 UTC = 01.01.2027 00:30 in Berlin. */
const SILVESTER_ABEND = new Date('2026-12-31T23:30:00.000Z');
const TX = { marker: 'tx' } as unknown as TxClient;

const VORBEREITUNG: ElsterVorbereitung = {
  ctx: CTX,
  staffId: STAFF,
  mandantId: MANDANT,
  steuerverbindung: { id: REGISTRIERUNG, steuernummer: STEUERNUMMER },
  datenLieferant: {
    name: 'Beispiel GmbH',
    strasse: 'Musterweg 1',
    plz: '12345',
    ort: 'Musterstadt',
  },
  unternehmer: {
    bezeichnung: 'Anna Muster',
    strasse: 'Beispielstraße 2',
    plz: '54321',
    ort: 'Musterdorf',
  },
};

const EROEFFNET = {
  vorgangId: VORGANG,
  snapshotId: ABGABE,
  returnType: 'VAT_ADVANCE' as const,
  period: '2026-11',
  kennzahlen: { Kz81: '1000', Kz83: '190.00' },
  payloadSha256: SHA,
  hinweise: [],
};

function antwort(overrides: Partial<UstvaResponse> = {}): UstvaResponse {
  return {
    ok: true,
    returnCode: 0,
    errorText: null,
    result: '<Erfolg/>',
    serverantwort: null,
    meldungen: [],
    modus: 'validieren',
    datenartVersion: 'UStVA_2026',
    nutzdatenTicket: 'a1b2c3',
    ...overrides,
  };
}

interface Aufruf {
  name: string;
  eingabe: unknown;
}

let fibuAufrufe: Aufruf[];
let fibuAntworten: Record<string, Array<() => unknown>>;
let bridgeAntwort: () => Promise<UstvaResponse>;
let bridgeAufrufe: Array<{ angaben: unknown; modus: unknown; inTx: boolean }>;

function deps(): ElsterAblaufDeps {
  const dienst: FibuDienst = {
    rufe: (async (endpunkt: Endpunkt, eingabe?: unknown) => {
      m.reihenfolge.push(`fibu:${endpunkt.name}`);
      fibuAufrufe.push({ name: endpunkt.name, eingabe });
      const naechste = fibuAntworten[endpunkt.name]?.shift();
      if (!naechste) throw new Error(`keine Antwort für ${endpunkt.name}`);
      return { daten: await naechste(), requestId: 'r', status: 200 };
    }) as FibuDienst['rufe'],
  };
  const inTx: ElsterAblaufDeps['inTx'] = async (arbeit) => {
    m.offeneTx += 1;
    try {
      return await arbeit(TX);
    } finally {
      m.offeneTx -= 1;
    }
  };
  return {
    dienst,
    inTx,
    vermerkInTx: inTx,
    audit: vi.fn(),
    bridge: {
      ustva: async (angaben, modus) => {
        m.reihenfolge.push(`bridge:tx=${m.offeneTx}`);
        bridgeAufrufe.push({ angaben, modus, inTx: m.offeneTx > 0 });
        return bridgeAntwort();
      },
    },
    jetzt: () => SILVESTER_ABEND,
  };
}

const VALIDATE: ElsterUebermittlungEingabe = { abgabeId: ABGABE, mode: 'VALIDATE' };
const TEST: ElsterUebermittlungEingabe = {
  abgabeId: ABGABE,
  mode: 'TEST',
  testmerker: TESTMERKER,
  pin: PIN,
};

function gemeldet(status = 'VALIDATED') {
  return () => ({ vorgangId: VORGANG, status, snapshotStatus: 'REVIEWED' });
}

/** Alles, was die Konsole an fibu geschickt hat, als Text. */
function anFibu(): string {
  return JSON.stringify(fibuAufrufe);
}

beforeEach(() => {
  vi.clearAllMocks();
  m.reihenfolge.length = 0;
  m.offeneTx = 0;
  fibuAufrufe = [];
  bridgeAufrufe = [];
  fibuAntworten = {
    elsterVorgangEroeffnen: [() => EROEFFNET],
    elsterErgebnisMelden: [gemeldet()],
  };
  bridgeAntwort = async () => antwort();
  m.anlegen.mockResolvedValue({ id: UEBERMITTLUNG, createdAt: new Date() });
  m.ergebnis.mockResolvedValue({ id: 'e1', erfasstAm: new Date() });
  m.rueckmeldung.mockResolvedValue({ id: 'e2', erfasstAm: new Date() });
  m.rateLimit.mockResolvedValue({ ok: true });
});

describe('FIBU-ELSTER-USTVA-001: Übermittlung (fibu friert ein, die Konsole übermittelt)', () => {
  it('lokale Prüfung: Reihenfolge, Bridge außerhalb jeder Transaktion, Protokoll und Rückmeldung', async () => {
    const ergebnis = await elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG);

    expect(m.reihenfolge).toEqual([
      'fibu:elsterVorgangEroeffnen',
      'anlegen:tx=1',
      'bridge:tx=0',
      'ergebnis:tx=1',
      'fibu:elsterErgebnisMelden',
      'rueckmeldung:tx=1',
    ]);
    expect(ergebnis).toEqual({
      uebermittlungId: UEBERMITTLUNG,
      vorgangId: VORGANG,
      mode: 'VALIDATE',
      status: 'VALIDATED',
      returnCode: 0,
      meldungen: 0,
      rueckmeldung: 'ANGENOMMEN',
      unternehmerAusgelassen: false,
    });
    // An fibu beim Eröffnen genau die Betriebsart.
    expect(fibuAufrufe[0]).toEqual({
      name: 'elsterVorgangEroeffnen',
      eingabe: { params: { abgabeId: ABGABE }, body: { mode: 'VALIDATE' } },
    });
    expect(fibuAufrufe[1]).toEqual({
      name: 'elsterErgebnisMelden',
      eingabe: {
        params: { abgabeId: ABGABE, vorgangId: VORGANG },
        body: {
          status: 'VALIDATED',
          returnCode: 0,
          message: null,
          meldungen: [],
          transferTicket: null,
        },
      },
    });
    expect(anFibu()).not.toContain(STEUERNUMMER);
    expect(anFibu()).not.toContain(REGISTRIERUNG);
  });

  it('Momentaufnahme mit Steuerverbindung, Steuernummer, Vorgang und SHA-256 von fibu', async () => {
    const d = deps();
    await elsterUebermitteln(d, VALIDATE, VORBEREITUNG);
    expect(m.anlegen).toHaveBeenCalledWith(TX, d.audit, {
      tenantId: TENANT,
      clientId: MANDANT,
      taxRegistrationId: REGISTRIERUNG,
      taxNumberSnapshot: STEUERNUMMER,
      mode: 'VALIDATE',
      testmerker: null,
      fibuVorgangId: VORGANG,
      fibuAbgabeId: ABGABE,
      fibuSnapshotId: ABGABE,
      anmeldungsart: 'VAT_ADVANCE',
      zeitraum: '2026-11',
      payloadSha256: SHA,
      requestedBy: STAFF,
    });
    expect(m.ergebnis).toHaveBeenCalledWith(TX, d.audit, {
      tenantId: TENANT,
      clientId: MANDANT,
      uebermittlungId: UEBERMITTLUNG,
      status: 'VALIDATED',
      returnCode: 0,
      meldung: null,
      transferKennung: null,
      akteur: { art: 'STAFF', id: STAFF },
    });
    expect(m.rueckmeldung).toHaveBeenCalledWith(TX, d.audit, {
      tenantId: TENANT,
      clientId: MANDANT,
      uebermittlungId: UEBERMITTLUNG,
      status: 'ANGENOMMEN',
      akteur: { art: 'STAFF', id: STAFF },
    });
  });

  it('Angaben an die Bridge: Kennzahlen ohne Präfix, Steuernummer der Konsole, Berliner Erstellungstag', async () => {
    await elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG);
    expect(bridgeAufrufe).toEqual([
      {
        angaben: {
          art: 'UStVA',
          periode: '2026-11',
          steuernummer: STEUERNUMMER,
          kennzahlen: { '81': '1000', '83': '190.00' },
          datenLieferant: VORBEREITUNG.datenLieferant,
          unternehmer: VORBEREITUNG.unternehmer,
          // 31.12.2026 23:30 UTC ist in Berlin schon der 01.01.2027.
          erstellungsdatum: '20270101',
        },
        modus: { art: 'validieren' },
        inTx: false,
      },
    ]);
  });

  it('Sondervorauszahlung als SVZ; ohne passende Anschrift ohne Unternehmer', async () => {
    fibuAntworten.elsterVorgangEroeffnen = [
      () => ({
        ...EROEFFNET,
        returnType: 'VAT_SPECIAL_PREPAYMENT',
        period: '2026',
        kennzahlen: { Kz38: '1000' },
      }),
    ];
    const ergebnis = await elsterUebermitteln(deps(), VALIDATE, {
      ...VORBEREITUNG,
      unternehmer: null,
    });
    expect(bridgeAufrufe[0]!.angaben).toMatchObject({
      art: 'SVZ',
      periode: '2026',
      kennzahlen: { '38': '1000' },
    });
    expect(bridgeAufrufe[0]!.angaben).not.toHaveProperty('unternehmer');
    expect(ergebnis.unternehmerAusgelassen).toBe(true);
  });

  it('Testversand: Testmerker und PIN nur an die Bridge, Transferkennung bei TRANSMITTED', async () => {
    bridgeAntwort = async () => antwort({ modus: 'testversand', nutzdatenTicket: 'TT2027ABC' });
    fibuAntworten.elsterErgebnisMelden = [gemeldet('TRANSMITTED')];
    const d = deps();
    const ergebnis = await elsterUebermitteln(d, TEST, VORBEREITUNG);

    expect(ergebnis).toMatchObject({ status: 'TRANSMITTED', rueckmeldung: 'ANGENOMMEN' });
    expect(bridgeAufrufe[0]!.modus).toEqual({
      art: 'testversand',
      testmerker: TESTMERKER,
      pin: PIN,
    });
    expect(m.anlegen.mock.calls[0]![2]).toMatchObject({ mode: 'TEST', testmerker: TESTMERKER });
    expect(m.ergebnis.mock.calls[0]![2]).toMatchObject({
      status: 'TRANSMITTED',
      transferKennung: 'TT2027ABC',
    });
    expect(fibuAufrufe[0]!.eingabe).toEqual({
      params: { abgabeId: ABGABE },
      body: { mode: 'TEST' },
    });
    expect((fibuAufrufe[1]!.eingabe as { body: object }).body).toMatchObject({
      status: 'TRANSMITTED',
      transferTicket: 'TT2027ABC',
    });
    for (const geheim of [STEUERNUMMER, TESTMERKER, PIN]) expect(anFibu()).not.toContain(geheim);
    // Die PIN steht auch nicht im Protokoll.
    expect(JSON.stringify([m.anlegen.mock.calls, m.ergebnis.mock.calls])).not.toContain(PIN);
  });

  it('schwärzt die Steuernummer in Meldungen der Schnittstelle an fibu, nicht im eigenen Protokoll', async () => {
    bridgeAntwort = async () =>
      antwort({
        ok: false,
        returnCode: 610301202,
        errorText: `Steuernummer ${STEUERNUMMER} ist für das Finanzamt unbekannt`,
        meldungen: [
          {
            art: 'FEHLER',
            regel: 'R1',
            fehlerId: '1',
            feld: '/Steuerfall/StNr',
            text: `Wert ${STEUERNUMMER} ungültig`,
          },
        ],
      });
    fibuAntworten.elsterErgebnisMelden = [gemeldet('INVALID')];
    const ergebnis = await elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG);

    expect(ergebnis).toMatchObject({ status: 'INVALID', returnCode: 610301202, meldungen: 1 });
    expect(anFibu()).not.toContain(STEUERNUMMER);
    expect((fibuAufrufe[1]!.eingabe as { body: object }).body).toEqual({
      status: 'INVALID',
      returnCode: 610301202,
      message: 'Steuernummer [Steuernummer] ist für das Finanzamt unbekannt',
      meldungen: [
        {
          art: 'FEHLER',
          regel: 'R1',
          fehlerId: '1',
          feld: '/Steuerfall/StNr',
          text: 'Wert [Steuernummer] ungültig',
        },
      ],
      transferTicket: null,
    });
    expect(m.ergebnis.mock.calls[0]![2]).toMatchObject({
      meldung: `Steuernummer ${STEUERNUMMER} ist für das Finanzamt unbekannt`,
    });
  });

  it('Bridge nicht erreichbar oder Antwort zur falschen Betriebsart: FAILED, protokolliert und gemeldet', async () => {
    bridgeAntwort = async () => {
      throw new ElsterBridgeHttpError(503, '/v1/ustva', '{"error":"ERiC nicht geladen"}');
    };
    fibuAntworten.elsterErgebnisMelden = [gemeldet('FAILED')];
    const ergebnis = await elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG);
    expect(ergebnis).toMatchObject({
      status: 'FAILED',
      returnCode: null,
      rueckmeldung: 'ANGENOMMEN',
    });
    expect(m.ergebnis.mock.calls[0]![2]).toMatchObject({
      status: 'FAILED',
      meldung: 'eric-bridge /v1/ustva antwortete 503: ERiC nicht geladen',
    });

    vi.clearAllMocks();
    fibuAufrufe = [];
    fibuAntworten = {
      elsterVorgangEroeffnen: [() => EROEFFNET],
      elsterErgebnisMelden: [gemeldet('FAILED')],
    };
    m.anlegen.mockResolvedValue({ id: UEBERMITTLUNG, createdAt: new Date() });
    bridgeAntwort = async () => antwort({ modus: 'testversand' });
    expect(await elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG)).toMatchObject({
      status: 'FAILED',
    });
    expect((fibuAufrufe[1]!.eingabe as { body: { message: string } }).body.message).toBe(
      'Antwort der eric-bridge passt nicht zur Betriebsart.',
    );
  });

  it('wiederholt die Meldung bei Ausfall einmal mit demselben Inhalt', async () => {
    fibuAntworten.elsterErgebnisMelden = [
      () => {
        throw new FibuNichtVerfuegbar('TRANSPORT');
      },
      gemeldet(),
    ];
    const ergebnis = await elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG);
    expect(ergebnis.rueckmeldung).toBe('ANGENOMMEN');
    const meldungen = fibuAufrufe.filter((a) => a.name === 'elsterErgebnisMelden');
    expect(meldungen).toHaveLength(2);
    expect(meldungen[0]!.eingabe).toEqual(meldungen[1]!.eingabe);
  });

  it('fibu weiter nicht erreichbar: Ergebnis protokolliert, Rückmeldung bleibt offen (nachholbar)', async () => {
    const ausfall = () => {
      throw new FibuNichtVerfuegbar('ZEITLIMIT');
    };
    fibuAntworten.elsterErgebnisMelden = [ausfall, ausfall];
    const ergebnis = await elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG);
    expect(ergebnis).toMatchObject({ status: 'VALIDATED', rueckmeldung: 'AUSSTEHEND' });
    expect(m.ergebnis).toHaveBeenCalledTimes(1);
    expect(m.rueckmeldung).not.toHaveBeenCalled();
    expect(m.fibuFehler).toHaveBeenCalledWith(
      { komponente: 'fibu-aktion', endpunkt: 'elsterErgebnisMelden' },
      expect.any(FibuNichtVerfuegbar),
    );
  });

  it('fibu lehnt ab (409 VORGANG_ABGESCHLOSSEN): ABGELEHNT im Protokoll, keine Wiederholung', async () => {
    fibuAntworten.elsterErgebnisMelden = [
      () => {
        throw new FibuKonflikt({ status: 409, konflikt: 'VORGANG_ABGESCHLOSSEN' });
      },
    ];
    const ergebnis = await elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG);
    expect(ergebnis.rueckmeldung).toBe('ABGELEHNT');
    expect(m.rueckmeldung.mock.calls[0]![2]).toMatchObject({ status: 'ABGELEHNT' });
    expect(fibuAufrufe.filter((a) => a.name === 'elsterErgebnisMelden')).toHaveLength(1);
  });

  it('andere Ablehnung (400) wird nicht wiederholt und bleibt offen', async () => {
    fibuAntworten.elsterErgebnisMelden = [
      () => {
        throw new FibuUngueltig({ status: ['passt nicht'] }, { status: 400 });
      },
    ];
    const ergebnis = await elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG);
    expect(ergebnis.rueckmeldung).toBe('AUSSTEHEND');
    expect(fibuAufrufe.filter((a) => a.name === 'elsterErgebnisMelden')).toHaveLength(1);
    expect(m.rueckmeldung).not.toHaveBeenCalled();
  });

  it('Rückmeldung nicht protokolliert: bleibt offen', async () => {
    m.rueckmeldung.mockRejectedValue(new Error('Datenbank weg'));
    const ergebnis = await elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG);
    expect(ergebnis.rueckmeldung).toBe('AUSSTEHEND');
    expect(m.log.error).toHaveBeenCalled();
  });

  it('ohne Momentaufnahme keine Übermittlung: Vorgang in fibu als FAILED geschlossen, Fehler weiter', async () => {
    m.anlegen.mockRejectedValue(new Error('Steuerverbindung archiviert'));
    fibuAntworten.elsterErgebnisMelden = [gemeldet('FAILED')];
    await expect(elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG)).rejects.toThrow(
      'Steuerverbindung archiviert',
    );
    expect(bridgeAufrufe).toHaveLength(0);
    expect(m.ergebnis).not.toHaveBeenCalled();
    expect(fibuAufrufe[1]).toEqual({
      name: 'elsterErgebnisMelden',
      eingabe: {
        params: { abgabeId: ABGABE, vorgangId: VORGANG },
        body: {
          status: 'FAILED',
          returnCode: null,
          message: 'Übermittlungsprotokoll der Konsole nicht angelegt; nichts übermittelt.',
          meldungen: [],
          transferTicket: null,
        },
      },
    });
  });

  it('K-N03: ohne Momentaufnahme und Vorgang nicht geschlossen → beides im Log, erster Fehler weiter', async () => {
    m.anlegen.mockRejectedValue(new Error('Steuerverbindung archiviert'));
    fibuAntworten.elsterErgebnisMelden = [
      () => {
        throw new TypeError('unerwartet');
      },
    ];
    await expect(elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG)).rejects.toThrow(
      'Steuerverbindung archiviert',
    );
    expect(m.log.error.mock.calls.map(([zeile]) => zeile)).toEqual([
      { component: 'fibu-elster', schritt: 'momentaufnahme', fehler: 'Error' },
      {
        component: 'fibu-elster',
        schritt: 'vorgang-schliessen',
        vorgangId: VORGANG,
        fehler: 'TypeError',
      },
    ]);
  });

  it('Ergebnis nicht protokolliert: keine Meldung an fibu, Fehler weiter', async () => {
    m.ergebnis.mockRejectedValue(new Error('Prüfeintrag gescheitert'));
    await expect(elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG)).rejects.toThrow(
      'Prüfeintrag gescheitert',
    );
    expect(bridgeAufrufe).toHaveLength(1);
    expect(fibuAufrufe.map((a) => a.name)).toEqual(['elsterVorgangEroeffnen']);
  });

  it('fibu verweigert das Eröffnen: weder Protokoll noch Bridge', async () => {
    fibuAntworten.elsterVorgangEroeffnen = [
      () => {
        throw new FibuKonflikt({ status: 409, konflikt: 'ZEITRAUM_NICHT_BEENDET' });
      },
    ];
    await expect(elsterUebermitteln(deps(), VALIDATE, VORBEREITUNG)).rejects.toBeInstanceOf(
      FibuKonflikt,
    );
    expect(m.anlegen).not.toHaveBeenCalled();
    expect(bridgeAufrufe).toHaveLength(0);
  });
});

describe('FIBU-ELSTER-USTVA-001: Rückmeldung nachholen', () => {
  const offen = (status = 'VALIDATED'): OffeneRueckmeldung => ({
    ctx: CTX,
    staffId: STAFF,
    mandantId: MANDANT,
    uebermittlungId: UEBERMITTLUNG,
    fibuAbgabeId: ABGABE,
    fibuVorgangId: VORGANG,
    steuernummer: STEUERNUMMER,
    ergebnis: {
      status: status as 'VALIDATED',
      returnCode: 0,
      meldung: `Hinweis zu ${STEUERNUMMER}`,
      transferKennung: null,
      meldungen: [],
    },
  });
  const detail = (status: string) => () => ({ elster: [{ id: VORGANG, status }] });

  it('kennt fibu das Ergebnis schon, gilt es als angenommen (ohne neue Meldung)', async () => {
    fibuAntworten = { abgabeLesen: [detail('VALIDATED')] };
    expect(await elsterRueckmeldungNachholen(deps(), offen())).toEqual({
      rueckmeldung: 'ANGENOMMEN',
    });
    expect(fibuAufrufe.map((a) => a.name)).toEqual(['abgabeLesen']);
    expect(m.rueckmeldung.mock.calls[0]![2]).toMatchObject({ status: 'ANGENOMMEN' });
  });

  it('Vorgang noch offen: meldet das protokollierte Ergebnis (ohne Einzelmeldungen, geschwärzt)', async () => {
    fibuAntworten = { abgabeLesen: [detail('REQUESTED')], elsterErgebnisMelden: [gemeldet()] };
    expect(await elsterRueckmeldungNachholen(deps(), offen())).toEqual({
      rueckmeldung: 'ANGENOMMEN',
    });
    expect(fibuAufrufe[1]!.eingabe).toEqual({
      params: { abgabeId: ABGABE, vorgangId: VORGANG },
      body: {
        status: 'VALIDATED',
        returnCode: 0,
        message: 'Hinweis zu [Steuernummer]',
        meldungen: [],
        transferTicket: null,
      },
    });
  });

  it('Frist abgelaufen (fibu schloss den Vorgang): ABGELEHNT', async () => {
    fibuAntworten = {
      abgabeLesen: [detail('FAILED')],
      elsterErgebnisMelden: [
        () => {
          throw new FibuKonflikt({ status: 409, konflikt: 'VORGANG_ABGESCHLOSSEN' });
        },
      ],
    };
    expect(await elsterRueckmeldungNachholen(deps(), offen())).toEqual({
      rueckmeldung: 'ABGELEHNT',
    });
  });

  it('lädt nur Übermittlungen mit Ergebnis und ohne Rückmeldung', async () => {
    const tx = (zeile: unknown) =>
      ({
        elsterUebermittlung: { findFirst: vi.fn().mockResolvedValue(zeile) },
      }) as unknown as TxClient;
    const k = { ctx: CTX, staffId: STAFF, tenantId: TENANT, mandantId: MANDANT };
    const basis = {
      id: UEBERMITTLUNG,
      fibuAbgabeId: ABGABE,
      fibuVorgangId: VORGANG,
      taxNumberSnapshot: STEUERNUMMER,
    };
    const ergebnis = {
      art: 'ERGEBNIS',
      status: 'VALIDATED',
      returnCode: 0,
      meldung: null,
      transferKennung: null,
    };
    expect(
      await offeneRueckmeldungTx(tx({ ...basis, ereignisse: [ergebnis] }), k, UEBERMITTLUNG),
    ).toMatchObject({
      steuernummer: STEUERNUMMER,
      ergebnis: { status: 'VALIDATED', meldungen: [] },
    });
    await expect(
      offeneRueckmeldungTx(
        tx({
          ...basis,
          ereignisse: [ergebnis, { ...ergebnis, art: 'FIBU_GEMELDET', status: 'ANGENOMMEN' }],
        }),
        k,
        UEBERMITTLUNG,
      ),
    ).rejects.toMatchObject({ errorCode: 'CONFLICT' });
    await expect(
      offeneRueckmeldungTx(tx({ ...basis, ereignisse: [] }), k, UEBERMITTLUNG),
    ).rejects.toMatchObject({ errorCode: 'CONFLICT' });
    await expect(offeneRueckmeldungTx(tx(null), k, UEBERMITTLUNG)).rejects.toMatchObject({
      errorCode: 'NOT_FOUND',
    });
  });
});

describe('ELSTER-PRIVACY-NOTICE-001, FIBU-ELSTER-USTVA-001: Vorbereitung in der Konsole', () => {
  const kanzlei = {
    name: 'Beispiel GmbH',
    street: 'Musterweg 1',
    postalCode: '12345',
    city: 'Musterstadt',
    phone: null,
    email: 'kanzlei@example.invalid',
  };
  function tx(
    verbindung: unknown,
    mandant: unknown = {
      name: 'Anna Muster',
      street: 'Beispielstraße 2',
      postalCode: '54321',
      city: 'Musterdorf',
    },
  ) {
    return {
      clientTaxRegistration: {
        findFirst: vi.fn(async () => {
          m.reihenfolge.push('steuerverbindung');
          return verbindung;
        }),
      },
      client: { findFirst: vi.fn().mockResolvedValue(mandant) },
    } as unknown as TxClient & {
      clientTaxRegistration: { findFirst: ReturnType<typeof vi.fn> };
    };
  }
  const k = { ctx: CTX, staffId: STAFF, tenantId: TENANT, mandantId: MANDANT };

  it('Datenschutzhinweis zuerst, dann Steuerverbindung (primäre zuerst) und Stammdaten', async () => {
    m.seller.mockResolvedValue(kanzlei);
    const t = tx({ id: REGISTRIERUNG, numberElster: STEUERNUMMER });
    const v = await elsterVorbereitenTx(t, k);
    expect(m.reihenfolge).toEqual(['datenschutzhinweis', 'steuerverbindung']);
    expect(m.privacy).toHaveBeenCalledWith(t, CTX);
    expect(t.clientTaxRegistration.findFirst).toHaveBeenCalledWith({
      where: { tenantId: TENANT, clientId: MANDANT, archivedAt: null },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
      select: { id: true, numberElster: true },
    });
    expect(v).toEqual({
      ctx: CTX,
      staffId: STAFF,
      mandantId: MANDANT,
      steuerverbindung: { id: REGISTRIERUNG, steuernummer: STEUERNUMMER },
      datenLieferant: {
        name: 'Beispiel GmbH',
        strasse: 'Musterweg 1',
        plz: '12345',
        ort: 'Musterstadt',
        email: 'kanzlei@example.invalid',
      },
      unternehmer: {
        bezeichnung: 'Anna Muster',
        strasse: 'Beispielstraße 2',
        plz: '54321',
        ort: 'Musterdorf',
      },
    });
  });

  it('ohne Kenntnisnahme, ohne Steuernummer im ELSTER-Format oder ohne Datenlieferant: Abbruch', async () => {
    m.seller.mockResolvedValue(kanzlei);
    m.privacy.mockRejectedValueOnce(new ActionError('Hinweis fehlt'));
    await expect(
      elsterVorbereitenTx(tx({ id: REGISTRIERUNG, numberElster: STEUERNUMMER }), k),
    ).rejects.toThrow('Hinweis fehlt');
    for (const verbindung of [null, { id: REGISTRIERUNG, numberElster: '91/815/08150' }]) {
      await expect(elsterVorbereitenTx(tx(verbindung), k)).rejects.toThrow(/ELSTER-Format/);
    }
    m.seller.mockResolvedValue({ ...kanzlei, street: null });
    await expect(
      elsterVorbereitenTx(tx({ id: REGISTRIERUNG, numberElster: STEUERNUMMER }), k),
    ).rejects.toThrow(/Datenlieferanten/);
  });

  it('Drossel je Person und Kanzlei', async () => {
    await expect(elsterDrosseln({ staffId: STAFF, tenantId: TENANT })).resolves.toBeUndefined();
    expect(m.rateLimit.mock.calls).toEqual([
      [`fibu-elster:${STAFF}`, { max: 10, windowSec: 600 }],
      [`fibu-elster-tenant:${TENANT}`, { max: 40, windowSec: 600 }],
    ]);
    m.rateLimit.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false });
    await expect(elsterDrosseln({ staffId: STAFF, tenantId: TENANT })).rejects.toMatchObject({
      errorCode: 'RATE_LIMITED',
    });
  });
});

describe('FIBU-ELSTER-USTVA-001: Bausteine', () => {
  it('Eingabe: Testmerker und PIN genau beim Testversand, keine Echtübermittlung', () => {
    expect(ElsterUebermittlungEingabeSchema.safeParse(VALIDATE).success).toBe(true);
    expect(ElsterUebermittlungEingabeSchema.safeParse(TEST).success).toBe(true);
    for (const falsch of [
      { abgabeId: ABGABE, mode: 'TEST' },
      { abgabeId: ABGABE, mode: 'TEST', testmerker: TESTMERKER },
      { abgabeId: ABGABE, mode: 'VALIDATE', pin: PIN },
      { abgabeId: ABGABE, mode: 'VALIDATE', testmerker: TESTMERKER },
      { abgabeId: ABGABE, mode: 'PRODUCTION' },
      { abgabeId: ABGABE, mode: 'TEST', testmerker: '1', pin: PIN },
      { abgabeId: 'kein-uuid', mode: 'VALIDATE' },
      { ...VALIDATE, steuernummer: STEUERNUMMER },
    ]) {
      expect(ElsterUebermittlungEingabeSchema.safeParse(falsch).success).toBe(false);
    }
  });

  it('Status je Betriebsart (Quellstand elsterStatusFor)', () => {
    const fehler = { art: 'FEHLER' as const, meldung: 'x' };
    expect(elsterStatusFuer('VALIDATE', fehler)).toBe('FAILED');
    expect(elsterStatusFuer('VALIDATE', { art: 'ANTWORT', antwort: antwort() })).toBe('VALIDATED');
    expect(elsterStatusFuer('VALIDATE', { art: 'ANTWORT', antwort: antwort({ ok: false }) })).toBe(
      'INVALID',
    );
    const test = (o: Partial<UstvaResponse>) =>
      elsterStatusFuer('TEST', {
        art: 'ANTWORT',
        antwort: antwort({ modus: 'testversand', ...o }),
      });
    expect(test({})).toBe('TRANSMITTED');
    expect(test({ ok: false, phase: 'transferheader' })).toBe('INVALID');
    expect(
      test({
        ok: false,
        meldungen: [{ art: 'FEHLER', regel: null, fehlerId: null, feld: null, text: null }],
      }),
    ).toBe('INVALID');
    expect(
      test({
        ok: false,
        meldungen: [{ art: 'HINWEIS', regel: null, fehlerId: null, feld: null, text: null }],
      }),
    ).toBe('REJECTED');
  });

  it('Transferkennung nur bei TRANSMITTED; Texte gekürzt', () => {
    const lang = 'x'.repeat(5000);
    const ergebnis = elsterErgebnisAus('VALIDATE', {
      art: 'ANTWORT',
      antwort: antwort({ errorText: lang }),
    });
    expect(ergebnis.transferKennung).toBeNull();
    expect(ergebnis.meldung).toHaveLength(4000);
    const body = ergebnisFuerFibu(
      {
        ...ergebnis,
        meldungen: Array.from({ length: 60 }, () => ({
          art: 'HINWEIS' as const,
          regel: lang,
          fehlerId: lang,
          feld: lang,
          text: lang,
        })),
      },
      STEUERNUMMER,
    );
    expect(body.meldungen).toHaveLength(50);
    expect(body.meldungen[0]).toEqual({
      art: 'HINWEIS',
      text: 'x'.repeat(4000),
      feld: 'x'.repeat(200),
      regel: 'x'.repeat(200),
      fehlerId: 'x'.repeat(40),
    });
  });

  it('Kennzahlen, Steuernummer, Unternehmer und Datenlieferant (Quellstand)', () => {
    expect(kennzahlenFuerBridge({ Kz81: '1000', Kz83: '190.00' })).toEqual({
      '81': '1000',
      '83': '190.00',
    });
    expect(istElsterSteuernummer('9198012345670')).toBe(true);
    expect(istElsterSteuernummer('9198112345670')).toBe(false);
    expect(istElsterSteuernummer('91/815/08150')).toBe(false);
    expect(istElsterSteuernummer(null)).toBe(false);
    const anschrift = {
      name: 'Anna Muster',
      street: 'Beispielstraße 2',
      postalCode: '54321',
      city: 'Musterdorf',
    };
    expect(unternehmerAusStammdaten(anschrift)).not.toBeNull();
    for (const patch of [
      { name: 'x'.repeat(51) },
      { street: null },
      { postalCode: '1234' },
      { city: 'x'.repeat(35) },
    ]) {
      expect(unternehmerAusStammdaten({ ...anschrift, ...patch })).toBeNull();
    }
    expect(() =>
      datenLieferantAusStammdaten({
        name: 'x'.repeat(46),
        street: 'Musterweg 1',
        postalCode: '12345',
        city: 'Musterstadt',
        phone: null,
        email: null,
      }),
    ).toThrow(ActionError);
    expect(
      datenLieferantAusStammdaten({
        name: ' Beispiel GmbH ',
        street: 'Musterweg 1',
        postalCode: '12345',
        city: 'Musterstadt',
        phone: '0301234567',
        email: 'x'.repeat(71),
      }),
    ).toEqual({
      name: 'Beispiel GmbH',
      strasse: 'Musterweg 1',
      plz: '12345',
      ort: 'Musterstadt',
      telefon: '0301234567',
    });
  });

  it('Endpunkte des Vertrags: nur das Eröffnen verlangt die erneute Anmeldung', () => {
    expect(ENDPUNKTE.elsterVorgangEroeffnen.stp).toBe('FIBU_ELSTER_SUBMIT');
    expect(ENDPUNKTE.elsterErgebnisMelden.stp).toBeNull();
    expect(ENDPUNKTE.abgabeLesen.stp).toBeNull();
  });
});
