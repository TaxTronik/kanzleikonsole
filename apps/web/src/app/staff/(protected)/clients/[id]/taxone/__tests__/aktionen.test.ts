// Fachkatalog: FIBU-PORTAL-001
// Fachkatalog: FIBU-AKTEUR-001
// F6 (ADR 0016): taxone-Aktionen der Kanzlei in der Mandantenakte mit dem
// echten Ablauf von fibuKanzleiAktion/staffAction, gebunden an ein gedoubeltes
// Gate. Geprüft: Gate mit Modul `fibu`, Mandant nur als geprüftes gebundenes
// Argument (`cli` aus kanzleiAkteurTx), je Vorgang der passende `taxone*`- bzw.
// `bankkonto*`-Endpunkt, Stammdaten vor Freischalten/Rahmendaten/Betrieben nur
// mit „Verwalten“, Revalidierung des taxone-Bereichs, Meldung des Kerns nur bei
// TAXONE_ABGELEHNT, Absagen ohne Dienstaufruf, kein Name aus dem Formular.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  guardOptionen: [] as unknown[],
  rechte: ['buchen', 'verwalten'] as string[],
  rufe: vi.fn(),
  stammdaten: vi.fn(),
  revalidate: vi.fn(),
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
  // E3 (K-T01): Antwort über das Postfach.
  postfachRecht: true,
  threadFinden: vi.fn(),
  antworten: vi.fn(),
  kontaktMail: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => m.revalidate(...a) }));
vi.mock('@/server/actions/staff-action', async () => {
  const { createActionRunner } = await import('@/server/actions/action-runner');
  return {
    staffAction: createActionRunner(async (opts?: unknown) => {
      m.guardOptionen.push(opts);
      return {
        ok: true,
        session: { user: { tenantId: TENANT, staffId: STAFF } },
        ctx: { tenantId: TENANT, actorId: STAFF, actorType: 'STAFF' },
        tenantId: TENANT,
        staffId: STAFF,
      };
    }),
  };
});
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn({ marker: 'tx', portalInboxThread: { findFirst: m.threadFinden } }),
}));
vi.mock('@/server/auth/rbac', async (original) => ({
  ...(await original<typeof import('@/server/auth/rbac')>()),
  hasStaffPermission: () => m.postfachRecht,
}));
vi.mock('@/server/inbox/staff-mutations', () => ({
  replyInboxThreadTx: (...a: unknown[]) => m.antworten(...a),
}));
vi.mock('@/server/inbox/client-notification', () => ({
  sendInboxClientActivityMail: (...a: unknown[]) => m.kontaktMail(...a),
}));
vi.mock('@/server/fibu/dienst', async (original) => ({
  ...(await original<typeof import('@/server/fibu/dienst')>()),
  fibuClient: () => ({ rufe: m.rufe }),
  assertFibuAktivTx: async () => undefined,
}));
vi.mock('@/server/fibu/akteur', async (original) => ({
  ...(await original<typeof import('@/server/fibu/akteur')>()),
  kanzleiAkteurTx: async (_tx: unknown, _s: unknown, opts: { mandantId?: string }) => ({
    tnt: TENANT,
    sub: STAFF,
    knd: 'KANZLEI',
    nam: 'Erika Beispiel',
    rechte: m.rechte,
    ltg: false,
    ...(opts.mandantId ? { cli: { id: opts.mandantId.toLowerCase() } } : {}),
  }),
}));
vi.mock('@/server/fibu/stammdaten', () => ({
  fibuStammdatenTx: async (...args: unknown[]) => m.stammdaten(...args),
}));

import { FibuKonflikt } from '@taxtronik/fibu-client';
import { ENDPUNKTE, type Endpunkt } from '@taxtronik/fibu-contract';
import * as aktionen from '../_aktionen/taxone';
import { RUECKFRAGE_TEXTE } from '@/server/fibu/taxone/rueckfragen';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const ID = '66666666-6666-4666-8666-666666666666';
const STAMMDATEN = { name: 'Beispiel GmbH', steuerregion: 'BE' };

beforeEach(() => {
  vi.clearAllMocks();
  m.guardOptionen = [];
  m.rechte = ['buchen', 'verwalten'];
  m.rufe.mockResolvedValue({ daten: {}, requestId: 'r', status: 200 });
  m.stammdaten.mockResolvedValue(STAMMDATEN);
  m.postfachRecht = true;
  m.threadFinden.mockResolvedValue({ status: 'OPEN' });
  m.antworten.mockImplementation(async (_tx: unknown, _s: unknown, e: { messageId: string }) => ({
    messageId: e.messageId,
    clientId: MANDANT,
    idempotent: false,
  }));
  m.kontaktMail.mockResolvedValue({ delivered: true, safeToRetry: false });
});

type Fall = [string, () => Promise<unknown>, Endpunkt, Record<string, unknown>, boolean];

const FAELLE: Fall[] = [
  [
    'setTaxonePortal',
    () => aktionen.setTaxonePortal(MANDANT, true),
    ENDPUNKTE.taxonePortalSetzen,
    { body: { enabled: true } },
    true,
  ],
  [
    'saveBankAccount',
    () =>
      aktionen.saveBankAccount(MANDANT, { label: 'Geschäftskonto', iban: null, isDefault: true }),
    ENDPUNKTE.bankkontoSpeichern,
    { body: { label: 'Geschäftskonto', iban: null, isDefault: true } },
    false,
  ],
  [
    'assignMoneyAccount',
    () => aktionen.assignMoneyAccount(MANDANT, ID, 'bank'),
    ENDPUNKTE.bankkontoGeldkontoSetzen,
    { params: { bankkontoId: ID }, body: { moneyAccountKey: 'bank' } },
    false,
  ],
  [
    'assignMoneyAccount ohne',
    () => aktionen.assignMoneyAccount(MANDANT, ID, ''),
    ENDPUNKTE.bankkontoGeldkontoSetzen,
    { params: { bankkontoId: ID }, body: { moneyAccountKey: null } },
    false,
  ],
  [
    'saveCatalogItem',
    () => aktionen.saveCatalogItem(MANDANT, { name: 'Beratung' } as never),
    ENDPUNKTE.taxoneLeistungSpeichern,
    { body: { name: 'Beratung' } },
    false,
  ],
  [
    'approveCatalogItem',
    () => aktionen.approveCatalogItem(MANDANT, ID, 'Gefälschter Name'),
    ENDPUNKTE.taxoneLeistungFreigeben,
    { params: { leistungId: ID } },
    false,
  ],
  [
    'saveAdvisorSettings',
    () => aktionen.saveAdvisorSettings(MANDANT, { advisorLabel: 'Ihre Betreuung' } as never),
    ENDPUNKTE.taxoneBetreuungSetzen,
    { body: { advisorLabel: 'Ihre Betreuung' } },
    true,
  ],
  [
    'saveBusinessUnit',
    () => aktionen.saveBusinessUnit(MANDANT, { name: 'Laden' } as never),
    ENDPUNKTE.taxoneBetriebSpeichern,
    { body: { name: 'Laden' } },
    true,
  ],
];

describe('Vorgänge der Kanzlei', () => {
  it.each(FAELLE)(
    '%s → passender Endpunkt für den geprüften Mandanten',
    async (_n, rufe, endpunkt, eingabe, stammdaten) => {
      expect(await rufe()).toMatchObject({ ok: true });
      expect(m.guardOptionen).toEqual([{ module: 'fibu' }]);
      const aufrufe = m.rufe.mock.calls.map((c) => c[0]);
      expect(aufrufe).toEqual(
        stammdaten ? [ENDPUNKTE.mandantStammdatenSetzen, endpunkt] : [endpunkt],
      );
      const gesendet = m.rufe.mock.calls.at(-1)![1];
      expect(gesendet).toMatchObject({
        ...eingabe,
        params: { ...((eingabe.params as object) ?? {}), mandantId: MANDANT },
        akteur: { knd: 'KANZLEI', cli: { id: MANDANT } },
      });
      if (stammdaten) {
        expect(m.rufe.mock.calls[0]![1]).toMatchObject({
          params: { mandantId: MANDANT },
          body: STAMMDATEN,
        });
      }
      expect(m.revalidate).toHaveBeenCalledWith(`/staff/clients/${MANDANT}/taxone`, 'layout');
      expect(m.revalidate).toHaveBeenCalledWith(`/staff/clients/${MANDANT}/fibu`, 'layout');
    },
  );

  it('Freigabe: kein Name aus dem Formular erreicht fibu', async () => {
    await aktionen.approveCatalogItem(MANDANT, ID, 'Gefälschter Name');
    expect(JSON.stringify(m.rufe.mock.calls[0]![1])).not.toContain('Gefälschter Name');
  });

  it('Stammdaten nur mit „Verwalten“; ohne das Recht entscheidet fibu', async () => {
    m.rechte = ['buchen'];
    await aktionen.setTaxonePortal(MANDANT, false);
    expect(m.stammdaten).not.toHaveBeenCalled();
    expect(m.rufe.mock.calls.map((c) => c[0])).toEqual([ENDPUNKTE.taxonePortalSetzen]);
  });

  it('ungültige Eingaben ohne Dienstaufruf', async () => {
    for (const rufe of [
      () => aktionen.setTaxonePortal(MANDANT, 'ja' as never),
      () => aktionen.assignMoneyAccount(MANDANT, ID, 'fremdes-konto'),
      () => aktionen.answerQuestion(MANDANT, 'kein-uuid', 'x'),
      () => aktionen.answerQuestion(MANDANT, ID, ''),
    ]) {
      expect(await rufe()).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
    }
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('TAXONE_ABGELEHNT zeigt die Meldung des Kerns, ohne Revalidierung', async () => {
    m.rufe.mockRejectedValue(
      new FibuKonflikt({ status: 409, konflikt: 'TAXONE_ABGELEHNT', meldung: 'Steuersatz fehlt.' }),
    );
    expect(await aktionen.saveCatalogItem(MANDANT, { name: 'x' } as never)).toEqual({
      ok: false,
      error: 'Steuersatz fehlt.',
      errorCode: 'CONFLICT',
    });
    expect(m.revalidate).not.toHaveBeenCalled();
  });

  it('FP-G1-N01: ein abgelehnter Beginnmonat nennt, was schon erfasst ist', async () => {
    // Wortlaut des Dienstes (einrichtung/beginnmonat.ts); nur er kennt die Gründe.
    const meldung =
      'Der Beginnmonat lässt sich nicht mehr ändern: Zum Betrieb sind Wirtschaftsjahre angelegt (2026, 2027), und es gibt bereits Buchungsstapel. Ein Wechsel des Wirtschaftsjahres mit Rumpfwirtschaftsjahr ist hier nicht möglich.';
    m.rufe.mockImplementation(async (endpunkt: unknown) => {
      if (endpunkt === ENDPUNKTE.taxoneBetriebSpeichern) {
        throw new FibuKonflikt({ status: 409, konflikt: 'TAXONE_ABGELEHNT', meldung });
      }
      return { daten: null, requestId: 'r', status: 200 };
    });
    const betrieb = { kind: 'OTHER', name: 'Laden', shortName: 'L', fiscalYearStartMonth: 7 };
    expect(await aktionen.saveBusinessUnit(MANDANT, betrieb as never)).toMatchObject({
      ok: false,
      error: meldung,
    });
  });

  it('FP-A2-13: nennt der Oberfläche den Grund, wenn der Betrieb am Bankkonto nicht passt', async () => {
    m.rufe.mockRejectedValue(
      new FibuKonflikt({ status: 409, konflikt: 'STATUS_UNPASSEND', meldung: 'Betrieb inaktiv.' }),
    );
    const eingabe = { id: ID, label: 'Geschäftskonto', isDefault: true, businessUnitId: ID };
    expect(await aktionen.saveBankAccount(MANDANT, eingabe)).toMatchObject({
      ok: false,
      konflikt: 'STATUS_UNPASSEND',
    });
    expect(m.rufe.mock.lastCall?.[1]).toMatchObject({ body: { businessUnitId: ID } });
  });

  it('Absagen: Fragen stellen und zurücknehmen nur die Mandantin', async () => {
    expect(await aktionen.askAdvisor(MANDANT, {})).toMatchObject({
      ok: false,
      error: 'Fragen stellt die Mandantin im Portal.',
    });
    expect(await aktionen.withdrawQuestion(MANDANT, ID)).toMatchObject({
      ok: false,
      error: 'Zurücknehmen kann nur die Mandantin.',
    });
    expect(await aktionen.markAnswersSeen(MANDANT)).toEqual({ ok: true });
    expect(m.guardOptionen).toEqual([{ module: 'fibu' }, { module: 'fibu' }, { module: 'fibu' }]);
    expect(m.rufe).not.toHaveBeenCalled();
  });
});

describe('Antwort auf eine Rückfrage über das Postfach (E3, K-T01)', () => {
  it('fibu vermerkt nur die ID der Nachricht; der Text geht als Nachricht der Kanzlei unter dieser ID in den Thread', async () => {
    expect(await aktionen.answerQuestion(MANDANT, ID, '  So geht es.  ')).toEqual({ ok: true });
    expect(m.rufe).toHaveBeenCalledTimes(1);
    const [endpunkt, aufruf] = m.rufe.mock.calls[0]!;
    expect(endpunkt).toBe(ENDPUNKTE.taxoneFrageBeantworten);
    const body = (aufruf as { body: { nachrichtId: string } }).body;
    expect(Object.keys(body)).toEqual(['nachrichtId']);
    expect(JSON.stringify(aufruf)).not.toContain('So geht es');
    expect(m.antworten).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      threadId: ID,
      body: 'So geht es.',
      clientMutationId: body.nachrichtId,
      messageId: body.nachrichtId,
    });
    expect(m.kontaktMail).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: ID, messageId: body.nachrichtId, clientId: MANDANT }),
    );
    expect(m.revalidate).toHaveBeenCalledWith(`/staff/clients/${MANDANT}/taxone`, 'layout');
  });

  it('K-N03: Hinweis an die Kontakte scheitert → Antwort bleibt gesendet, der Fehler steht ohne Inhalte im Log', async () => {
    m.kontaktMail.mockRejectedValue(new TypeError('anna@example.test: Postfach unbekannt'));
    expect(await aktionen.answerQuestion(MANDANT, ID, 'So geht es.')).toEqual({ ok: true });
    expect(m.revalidate).toHaveBeenCalledWith(`/staff/clients/${MANDANT}/taxone`, 'layout');
    const { body } = m.rufe.mock.calls[0]![1] as { body: { nachrichtId: string } };
    expect(m.log.error).toHaveBeenCalledTimes(1);
    const [zeile, meldung] = m.log.error.mock.calls[0]!;
    expect(zeile).toEqual({
      component: 'taxone-antwort-hinweis',
      tenantId: TENANT,
      threadId: ID,
      messageId: body.nachrichtId,
      errorType: 'TypeError',
    });
    expect(`${JSON.stringify(zeile)}${meldung}`).not.toMatch(/example\.test|So geht es/);
  });

  it('ohne Recht für Mandantenpost, ohne Thread oder bei erledigtem Thread: fester Text, kein Aufruf', async () => {
    m.postfachRecht = false;
    expect(await aktionen.answerQuestion(MANDANT, ID, 'So.')).toMatchObject({
      ok: false,
      error: RUECKFRAGE_TEXTE.ohnePostfachRecht,
    });
    m.postfachRecht = true;
    m.threadFinden.mockResolvedValue(null);
    expect(await aktionen.answerQuestion(MANDANT, ID, 'So.')).toMatchObject({
      error: RUECKFRAGE_TEXTE.ohneVerlauf,
    });
    m.threadFinden.mockResolvedValue({ status: 'RESOLVED' });
    expect(await aktionen.answerQuestion(MANDANT, ID, 'So.')).toMatchObject({
      error: RUECKFRAGE_TEXTE.verlaufErledigt,
    });
    expect(m.rufe).not.toHaveBeenCalled();
    expect(m.antworten).not.toHaveBeenCalled();
  });

  it('Nachricht scheitert nach dem Vermerk in fibu: fester Hinweis zum erneuten Senden', async () => {
    m.antworten.mockRejectedValue(new Error('db'));
    expect(await aktionen.answerQuestion(MANDANT, ID, 'So geht es.')).toEqual({
      ok: false,
      error: RUECKFRAGE_TEXTE.antwortNichtGespeichert,
      errorCode: 'INTERNAL_ERROR',
    });
    expect(m.kontaktMail).not.toHaveBeenCalled();
  });

  it('TAXONE_ABGELEHNT (Frage zurückgenommen): Meldung des Kerns, keine Nachricht', async () => {
    m.rufe.mockRejectedValue(
      new FibuKonflikt({
        status: 409,
        konflikt: 'TAXONE_ABGELEHNT',
        meldung: 'Diese Frage gibt es nicht mehr.',
      }),
    );
    expect(await aktionen.answerQuestion(MANDANT, ID, 'So geht es.')).toMatchObject({
      ok: false,
      error: 'Diese Frage gibt es nicht mehr.',
    });
    expect(m.antworten).not.toHaveBeenCalled();
  });
});
