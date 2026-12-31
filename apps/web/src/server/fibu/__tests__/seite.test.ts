// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: FIBU-DIENST-001
// F5 (ADR 0016): Seiten-Helfer (server/fibu/seite.ts). Prüfkette und
// Reihenfolge der Einstiege, Bindung von Mandant, Freigabe, Akteur und
// Mandantenliste an die Seite, Abbildung der Fehler. Prüferansicht: Eine Seite
// liest in fibu nur ihre Freigabe und entsteht nur, wenn die Konsole deren
// Mandanten kennt und er nicht anonymisiert ist (FIBU-AUDITOR-ACCESS-001).
// Die Akteursabbildung selbst prüft akteur-db.test.ts gegen PostgreSQL.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  reihenfolge: [] as string[],
  konfiguriert: true,
  returnTo: '',
  rufe: vi.fn(),
  kanzleiAkteurTx: vi.fn(),
  listeTx: vi.fn(),
  portalAkteurTx: vi.fn(),
  prueferAkteurTx: vi.fn(),
  tx: { client: { findFirst: vi.fn() }, $queryRaw: vi.fn() },
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    m.reihenfolge.push('notFound');
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (ziel: string) => {
    throw new Error(`NEXT_REDIRECT:${ziel}`);
  },
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-taxtronik-return-to': m.returnTo }),
}));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: vi.fn(async (id: string) => {
    m.reihenfolge.push(`requireClientPageAccess:${id}`);
    return STAFF_SESSION;
  }),
}));
vi.mock('@/server/auth/staff-page', () => ({
  requireStaffPage: vi.fn(async () => {
    m.reihenfolge.push('requireStaffPage');
    return STAFF_SESSION;
  }),
}));
vi.mock('@/server/auth/fibu-auditor-page', () => ({
  requireFibuAuditorPage: vi.fn(async () => {
    m.reihenfolge.push('requireFibuAuditorPage');
    return PRUEFER_SESSION;
  }),
}));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: vi.fn(async () => {
    m.reihenfolge.push('portalAuth');
    return PORTAL_SESSION;
  }),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/settings/module-page', () => ({
  requireStaffModulePage: async (bereich: string) => {
    m.reihenfolge.push(`requireStaffModulePage:${bereich}`);
  },
}));
vi.mock('@/server/settings/portal-module-page', () => ({
  requirePortalModulePage: async (bereich: string) => {
    m.reihenfolge.push(`requirePortalModulePage:${bereich}`);
  },
}));
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: vi.fn(async (_ctx: unknown, fn: (tx: unknown) => unknown) => {
    m.reihenfolge.push('tx:start');
    try {
      return await fn(m.tx);
    } finally {
      m.reihenfolge.push('tx:ende');
    }
  }),
}));
vi.mock('../dienst', async (original) => ({
  ...(await original<typeof import('../dienst')>()),
  fibuKonfiguriert: () => m.konfiguriert,
  fibuClient: () =>
    m.konfiguriert
      ? {
          rufe: async (...args: unknown[]) => {
            m.reihenfolge.push(`rufe:${(args[0] as { name: string }).name}`);
            return m.rufe(...args);
          },
        }
      : null,
  assertFibuAktivTx: async () => {
    m.reihenfolge.push('assertFibuAktivTx');
  },
}));
vi.mock('../akteur', async (original) => ({
  ...(await original<typeof import('../akteur')>()),
  kanzleiAkteurTx: async (...args: unknown[]) => {
    m.reihenfolge.push('kanzleiAkteurTx');
    return m.kanzleiAkteurTx(...args);
  },
  kanzleiMandantenListeTx: async (...args: unknown[]) => {
    m.reihenfolge.push('kanzleiMandantenListeTx');
    return m.listeTx(...args);
  },
  portalAkteurTx: async (...args: unknown[]) => {
    m.reihenfolge.push('portalAkteurTx');
    return m.portalAkteurTx(...args);
  },
  prueferAkteurTx: async (...args: unknown[]) => {
    m.reihenfolge.push('prueferAkteurTx');
    return m.prueferAkteurTx(...args);
  },
}));

import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
  STANDARD_ZEITLIMIT_MS,
} from '@taxtronik/fibu-client';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { portalAuth } from '@/server/auth/portal';
import { Einbaufehler } from '@/server/dienstanbindung/anbindung';
import { SEITE_WARTEZEIT_MS } from '@/server/dienstanbindung/seite';
import { FibuAkteurVerweigert } from '../akteur';
import {
  fibuKanzleiSeite,
  fibuLesen,
  fibuLesenOptional,
  fibuMandantSeite,
  fibuPrueferFreigaben,
  fibuPrueferSeite,
  type FibuMandantSeite,
  type FibuPrueferSeite,
} from '../seite';
import { fibuPortalSeite, type FibuPortalSeite } from '../portal-seite';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const ANONYM = '44444444-4444-4444-8444-444444444444';
const KONTAKT = '55555555-5555-4555-8555-555555555555';
const PRUEFER = '66666666-6666-4666-8666-666666666666';
const FREIGABE = '77777777-7777-4777-8777-777777777777';
const FREIGABE_ANONYM = '88888888-8888-4888-8888-888888888888';
const STAFF_SESSION = { user: { tenantId: TENANT, staffId: STAFF } };
const PRUEFER_SESSION = {
  user: { tenantId: TENANT, staffId: PRUEFER, accountKind: 'FIBU_AUDITOR' },
};
const PORTAL_SESSION = { user: { tenantId: TENANT, contactId: KONTAKT, clientId: MANDANT } };
const AKTEUR = {
  tnt: TENANT,
  sub: STAFF,
  knd: 'KANZLEI',
  nam: 'Anna Muster',
  rechte: [],
  ltg: false,
};
const PRUEFER_AKTEUR = { tnt: TENANT, sub: PRUEFER, knd: 'PRUEFER', nam: 'Erika Beispiel' };
const EIGENE = {
  grants: [
    {
      id: FREIGABE,
      mandantId: MANDANT,
      validFrom: '2026-01-01',
      validUntil: '2027-03-31',
      taxScopes: ['EUER'],
    },
    {
      id: FREIGABE_ANONYM,
      mandantId: ANONYM,
      validFrom: '2026-01-01',
      validUntil: '2027-03-31',
      taxScopes: ['EUER'],
    },
  ],
};

/** fibu nennt eine der eigenen Freigaben; jede andere lehnt es ab. */
const fibuMitFreigaben = async (
  endpunkt: { name: string },
  aufruf: { params: { freigabeId?: string } },
) => {
  if (endpunkt.name === 'prueferFreigabenLesen') return { daten: EIGENE, requestId: 'r' };
  if (endpunkt.name !== 'prueferFreigabeLesen') return { daten: { ok: true }, requestId: 'r-1' };
  const grant = EIGENE.grants.find((g) => g.id === aufruf.params.freigabeId);
  if (!grant) throw new FibuNichtBerechtigt({ status: 403, grund: 'FREIGABE_NICHT_GUELTIG' });
  return { daten: { grant }, requestId: 'r' };
};

async function fehlerVon(p: Promise<unknown>): Promise<string> {
  return p.then(
    () => 'kein Fehler',
    (e: unknown) => (e as Error).message,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  m.reihenfolge.length = 0;
  m.konfiguriert = true;
  m.tx.client.findFirst.mockResolvedValue({ id: MANDANT, name: 'Beispiel GmbH' });
  // app.fibu_auditor_clients: Die Konsole kennt nur MANDANT; ANONYM ist anonymisiert.
  m.tx.$queryRaw.mockImplementation(async (_sql: unknown, ids: string[]) =>
    ids.filter((id) => id === MANDANT).map((id) => ({ id, name: 'Beispiel GmbH' })),
  );
  m.kanzleiAkteurTx.mockImplementation(async (_tx, _s, opts: { mandantId?: string }) =>
    opts.mandantId ? { ...AKTEUR, cli: { id: opts.mandantId } } : AKTEUR,
  );
  m.listeTx.mockResolvedValue({ akteur: AKTEUR, liste: { mandantIds: [MANDANT] } });
  m.portalAkteurTx.mockResolvedValue({
    ...AKTEUR,
    knd: 'MANDANT',
    sub: KONTAKT,
    cli: { id: MANDANT },
  });
  m.prueferAkteurTx.mockImplementation(async (_tx, _s, opts: { freigabeId?: string } = {}) =>
    opts.freigabeId ? { ...PRUEFER_AKTEUR, pfg: opts.freigabeId } : PRUEFER_AKTEUR,
  );
  m.rufe.mockResolvedValue({ daten: { ok: true }, requestId: 'r-1', status: 200 });
});

describe('fibuMandantSeite', () => {
  it('prüft Seitenzugriff zuerst, dann Modul, Mandant, Aktivierung und Akteur in einer Transaktion', async () => {
    const seite = (await fibuMandantSeite(MANDANT.toUpperCase())) as FibuMandantSeite;
    expect(seite).toMatchObject({
      ok: true,
      art: 'MANDANT',
      mandantId: MANDANT,
      akteur: { cli: { id: MANDANT } },
      basis: `/staff/clients/${MANDANT}/fibu`,
    });
    expect(m.reihenfolge).toEqual([
      `requireClientPageAccess:${MANDANT.toUpperCase()}`,
      'requireStaffModulePage:fibu',
      'tx:start',
      'assertFibuAktivTx',
      'kanzleiAkteurTx',
      'tx:ende',
    ]);
  });

  it('zeigt „nicht eingerichtet“ ohne Konfiguration und „kein Zugriff“ ohne Bestätigung', async () => {
    m.konfiguriert = false;
    expect(await fibuMandantSeite(MANDANT)).toEqual({
      ok: false,
      zustand: { art: 'NICHT_KONFIGURIERT' },
    });
    m.konfiguriert = true;
    m.kanzleiAkteurTx.mockRejectedValue(new FibuAkteurVerweigert('SITZUNG_VERALTET'));
    expect(await fibuMandantSeite(MANDANT)).toEqual({
      ok: false,
      zustand: { art: 'KEIN_ZUGRIFF', neuAnmelden: true },
    });
  });

  it('404 für ungültige IDs und Mandanten außerhalb des Tenants', async () => {
    expect(await fehlerVon(fibuMandantSeite('kein-uuid'))).toBe('NEXT_NOT_FOUND');
    m.tx.client.findFirst.mockResolvedValue(null);
    expect(await fehlerVon(fibuMandantSeite(MANDANT))).toBe('NEXT_NOT_FOUND');
    expect(m.kanzleiAkteurTx).not.toHaveBeenCalled();
  });
});

describe('fibuKanzleiSeite und fibuPortalSeite', () => {
  it('Arbeitsliste: Akteur und Mandantenliste; liest den POST-Lesepfad mit der Liste als Body', async () => {
    const seite = await fibuKanzleiSeite();
    expect(seite).toMatchObject({ ok: true, art: 'KANZLEI', liste: { mandantIds: [MANDANT] } });
    if (!seite.ok) throw new Error('Seite erwartet');
    await fibuLesen(seite, ENDPUNKTE.arbeitslisteLesen);
    expect(m.rufe.mock.calls[0]![1]).toEqual({
      params: {},
      body: { mandantIds: [MANDANT] },
      akteur: AKTEUR,
    });
  });

  it('Portal: Mandant nur aus der Sitzung', async () => {
    const seite = await fibuPortalSeite();
    expect(seite).toMatchObject({ ok: true, art: 'PORTAL', mandantId: MANDANT });
    expect(m.reihenfolge.slice(0, 2)).toEqual(['portalAuth', 'requirePortalModulePage:fibu']);
  });

  it('P15: ohne Sitzung zur Anmeldung, danach zurück zur aufgerufenen Seite', async () => {
    m.returnTo = '/portal/taxone/belege?seite=2';
    vi.mocked(portalAuth).mockResolvedValueOnce(null);
    expect(await fehlerVon(fibuPortalSeite())).toBe(
      'NEXT_REDIRECT:/portal/login?returnTo=%2Fportal%2Ftaxone%2Fbelege%3Fseite%3D2',
    );
    expect(m.reihenfolge).toEqual([]);
  });
});

describe('fibuPrueferSeite', () => {
  it('ohne Freigabe: Akteur ohne pfg, keine Anfrage an fibu', async () => {
    const seite = await fibuPrueferSeite();
    expect(seite).toMatchObject({
      ok: true,
      art: 'PRUEFER',
      freigabe: null,
      akteur: PRUEFER_AKTEUR,
    });
    expect(m.rufe).not.toHaveBeenCalled();
  });

  // Der Abruf der Liste steht in der Prüfkette jedes Mandanten, für den das Konto eine
  // Freigabe hat. Eine Seite zu einem Mandanten hinterließ dort überall einen Eintrag.
  it('FP-A9-14: mit Freigabe liest die Seite nur diese, nie die Liste', async () => {
    m.rufe.mockImplementation(fibuMitFreigaben);
    const seite = (await fibuPrueferSeite(FREIGABE.toUpperCase())) as FibuPrueferSeite;
    expect(seite.freigabe).toEqual({ id: FREIGABE, mandantId: MANDANT });
    expect(seite.akteur).toEqual({ ...PRUEFER_AKTEUR, pfg: FREIGABE });
    expect(m.reihenfolge).toEqual([
      'requireFibuAuditorPage',
      'tx:start',
      'prueferAkteurTx',
      'tx:ende',
      'rufe:prueferFreigabeLesen',
      'tx:start',
      'tx:ende',
    ]);
    expect(m.rufe.mock.calls[0]![1]).toEqual({
      params: { freigabeId: FREIGABE },
      akteur: { ...PRUEFER_AKTEUR, pfg: FREIGABE },
    });
    expect(m.tx.$queryRaw).toHaveBeenCalledWith(expect.anything(), [MANDANT]);
    // Lesen bindet die Freigabe der Seite, nie eine aus der Eingabe.
    await fibuLesen(seite, ENDPUNKTE.prueferJournalLesen, { query: { seite: '1' } });
    expect(m.rufe.mock.calls.at(-1)![1]).toEqual({
      params: { freigabeId: FREIGABE },
      query: { seite: '1' },
      akteur: { ...PRUEFER_AKTEUR, pfg: FREIGABE },
    });
  });

  it('Red Team: fremde Freigabe, anonymisierter oder unbekannter Mandant, keine UUID → 404', async () => {
    m.rufe.mockImplementation(fibuMitFreigaben);
    for (const id of ['99999999-9999-4999-8999-999999999999', FREIGABE_ANONYM, 'kein-uuid']) {
      expect(await fehlerVon(fibuPrueferSeite(id)), id).toBe('NEXT_NOT_FOUND');
    }
    // Version 0 schreibt sich wie eine UUID, der Vertrag kennt sie nicht: keine Anfrage.
    m.rufe.mockClear();
    expect(await fehlerVon(fibuPrueferSeite('99999999-9999-0999-8999-999999999999'))).toBe(
      'NEXT_NOT_FOUND',
    );
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('Red Team: nennt fibu eine andere Freigabe als die der Seite, gibt es die Seite nicht', async () => {
    m.rufe.mockResolvedValue({
      daten: { grant: { ...EIGENE.grants[0], id: FREIGABE_ANONYM } },
      requestId: 'r',
    });
    expect(await fehlerVon(fibuPrueferSeite(FREIGABE))).toBe('NEXT_NOT_FOUND');
  });

  it('fibu nicht erreichbar: fester Hinweis statt 404', async () => {
    m.rufe.mockRejectedValue(new FibuNichtVerfuegbar('TRANSPORT'));
    expect(await fibuPrueferSeite(FREIGABE)).toEqual({
      ok: false,
      zustand: { art: 'NICHT_ERREICHBAR', requestId: null },
    });
  });

  it('Liste der eigenen Freigaben ohne anonymisierte oder unbekannte Mandanten', async () => {
    m.rufe.mockResolvedValue({ daten: EIGENE, requestId: 'r', status: 200 });
    const seite = (await fibuPrueferSeite()) as FibuPrueferSeite;
    const liste = await fibuPrueferFreigaben(seite);
    expect(liste).toEqual({ ok: true, daten: [EIGENE.grants[0]], requestId: null });
  });

  it('Modul aus: 404 statt „Kein Zugriff“, mit und ohne Freigabe (E3, K-R04)', async () => {
    m.rufe.mockResolvedValue({ daten: EIGENE, requestId: 'r', status: 200 });
    m.prueferAkteurTx.mockRejectedValue(new FibuAkteurVerweigert('NICHT_AKTIV'));
    expect(await fehlerVon(fibuPrueferSeite())).toBe('NEXT_NOT_FOUND');
    expect(await fehlerVon(fibuPrueferSeite(FREIGABE))).toBe('NEXT_NOT_FOUND');
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('Konto unzulässig (anderer Grund): weiter fester Zustand statt Daten', async () => {
    m.prueferAkteurTx.mockRejectedValue(new FibuAkteurVerweigert('PERSON_INAKTIV'));
    expect(await fibuPrueferSeite()).toEqual({
      ok: false,
      zustand: { art: 'KEIN_ZUGRIFF', neuAnmelden: false },
    });
  });

  it('Freigabe in fibu widerrufen (403 FREIGABE_NICHT_GUELTIG beim Lesen): 404 (E3, K-R04)', async () => {
    m.rufe.mockImplementation(fibuMitFreigaben);
    const seite = (await fibuPrueferSeite(FREIGABE)) as FibuPrueferSeite;
    m.rufe.mockRejectedValue(
      new FibuNichtBerechtigt({ status: 403, grund: 'FREIGABE_NICHT_GUELTIG' }),
    );
    expect(await fehlerVon(fibuLesen(seite, ENDPUNKTE.prueferJournalLesen))).toBe('NEXT_NOT_FOUND');
    expect(await fehlerVon(fibuLesenOptional(seite, ENDPUNKTE.prueferJournalLesen))).toBe(
      'NEXT_NOT_FOUND',
    );
    // Ein anderer Grund bleibt der feste Hinweis.
    m.rufe.mockRejectedValue(new FibuNichtBerechtigt({ status: 403, grund: 'RECHT_FEHLT' }));
    expect(await fibuLesen(seite, ENDPUNKTE.prueferJournalLesen)).toEqual({
      ok: false,
      zustand: { art: 'KEIN_ZUGRIFF', neuAnmelden: false, grund: 'RECHT_FEHLT' },
    });
  });
});

describe('fibuLesen', () => {
  async function mandantSeite() {
    return (await fibuMandantSeite(MANDANT)) as FibuMandantSeite;
  }

  // Seiten liegen außerhalb von /api/. Laut Vertrag darf die Gesamtprüfung 60 s dauern;
  // nginx bräche die Seite dann ab, statt dass sie „nicht erreichbar“ zeigt.
  describe('FP-A4-02: Wartezeit einer Seite', () => {
    const wartezeit = (nr: number) =>
      (m.rufe.mock.calls[nr]![1] as { zeitlimitMs?: number }).zeitlimitMs;

    it('endet vor dem Zeitlimit von nginx', () => {
      const vorlage = readFileSync(
        path.resolve(import.meta.dirname, '../../../../../../infra/nginx/taxtronik.conf.example'),
        'utf8',
      );
      const grenze = /^ {4}location \/ \{[^}]*?proxy_read_timeout (\d+)s;/m.exec(vorlage);
      expect(SEITE_WARTEZEIT_MS).toBeLessThan(Number(grenze![1]) * 1000);
    });

    it('gilt für alle Aufrufe der Seite zusammen', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
      try {
        const seite = (await fibuPortalSeite()) as FibuPortalSeite;
        expect(ENDPUNKTE.portalPruefungLesen.zeitlimitMs).toBe(60_000);
        await fibuLesen(seite, ENDPUNKTE.portalPruefungLesen);
        await fibuLesen(seite, ENDPUNKTE.portalUebersichtLesen);
        expect([0, 1].map(wartezeit)).toEqual([SEITE_WARTEZEIT_MS, undefined]);
        vi.setSystemTime(Date.now() + SEITE_WARTEZEIT_MS - STANDARD_ZEITLIMIT_MS / 2);
        await fibuLesen(seite, ENDPUNKTE.portalUebersichtLesen);
        expect(wartezeit(2)).toBe(STANDARD_ZEITLIMIT_MS / 2);
        vi.setSystemTime(Date.now() + STANDARD_ZEITLIMIT_MS);
        expect(await fibuLesen(seite, ENDPUNKTE.portalUebersichtLesen)).toEqual({
          ok: false,
          zustand: { art: 'NICHT_ERREICHBAR', requestId: null },
        });
        expect(m.rufe).toHaveBeenCalledTimes(3);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('setzt Mandant und Akteur aus der Seite', async () => {
    const seite = await mandantSeite();
    const ergebnis = await fibuLesen(seite, ENDPUNKTE.uebersichtLesen);
    expect(ergebnis).toEqual({ ok: true, daten: { ok: true }, requestId: 'r-1' });
    expect(m.rufe.mock.calls[0]![1]).toEqual({
      params: { mandantId: MANDANT },
      akteur: { ...AKTEUR, cli: { id: MANDANT } },
    });
  });

  it('Programmierfehler: Mandant aus der Eingabe, Aktion, Datei, falsche Seitenart', async () => {
    const seite = await mandantSeite();
    const faelle: Array<() => Promise<unknown>> = [
      () => fibuLesen(seite, ENDPUNKTE.uebersichtLesen, { params: { mandantId: ANONYM } as never }),
      () => fibuLesen(seite, ENDPUNKTE.stapelFestschreiben as never),
      () => fibuLesen(seite, ENDPUNKTE.portalBelegdateiLesen as never),
      () => fibuLesen(seite, ENDPUNKTE.prueferJournalLesen as never),
      () => fibuLesen(seite, ENDPUNKTE.arbeitslisteLesen),
    ];
    for (const fall of faelle) {
      await expect(fall()).rejects.toBeInstanceOf(Einbaufehler);
    }
    expect(m.rufe).not.toHaveBeenCalled();
  });

  // Schreibweise einer UUID, aber Version 0: Der Client verweigerte die Anfrage,
  // und statt 404 stand der Hinweis „Anfrage nicht möglich“ mit HTTP 200.
  it('FIBU-DIENST-001: Kennung, die der Vertrag nicht zulässt → notFound, auch ohne Dienst', async () => {
    const seite = await mandantSeite();
    const unmoeglich = '22222222-2222-0222-8222-222222222222';
    m.rufe.mockRejectedValue(new Error('nicht senden'));
    const stapel = { params: { stapelId: unmoeglich } };
    expect(await fehlerVon(fibuLesen(seite, ENDPUNKTE.stapelLesen, stapel))).toBe('NEXT_NOT_FOUND');
    expect(await fibuLesenOptional(seite, ENDPUNKTE.stapelLesen, stapel)).toMatchObject({
      ok: true,
      daten: null,
    });
    const portal = (await fibuPortalSeite()) as FibuPortalSeite;
    expect(
      await fehlerVon(
        fibuLesen(portal, ENDPUNKTE.portalEditorLesen, { query: { id: unmoeglich } }),
      ),
    ).toBe('NEXT_NOT_FOUND');
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('404 → notFound bzw. null; 403 → kein Zugriff, ohne Text des Dienstes', async () => {
    const seite = await mandantSeite();
    m.rufe.mockRejectedValue(new FibuNichtGefunden({ status: 404, requestId: 'r-2' }));
    expect(await fehlerVon(fibuLesen(seite, ENDPUNKTE.uebersichtLesen))).toBe('NEXT_NOT_FOUND');
    expect(await fibuLesenOptional(seite, ENDPUNKTE.uebersichtLesen)).toEqual({
      ok: true,
      daten: null,
      requestId: 'r-2',
    });
    m.rufe.mockRejectedValue(
      new FibuNichtBerechtigt({ status: 403, grund: 'RECHT_FEHLT', meldung: 'Text des Dienstes' }),
    );
    const ergebnis = await fibuLesen(seite, ENDPUNKTE.uebersichtLesen);
    expect(ergebnis).toEqual({
      ok: false,
      zustand: { art: 'KEIN_ZUGRIFF', neuAnmelden: false, grund: 'RECHT_FEHLT' },
    });
  });
});
