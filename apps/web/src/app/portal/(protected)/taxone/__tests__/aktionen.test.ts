// Fachkatalog: FIBU-PORTAL-001
// F6 (ADR 0016): taxone-Aktionen der Mandantin (Vertrag `TaxoneActions`) mit
// dem echten Ablauf von fibuPortalAktion/portalAction, gebunden an ein
// gedoubeltes Gate. Geprüft: Gate mit Modul `fibu`, je Vorgang der passende
// `portal*`-Endpunkt mit Parametern und Body, Mandant nur aus der Sitzung,
// Schreiblimit, Ergebnisform `{ ok, data }`, Meldung des Kerns nur bei
// TAXONE_ABGELEHNT (Entscheidung F6), feste Texte sonst, Absagen ohne
// Dienstaufruf, „Speichern und Ausstellen“ mit gespeichertem Entwurf, Logo als
// Bytes, ungültige IDs ohne Aufruf, Revalidierung nur von /portal/taxone. Den
// Abgleich des angezeigten Mandanten mit dem echten Gate prüft
// profilwechsel.test.ts (K-N01).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  guardOptionen: [] as unknown[],
  rufe: vi.fn(),
  /** Verbrauchtes Kontingent: Name der Prüfung. */
  gesperrt: new Set<string>(),
  revalidate: vi.fn(),
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
  // E3 (K-T01): Postfach und Benachrichtigung der Rückfragen.
  vorpruefen: vi.fn(),
  threadAnlegen: vi.fn(),
  nachricht: vi.fn(),
  threadFinden: vi.fn(),
  /** Verläufe zu den gefragten IDs. */
  threadsFinden: vi.fn(),
  betreuung: vi.fn(),
  kick: vi.fn(),
  kontexte: [] as unknown[],
}));

vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => m.revalidate(...a) }));
vi.mock('@/server/rate-limit', () => {
  const pruefung = (name: string) => async () => ({ ok: !m.gesperrt.has(name), retryAfter: 9 });
  return {
    checkPortalWriteLimit: pruefung('schreiben'),
    checkPortalRunLimit: pruefung('lauf'),
    checkPortalAnswerLimit: pruefung('antworten'),
    checkPortalReadLimit: pruefung('lesen'),
  };
});
vi.mock('@/server/actions/portal-action', async () => {
  const { createActionRunner } = await import('@/server/actions/action-runner');
  return {
    portalAction: createActionRunner(async (opts?: unknown) => {
      m.guardOptionen.push(opts);
      return {
        ok: true,
        session: { user: { tenantId: TENANT, contactId: KONTAKT, clientId: MANDANT } },
        ctx: { tenantId: TENANT, actorId: KONTAKT, actorType: 'CLIENT_CONTACT' },
        tenantId: TENANT,
        contactId: KONTAKT,
        clientId: MANDANT,
      };
    }),
  };
});
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (ctx: unknown, fn: (tx: unknown) => unknown) => {
    m.kontexte.push(ctx);
    return fn({
      $queryRaw: async () => [{ gefunden: true }],
      $executeRaw: async (sql: TemplateStringsArray, ...werte: unknown[]) =>
        m.betreuung(sql.join('?'), ...werte),
      portalInboxThread: { findFirst: m.threadFinden, findMany: m.threadsFinden },
    });
  },
}));
vi.mock('@/server/inbox/access', () => ({
  assertActivePortalInboxIdentityTx: (...a: unknown[]) => m.vorpruefen(...a),
}));
vi.mock('@/server/inbox/portal-mutations', () => ({
  createPortalInboxThreadTx: (...a: unknown[]) => m.threadAnlegen(...a),
  addPortalInboxMessageTx: (...a: unknown[]) => m.nachricht(...a),
}));
vi.mock('@/server/mail/kick', () => ({ kickJob: (queue: string) => m.kick(queue) }));
vi.mock('@/server/fibu/dienst', async (original) => ({
  ...(await original<typeof import('@/server/fibu/dienst')>()),
  fibuClient: () => ({ rufe: m.rufe }),
  assertFibuAktivTx: async () => undefined,
}));
vi.mock('@/server/fibu/akteur', async (original) => ({
  ...(await original<typeof import('@/server/fibu/akteur')>()),
  portalAkteurTx: async () => ({
    tnt: TENANT,
    sub: KONTAKT,
    knd: 'MANDANT',
    nam: 'Anna Muster',
    cli: { id: MANDANT },
  }),
}));

import type { MonthlyOutcome } from '@taxone/core';
import {
  FibuKonflikt,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
} from '@taxtronik/fibu-client';
import { ENDPUNKTE, MAX_LAUF_IDS, type Endpunkt } from '@taxtronik/fibu-contract';
import { RUECKFRAGE_TEXTE } from '@/server/fibu/taxone/rueckfragen';
import { FIBU_AKTION_TEXTE, FIBU_KEIN_RECHT, FIBU_KONFLIKT_TEXTE } from '@/server/fibu/zustand';
import * as belege from '../_aktionen/belege';
import * as eingang from '../_aktionen/eingang';
import * as fahrten from '../_aktionen/fahrten';
import * as fragen from '../_aktionen/fragen';
import * as stammdaten from '../_aktionen/stammdaten';

const TENANT = '11111111-1111-4111-8111-111111111111';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const FREMD = '44444444-4444-4444-8444-444444444444';
const KONTAKT = '55555555-5555-4555-8555-555555555555';
const ID = '66666666-6666-4666-8666-666666666666';
const ID2 = '77777777-7777-4777-8777-777777777777';

beforeEach(() => {
  vi.clearAllMocks();
  m.guardOptionen = [];
  m.gesperrt.clear();
  m.rufe.mockResolvedValue({ daten: {}, requestId: 'r', status: 200 });
  m.kontexte = [];
  m.vorpruefen.mockResolvedValue(undefined);
  m.threadAnlegen.mockResolvedValue({ threadId: ID, messageId: ID2, idempotent: false });
  m.nachricht.mockResolvedValue({ threadId: ID, messageId: ID2, idempotent: false });
  m.threadFinden.mockResolvedValue({ id: ID });
  m.threadsFinden.mockResolvedValue([]);
  m.betreuung.mockResolvedValue(1);
});

type Fall = [string, () => Promise<unknown>, Endpunkt, Record<string, unknown>];

// Vorgang → Endpunkt → erwartete Eingabe ohne Akteur (Mandant setzt der Helfer).
const FAELLE: Fall[] = [
  [
    'deleteDraft',
    () => belege.deleteDraft(MANDANT, ID),
    ENDPUNKTE.portalEntwurfLoeschen,
    { params: { belegId: ID } },
  ],
  [
    'markPaid',
    () => belege.markPaid(MANDANT, ID, '2027-01-02'),
    ENDPUNKTE.portalBelegBezahlt,
    { params: { belegId: ID }, body: { paidAt: '2027-01-02' } },
  ],
  [
    'markPaid ohne Tag',
    () => belege.markPaid(MANDANT, ID),
    ENDPUNKTE.portalBelegBezahlt,
    { params: { belegId: ID }, body: {} },
  ],
  [
    'markPaidEarly',
    () => belege.markPaidEarly(MANDANT, ID, '2026-10-01'),
    ENDPUNKTE.portalBelegBezahlt,
    { params: { belegId: ID }, body: { paidAt: '2026-10-01', early: true } },
  ],
  [
    'markUnpaid',
    () => belege.markUnpaid(MANDANT, ID),
    ENDPUNKTE.portalBelegUnbezahlt,
    { params: { belegId: ID } },
  ],
  [
    'cancelInvoice',
    () => belege.cancelInvoice(MANDANT, ID, 'Falscher Betrag'),
    ENDPUNKTE.portalRechnungStornieren,
    { params: { belegId: ID }, body: { reason: 'Falscher Betrag' } },
  ],
  [
    'setOfferStatus',
    () => belege.setOfferStatus(MANDANT, ID, 'accepted'),
    ENDPUNKTE.portalAngebotsstatusSetzen,
    { params: { belegId: ID }, body: { status: 'accepted' } },
  ],
  [
    'convertOffer',
    () => belege.convertOffer(MANDANT, ID),
    ENDPUNKTE.portalAngebotUmwandeln,
    { params: { belegId: ID } },
  ],
  [
    'duplicate',
    () => belege.duplicate(MANDANT, ID, 'offer'),
    ENDPUNKTE.portalBelegKopieren,
    { params: { belegId: ID }, body: { kind: 'offer' } },
  ],
  [
    'correctCancelled',
    () => belege.correctCancelled(MANDANT, ID),
    ENDPUNKTE.portalStornierteNeuSchreiben,
    { params: { belegId: ID } },
  ],
  [
    'markRefunded',
    () => belege.markRefunded(MANDANT, ID, null),
    ENDPUNKTE.portalRueckzahlungSetzen,
    { params: { belegId: ID }, body: { refundedAt: null } },
  ],
  [
    'assignPayment',
    () => belege.assignPayment(MANDANT, ID, ID2),
    ENDPUNKTE.portalZahlungZuordnen,
    { params: { belegId: ID }, body: { invoiceId: ID2 } },
  ],
  [
    'saveSeriesFromDocument',
    () => belege.saveSeriesFromDocument(MANDANT, ID),
    ENDPUNKTE.portalSerieAnlegen,
    { params: { belegId: ID } },
  ],
  [
    'stopSeries',
    () => belege.stopSeries(MANDANT, ID),
    ENDPUNKTE.portalSerieBeenden,
    { params: { serieId: ID } },
  ],
  [
    'prepareMonth',
    () => belege.prepareMonth(MANDANT, { month: '2027-01' }),
    ENDPUNKTE.portalMonatVorbereiten,
    { body: { month: '2027-01' } },
  ],
  [
    'issueDrafts',
    () => belege.issueDrafts(MANDANT, { ids: [ID] }),
    ENDPUNKTE.portalEntwuerfeAusstellen,
    { body: { ids: [ID] } },
  ],
  [
    'saveCustomer',
    () => stammdaten.saveCustomer(MANDANT, { name: 'Beispiel GmbH' } as never),
    ENDPUNKTE.portalKundeSpeichern,
    { body: { name: 'Beispiel GmbH' } },
  ],
  [
    'saveSettings',
    () => stammdaten.saveSettings(MANDANT, { seller: { name: 'Anna Muster' } } as never),
    ENDPUNKTE.portalEinstellungenSpeichern,
    { body: { seller: { name: 'Anna Muster' } } },
  ],
  [
    'setCatalogPrice',
    () => stammdaten.setCatalogPrice(MANDANT, { id: ID } as never),
    ENDPUNKTE.portalLeistungspreisSetzen,
    { body: { id: ID } },
  ],
  [
    'saveDesign',
    () => stammdaten.saveDesign(MANDANT, { accent: '#123456' } as never),
    ENDPUNKTE.portalDesignSpeichern,
    { body: { accent: '#123456' } },
  ],
  ['removeLogo', () => stammdaten.removeLogo(MANDANT), ENDPUNKTE.portalLogoEntfernen, {}],
  [
    'markWelcomeSeen',
    () => stammdaten.markWelcomeSeen(MANDANT),
    ENDPUNKTE.portalBegruessungGesehen,
    {},
  ],
  [
    'dismissHint',
    () => stammdaten.dismissHint(MANDANT, 'start.belege'),
    ENDPUNKTE.portalHinweisAusblenden,
    { body: { hintId: 'start.belege' } },
  ],
  [
    'setSetupStepChecked',
    () => stammdaten.setSetupStepChecked(MANDANT, 'design', true),
    ENDPUNKTE.portalEinrichtungsschrittSetzen,
    { body: { stepId: 'design', checked: true } },
  ],
  [
    'setChecklistHidden',
    () => stammdaten.setChecklistHidden(MANDANT, true),
    ENDPUNKTE.portalChecklisteAusblenden,
    { body: { hidden: true } },
  ],
  [
    'restartOnboarding',
    () => stammdaten.restartOnboarding(MANDANT),
    ENDPUNKTE.portalEinfuehrungNeustarten,
    {},
  ],
  [
    'saveTrip',
    () => fahrten.saveTrip(MANDANT, { date: '2027-01-01' } as never),
    ENDPUNKTE.portalFahrtSpeichern,
    { body: { date: '2027-01-01' } },
  ],
  [
    'deleteTrip',
    () => fahrten.deleteTrip(MANDANT, ID),
    ENDPUNKTE.portalFahrtLoeschen,
    { params: { fahrtId: ID } },
  ],
  [
    'savePlace',
    () => fahrten.savePlace(MANDANT, { name: 'Büro' } as never),
    ENDPUNKTE.portalOrtSpeichern,
    { body: { name: 'Büro' } },
  ],
  [
    'startDrive',
    () => fahrten.startDrive(MANDANT, { at: 'x' } as never),
    ENDPUNKTE.portalFahrtBeginnen,
    { body: { at: 'x' } },
  ],
  ['cancelDrive', () => fahrten.cancelDrive(MANDANT), ENDPUNKTE.portalFahrtAbbrechen, {}],
  [
    'driveArrival',
    () => fahrten.driveArrival(MANDANT, { at: 'y' } as never),
    ENDPUNKTE.portalAnkunftBerechnen,
    { body: { at: 'y' } },
  ],
  [
    'completeDrive',
    () => fahrten.completeDrive(MANDANT, { purpose: 'Kunde' } as never),
    ENDPUNKTE.portalFahrtAbschliessen,
    { body: { purpose: 'Kunde' } },
  ],
  [
    'issueTravelStatement',
    () => fahrten.issueTravelStatement(MANDANT),
    ENDPUNKTE.portalFahrtabrechnungAusstellen,
    { body: {} },
  ],
  [
    'saveAccount',
    () => eingang.saveAccount(MANDANT, { name: 'Material' } as never),
    ENDPUNKTE.portalKontoSpeichern,
    { body: { name: 'Material' } },
  ],
  [
    'assignInboundAccount',
    () => eingang.assignInboundAccount(MANDANT, ID, null),
    ENDPUNKTE.portalEingangKontoSetzen,
    { params: { eingangId: ID }, body: { accountId: null } },
  ],
  [
    'saveInbound',
    () => eingang.saveInbound(MANDANT, { id: ID } as never),
    ENDPUNKTE.portalEingangSpeichern,
    { body: { id: ID } },
  ],
  [
    'checkInbound',
    () => eingang.checkInbound(MANDANT, ID),
    ENDPUNKTE.portalEingangPruefen,
    { params: { eingangId: ID } },
  ],
  [
    'uncheckInbound',
    () => eingang.uncheckInbound(MANDANT, ID),
    ENDPUNKTE.portalEingangPruefungZuruecknehmen,
    { params: { eingangId: ID } },
  ],
  [
    'markInboundPaid',
    () => eingang.markInboundPaid(MANDANT, ID, '2027-01-03'),
    ENDPUNKTE.portalEingangBezahlt,
    { params: { eingangId: ID }, body: { paidAt: '2027-01-03' } },
  ],
  [
    'unmarkInboundPaid',
    () => eingang.unmarkInboundPaid(MANDANT, ID),
    ENDPUNKTE.portalEingangUnbezahlt,
    { params: { eingangId: ID } },
  ],
  [
    'setInboundDirectDebit',
    () => eingang.setInboundDirectDebit(MANDANT, ID),
    ENDPUNKTE.portalEingangLastschriftSetzen,
    { params: { eingangId: ID }, body: { directDebit: true } },
  ],
  [
    'setInboundEuroAmount',
    () => eingang.setInboundEuroAmount(MANDANT, ID, 1234),
    ENDPUNKTE.portalEingangEurobetragSetzen,
    { params: { eingangId: ID }, body: { euroCents: 1234 } },
  ],
  [
    'rejectInbound',
    () => eingang.rejectInbound(MANDANT, ID),
    ENDPUNKTE.portalEingangAussortieren,
    { params: { eingangId: ID } },
  ],
  [
    'restoreInbound',
    () => eingang.restoreInbound(MANDANT, ID),
    ENDPUNKTE.portalEingangWiederherstellen,
    { params: { eingangId: ID } },
  ],
  [
    'fillInboundBasics',
    () => eingang.fillInboundBasics(MANDANT, ID, { supplierName: 'Beispiel GmbH' } as never),
    ENDPUNKTE.portalEingangGrunddatenSetzen,
    { params: { eingangId: ID }, body: { supplierName: 'Beispiel GmbH' } },
  ],
  [
    'assignInboundUnit',
    () => eingang.assignInboundUnit(MANDANT, ID, ID2),
    ENDPUNKTE.portalEingangBetriebSetzen,
    { params: { eingangId: ID }, body: { businessUnitId: ID2 } },
  ],
  [
    'handOverInbound',
    () => eingang.handOverInbound(MANDANT, ID),
    ENDPUNKTE.portalEingangUebergeben,
    { params: { eingangId: ID } },
  ],
  [
    'takeBackInbound',
    () => eingang.takeBackInbound(MANDANT, ID),
    ENDPUNKTE.portalEingangZuruecknehmen,
    { params: { eingangId: ID } },
  ],
  [
    'answerBank',
    () => eingang.answerBank(MANDANT, ID, { type: 'private' }),
    ENDPUNKTE.portalKontobuchungBeantworten,
    { params: { buchungId: ID }, body: { type: 'private' } },
  ],
  [
    'answerDaily',
    () => fragen.answerDaily(MANDANT, { date: '2027-01-01' } as never),
    ENDPUNKTE.portalTagesfrageBeantworten,
    { body: { date: '2027-01-01' } },
  ],
  [
    'savePlanSlot',
    () => fragen.savePlanSlot(MANDANT, { weekday: 1 } as never),
    ENDPUNKTE.portalTerminSpeichern,
    { body: { weekday: 1 } },
  ],
  [
    'removePlanSlot',
    () => fragen.removePlanSlot(MANDANT, ID),
    ENDPUNKTE.portalTerminEntfernen,
    { params: { terminId: ID } },
  ],
  [
    'withdrawQuestion',
    () => fragen.withdrawQuestion(MANDANT, ID),
    ENDPUNKTE.portalFrageZuruecknehmen,
    { params: { frageId: ID } },
  ],
  ['markAnswersSeen', () => fragen.markAnswersSeen(MANDANT), ENDPUNKTE.portalAntwortenGelesen, {}],
];

describe('Vorgänge der Mandantin', () => {
  it.each(FAELLE)(
    '%s → passender Endpunkt, Mandant aus der Sitzung',
    async (_n, rufe, endpunkt, eingabe) => {
      const ergebnis = await rufe();
      expect(ergebnis).toMatchObject({ ok: true });
      expect(m.guardOptionen).toEqual([{ module: 'fibu', shownClientId: MANDANT }]);
      expect(m.rufe).toHaveBeenCalledTimes(1);
      const [gerufen, gesendet] = m.rufe.mock.calls[0]!;
      expect(gerufen).toBe(endpunkt);
      expect(gesendet).toMatchObject({
        ...eingabe,
        params: { ...((eingabe.params as object) ?? {}), mandantId: MANDANT },
        akteur: { knd: 'MANDANT', cli: { id: MANDANT } },
      });
      expect(m.revalidate).toHaveBeenCalledWith('/portal/taxone', 'layout');
    },
  );

  it('Antworten mit IDs bzw. Sichten kommen als `data`', async () => {
    m.rufe.mockResolvedValue({ daten: { id: ID }, requestId: 'r', status: 200 });
    expect(await belege.convertOffer(MANDANT, ID)).toEqual({ ok: true, data: { id: ID } });
    m.rufe.mockResolvedValue({ daten: { created: 2 }, requestId: 'r', status: 200 });
    expect(await belege.issueDrafts(MANDANT, { ids: [ID] })).toEqual({
      ok: true,
      data: { created: 2 },
    });
    m.rufe.mockResolvedValue({ daten: {}, requestId: 'r', status: 200 });
    expect(await belege.markUnpaid(MANDANT, ID)).toEqual({ ok: true });
  });

  it('Gegenprobe: ein Mandant aus der Eingabe erreicht fibu nie', async () => {
    await stammdaten.saveCustomer(MANDANT, { mandantId: FREMD, name: 'X' } as never);
    const gesendet = m.rufe.mock.calls[0]![1] as { params: { mandantId: string } };
    expect(gesendet.params.mandantId).toBe(MANDANT);
  });

  it('ungültige IDs: Feldfehler ohne Dienstaufruf', async () => {
    for (const rufe of [
      () => belege.markUnpaid(MANDANT, '../x'),
      () => eingang.checkInbound(MANDANT, 'kein-uuid'),
      () => fragen.removePlanSlot(MANDANT, ''),
      () => stammdaten.dismissHint(MANDANT, 'Großbuchstaben!'),
    ]) {
      expect(await rufe()).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
    }
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('Schreiblimit: fester Text, kein Dienstaufruf', async () => {
    m.gesperrt.add('schreiben');
    expect(await belege.markUnpaid(MANDANT, ID)).toEqual({
      ok: false,
      error: 'Zu viele Aktionen in kurzer Zeit. Bitte warten Sie einen Moment.',
      errorCode: 'RATE_LIMITED',
    });
    expect(m.rufe).not.toHaveBeenCalled();
  });
});

// f8-2, TX1-LST-001: Der Suchtext geht als Argument der Aktion, nie in die Adresse.
// Eine Suche ändert nichts und lädt die Seite nicht neu.
describe('Suche und weitere Ausschnitte', () => {
  const SUCHEN: Fall[] = [
    [
      'findCustomers',
      () => stammdaten.findCustomers(MANDANT, { text: 'Muster', page: 3 }),
      ENDPUNKTE.portalKundenLesen,
      { query: { suche: 'Muster', seite: '3' } },
    ],
    [
      'findCustomers ohne Suche',
      () => stammdaten.findCustomers(MANDANT, { text: '', page: 2 }),
      ENDPUNKTE.portalKundenLesen,
      { query: { suche: '', seite: '2' } },
    ],
    [
      'findEditorCustomers',
      () => belege.findEditorCustomers(MANDANT, { text: 'Muster', documentId: ID }),
      ENDPUNKTE.portalEditorKundenLesen,
      { query: { suche: 'Muster', belegId: ID } },
    ],
    [
      'findEditorCustomers für einen Kunden',
      () => belege.findEditorCustomers(MANDANT, { id: ID }),
      ENDPUNKTE.portalEditorKundenLesen,
      { query: { id: ID } },
    ],
    [
      'findDailyCustomers',
      () => fragen.findDailyCustomers(MANDANT, { text: 'Muster' }),
      ENDPUNKTE.portalTagesfrageKundenLesen,
      { query: { suche: 'Muster' } },
    ],
    [
      'findInbound',
      () => eingang.findInbound(MANDANT, { state: 'handedOver', businessUnitId: null, offset: 50 }),
      ENDPUNKTE.portalEingangssucheLesen,
      { query: { zustand: 'handedOver', ab: '50' } },
    ],
  ];

  it.each(SUCHEN)('%s: liest für die Sitzung, ohne neu zu laden', async (_n, rufe, endpunkt, e) => {
    m.gesperrt.add('schreiben');
    const daten = { items: [], total: 0 };
    m.rufe.mockResolvedValue({ daten, requestId: 'r', status: 200 });
    expect(await rufe()).toEqual({ ok: true, data: daten });
    expect(m.guardOptionen).toEqual([{ module: 'fibu', shownClientId: MANDANT }]);
    expect(m.rufe).toHaveBeenCalledTimes(1);
    expect(m.rufe.mock.calls[0]![0]).toBe(endpunkt);
    expect(m.rufe.mock.calls[0]![1]).toMatchObject({ ...e, params: { mandantId: MANDANT } });
    expect(m.revalidate).not.toHaveBeenCalled();
  });

  it('eigenes Leselimit', async () => {
    m.gesperrt.add('lesen');
    expect(await stammdaten.findCustomers(MANDANT, { text: 'Muster' })).toMatchObject({
      ok: false,
      errorCode: 'RATE_LIMITED',
    });
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('Angaben außerhalb des Vertrags: kein Dienstaufruf', async () => {
    for (const rufe of [
      () => stammdaten.findCustomers(MANDANT, { text: 'x'.repeat(201) }),
      () => stammdaten.findCustomers(MANDANT, { text: ['Muster'] } as never),
      () => stammdaten.findCustomers(MANDANT, { page: 0 }),
      () => belege.findEditorCustomers(MANDANT, { id: '../x' }),
      () => fragen.findDailyCustomers(MANDANT, {} as never),
      () => eingang.findInbound(MANDANT, { state: 'alles' as never }),
      () => eingang.findInbound(MANDANT, { limit: 51 }),
      // Das Portal zeigt alle Betriebe zusammen; ein Betrieb ginge still verloren.
      () => eingang.findInbound(MANDANT, { businessUnitId: ID2 }),
    ]) {
      expect(await rufe()).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
    }
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('Ausfall: „nicht erreichbar“, kein offener Ausgang', async () => {
    m.rufe.mockRejectedValue(new FibuNichtVerfuegbar('ZEITLIMIT', {}));
    expect(await stammdaten.findCustomers(MANDANT, { text: 'Muster' })).toEqual({
      ok: false,
      error: FIBU_AKTION_TEXTE.nichtErreichbar,
      errorCode: 'INTERNAL_ERROR',
    });
  });
});

// f8-3, FP-A8-01: Ein Aufruf erledigt einen Block; `remaining` nennt den Rest.
describe('Monatslauf in Blöcken', () => {
  const posten = (von: number, bis: number) =>
    Array.from({ length: bis - von }, (_, i) => `${ID}:${2001 + von + i}-01`);
  const antwort = (daten: Partial<MonthlyOutcome>) => ({
    daten: { results: [], done: 0, ...daten },
    requestId: 'r',
    status: 200,
  });

  it('gibt den Rest an die Ansicht und nimmt ihn als `ids` wieder an', async () => {
    m.rufe.mockResolvedValueOnce(antwort({ done: 10, remaining: posten(10, 25) }));
    const erster = await belege.prepareMonth(MANDANT, { month: '2027-01' });
    expect(erster).toMatchObject({ ok: true, data: { done: 10, remaining: posten(10, 25) } });
    m.rufe.mockResolvedValueOnce(antwort({ done: 3, halted: true }));
    const zweiter = await belege.prepareMonth(MANDANT, { month: '2027-01', ids: posten(10, 25) });
    expect(m.rufe.mock.calls[1]![1]).toMatchObject({
      body: { month: '2027-01', ids: posten(10, 25) },
    });
    expect(zweiter).toMatchObject({ ok: true, data: { done: 3, halted: true } });
  });

  it('höchstens so viele je Aufruf, wie der Vertrag nimmt', async () => {
    expect(MAX_LAUF_IDS).toBe(200);
    const zuViele = Array.from({ length: 201 }, () => `${ID}:2027-01`);
    expect(await belege.prepareMonth(MANDANT, { month: '2027-01', ids: zuViele })).toMatchObject({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
    });
    expect(
      await belege.issueDrafts(MANDANT, { ids: Array.from({ length: 201 }, () => ID) }),
    ).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('läuft auch weiter, wenn das Schreiblimit des Portals verbraucht ist', async () => {
    m.gesperrt.add('schreiben');
    m.rufe.mockResolvedValue(antwort({ done: 1 }));
    expect(await belege.prepareMonth(MANDANT, { month: '2027-01' })).toMatchObject({ ok: true });
    expect(await belege.issueDrafts(MANDANT, { ids: [ID] })).toMatchObject({ ok: true });
    m.gesperrt.add('lauf');
    expect(await belege.issueDrafts(MANDANT, { ids: [ID] })).toMatchObject({
      ok: false,
      errorCode: 'RATE_LIMITED',
    });
  });
});

describe('Kontofragen und Eingang', () => {
  // Paket D1, offen: Mehr als 60 Kontofragen am Stück verbrauchten das Schreiblimit des
  // Portals; danach ging weder eine Antwort noch eine Rechnung.
  const ANTWORTEN: Array<[string, () => Promise<unknown>]> = [
    ['answerBank', () => eingang.answerBank(MANDANT, ID, { type: 'private' })],
    ['checkInbound', () => eingang.checkInbound(MANDANT, ID)],
    ['uncheckInbound', () => eingang.uncheckInbound(MANDANT, ID)],
    ['markInboundPaid', () => eingang.markInboundPaid(MANDANT, ID)],
    ['unmarkInboundPaid', () => eingang.unmarkInboundPaid(MANDANT, ID)],
    ['setInboundDirectDebit', () => eingang.setInboundDirectDebit(MANDANT, ID)],
    ['setInboundEuroAmount', () => eingang.setInboundEuroAmount(MANDANT, ID, 100)],
    ['rejectInbound', () => eingang.rejectInbound(MANDANT, ID)],
    ['restoreInbound', () => eingang.restoreInbound(MANDANT, ID)],
    ['fillInboundBasics', () => eingang.fillInboundBasics(MANDANT, ID, {} as never)],
    ['assignInboundUnit', () => eingang.assignInboundUnit(MANDANT, ID, ID2)],
    ['assignInboundAccount', () => eingang.assignInboundAccount(MANDANT, ID, ID2)],
    ['handOverInbound', () => eingang.handOverInbound(MANDANT, ID)],
    ['takeBackInbound', () => eingang.takeBackInbound(MANDANT, ID)],
  ];

  it.each(ANTWORTEN)('%s zählt zum Antwortlimit, nicht zum Schreiblimit', async (_n, rufe) => {
    m.gesperrt.add('schreiben');
    expect(await rufe()).toMatchObject({ ok: true });
    expect(m.rufe).toHaveBeenCalledTimes(1);
    m.gesperrt.clear();
    m.gesperrt.add('antworten');
    expect(await rufe()).toMatchObject({ ok: false, errorCode: 'RATE_LIMITED' });
    expect(m.rufe).toHaveBeenCalledTimes(1);
  });

  // f8-6, FP-A7: „mit Skonto bezahlt“ ist eine eigene Antwort (Endung `:skonto`).
  it('refId mit `:skonto` geht unverändert an fibu', async () => {
    const antwort = { type: 'link', refId: `${ID2}:skonto` } as const;
    await eingang.answerBank(MANDANT, ID, antwort);
    expect(m.rufe.mock.calls[0]![1]).toMatchObject({ body: antwort });
  });

  // Antwort zu einer doppelten Buchung: Kandidat ist die andere Buchung, kein Beleg.
  it('Ja und Nein zu einer vielleicht doppelten Buchung', async () => {
    await eingang.answerBank(MANDANT, ID, { type: 'link', refId: ID2 });
    await eingang.answerBank(MANDANT, ID, { type: 'decline' });
    expect(m.rufe.mock.calls.map((c) => (c[1] as { body: unknown }).body)).toEqual([
      { type: 'link', refId: ID2 },
      { type: 'decline' },
    ]);
  });

  it('Speichern nennt den Stand, von dem die Mandantin ausging', async () => {
    const stand = '2027-01-10T08:00:00.000Z';
    await eingang.saveInbound(MANDANT, { id: ID, baseUpdatedAt: stand } as never);
    expect(m.rufe.mock.calls[0]![1]).toMatchObject({ body: { id: ID, baseUpdatedAt: stand } });
  });

  // Ein Storno oder ein aussortierter Beleg macht aus einer zugeordneten Buchung wieder
  // eine Frage: Alle Seiten von taxone laden neu, auch die mit den Kontofragen.
  it.each([
    ['Storno', () => belege.cancelInvoice(MANDANT, ID, 'Falscher Betrag')],
    ['Aussortieren', () => eingang.rejectInbound(MANDANT, ID)],
    ['Wiederherstellen', () => eingang.restoreInbound(MANDANT, ID)],
  ])('%s lädt auch die Seite mit den Kontofragen neu', async (_n, rufe) => {
    expect(await rufe()).toMatchObject({ ok: true });
    expect(m.revalidate.mock.calls).toEqual([['/portal/taxone', 'layout']]);
  });
});

// Der Dialog nennt den Grund freiwillig; der Vertrag verlangt einen Text (1 bis 500).
describe('Storno ohne Grund', () => {
  it.each(['', '   '])('%j: „Storno“ wie im taxone-Kern', async (grund) => {
    expect(await belege.cancelInvoice(MANDANT, ID, grund)).toMatchObject({ ok: true });
    expect(m.rufe.mock.calls[0]![1]).toMatchObject({ body: { reason: 'Storno' } });
  });

  it('ohne Text (kein Formular der Oberfläche): kein Dienstaufruf', async () => {
    expect(await belege.cancelInvoice(MANDANT, ID, null as never)).toMatchObject({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
    });
    expect(m.rufe).not.toHaveBeenCalled();
  });
});

describe('Fehler und Texte', () => {
  it('TAXONE_ABGELEHNT zeigt die Meldung des Kerns (Entscheidung F6)', async () => {
    m.rufe.mockRejectedValue(
      new FibuKonflikt({
        status: 409,
        konflikt: 'TAXONE_ABGELEHNT',
        meldung: 'Diese Rechnung ist schon bezahlt.',
      }),
    );
    expect(await belege.markPaid(MANDANT, ID)).toEqual({
      ok: false,
      error: 'Diese Rechnung ist schon bezahlt.',
      errorCode: 'CONFLICT',
    });
    expect(m.revalidate).not.toHaveBeenCalled();
  });

  it('Gegenprobe: andere Fehler mit festen Texten, nie Texte des Dienstes', async () => {
    m.rufe.mockRejectedValueOnce(
      new FibuNichtBerechtigt({ status: 403, grund: 'PORTAL_GESPERRT', meldung: 'Dienst' }),
    );
    expect(await belege.markUnpaid(MANDANT, ID)).toMatchObject({
      ok: false,
      error: FIBU_KEIN_RECHT.PORTAL_GESPERRT,
    });
    m.rufe.mockRejectedValueOnce(
      new FibuKonflikt({ status: 409, konflikt: 'ZWISCHENZEITLICH_GEAENDERT', meldung: 'Dienst' }),
    );
    expect(await belege.markUnpaid(MANDANT, ID)).toMatchObject({
      ok: false,
      error: FIBU_KONFLIKT_TEXTE.ZWISCHENZEITLICH_GEAENDERT,
    });
  });

  it('Absagen: fester Text hinter dem Gate, kein Dienstaufruf', async () => {
    const absagen: Array<[() => Promise<unknown>, string]> = [
      [() => belege.sendDocument(MANDANT, ID), 'Das ist hier noch nicht verfügbar.'],
      [() => belege.sendDocuments(MANDANT, { ids: [ID] }), 'Das ist hier noch nicht verfügbar.'],
      [() => fahrten.lookupDistance(MANDANT, ID, ID2), 'Das ist hier noch nicht verfügbar.'],
      [() => eingang.fetchInboundMail(MANDANT), 'Das ist hier noch nicht verfügbar.'],
      [() => eingang.startBankFetch(MANDANT, ID, '1234'), 'Das ist hier noch nicht verfügbar.'],
      [() => eingang.continueBankFetch(MANDANT, 't'), 'Das ist hier noch nicht verfügbar.'],
      [() => eingang.cancelBankFetch(MANDANT, 't'), 'Das ist hier noch nicht verfügbar.'],
      [() => eingang.deleteInbound(MANDANT, ID), 'Das erledigt Ihre Betreuung.'],
      [() => eingang.saveAdvisorAccount(MANDANT, {}), 'Das erledigt Ihre Betreuung.'],
      [() => fragen.answerQuestion(MANDANT, ID, 'x'), 'Das erledigt Ihre Betreuung.'],
    ];
    for (const [rufe, text] of absagen) {
      expect(await rufe()).toMatchObject({ ok: false, error: text });
    }
    expect(m.guardOptionen).toEqual(
      absagen.map(() => ({ module: 'fibu', shownClientId: MANDANT })),
    );
    expect(m.rufe).not.toHaveBeenCalled();
  });
});

describe('FP-A8-10: Projekte eines Kunden', () => {
  // Das Formular lässt Zeilen ohne Bezeichnung und Aktenzeichen weg; „Entfernen“ gibt es
  // dort nur für Projekte, die noch nicht gespeichert sind.
  const A = { id: ID, label: 'Hilfe für M. B.', reference: 'AZ 1' };
  const B = { id: ID2, label: 'Hilfe für K. L.', archived: true };
  const kunde = (projects?: unknown) => ({ id: ID, name: 'Beispielamt', projects });
  const speichern = (projects?: unknown) =>
    stammdaten.saveCustomer(MANDANT, kunde(projects) as never);
  const endpunkte = () => m.rufe.mock.calls.map((c) => c[0]);

  beforeEach(() => {
    m.rufe.mockImplementation(async (endpunkt: Endpunkt) => ({
      daten: endpunkt === ENDPUNKTE.portalKundeLesen ? kunde([A, B]) : { id: ID },
      requestId: 'r',
      status: 200,
    }));
  });

  it('ein geleertes gespeichertes Projekt ist ein Eingabefehler, nichts wird gespeichert', async () => {
    expect(await speichern([A, { label: 'Neu' }])).toEqual({
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error:
        'Projekt „Hilfe für K. L.“: Bitte eine Bezeichnung eingeben. Ein erledigtes Projekt schalten Sie auf „Abgeschlossen“. Steht es nicht in der Liste, laden Sie die Seite neu.',
    });
    expect(endpunkte()).toEqual([ENDPUNKTE.portalKundeLesen]);
    expect(m.rufe.mock.calls[0]?.[1]).toMatchObject({ params: { kundeId: ID } });
  });

  it('Gegenprobe: vollständige Liste, unveränderte Projekte und neue Kunden gehen an fibu', async () => {
    expect(await speichern([{ ...A, label: 'Anders' }, B, { label: 'Neu' }])).toMatchObject({
      ok: true,
    });
    expect(endpunkte()).toEqual([ENDPUNKTE.portalKundeLesen, ENDPUNKTE.portalKundeSpeichern]);
    m.rufe.mockClear();
    expect(await speichern(undefined)).toMatchObject({ ok: true });
    expect(
      await stammdaten.saveCustomer(MANDANT, { name: 'Neu', projects: [] } as never),
    ).toMatchObject({ ok: true });
    expect(endpunkte()).toEqual([ENDPUNKTE.portalKundeSpeichern, ENDPUNKTE.portalKundeSpeichern]);
  });

  it('ein unbekannter Kunde: Es antwortet der Kern', async () => {
    m.rufe.mockImplementation(async (endpunkt: Endpunkt) => {
      if (endpunkt === ENDPUNKTE.portalKundeLesen) throw new FibuNichtGefunden({ status: 404 });
      throw new FibuKonflikt({
        status: 409,
        konflikt: 'TAXONE_ABGELEHNT',
        meldung: 'Diesen Kunden gibt es nicht mehr.',
      });
    });
    expect(await speichern([A])).toMatchObject({
      ok: false,
      error: 'Diesen Kunden gibt es nicht mehr.',
    });
  });
});

describe('Speichern und Ausstellen', () => {
  it('erst Entwurf, dann Ausstellung des gespeicherten Entwurfs', async () => {
    m.rufe
      .mockResolvedValueOnce({ daten: { id: ID }, requestId: 'r', status: 201 })
      .mockResolvedValueOnce({
        daten: { id: ID, number: 'RE-2027-0001' },
        requestId: 'r',
        status: 200,
      });
    expect(await belege.finalizeDraft(MANDANT, { kind: 'invoice' } as never)).toEqual({
      ok: true,
      data: { id: ID, number: 'RE-2027-0001' },
    });
    expect(m.rufe.mock.calls.map((c) => c[0])).toEqual([
      ENDPUNKTE.portalEntwurfSpeichern,
      ENDPUNKTE.portalBelegAusstellen,
    ]);
    expect(m.rufe.mock.calls[1]![1]).toMatchObject({ params: { mandantId: MANDANT, belegId: ID } });
  });

  it('scheitert nur das Ausstellen, nennt die Antwort den gespeicherten Entwurf', async () => {
    m.rufe
      .mockResolvedValueOnce({ daten: { id: ID }, requestId: 'r', status: 201 })
      .mockRejectedValueOnce(
        new FibuKonflikt({
          status: 409,
          konflikt: 'TAXONE_ABGELEHNT',
          meldung: 'Es fehlt die Anschrift des Kunden.',
        }),
      )
      .mockResolvedValueOnce({
        daten: { document: { id: ID, updatedAt: '2027-01-01T10:00:00.000Z' } },
        requestId: 'r',
        status: 200,
      });
    expect(await belege.finalizeDraft(MANDANT, { kind: 'invoice' } as never)).toEqual({
      ok: false,
      error: 'Es fehlt die Anschrift des Kunden.',
      errorCode: 'CONFLICT',
      saved: { id: ID, updatedAt: '2027-01-01T10:00:00.000Z' },
    });
    expect(m.rufe.mock.calls[2]![0]).toBe(ENDPUNKTE.portalEditorLesen);
    expect(m.rufe.mock.calls[2]![1]).toMatchObject({ query: { id: ID } });
    expect(m.revalidate).toHaveBeenCalledWith('/portal/taxone', 'layout');
  });

  it('Ausfall beim Ausstellen: „Ausgang unklar“, Entwurf ohne Stand, wenn er nicht lesbar ist', async () => {
    m.rufe
      .mockResolvedValueOnce({ daten: { id: ID }, requestId: 'r', status: 201 })
      .mockRejectedValueOnce(new FibuNichtVerfuegbar('ZEITLIMIT', {}))
      .mockRejectedValueOnce(new FibuNichtVerfuegbar('TRANSPORT', {}));
    expect(await belege.finalizeDraft(MANDANT, { kind: 'invoice' } as never)).toMatchObject({
      ok: false,
      errorCode: 'INTERNAL_ERROR',
      saved: { id: ID, updatedAt: '' },
    });
    // K-N03: Beide Ausfälle stehen im Log, auch das Lesen des Entwurfs.
    expect(m.log.warn.mock.calls.map(([zeile]) => zeile)).toEqual([
      expect.objectContaining({ endpunkt: 'portalBelegAusstellen', grund: 'ZEITLIMIT' }),
      expect.objectContaining({ endpunkt: 'portalEditorLesen', grund: 'TRANSPORT' }),
    ]);
  });
});

describe('Logo', () => {
  function formular(datei?: File) {
    const form = new FormData();
    if (datei) form.set('logo', datei);
    return form;
  }

  it('Bytes an fibu mit festem Namen und Art', async () => {
    const bild = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'Mein Logo.png', {
      type: 'image/png',
    });
    expect(await stammdaten.saveLogo(MANDANT, formular(bild))).toEqual({ ok: true });
    const [endpunkt, gesendet] = m.rufe.mock.calls[0]!;
    expect(endpunkt).toBe(ENDPUNKTE.portalLogoSpeichern);
    expect(gesendet).toMatchObject({
      params: { mandantId: MANDANT },
      query: { dateiname: 'logo.png', mime: 'image/png' },
    });
    expect(Array.from(gesendet.datei as Uint8Array)).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it('ohne Bild oder größer als 400 KB: fester Text, kein Aufruf', async () => {
    expect(await stammdaten.saveLogo(MANDANT, formular())).toMatchObject({
      ok: false,
      error: 'Bitte ein Bild auswählen.',
    });
    const gross = new File([new Uint8Array(400 * 1024 + 1)], 'gross.png', { type: 'image/png' });
    expect(await stammdaten.saveLogo(MANDANT, formular(gross))).toMatchObject({
      ok: false,
      error: 'Das Bild ist größer als 400 KB. Bitte eine kleinere Datei wählen.',
    });
    expect(m.rufe).not.toHaveBeenCalled();
  });
});

describe('Rückfragen über das Postfach der Konsole (E3, K-T01)', () => {
  const kontakt = { tenantId: TENANT, clientId: MANDANT, contactId: KONTAKT };
  /** fibu ohne das Lesen des Fragenstands (hier leer), das jeder neuen Frage vorausgeht. */
  const fibu = vi.fn();
  beforeEach(() => {
    fibu.mockReset().mockResolvedValue({ daten: {}, requestId: 'r', status: 200 });
    m.rufe.mockImplementation(async (endpunkt: Endpunkt, eingabe: unknown) =>
      endpunkt === ENDPUNKTE.portalFragenLesen
        ? { daten: { items: [] }, requestId: 'r', status: 200 }
        : fibu(endpunkt, eingabe),
    );
  });

  it('Frage: fibu erhält keinen Text, der Thread entsteht unter der ID aus fibu, die Betreuung wird benachrichtigt', async () => {
    fibu.mockResolvedValue({ daten: { threadId: ID }, requestId: 'r', status: 200 });
    expect(await fragen.askAdvisor(MANDANT, { text: '  Wie geht das?  ' })).toEqual({ ok: true });
    expect(m.vorpruefen).toHaveBeenCalledWith(expect.anything(), kontakt);
    expect(fibu).toHaveBeenCalledTimes(1);
    const [endpunkt, aufruf] = fibu.mock.calls[0]!;
    expect(endpunkt).toBe(ENDPUNKTE.portalFrageStellen);
    expect((aufruf as { body: unknown }).body).toEqual({});
    expect(JSON.stringify(aufruf)).not.toContain('Wie geht das');
    expect(m.threadAnlegen).toHaveBeenCalledWith(expect.anything(), kontakt, {
      threadId: ID,
      clientMutationId: ID,
      subject: 'Frage: Wie geht das?',
      topic: 'GENERAL',
      body: 'Wie geht das?',
    });
    expect(m.betreuung).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('app.portal_inbox_question_mail('),
      ID,
    );
    // Empfänger und Inhalt der E-Mail bestimmt der Worker; das Portal bleibt beim Kontakt.
    for (const ctx of m.kontexte) {
      expect(ctx).toEqual({ tenantId: TENANT, actorId: KONTAKT, actorType: 'CLIENT_CONTACT' });
    }
    // Zustellung nach dem Commit anstoßen (Konvention der Mail-Outbox).
    expect(m.kick).toHaveBeenCalledExactlyOnceWith('mailOutboxDeliver');
  });

  it('Frage zu einem Beleg: nur der Belegbezug geht an fibu, Thema „Dokumente“', async () => {
    fibu.mockResolvedValue({ daten: { threadId: ID }, requestId: 'r', status: 200 });
    await fragen.askAdvisor(MANDANT, { text: 'Gehört das dazu?', refId: ID2 });
    expect((fibu.mock.calls[0]![1] as { body: unknown }).body).toEqual({ refId: ID2 });
    expect(m.threadAnlegen.mock.calls[0]![2]).toMatchObject({ topic: 'DOCUMENTS' });
  });

  it('Thread scheitert: Frage in fibu zurückgenommen, fester Text', async () => {
    fibu.mockResolvedValueOnce({ daten: { threadId: ID }, requestId: 'r', status: 200 });
    m.threadAnlegen.mockRejectedValue(new Error('db'));
    expect(await fragen.askAdvisor(MANDANT, { text: 'Wie geht das?' })).toEqual({
      ok: false,
      error: RUECKFRAGE_TEXTE.nichtGespeichert,
      errorCode: 'INTERNAL_ERROR',
    });
    expect(fibu.mock.calls[1]).toEqual([
      ENDPUNKTE.portalFrageZuruecknehmen,
      expect.objectContaining({ params: { mandantId: MANDANT, frageId: ID } }),
    ]);
    expect(m.betreuung).not.toHaveBeenCalled();
  });

  it('K-N03: Thread und Rücknahme scheitern → die offene Frage ohne Text steht im Log', async () => {
    fibu
      .mockResolvedValueOnce({ daten: { threadId: ID }, requestId: 'r', status: 200 })
      .mockRejectedValueOnce(new FibuNichtVerfuegbar('TRANSPORT', {}));
    m.threadAnlegen.mockRejectedValue(new Error('db'));
    expect(await fragen.askAdvisor(MANDANT, { text: 'Wie geht das?' })).toMatchObject({
      ok: false,
      error: RUECKFRAGE_TEXTE.nichtGespeichert,
    });
    expect(m.log.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        komponente: 'taxone-rueckfrage',
        frageId: ID,
        fehler: 'FibuNichtVerfuegbar',
        grund: 'TRANSPORT',
      }),
      'Rückfrage: Frage ohne Text in fibu nicht zurückgenommen',
    );
    expect(JSON.stringify(m.log.warn.mock.calls)).not.toContain('Wie geht das');
  });

  it('E-Mail an die Betreuung scheitert: die Frage bleibt gestellt', async () => {
    fibu.mockResolvedValue({ daten: { threadId: ID }, requestId: 'r', status: 200 });
    m.betreuung.mockRejectedValue(new Error('db'));
    expect(await fragen.askAdvisor(MANDANT, { text: 'Wie geht das?' })).toEqual({ ok: true });
    expect(m.kick).not.toHaveBeenCalled();
  });

  it('Postfach aus oder Kontakt inaktiv: Text der Konsole, kein Aufruf von fibu', async () => {
    const { ActionError } = await import('@/server/actions/action-error');
    m.vorpruefen.mockRejectedValue(new ActionError('Das Nachrichtenfach ist nicht aktiviert.'));
    expect(await fragen.askAdvisor(MANDANT, { text: 'Wie geht das?' })).toMatchObject({
      ok: false,
      error: 'Das Nachrichtenfach ist nicht aktiviert.',
    });
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('zu kurz oder zu lang: Feldfehler ohne Aufruf', async () => {
    for (const text of ['ab', 'x'.repeat(1001)]) {
      expect(await fragen.askAdvisor(MANDANT, { text })).toMatchObject({
        ok: false,
        errorCode: 'VALIDATION_ERROR',
      });
    }
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('TAXONE_ABGELEHNT (zu viele offene Fragen): Meldung des Kerns, kein Thread', async () => {
    fibu.mockRejectedValue(
      new FibuKonflikt({
        status: 409,
        konflikt: 'TAXONE_ABGELEHNT',
        meldung: 'Es warten schon 50 Fragen.',
      }),
    );
    expect(await fragen.askAdvisor(MANDANT, { text: 'Wie geht das?' })).toEqual({
      ok: false,
      error: 'Es warten schon 50 Fragen.',
      errorCode: 'CONFLICT',
    });
    expect(m.threadAnlegen).not.toHaveBeenCalled();
  });

  it('Rücknahme: erst fibu, dann der feste Vermerk im Thread; ohne Thread nur fibu', async () => {
    expect(await fragen.withdrawQuestion(MANDANT, ID)).toEqual({ ok: true });
    expect(m.nachricht).toHaveBeenCalledWith(expect.anything(), kontakt, {
      threadId: ID,
      body: RUECKFRAGE_TEXTE.zurueckgenommen,
      clientMutationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    m.nachricht.mockClear();
    m.threadFinden.mockResolvedValue(null);
    expect(await fragen.withdrawQuestion(MANDANT, ID)).toEqual({ ok: true });
    expect(m.nachricht).not.toHaveBeenCalled();
  });
});

// fibu legt bei „Ihre Kanzlei fragen“ zu einer Kontobuchung selbst eine Frage an und nennt
// sie in der Antwort nicht. Ohne Verlauf im Postfach stünde sie ohne Text da, und die
// Kanzlei erführe nichts davon.
describe('Fragen, die fibu ohne Nennung ihrer ID anlegt (K-T01)', () => {
  const kontakt = { tenantId: TENANT, clientId: MANDANT, contactId: KONTAKT };
  const FRAGE = '88888888-8888-4888-8888-888888888888';
  const ALT = '99999999-9999-4999-8999-999999999999';
  const FREMDE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const TEXT =
    'Vom Kontoauszug: Abbuchung am 24.10.2026 über 74,13 €, Beispielfirma 059. Verwendungszweck: Vorgang 1059. Wozu gehört das?';
  const buchung = {
    id: ID,
    bookingDate: '2026-10-24',
    amountCents: -7413,
    counterparty: 'Beispielfirma 059',
    purpose: 'Vorgang 1059',
    kind: 'missing',
    candidates: [],
  };
  type Frage = { id: string; askedAt: string; text: string; ref?: { id: string }; answer?: object };
  const frage = (id: string, weiter: Partial<Frage> = {}): Frage => ({
    id,
    askedAt: '2026-12-23T10:00:00.000Z',
    text: '',
    ...weiter,
  });

  /** fibu mit einer offenen Kontobuchung auf Seite 2 und der Fragenliste. */
  function fibu(fragenliste: Frage[] = [frage(ALT)]) {
    const stand = {
      fragen: fragenliste,
      gefragt: false,
      /** Die Frage, die fibu anlegt. */
      neu: frage(FRAGE),
      /** Kommt zugleich aus einem anderen Tab dazu. */
      nebenbei: [] as Frage[],
      /** Fehler je Endpunkt, nachdem fibu den Schritt ausgeführt hat. */
      danach: {} as Record<string, unknown>,
      /** Fehler je Endpunkt, ohne dass fibu etwas getan hat. */
      statt: {} as Record<string, unknown>,
      aufrufe: [] as string[],
    };
    const auszug = (seite: number) => ({
      questions: seite === 2 && !stand.gefragt ? [buchung] : [],
      questionPage: { page: seite, pages: 2, total: 101 },
      done: stand.gefragt ? [{ id: ID, kind: 'advisor' }] : [],
    });
    const schritte: Record<string, (eingabe: { query?: { seite?: string } }) => unknown> = {
      portalKontoauszugLesen: (e) => auszug(Number(e.query?.seite ?? '1')),
      portalFragenLesen: () => ({ items: [...stand.fragen] }),
      portalKontobuchungBeantworten: () => {
        stand.gefragt = true;
        stand.fragen.push(stand.neu, ...stand.nebenbei);
        return auszug(1);
      },
      portalKontobuchungZuruecknehmen: () => {
        stand.gefragt = false;
        stand.fragen = stand.fragen.filter((f) => f.id !== FRAGE || f.answer);
        return auszug(1);
      },
      portalFrageStellen: () => {
        stand.fragen.push(stand.neu, ...stand.nebenbei);
        return { threadId: FRAGE };
      },
      portalFrageZuruecknehmen: () => ({}),
    };
    m.rufe.mockImplementation(async (endpunkt: Endpunkt, eingabe: object) => {
      stand.aufrufe.push(endpunkt.name);
      if (stand.statt[endpunkt.name]) throw stand.statt[endpunkt.name];
      const daten = schritte[endpunkt.name]!(eingabe);
      if (stand.danach[endpunkt.name]) throw stand.danach[endpunkt.name];
      return { daten, requestId: 'r', status: 200 };
    });
    return stand;
  }
  const fragen_ = () => eingang.answerBank(MANDANT, ID, { type: 'advisor' });
  const verloren = () => new FibuNichtVerfuegbar('TRANSPORT', {});

  it('Kontobuchung: Verlauf unter der ID der neuen Frage mit der Buchung als Text, Betreuung benachrichtigt', async () => {
    fibu();
    expect(await fragen_()).toMatchObject({ ok: true, data: { done: [{ id: ID }] } });
    expect(m.vorpruefen).toHaveBeenCalledWith(expect.anything(), kontakt);
    expect(m.threadAnlegen).toHaveBeenCalledTimes(1);
    expect(m.threadAnlegen).toHaveBeenCalledWith(expect.anything(), kontakt, {
      threadId: FRAGE,
      clientMutationId: FRAGE,
      subject: expect.stringMatching(/^Frage: Vom Kontoauszug: Abbuchung am 24\.10\.2026/),
      topic: 'GENERAL',
      body: TEXT.replace(' €', '\u00a0€'),
    });
    expect(m.betreuung).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('app.portal_inbox_question_mail('),
      FRAGE,
    );
    expect(m.revalidate).toHaveBeenCalled();
  });

  it('Postfach aus oder Kontakt inaktiv: Text der Konsole, kein Aufruf von fibu', async () => {
    const { ActionError } = await import('@/server/actions/action-error');
    fibu();
    m.vorpruefen.mockRejectedValue(new ActionError('Das Nachrichtenfach ist nicht aktiviert.'));
    expect(await fragen_()).toMatchObject({
      ok: false,
      error: 'Das Nachrichtenfach ist nicht aktiviert.',
    });
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('die Buchung ist nicht mehr offen: fester Text, keine Frage', async () => {
    const stand = fibu();
    stand.gefragt = true;
    expect(await fragen_()).toEqual({
      ok: false,
      error: RUECKFRAGE_TEXTE.buchungGeaendert,
      errorCode: 'CONFLICT',
    });
    expect(stand.aufrufe).not.toContain('portalKontobuchungBeantworten');
  });

  it('Verlauf scheitert: Buchung in fibu gelöst, damit keine Frage ohne Text offen bleibt', async () => {
    const stand = fibu();
    m.threadAnlegen.mockRejectedValue(new Error('db'));
    expect(await fragen_()).toEqual({
      ok: false,
      error: RUECKFRAGE_TEXTE.nichtGespeichert,
      errorCode: 'INTERNAL_ERROR',
    });
    expect(stand.fragen.map((f) => f.id)).toEqual([ALT]);
    expect(stand.gefragt).toBe(false);
    expect(m.betreuung).not.toHaveBeenCalled();
  });

  it('gelingt auch das Lösen nicht, steht es ohne Inhalte im Log', async () => {
    const stand = fibu();
    stand.statt['portalKontobuchungZuruecknehmen'] = verloren();
    m.threadAnlegen.mockRejectedValue(new Error('db'));
    expect(await fragen_()).toMatchObject({ error: RUECKFRAGE_TEXTE.nichtGespeichert });
    expect(m.log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ komponente: 'taxone-rueckfrage', grund: 'TRANSPORT' }),
      'Rückfrage: Frage zur Kontobuchung in fibu nicht zurückgenommen',
    );
    expect(JSON.stringify(m.log.warn.mock.calls)).not.toContain('Beispielfirma');
  });

  it('zugleich eine Frage aus einem anderen Tab: mit Verlauf stört sie nicht, ohne Verlauf wird nichts verwechselt', async () => {
    let stand = fibu();
    stand.nebenbei = [frage(FREMDE)];
    m.threadsFinden.mockResolvedValue([{ id: FREMDE }]);
    expect(await fragen_()).toMatchObject({ ok: true });
    expect(m.threadAnlegen.mock.calls[0]![2]).toMatchObject({ threadId: FRAGE });

    m.threadAnlegen.mockClear();
    m.threadsFinden.mockResolvedValue([]);
    stand = fibu();
    stand.nebenbei = [frage(FREMDE)];
    expect(await fragen_()).toMatchObject({ error: RUECKFRAGE_TEXTE.nichtGespeichert });
    expect(m.threadAnlegen).not.toHaveBeenCalled();
    expect(stand.fragen.map((f) => f.id)).toEqual([ALT, FREMDE]);
  });

  it('Antwort von fibu verloren, Frage aber angelegt: der Verlauf entsteht trotzdem', async () => {
    const stand = fibu();
    stand.danach['portalKontobuchungBeantworten'] = verloren();
    expect(await fragen_()).toMatchObject({ ok: true, data: { done: [{ id: ID }] } });
    expect(m.threadAnlegen.mock.calls[0]![2]).toMatchObject({ threadId: FRAGE });
  });

  it('FP-A4-02: 500 nach dem Speichern: der Verlauf entsteht trotzdem', async () => {
    const intern = new FibuNichtVerfuegbar('INTERN', { status: 500 });
    fibu().danach['portalKontobuchungBeantworten'] = intern;
    expect(await fragen_()).toMatchObject({ ok: true });
    fibu().danach['portalFrageStellen'] = intern;
    expect(await fragen.askAdvisor(MANDANT, { text: 'Wie geht das?' })).toEqual({ ok: true });
    expect(m.threadAnlegen.mock.calls.map((aufruf) => aufruf[2])).toEqual([
      expect.objectContaining({ threadId: FRAGE }),
      expect.objectContaining({ threadId: FRAGE }),
    ]);
  });

  it('Antwort verloren und keine Frage angelegt: offener Ausgang, kein Verlauf', async () => {
    const stand = fibu();
    stand.statt['portalKontobuchungBeantworten'] = verloren();
    expect(await fragen_()).toMatchObject({ ok: false, error: FIBU_AKTION_TEXTE.unklar });
    expect(m.threadAnlegen).not.toHaveBeenCalled();
    expect(stand.aufrufe).not.toContain('portalKontobuchungZuruecknehmen');
  });

  it('zu viele offene Fragen: Meldung des Kerns, kein Verlauf; Limit für Antworten', async () => {
    const stand = fibu();
    stand.statt['portalKontobuchungBeantworten'] = new FibuKonflikt({
      status: 409,
      konflikt: 'TAXONE_ABGELEHNT',
      meldung: 'Es warten schon 50 Fragen.',
    });
    expect(await fragen_()).toMatchObject({ ok: false, error: 'Es warten schon 50 Fragen.' });
    expect(m.threadAnlegen).not.toHaveBeenCalled();
    m.rufe.mockClear();
    m.gesperrt.add('schreiben');
    expect(await fragen_()).not.toMatchObject({ errorCode: 'RATE_LIMITED' });
    m.rufe.mockClear();
    m.gesperrt.add('antworten');
    expect(await fragen_()).toMatchObject({ ok: false, errorCode: 'RATE_LIMITED' });
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('„Lösen“ nimmt die Frage der Buchung zurück: Vermerk im Verlauf wie bei „Zurücknehmen“', async () => {
    const stand = fibu([frage(ALT), frage(FRAGE)]);
    stand.gefragt = true;
    m.gesperrt.add('schreiben');
    expect(await eingang.undoBank(MANDANT, ID)).toMatchObject({ ok: true, data: { done: [] } });
    expect(m.rufe).toHaveBeenCalledWith(
      ENDPUNKTE.portalKontobuchungZuruecknehmen,
      expect.objectContaining({ params: { mandantId: MANDANT, buchungId: ID } }),
    );
    expect(m.nachricht).toHaveBeenCalledTimes(1);
    expect(m.nachricht).toHaveBeenCalledWith(
      expect.anything(),
      kontakt,
      expect.objectContaining({ threadId: FRAGE, body: RUECKFRAGE_TEXTE.zurueckgenommen }),
    );
  });

  it('„Lösen“ ohne Rücknahme einer Frage: kein Vermerk, auch nicht zu einer eben beantworteten', async () => {
    let stand = fibu([frage(ALT), frage(FRAGE, { answer: { text: '', at: '' } })]);
    stand.gefragt = true;
    expect(await eingang.undoBank(MANDANT, ID)).toMatchObject({ ok: true });
    stand = fibu([]);
    expect(await eingang.undoBank(MANDANT, ID)).toMatchObject({ ok: true });
    expect(stand.aufrufe).toEqual(['portalFragenLesen', 'portalKontobuchungZuruecknehmen']);
    expect(m.nachricht).not.toHaveBeenCalled();
    m.gesperrt.add('antworten');
    expect(await eingang.undoBank(MANDANT, ID)).toMatchObject({ errorCode: 'RATE_LIMITED' });
    expect(stand.aufrufe).toHaveLength(2);
  });

  it('„Lösen“ bleibt erfolgreich, wenn der Vermerk scheitert; der Fehler steht im Log', async () => {
    const stand = fibu([frage(FRAGE)]);
    stand.gefragt = true;
    m.nachricht.mockRejectedValue(new Error('db'));
    expect(await eingang.undoBank(MANDANT, ID)).toMatchObject({ ok: true });
    expect(m.log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ komponente: 'taxone-rueckfrage' }),
      'Rückfrage: Rücknahme beim Lösen einer Kontobuchung nicht vermerkt',
    );
  });

  it('neue Frage, Antwort von fibu verloren: der Verlauf entsteht unter der einen neuen Frage', async () => {
    const stand = fibu();
    stand.danach['portalFrageStellen'] = verloren();
    expect(await fragen.askAdvisor(MANDANT, { text: 'Wie geht das?' })).toEqual({ ok: true });
    expect(m.threadAnlegen.mock.calls[0]![2]).toMatchObject({
      threadId: FRAGE,
      body: 'Wie geht das?',
    });
  });

  it('neue Frage, Antwort verloren und nichts oder nicht eindeutig angelegt: offener Ausgang', async () => {
    for (const einrichten of [
      (stand: ReturnType<typeof fibu>) => {
        stand.statt['portalFrageStellen'] = verloren();
      },
      (stand: ReturnType<typeof fibu>) => {
        stand.danach['portalFrageStellen'] = verloren();
        stand.nebenbei = [frage(FREMDE)];
      },
      // Die einzige neue Frage gehört zu einem Beleg, die gestellte nicht.
      (stand: ReturnType<typeof fibu>) => {
        stand.danach['portalFrageStellen'] = verloren();
        stand.neu = frage(FREMDE, { ref: { id: ID2 } });
      },
    ]) {
      einrichten(fibu());
      expect(await fragen.askAdvisor(MANDANT, { text: 'Wie geht das?' })).toMatchObject({
        ok: false,
        error: FIBU_AKTION_TEXTE.unklar,
      });
    }
    expect(m.threadAnlegen).not.toHaveBeenCalled();
  });

  it('eine klare Ablehnung liest nichts nach', async () => {
    const stand = fibu();
    stand.statt['portalFrageStellen'] = new FibuNichtBerechtigt({
      status: 403,
      grund: 'PORTAL_GESPERRT',
      meldung: 'Dienst',
    });
    expect(await fragen.askAdvisor(MANDANT, { text: 'Wie geht das?' })).toMatchObject({
      ok: false,
      error: FIBU_KEIN_RECHT.PORTAL_GESPERRT,
    });
    expect(stand.aufrufe).toEqual(['portalFragenLesen', 'portalFrageStellen']);
  });
});
