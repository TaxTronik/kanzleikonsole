// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: FIBU-DIENST-001
// F5 (ADR 0016): Aktions-Helfer (server/fibu/aktion.ts) mit dem echten Ablauf
// von staffAction/portalAction (createActionRunner), gebunden an ein gemocktes
// Gate. Geprüft: Gate-Optionen, Akteur, erneute Anmeldung und Vorbereitung in
// EINER Transaktion, Dienstaufruf danach, Bindung von Mandant und Akteur, `stp`
// nur am Endpunkt, der sie laut Vertrag verlangt, und nur einmal
// (Vertragsregel FIBU-POST-STEPUP-001), Revalidierung nur des fibu-Bereichs,
// Fehlerabbildung (STEP_UP_REQUIRED auch bei 403 ERNEUTE_ANMELDUNG).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  reihenfolge: [] as string[],
  guardOptionen: [] as unknown[],
  rufe: vi.fn(),
  kanzleiAkteurTx: vi.fn(),
  portalAkteurTx: vi.fn(),
  erneuteAnmeldungTx: vi.fn(),
  revalidate: vi.fn(),
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
  tx: { marker: 'tx' },
}));

vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => {
    m.reihenfolge.push(`revalidate:${args.join(',')}`);
    m.revalidate(...args);
  },
}));
vi.mock('@/server/actions/staff-action', async () => {
  const { createActionRunner } = await import('@/server/actions/action-runner');
  return {
    staffAction: createActionRunner(async (opts?: unknown) => {
      m.guardOptionen.push(opts);
      return { ok: true, session: STAFF_SESSION, ctx: STAFF_CTX, tenantId: TENANT, staffId: STAFF };
    }),
  };
});
vi.mock('@/server/actions/portal-action', async () => {
  const { createActionRunner } = await import('@/server/actions/action-runner');
  return {
    portalAction: createActionRunner(async (opts?: unknown) => {
      m.guardOptionen.push(opts);
      return {
        ok: true,
        session: PORTAL_SESSION,
        ctx: PORTAL_CTX,
        tenantId: TENANT,
        contactId: KONTAKT,
        clientId: MANDANT,
      };
    }),
  };
});
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (ctx: unknown, fn: (tx: unknown) => unknown) => {
    m.reihenfolge.push(`tx:start:${(ctx as { actorType: string }).actorType}`);
    try {
      return await fn(m.tx);
    } finally {
      m.reihenfolge.push('tx:ende');
    }
  },
}));
vi.mock('../dienst', async (original) => ({
  ...(await original<typeof import('../dienst')>()),
  fibuClient: () => ({
    rufe: async (...args: unknown[]) => {
      m.reihenfolge.push('rufe');
      return m.rufe(...args);
    },
  }),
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
  portalAkteurTx: async (...args: unknown[]) => {
    m.reihenfolge.push('portalAkteurTx');
    return m.portalAkteurTx(...args);
  },
}));
vi.mock('../erneute-anmeldung', () => ({
  erneuteAnmeldungTx: async (...args: unknown[]) => {
    m.reihenfolge.push('erneuteAnmeldungTx');
    return m.erneuteAnmeldungTx(...args);
  },
}));

import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  FibuKonflikt,
  FibuNichtBerechtigt,
  FibuNichtVerfuegbar,
  STANDARD_ZEITLIMIT_MS,
} from '@taxtronik/fibu-client';
import { ENDPUNKTE, type Endpunkt } from '@taxtronik/fibu-contract';
import { UNEXPECTED_ACTION_ERROR } from '@/server/actions/to-action-error';
import { StepUpRequiredError } from '@/server/auth/step-up-grant';
import { AKTION_WARTEZEIT_MS } from '@/server/dienstanbindung/aktion';
import { FibuAkteurVerweigert } from '../akteur';
import { fibuKanzleiAktion, type FibuDienst } from '../aktion';
import { fibuPortalAktion } from '../portal-aktion';
import { FIBU_AKTION_TEXTE, FIBU_KEIN_RECHT, FIBU_KONFLIKT_TEXTE } from '../zustand';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const FREMD = '44444444-4444-4444-8444-444444444444';
const KONTAKT = '55555555-5555-4555-8555-555555555555';
const STAPEL = '66666666-6666-4666-8666-666666666666';
const GRANT = '77777777-7777-4777-8777-777777777777';
const STAFF_SESSION = { user: { tenantId: TENANT, staffId: STAFF } };
const STAFF_CTX = { tenantId: TENANT, actorId: STAFF, actorType: 'STAFF' };
const PORTAL_SESSION = { user: { tenantId: TENANT, contactId: KONTAKT, clientId: MANDANT } };
const PORTAL_CTX = { tenantId: TENANT, actorId: KONTAKT, actorType: 'CLIENT_CONTACT' };
const AKTEUR = {
  tnt: TENANT,
  sub: STAFF,
  knd: 'KANZLEI',
  nam: 'Anna Muster',
  rechte: ['buchen', 'festschreiben'],
  ltg: false,
  cli: { id: MANDANT },
};
const STP = { akt: 'FIBU_BATCH_POST', gid: GRANT, zt: 1_800_000_000 };
const PORTAL_AKTEUR = {
  tnt: TENANT,
  sub: KONTAKT,
  knd: 'MANDANT',
  nam: 'Kim',
  cli: { id: MANDANT },
};
/** Programmierfehler: das zentrale Mapping zeigt nur den festen Text. */
const UNERWARTET = { ok: false, error: UNEXPECTED_ACTION_ERROR };
const FESTGESCHRIEBEN = {
  daten: { status: 'POSTED', version: 4, selfApproved: false, taxFactCount: 1, journalNumbers: 1 },
  requestId: 'r',
  status: 200,
};

/** Aufruf ohne die Eingaben, die der Typ des Endpunkts verlangt: Hier zählt nur der Rahmen. */
const ohneEingabe = (dienst: FibuDienst, endpunkt: Endpunkt) =>
  (dienst.rufe as (endpunkt: Endpunkt) => Promise<unknown>)(endpunkt);

beforeEach(() => {
  vi.clearAllMocks();
  m.reihenfolge.length = 0;
  m.guardOptionen.length = 0;
  m.kanzleiAkteurTx.mockResolvedValue(AKTEUR);
  m.portalAkteurTx.mockResolvedValue(PORTAL_AKTEUR);
  m.erneuteAnmeldungTx.mockImplementation(async (_tx, _g, akteur: object, akt: string) => ({
    ...akteur,
    stp: { ...STP, akt },
  }));
  m.rufe.mockResolvedValue(FESTGESCHRIEBEN);
});

function festschreiben(opts: { erneuteAnmeldung?: 'FIBU_BATCH_POST' | 'FIBU_EXPORT' | null } = {}) {
  return fibuKanzleiAktion({
    mandantId: MANDANT,
    ...(opts.erneuteAnmeldung === null
      ? {}
      : { erneuteAnmeldung: opts.erneuteAnmeldung ?? 'FIBU_BATCH_POST' }),
    vorbereiten: async (tx, k) => {
      m.reihenfolge.push('vorbereiten');
      expect(tx).toBe(m.tx);
      expect(k.akteur).toBe(AKTEUR);
      expect(k.mandantId).toBe(MANDANT);
      return { expectedVersion: 3 };
    },
    aufruf: async (dienst, _daten, body) => {
      const { daten } = await dienst.rufe(ENDPUNKTE.stapelFestschreiben, {
        params: { stapelId: STAPEL },
        body,
      });
      return { version: (daten as { version: number }).version };
    },
  });
}

describe('fibuKanzleiAktion', () => {
  it('Gate mit Modul fibu; Akteur, erneute Anmeldung und Vorbereitung in einer Transaktion, Aufruf danach', async () => {
    expect(await festschreiben()).toEqual({ ok: true, version: 4 });
    expect(m.guardOptionen).toEqual([{ module: 'fibu' }]);
    expect(m.reihenfolge).toEqual([
      'tx:start:STAFF',
      'assertFibuAktivTx',
      'kanzleiAkteurTx',
      'erneuteAnmeldungTx',
      'vorbereiten',
      'tx:ende',
      'rufe',
      `revalidate:/staff/clients/${MANDANT}/fibu,layout`,
      'revalidate:/staff/fibu,layout',
    ]);
    expect(m.kanzleiAkteurTx).toHaveBeenCalledWith(m.tx, STAFF_SESSION, { mandantId: MANDANT });
    expect(m.erneuteAnmeldungTx).toHaveBeenCalledWith(
      m.tx,
      expect.objectContaining({ staffId: STAFF }),
      AKTEUR,
      'FIBU_BATCH_POST',
    );
    expect(m.rufe.mock.calls[0]![0]).toBe(ENDPUNKTE.stapelFestschreiben);
    expect(m.rufe.mock.calls[0]![1]).toEqual({
      params: { stapelId: STAPEL, mandantId: MANDANT },
      zeitlimitMs: expect.any(Number),
      body: { expectedVersion: 3 },
      akteur: { ...AKTEUR, stp: STP },
    });
  });

  it('Mandant und Akteur kommen aus der Aktion, nicht aus der Eingabe', async () => {
    await fibuKanzleiAktion({
      mandantId: MANDANT,
      aufruf: async (dienst) => {
        await dienst.rufe(ENDPUNKTE.stapelEinreichen, {
          params: { stapelId: STAPEL, mandantId: FREMD } as never,
          body: {},
        });
      },
    });
    expect(m.rufe.mock.calls[0]![1]).toEqual({
      params: { stapelId: STAPEL, mandantId: MANDANT },
      zeitlimitMs: expect.any(Number),
      body: {},
      akteur: AKTEUR,
    });
  });

  it('gibt stp nur an den Endpunkt, der sie verlangt, und nur einmal', async () => {
    const ergebnis = await fibuKanzleiAktion({
      mandantId: MANDANT,
      erneuteAnmeldung: 'FIBU_BATCH_POST',
      aufruf: async (dienst) => {
        await dienst.rufe(ENDPUNKTE.stapelEinreichen, { params: { stapelId: STAPEL }, body: {} });
        await dienst.rufe(ENDPUNKTE.stapelFestschreiben, {
          params: { stapelId: STAPEL },
          body: {},
        });
        await dienst.rufe(ENDPUNKTE.stapelFestschreiben, {
          params: { stapelId: STAPEL },
          body: {},
        });
      },
    });
    expect(
      m.rufe.mock.calls.map((c) => (c[1] as { akteur: { stp?: unknown } }).akteur.stp),
    ).toEqual([undefined, STP]);
    // Zweiter Aufruf mit stp: Programmierfehler, nichts gesendet.
    expect(ergebnis).toEqual(UNERWARTET);
  });

  it('Programmierfehler: stp-Endpunkt ohne oder mit falscher erneuter Anmeldung wird nicht gesendet', async () => {
    for (const erneuteAnmeldung of [null, 'FIBU_EXPORT'] as const) {
      m.rufe.mockClear();
      const fehler = await festschreiben({ erneuteAnmeldung }).catch((e: unknown) => e);
      expect(m.rufe).not.toHaveBeenCalled();
      // Der zentrale Runner bildet unbekannte Fehler fest ab (nie den Text des Einbaufehlers).
      expect(fehler).toEqual(UNERWARTET);
      expect(JSON.stringify(fehler)).not.toContain('fibu-aktion');
    }
  });

  it('löst die erneute Anmeldung nur ein, wenn die Aktion sie (für ihre Daten) verlangt', async () => {
    await fibuKanzleiAktion({
      mandantId: MANDANT,
      erneuteAnmeldung: () => null,
      aufruf: async (dienst) => {
        await dienst.rufe(ENDPUNKTE.stapelEinreichen, { params: { stapelId: STAPEL }, body: {} });
      },
    });
    expect(m.erneuteAnmeldungTx).not.toHaveBeenCalled();
    expect(m.log.warn).not.toHaveBeenCalled();
  });

  it('warnt, wenn eine eingelöste erneute Anmeldung an keinen Aufruf ging', async () => {
    await fibuKanzleiAktion({
      mandantId: MANDANT,
      erneuteAnmeldung: 'FIBU_BATCH_POST',
      aufruf: async (dienst) => {
        await dienst.rufe(ENDPUNKTE.stapelEinreichen, { params: { stapelId: STAPEL }, body: {} });
      },
    });
    expect(m.log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ component: 'fibu-aktion', stpAktion: 'FIBU_BATCH_POST' }),
      expect.any(String),
    );
  });

  it('ohne Mandant nur kanzleiweite Endpunkte; Portal- und Systemendpunkte nie', async () => {
    m.kanzleiAkteurTx.mockResolvedValue({ ...AKTEUR, cli: undefined });
    const kanzleiweit = await fibuKanzleiAktion({
      mandantId: null,
      aufruf: async (dienst) => {
        await dienst.rufe(ENDPUNKTE.stapelEinreichen, { params: { stapelId: STAPEL }, body: {} });
      },
    });
    expect(kanzleiweit).toEqual(UNERWARTET);
    m.kanzleiAkteurTx.mockResolvedValue(AKTEUR);
    for (const endpunkt of [ENDPUNKTE.portalUebersichtLesen, ENDPUNKTE.abholungBestaetigen]) {
      const ergebnis = await fibuKanzleiAktion({
        mandantId: MANDANT,
        aufruf: async (dienst) => {
          await dienst.rufe(endpunkt as never, {} as never);
        },
      });
      expect(ergebnis).toEqual(UNERWARTET);
    }
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('fehlende erneute Anmeldung → STEP_UP_REQUIRED, kein Aufruf', async () => {
    m.erneuteAnmeldungTx.mockRejectedValue(new StepUpRequiredError('FIBU_BATCH_POST'));
    expect(await festschreiben()).toEqual({
      ok: false,
      error:
        'Bitte bestätigen Sie „Buchungsstapel festschreiben“ erneut mit Ihrem Anmeldeverfahren.',
      errorCode: 'STEP_UP_REQUIRED',
    });
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('bildet Fehler über feste Texte ab', async () => {
    const faelle: Array<[unknown, object]> = [
      [
        new FibuAkteurVerweigert('KEIN_MANDANTENZUGRIFF'),
        { error: FIBU_AKTION_TEXTE.keinZugriff, errorCode: 'FORBIDDEN' },
      ],
      [
        new FibuAkteurVerweigert('SITZUNG_VERALTET'),
        { error: FIBU_AKTION_TEXTE.neuAnmelden, errorCode: 'UNAUTHORIZED' },
      ],
      [
        new FibuNichtBerechtigt({ status: 403, grund: 'VIER_AUGEN', meldung: 'Text des Dienstes' }),
        { error: FIBU_KEIN_RECHT.VIER_AUGEN, errorCode: 'FORBIDDEN' },
      ],
      [
        new FibuNichtBerechtigt({ status: 403, grund: 'ERNEUTE_ANMELDUNG' }),
        { error: FIBU_KEIN_RECHT.ERNEUTE_ANMELDUNG, errorCode: 'STEP_UP_REQUIRED' },
      ],
      [
        new FibuKonflikt({ status: 409, konflikt: 'NICHT_AUSGEGLICHEN', meldung: 'Text' }),
        {
          error: FIBU_KONFLIKT_TEXTE.NICHT_AUSGEGLICHEN,
          errorCode: 'CONFLICT',
          konflikt: 'NICHT_AUSGEGLICHEN',
        },
      ],
      [
        new FibuNichtVerfuegbar('ZEITLIMIT'),
        { error: FIBU_AKTION_TEXTE.unklar, errorCode: 'INTERNAL_ERROR' },
      ],
      [
        // Ohne Umschlag des Dienstes, also von einem Proxy (FP-A4-02).
        new FibuNichtVerfuegbar('STATUS', { status: 503 }),
        { error: FIBU_AKTION_TEXTE.unklar, errorCode: 'INTERNAL_ERROR' },
      ],
      [
        new FibuNichtVerfuegbar('INTERN', { status: 500 }),
        { error: FIBU_AKTION_TEXTE.dienstfehler, errorCode: 'INTERNAL_ERROR' },
      ],
      [
        new FibuNichtVerfuegbar('BREAKER'),
        { error: FIBU_AKTION_TEXTE.nichtErreichbar, errorCode: 'INTERNAL_ERROR' },
      ],
    ];
    for (const [fehler, erwartet] of faelle) {
      m.rufe.mockRejectedValueOnce(fehler);
      const ergebnis = await festschreiben();
      expect(ergebnis).toEqual({ ok: false, ...erwartet });
      expect(JSON.stringify(ergebnis)).not.toContain('Text');
    }
    expect(m.revalidate).not.toHaveBeenCalled();
  });

  it('FP-A4-02: Scheitert schon das Lesen vor dem Schreiben, ist nichts offen; danach schon', async () => {
    const lesenUndSchreiben = (reihenfolge: ReadonlyArray<'belegeLesen' | 'stapelAnlegen'>) =>
      fibuKanzleiAktion({
        mandantId: MANDANT,
        aufruf: async (dienst) => {
          for (const name of reihenfolge) await ohneEingabe(dienst, ENDPUNKTE[name]);
        },
      });
    const fehler = new FibuNichtVerfuegbar('INTERN', { status: 500 });
    m.rufe.mockRejectedValueOnce(fehler);
    expect(await lesenUndSchreiben(['belegeLesen', 'stapelAnlegen'])).toMatchObject({
      error: FIBU_AKTION_TEXTE.nichtErreichbar,
    });
    expect(m.rufe).toHaveBeenCalledTimes(1);
    m.rufe.mockResolvedValueOnce({ daten: {} }).mockRejectedValueOnce(fehler);
    expect(await lesenUndSchreiben(['stapelAnlegen', 'belegeLesen'])).toMatchObject({
      error: FIBU_AKTION_TEXTE.dienstfehler,
    });
  });
});

describe('fibuKanzleiAktion mit nurLesen (Belegsuche der Werkbank)', () => {
  const suche = (name: 'belegeLesen' | 'stapelAnlegen', nurLesen = true) =>
    fibuKanzleiAktion({
      mandantId: MANDANT,
      nurLesen,
      aufruf: async (dienst) => {
        await ohneEingabe(dienst, ENDPUNKTE[name]);
      },
    });

  it('liest für den Mandanten der Aktion und lädt die Seite nicht neu', async () => {
    expect(await suche('belegeLesen')).toEqual({ ok: true });
    expect(m.rufe.mock.calls[0]![1]).toMatchObject({ params: { mandantId: MANDANT } });
    expect(m.reihenfolge.filter((schritt) => schritt.startsWith('revalidate:'))).toEqual([]);
  });

  it('erreicht keinen schreibenden Endpunkt', async () => {
    expect(await suche('stapelAnlegen')).toEqual(UNERWARTET);
    expect(m.rufe).not.toHaveBeenCalled();
  });

  it('meldet einen Ausfall als „nicht erreichbar“, nicht als offenen Ausgang', async () => {
    m.rufe.mockRejectedValueOnce(new FibuNichtVerfuegbar('ZEITLIMIT'));
    expect(await suche('belegeLesen')).toMatchObject({
      ok: false,
      error: FIBU_AKTION_TEXTE.nichtErreichbar,
    });
  });
});

describe('fibuPortalAktion', () => {
  it('Gate mit Modul fibu, Portal-Akteur, Mandant nur aus der Sitzung, Revalidierung des Portals', async () => {
    const ergebnis = await fibuPortalAktion({
      shownClientId: MANDANT,
      aufruf: async (dienst) => {
        const { daten } = await dienst.rufe(ENDPUNKTE.portalUebersichtLesen, {
          params: { mandantId: FREMD } as never,
        });
        return { stand: daten !== undefined };
      },
    });
    expect(ergebnis).toEqual({ ok: true, stand: true });
    expect(m.guardOptionen).toEqual([{ module: 'fibu', shownClientId: MANDANT }]);
    expect(m.rufe.mock.calls[0]![1]).toEqual({
      params: { mandantId: MANDANT },
      akteur: PORTAL_AKTEUR,
    });
    expect(m.reihenfolge).toEqual([
      'tx:start:CLIENT_CONTACT',
      'assertFibuAktivTx',
      'portalAkteurTx',
      'tx:ende',
      'rufe',
      'revalidate:/portal/taxone,layout',
    ]);
  });

  it('K-N01: ein fehlender angezeigter Mandant geht als `null` ans Gate, nicht als „kein Abgleich“', async () => {
    await fibuPortalAktion({ shownClientId: undefined as never, aufruf: async () => ({}) });
    expect(m.guardOptionen).toEqual([{ module: 'fibu', shownClientId: null }]);
  });

  // FP-A4-02: Der Druck eines Belegs läuft beim Dienst länger als zehn Sekunden.
  // Bricht die Konsole früher ab, weiß der Mandant nicht, ob die Rechnung
  // ausgestellt ist, und stellt sie noch einmal aus. Wartet sie länger als nginx,
  // kommt ihre Meldung nicht an.
  const wartezeit = (nr: number) =>
    (m.rufe.mock.calls[nr]![1] as { zeitlimitMs?: number }).zeitlimitMs ??
    (m.rufe.mock.calls[nr]![0] as { zeitlimitMs: number | null }).zeitlimitMs ??
    STANDARD_ZEITLIMIT_MS;

  it('FP-A4-02: die Aktion antwortet vor dem Zeitlimit von nginx', () => {
    const vorlage = readFileSync(
      path.resolve(import.meta.dirname, '../../../../../../infra/nginx/taxtronik.conf.example'),
      'utf8',
    );
    const seiten = [...vorlage.matchAll(/^ {4}location \/ \{[^}]*?proxy_read_timeout (\d+)s;/gm)];
    // Kanzlei und Portal haben je einen eigenen Server-Block.
    expect(seiten).toHaveLength(2);
    // Danach darf noch ein Aufruf mit der Vorgabe des Clients folgen (Stand nachlesen).
    for (const [, sekunden] of seiten) {
      expect(AKTION_WARTEZEIT_MS + STANDARD_ZEITLIMIT_MS).toBeLessThan(Number(sekunden) * 1000);
    }
  });

  it('FP-A4-02: mehrere Aufrufe einer Aktion teilen sich die Wartezeit', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
    try {
      m.rufe.mockImplementation(async () => {
        vi.setSystemTime(Date.now() + 9_000);
        return { daten: {}, requestId: null, status: 200 };
      });
      await fibuPortalAktion({
        shownClientId: MANDANT,
        aufruf: async (dienst) => {
          await dienst.rufe(ENDPUNKTE.portalEntwurfSpeichern, { body: {} });
          await ohneEingabe(dienst, ENDPUNKTE.portalBelegAusstellen);
          vi.setSystemTime(Date.now() + 60_000);
          await ohneEingabe(dienst, ENDPUNKTE.portalEditorLesen);
        },
      });
      expect([0, 1, 2].map(wartezeit)).toEqual([10_000, 36_000, 10_000]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('FP-A4-02: auch das Zeitlimit des Registers endet vor dem von nginx', async () => {
    await fibuKanzleiAktion({
      mandantId: MANDANT,
      aufruf: async (dienst) => {
        await dienst.rufe(ENDPUNKTE.stapelEinreichen, { params: { stapelId: STAPEL }, body: {} });
      },
    });
    expect(ENDPUNKTE.stapelEinreichen.zeitlimitMs).toBe(60_000);
    expect(wartezeit(0)).toBeLessThanOrEqual(AKTION_WARTEZEIT_MS);
    expect(wartezeit(0)).toBeGreaterThan(AKTION_WARTEZEIT_MS - 5_000);
  });

  it.each([
    'portalBelegAusstellen',
    'portalRechnungStornieren',
    'portalMonatVorbereiten',
    'portalEntwuerfeAusstellen',
    'portalFahrtabrechnungAusstellen',
    'portalDesignSpeichern',
    'portalLogoSpeichern',
  ] as const)('FP-A4-02: %s wartet auf den Druck bis zu 45 Sekunden', async (name) => {
    const ergebnis = await fibuPortalAktion({
      shownClientId: MANDANT,
      aufruf: async (dienst) => {
        await ohneEingabe(dienst, ENDPUNKTE[name]);
      },
    });
    expect(ergebnis).toEqual({ ok: true });
    expect(m.rufe.mock.calls[0]![0]).toBe(ENDPUNKTE[name]);
    expect(wartezeit(0)).toBeLessThanOrEqual(AKTION_WARTEZEIT_MS);
    expect(wartezeit(0)).toBeGreaterThan(AKTION_WARTEZEIT_MS - 5_000);
  });

  // f8-2: Suchen und Blättern läuft über Aktionen, ändert aber nichts.
  describe('nurLesen', () => {
    const suche = (name: 'portalKundenLesen' | 'portalKundeSpeichern') =>
      fibuPortalAktion({
        shownClientId: MANDANT,
        nurLesen: true,
        aufruf: async (dienst) => {
          await ohneEingabe(dienst, ENDPUNKTE[name]);
        },
      });

    it('liest für die Sitzung und lädt die Seite nicht neu', async () => {
      expect(await suche('portalKundenLesen')).toEqual({ ok: true });
      expect(m.rufe.mock.calls[0]![1]).toMatchObject({
        params: { mandantId: MANDANT },
        akteur: PORTAL_AKTEUR,
      });
      expect(m.reihenfolge.filter((schritt) => schritt.startsWith('revalidate:'))).toEqual([]);
    });

    it('erreicht keinen schreibenden Endpunkt', async () => {
      expect(await suche('portalKundeSpeichern')).toEqual(UNERWARTET);
      expect(m.rufe).not.toHaveBeenCalled();
    });

    it('ein Ausfall ist „nicht erreichbar“, kein offener Ausgang', async () => {
      const ausfall = () => m.rufe.mockRejectedValueOnce(new FibuNichtVerfuegbar('ZEITLIMIT'));
      ausfall();
      const gelesen = await suche('portalKundenLesen');
      ausfall();
      const geschrieben = await fibuPortalAktion({
        shownClientId: MANDANT,
        aufruf: async (dienst) => {
          await ohneEingabe(dienst, ENDPUNKTE.portalKundeSpeichern);
        },
      });
      expect(gelesen).toMatchObject({ ok: false, error: FIBU_AKTION_TEXTE.nichtErreichbar });
      expect(geschrieben).toMatchObject({ ok: false, error: FIBU_AKTION_TEXTE.unklar });
    });
  });

  it('scheitert ein späterer Schritt, zeigt die Seite trotzdem, was fibu schon angenommen hat', async () => {
    const speichernUndAusstellen = () =>
      fibuPortalAktion({
        shownClientId: MANDANT,
        aufruf: async (dienst) => {
          await dienst.rufe(ENDPUNKTE.portalEntwurfSpeichern, { body: {} });
          await ohneEingabe(dienst, ENDPUNKTE.portalBelegAusstellen);
        },
      });
    const fehler = new FibuKonflikt({ status: 409, konflikt: 'NICHT_AUSGEGLICHEN' });
    m.rufe.mockResolvedValueOnce({ daten: {} }).mockRejectedValueOnce(fehler);
    expect(await speichernUndAusstellen()).toMatchObject({ ok: false });
    expect(m.revalidate).toHaveBeenCalledWith('/portal/taxone', 'layout');
    m.revalidate.mockClear();
    m.rufe.mockRejectedValueOnce(fehler);
    expect(await speichernUndAusstellen()).toMatchObject({ ok: false });
    expect(m.revalidate).not.toHaveBeenCalled();
  });

  it('erreicht keine Kanzlei-Endpunkte', async () => {
    const ergebnis = await fibuPortalAktion({
      shownClientId: MANDANT,
      aufruf: async (dienst) => {
        await dienst.rufe(ENDPUNKTE.stapelEinreichen, { params: { stapelId: STAPEL }, body: {} });
      },
    });
    expect(ergebnis).toEqual(UNERWARTET);
    expect(m.rufe).not.toHaveBeenCalled();
  });
});
