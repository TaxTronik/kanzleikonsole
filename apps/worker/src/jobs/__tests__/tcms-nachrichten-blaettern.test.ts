// =============================================================================
// Abruf des Postausgangs mit `nach` (Tax-CMS 84fc031): Mitteilungen ohne
// Rückmeldung bleiben im Tax-CMS offen und dürfen neuere nicht verdecken.
// Jeder Lauf beginnt ohne `nach`, endet mit einer leeren Liste und ist
// begrenzt. Ohne Datenbank; den Ablauf je Mitteilung belegt
// tcms-nachrichten-db.test.ts.
//
// Fachkatalog: MAIL-OUTBOX-001
// =============================================================================
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../../notify', () => ({ notify: vi.fn() }));
vi.mock('../../notification-recipients', () => ({ resolveClientWarningRecipientsTx: vi.fn() }));
vi.mock('../../tcms/systemakteur', () => ({ beanspruche: vi.fn() }));
vi.mock('@taxtronik/db/staff-client-access', () => ({ canStaffAccessClientTx: vi.fn() }));
vi.mock('@taxtronik/mail/outbox', async (original) => ({
  ...(await original<typeof import('@taxtronik/mail/outbox')>()),
  enqueueDirectMailTx: vi.fn(),
}));

import { TcmsNichtVerfuegbar, type OffeneNachricht } from '@taxtronik/tcms-client';
import { beanspruche } from '../../tcms/systemakteur';
import {
  blaettereOffene,
  stelleTenantZu,
  TCMS_MELDEZEIT_JE_LAUF_MS,
  TCMS_ZUSTELL_LIMIT,
  TCMS_ZUSTELL_SEITEN_JE_LAUF,
} from '../tcms-nachrichten';

type Holen = Parameters<typeof blaettereOffene>[0]['postausgang']['holen'];

const mitteilungen = (anzahl: number) =>
  Array.from({ length: anzahl }, (_, i) => ({ id: `cm${i}` }) as OffeneNachricht);

/** Wie der Dienst: Seite hinter `nach`, Mitteilungen ohne Rückmeldung bleiben in der Liste. */
const dienst =
  (alle: readonly OffeneNachricht[]): Holen =>
  async (_akteur, limit, nach) => {
    const ab = alle.findIndex((n) => n.id === nach) + 1;
    return alle.slice(ab, ab + limit);
  };

function aufbau(holenWie: Holen) {
  const holen = vi.fn(holenWie);
  const verarbeitet: string[] = [];
  const ergebnis = { abgerufen: 0, fehler: 0 };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const bestaetigen = vi.fn(async () => true);
  const t = {
    tenantId: 't1',
    postausgang: { holen },
    lauf: { akteur: {}, bestaetigen },
    ergebnis,
    deps: { log },
  } as unknown as Parameters<typeof blaettereOffene>[0];
  return {
    holen,
    verarbeitet,
    ergebnis,
    log,
    bestaetigen,
    cursor: () => holen.mock.calls.map((c) => c[2]),
    lauf: () =>
      blaettereOffene(t, async (n) => {
        verarbeitet.push(n.id);
      }),
  };
}

describe('Abruf offener Mitteilungen mit Fortsetzung', () => {
  it('erreicht hinter einem vollen Limit ohne Rückmeldung die neueren, je Lauf von vorn', async () => {
    const alle = mitteilungen(TCMS_ZUSTELL_LIMIT + 1);
    const a = aufbau(dienst(alle));
    for (let i = 0; i < 2; i += 1) {
      a.verarbeitet.length = 0;
      a.holen.mockClear();
      expect(await a.lauf()).toBe(true);
      expect(a.verarbeitet).toEqual(alle.map((n) => n.id));
      expect(a.cursor()).toEqual([undefined, 'cm49', 'cm50']);
    }
    expect(a.log.warn).not.toHaveBeenCalled();
  });

  it('eine kurze Seite beendet den Lauf nicht, erst die leere Liste', async () => {
    const seiten = [mitteilungen(2), [{ id: 'cmneu' } as OffeneNachricht], []];
    const a = aufbau(async () => seiten.shift()!);
    expect(await a.lauf()).toBe(true);
    expect(a.verarbeitet).toEqual(['cm0', 'cm1', 'cmneu']);
    expect(a.ergebnis).toEqual({ abgerufen: 3, fehler: 0 });
  });

  it('endet nach der Höchstzahl der Seiten mit einer Warnung', async () => {
    const a = aufbau(dienst(mitteilungen(TCMS_ZUSTELL_LIMIT * (TCMS_ZUSTELL_SEITEN_JE_LAUF + 1))));
    expect(await a.lauf()).toBe(true);
    expect(a.holen).toHaveBeenCalledTimes(TCMS_ZUSTELL_SEITEN_JE_LAUF);
    expect(a.log.warn).toHaveBeenCalledExactlyOnceWith(
      { tenantId: 't1', anzahl: TCMS_ZUSTELL_LIMIT * TCMS_ZUSTELL_SEITEN_JE_LAUF },
      expect.stringContaining('Höchstzahl der Abrufe'),
    );
  });

  it('ein Dienst, der nach übergeht, führt zu keiner zweiten Verarbeitung und keiner Schleife', async () => {
    const a = aufbau(async () => mitteilungen(3));
    expect(await a.lauf()).toBe(true);
    expect(a.verarbeitet).toEqual(['cm0', 'cm1', 'cm2']);
    expect(a.holen).toHaveBeenCalledTimes(2);
    expect(a.log.warn).toHaveBeenCalledOnce();
  });

  it('gescheiterter erster Abruf beendet den Lauf, eine gescheiterte Folgeseite nur das Blättern', async () => {
    const fehler = () => Promise.reject(new TcmsNichtVerfuegbar('TRANSPORT'));
    const erste = aufbau(fehler);
    expect(await erste.lauf()).toBe(false);
    expect(erste.ergebnis).toEqual({ abgerufen: 0, fehler: 1 });
    const folge = aufbau((akteur, limit, nach) =>
      nach ? fehler() : dienst(mitteilungen(2))(akteur, limit),
    );
    expect(await folge.lauf()).toBe(true);
    expect(folge.ergebnis).toEqual({ abgerufen: 2, fehler: 1 });
  });

  it('verlorene Lease: keine weitere Mitteilung und kein weiterer Abruf', async () => {
    const a = aufbau(dienst(mitteilungen(3)));
    a.bestaetigen.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await a.lauf()).toBe(false);
    expect(a.verarbeitet).toEqual(['cm0']);
    expect(a.holen).toHaveBeenCalledOnce();
  });
});

describe('Meldezeit je Lauf', () => {
  afterEach(() => vi.restoreAllMocks());

  /** Lauf über `anzahl` abgeschlossene, noch nicht gemeldete Mitteilungen; jede Meldung dauert `dauerMs`. */
  async function lauf(anzahl: number, dauerMs: number, scheitert: boolean) {
    let uhr = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => uhr);
    vi.mocked(beanspruche).mockResolvedValue({
      tenantId: 't1',
      akteur: {},
      bestaetigen: async () => true,
      freigeben: async () => undefined,
    } as unknown as Awaited<ReturnType<typeof beanspruche>>);
    const melden = vi.fn(async () => {
      uhr += dauerMs;
      if (scheitert) throw new TcmsNichtVerfuegbar('ZEITLIMIT');
    });
    const geprueft = vi.fn(async () => ({ id: 'z1', status: 'ANGENOMMEN', grund: null }));
    const tabelle = {
      findUniqueOrThrow: geprueft,
      updateMany: async () => ({ count: 1 }),
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
    };
    const tx = { $queryRaw: async () => [{ id: 'z1' }], tcmsNachrichtZustellung: tabelle };
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const ergebnis = { tenants: 0, abgerufen: 0, gemeldet: 0, fehler: 0, bereinigt: 0 };
    await stelleTenantZu(
      {
        db: { tcmsNachrichtZustellung: tabelle },
        runAtomic: async (_tenantId: string, fn: (t: unknown) => unknown) => fn(tx),
        istAktiv: async () => true,
        postausgang: () => ({ holen: dienst(mitteilungen(anzahl)), melden }),
        kickMail: vi.fn(),
        log,
      } as unknown as Parameters<typeof stelleTenantZu>[0],
      't1',
      ergebnis as unknown as Parameters<typeof stelleTenantZu>[2],
    );
    const warnungen = log.warn.mock.calls.filter((c) => String(c[1]).includes('Meldezeit'));
    return { melden, geprueft, ergebnis, warnungen };
  }

  it('dauerhaft scheiternde Meldungen: keine weiteren nach der Höchstdauer, Einplanung läuft weiter', async () => {
    const r = await lauf(TCMS_ZUSTELL_LIMIT * 2, 10_000, true);
    expect(r.melden).toHaveBeenCalledTimes(TCMS_MELDEZEIT_JE_LAUF_MS / 10_000);
    expect(r.geprueft).toHaveBeenCalledTimes(TCMS_ZUSTELL_LIMIT * 2);
    expect(r.ergebnis).toMatchObject({ gemeldet: 0, fehler: 6 });
    expect(r.warnungen).toHaveLength(1);
  });

  it('zügige Meldungen: alle in einem Lauf, keine Warnung', async () => {
    const r = await lauf(TCMS_ZUSTELL_LIMIT * 2, 50, false);
    expect(r.ergebnis).toMatchObject({ gemeldet: TCMS_ZUSTELL_LIMIT * 2, fehler: 0 });
    expect(r.warnungen).toHaveLength(0);
  });
});
