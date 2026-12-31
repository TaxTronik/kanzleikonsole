// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: FIBU-DIENST-001
// F5 (ADR 0016): Route-Handler-Einstiege (server/fibu/route.ts). Prüfkette
// mit festen HTTP-Antworten: ohne Sitzung 401, fremder/unbekannter Mandant,
// kein Zugriff, Modul aus, Dienst nicht konfiguriert oder inaktiv 404 (keine
// Existenz verraten), veraltete Sitzung 401; Lesen nur passender GET-Endpunkte
// mit dem Mandanten der Route; Fehler des Dienstes ohne dessen Texte.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  staffSession: null as unknown,
  portalSession: null as unknown,
  module: { fibu: true } as Record<string, boolean>,
  konfiguriert: true,
  aktiv: true,
  zugriff: true,
  mandant: true as boolean,
  rufe: vi.fn(),
  holeDatei: vi.fn(),
  kanzleiAkteurTx: vi.fn(),
  portalAkteurTx: vi.fn(),
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.staffSession,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.portalSession }));
vi.mock('@/server/auth/rbac', () => ({
  canAccessClientTx: async () => m.zugriff,
  accessibleClientsWhereFor: vi.fn(),
  isStaffAdmin: () => false,
}));
vi.mock('@/server/settings/modules', () => ({
  readModules: async () => m.module,
  readModulesTx: async () => m.module,
}));
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn({ client: { findFirst: async () => (m.mandant ? { id: MANDANT } : null) } }),
}));
vi.mock('../dienst', async (original) => ({
  ...(await original<typeof import('../dienst')>()),
  fibuKonfiguriert: () => m.konfiguriert,
  fibuAktivTx: async () => m.aktiv,
  fibuClient: () => (m.konfiguriert ? { rufe: m.rufe, holeDatei: m.holeDatei } : null),
}));
vi.mock('../akteur', async (original) => ({
  ...(await original<typeof import('../akteur')>()),
  kanzleiAkteurTx: (...args: unknown[]) => m.kanzleiAkteurTx(...args),
  portalAkteurTx: (...args: unknown[]) => m.portalAkteurTx(...args),
}));

import {
  FibuKonflikt,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
  FibuUngueltig,
} from '@taxtronik/fibu-client';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { PROFILE_SWITCHED } from '@/lib/shown-client';
import { Einbaufehler } from '@/server/dienstanbindung/anbindung';
import { FibuAkteurVerweigert } from '../akteur';
import { fibuMandantRoute, fibuRouteDatei, fibuRouteLesen } from '../route';
import { fibuPortalRoute } from '../portal-route';
import type { FibuRoute } from '../routenabruf';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const FREMD = '44444444-4444-4444-8444-444444444444';
const KONTAKT = '55555555-5555-4555-8555-555555555555';
const AKTEUR = {
  tnt: TENANT,
  sub: STAFF,
  knd: 'KANZLEI',
  nam: 'Anna Muster',
  rechte: [],
  ltg: false,
};

async function antwort(ergebnis: { ok: boolean; antwort?: Response }) {
  expect(ergebnis.ok).toBe(false);
  const r = ergebnis.antwort!;
  return { status: r.status, body: (await r.json()) as Record<string, unknown>, kopf: r.headers };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.staffSession = { user: { tenantId: TENANT, staffId: STAFF } };
  m.portalSession = { user: { tenantId: TENANT, contactId: KONTAKT, clientId: MANDANT } };
  m.module = { fibu: true };
  m.konfiguriert = true;
  m.aktiv = true;
  m.zugriff = true;
  m.mandant = true;
  m.kanzleiAkteurTx.mockImplementation(async (_tx, _s, opts: { mandantId: string }) => ({
    ...AKTEUR,
    cli: { id: opts.mandantId },
  }));
  m.portalAkteurTx.mockResolvedValue({
    ...AKTEUR,
    knd: 'MANDANT',
    sub: KONTAKT,
    cli: { id: MANDANT },
  });
  m.rufe.mockResolvedValue({ daten: { x: 1 }, requestId: 'r-1', status: 200 });
});

describe('fibuMandantRoute', () => {
  it('liefert Route mit geprüftem Mandanten (kanonisch klein) und Akteur', async () => {
    const route = await fibuMandantRoute(MANDANT.toUpperCase());
    expect(route).toMatchObject({
      ok: true,
      art: 'MANDANT',
      mandantId: MANDANT,
      akteur: { cli: { id: MANDANT } },
    });
  });

  it('401 ohne Sitzung, 404 ohne Hinweis auf Existenz in allen übrigen Fällen', async () => {
    m.staffSession = null;
    expect((await antwort(await fibuMandantRoute(MANDANT))).status).toBe(401);
    m.staffSession = { user: { tenantId: TENANT, staffId: STAFF } };
    const faelle: Array<() => void> = [
      () => undefined, // ungültige ID (unten)
      () => (m.module = { fibu: false }),
      () => (m.konfiguriert = false),
      () => (m.mandant = false),
      () => (m.zugriff = false),
      () => (m.aktiv = false),
      () => m.kanzleiAkteurTx.mockRejectedValue(new FibuAkteurVerweigert('KONTOART')),
    ];
    for (const [index, vorbereiten] of faelle.entries()) {
      vorbereiten();
      const id = index === 0 ? 'kein-uuid' : MANDANT;
      const { status, body, kopf } = await antwort(await fibuMandantRoute(id));
      expect(status, String(index)).toBe(404);
      expect(body).toEqual({ error: 'not_found', message: 'Nicht gefunden.' });
      expect(kopf.get('cache-control')).toBe('private, no-store');
      m.module = { fibu: true };
      m.konfiguriert = true;
      m.mandant = true;
      m.zugriff = true;
      m.aktiv = true;
      m.kanzleiAkteurTx.mockReset();
    }
  });

  it('veraltete Sitzung → 401 „neu anmelden“', async () => {
    m.kanzleiAkteurTx.mockRejectedValue(new FibuAkteurVerweigert('SITZUNG_VERALTET'));
    expect(await antwort(await fibuMandantRoute(MANDANT))).toMatchObject({
      status: 401,
      body: { error: 'session_stale' },
    });
  });
});

describe('fibuPortalRoute', () => {
  it('Mandant nur aus der Sitzung; ohne Sitzung 401, Modul aus 404', async () => {
    expect(await fibuPortalRoute(MANDANT)).toMatchObject({
      ok: true,
      art: 'PORTAL',
      mandantId: MANDANT,
    });
    m.module = { fibu: false };
    expect((await antwort(await fibuPortalRoute(MANDANT))).status).toBe(404);
    m.portalSession = null;
    expect((await antwort(await fibuPortalRoute(MANDANT))).status).toBe(401);
  });

  it('K-N01: Seite zeigt einen anderen Mandanten als die Sitzung → 409 vor jedem Zugriff', async () => {
    for (const angezeigt of [FREMD, '', ` ${MANDANT}`, undefined as never]) {
      expect(await antwort(await fibuPortalRoute(angezeigt))).toMatchObject({
        status: 409,
        body: { error: 'profile_switched', message: PROFILE_SWITCHED },
      });
    }
    expect(m.portalAkteurTx).not.toHaveBeenCalled();
    // Ohne Sitzung bleibt es bei 401; die Antwort verrät nichts über das Profil.
    m.portalSession = null;
    expect((await antwort(await fibuPortalRoute(FREMD))).status).toBe(401);
  });
});

describe('fibuRouteLesen und fibuRouteDatei', () => {
  async function kanzleiRoute() {
    return (await fibuMandantRoute(MANDANT)) as FibuRoute;
  }

  it('liest nur mit dem Mandanten der Route', async () => {
    const route = await kanzleiRoute();
    expect(
      await fibuRouteLesen(route, ENDPUNKTE.uebersichtLesen, {
        params: { mandantId: FREMD } as never,
      }),
    ).toEqual({ ok: true, daten: { x: 1 }, requestId: 'r-1' });
    expect(m.rufe.mock.calls[0]![1]).toEqual({
      params: { mandantId: MANDANT },
      akteur: route.akteur,
    });
  });

  it('Programmierfehler: Aktion, kanzleiweit, falsche Art, Datei über JSON und umgekehrt', async () => {
    const route = await kanzleiRoute();
    const portal = (await fibuPortalRoute(MANDANT)) as FibuRoute;
    const faelle: Array<() => Promise<unknown>> = [
      () => fibuRouteLesen(route, ENDPUNKTE.stapelFestschreiben as never),
      () => fibuRouteLesen(route, ENDPUNKTE.arbeitslisteLesen as never),
      () => fibuRouteLesen(route, ENDPUNKTE.portalUebersichtLesen as never),
      () => fibuRouteLesen(portal, ENDPUNKTE.uebersichtLesen as never),
      () => fibuRouteLesen(portal, ENDPUNKTE.portalBelegdateiLesen as never),
      () => fibuRouteDatei(portal, ENDPUNKTE.portalUebersichtLesen as never),
      () => fibuRouteDatei(route, ENDPUNKTE.portalBelegdateiLesen as never),
    ];
    for (const fall of faelle) await expect(fall()).rejects.toBeInstanceOf(Einbaufehler);
    expect(m.rufe).not.toHaveBeenCalled();
    expect(m.holeDatei).not.toHaveBeenCalled();
  });

  it('holt Dateien des Portals mit dem Mandanten der Sitzung', async () => {
    const portal = (await fibuPortalRoute(MANDANT)) as FibuRoute;
    const datei = { kopf: { dateiname: 'a.pdf' }, bytes: new Uint8Array([1]) };
    m.holeDatei.mockResolvedValue({ daten: datei, requestId: 'r-3', status: 200 });
    expect(
      await fibuRouteDatei(portal, ENDPUNKTE.portalBelegdateiLesen, {
        params: { belegId: FREMD } as never,
        query: { kind: 'pdf' },
      }),
    ).toEqual({ ok: true, daten: datei, requestId: 'r-3' });
    expect(m.holeDatei.mock.calls[0]![1]).toMatchObject({
      params: { mandantId: MANDANT },
      akteur: portal.akteur,
    });
  });

  it.each(['portalLeistungsnachweisLesen', 'portalDesignvorschauLesen'] as const)(
    'FP-A4-02: %s wartet so lange wie im Vertrag angegeben',
    async (name) => {
      const portal = (await fibuPortalRoute(MANDANT)) as FibuRoute;
      m.holeDatei.mockResolvedValue({ daten: {}, requestId: null, status: 200 });
      await fibuRouteDatei(portal, ENDPUNKTE[name] as never);
      // 60 s aus dem Register; unter /api/ kürzt die Konsole sie nicht (nginx: 300 s).
      expect(m.holeDatei.mock.calls[0]![0]).toHaveProperty('zeitlimitMs', 60_000);
      expect(m.holeDatei.mock.calls[0]![1]).not.toHaveProperty('zeitlimitMs');
    },
  );

  it('bildet Fehler des Dienstes auf feste Antworten ab', async () => {
    const route = await kanzleiRoute();
    const faelle: Array<[unknown, number, string]> = [
      [new FibuNichtGefunden({ status: 404 }), 404, 'not_found'],
      [new FibuUngueltig({}, { lokal: true }), 404, 'not_found'],
      [
        new FibuNichtBerechtigt({ status: 403, grund: 'RECHT_FEHLT', meldung: 'Text' }),
        403,
        'forbidden',
      ],
      [new FibuKonflikt({ status: 409, konflikt: 'STATUS_UNPASSEND' }), 400, 'invalid_request'],
      [
        new FibuNichtVerfuegbar('STATUS', { status: 503, requestId: 'r-9' }),
        503,
        'fibu_unavailable',
      ],
    ];
    for (const [fehler, status, code] of faelle) {
      m.rufe.mockRejectedValueOnce(fehler);
      const ergebnis = await antwort(
        (await fibuRouteLesen(route, ENDPUNKTE.uebersichtLesen)) as never,
      );
      expect(ergebnis.status).toBe(status);
      expect(ergebnis.body.error).toBe(code);
      expect(JSON.stringify(ergebnis.body)).not.toContain('Text');
    }
  });
});
