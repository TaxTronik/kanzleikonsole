// Fachkatalog: FIBU-PORTAL-001
// Fachkatalog: FIBU-INVOICE-OUT-001
// F6 (ADR 0016): Datei-Routen von taxone im Portal mit dem echten Einstieg
// (server/fibu/route.ts) und gedoubeltem Dienst. Geprüft: richtiger Endpunkt,
// Mandant nur aus der Sitzung, ohne Sitzung 401, ohne Modul oder Dienst 404,
// Kopfzeilen (Content-Disposition, nosniff, no-store, Sandbox), Leselimit,
// Belegdatei nach der Abholung aus der Konsole, Eingangsdatei nur über den
// SHA-256 aus fibu und die Dokumentauslieferung der Konsole, Kontenexport als
// CSV aus den Zeilen des Kerns.
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  portalSession: null as unknown,
  module: { fibu: true } as Record<string, boolean>,
  konfiguriert: true,
  aktiv: true,
  rufe: vi.fn(),
  holeDatei: vi.fn(),
  referenz: vi.fn(),
  version: vi.fn(),
  laden: vi.fn(),
  vorschau: vi.fn(),
  download: vi.fn(),
  leselimit: { ok: true, retryAfter: 0 },
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.portalSession }));
vi.mock('@/server/settings/modules', () => ({
  readModules: async () => m.module,
  readModulesTx: async () => m.module,
}));
vi.mock('@/server/rate-limit', () => ({
  checkPortalReadLimit: async () => m.leselimit,
  checkPortalWriteLimit: async () => ({ ok: true, retryAfter: 0 }),
  getClientIp: () => null,
}));
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn({
      fibuDocumentReference: { findFirst: m.referenz },
      documentVersion: { findFirst: m.version },
    }),
}));
vi.mock('@/server/fibu/dienst', async (original) => ({
  ...(await original<typeof import('@/server/fibu/dienst')>()),
  fibuKonfiguriert: () => m.konfiguriert,
  fibuAktivTx: async () => m.aktiv,
  fibuClient: () => (m.konfiguriert ? { rufe: m.rufe, holeDatei: m.holeDatei } : null),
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
vi.mock('@/server/documents/delivery', () => ({
  loadDocumentDelivery: (...args: unknown[]) => m.laden(...args),
  documentDownloadResponse: (...args: unknown[]) => m.download(...args),
}));
vi.mock('@/server/storage/document-preview', () => ({
  loadDocumentPreview: (...args: unknown[]) => m.vorschau(...args),
}));

import {
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
} from '@taxtronik/fibu-client';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { PROFILE_SWITCHED } from '@/lib/shown-client';
import { GET as belegdatei } from '../[mandantId]/belege/[id]/[kind]/route';
import { GET as logo } from '../[mandantId]/design/logo/route';
import { GET as vorschau } from '../[mandantId]/design/vorschau/route';
import { GET as eingangsdatei } from '../[mandantId]/eingang/[id]/[fileId]/route';
import { GET as lesestand } from '../[mandantId]/eingang/[id]/stand/route';
import { GET as kontenexport } from '../[mandantId]/konten/export/route';

const TENANT = '11111111-1111-4111-8111-111111111111';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const FREMD = '44444444-4444-4444-8444-444444444444';
const KONTAKT = '55555555-5555-4555-8555-555555555555';
const BELEG = '66666666-6666-4666-8666-666666666666';
const DATEI = '77777777-7777-4777-8777-777777777777';
const DOK = '88888888-8888-4888-8888-888888888888';
const SHA = 'ab'.repeat(32);

function anfrage(pfad: string, headers: HeadersInit = {}) {
  return new NextRequest(`http://localhost:3000${pfad}`, { headers });
}

/** Routenparameter ohne weitere Segmente: nur der angezeigte Mandant. */
function seite(mandantId = MANDANT) {
  return { params: Promise.resolve({ mandantId }) };
}

function datei(dateiname: string, mime: string, inhalt = 'Inhalt') {
  const bytes = new TextEncoder().encode(inhalt);
  return {
    daten: { kopf: { dateiname, mime, bytes: bytes.byteLength, sha256: SHA }, bytes },
    requestId: 'r-1',
    status: 200,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Die Sitzung nennt einen fremden Mandanten nirgends; der Akteur kommt aus ihr.
  m.portalSession = {
    user: { tenantId: TENANT, contactId: KONTAKT, clientId: MANDANT, email: 'anna@example.test' },
  };
  m.module = { fibu: true };
  m.konfiguriert = true;
  m.aktiv = true;
  m.leselimit = { ok: true, retryAfter: 0 };
});

describe('Belegdateien', () => {
  it('PDF aus fibu zur Ansicht, Mandant aus der Sitzung, feste Kopfzeilen', async () => {
    m.holeDatei.mockResolvedValue(datei('RE-2027-0001.pdf', 'application/pdf'));
    const antwort = await belegdatei(anfrage(`/x?mandantId=${FREMD}`), {
      params: Promise.resolve({ mandantId: MANDANT, id: BELEG.toUpperCase(), kind: 'pdf' }),
    });
    expect(antwort.status).toBe(200);
    const [endpunkt, eingabe] = m.holeDatei.mock.calls[0]!;
    expect(endpunkt).toBe(ENDPUNKTE.portalBelegdateiLesen);
    expect(eingabe).toMatchObject({
      params: { mandantId: MANDANT, belegId: BELEG },
      query: { kind: 'pdf' },
    });
    expect(antwort.headers.get('content-type')).toBe('application/pdf');
    expect(antwort.headers.get('content-disposition')).toBe(
      `inline; filename="RE-2027-0001.pdf"; filename*=UTF-8''RE-2027-0001.pdf`,
    );
    expect(antwort.headers.get('x-content-type-options')).toBe('nosniff');
    expect(antwort.headers.get('cache-control')).toBe('private, no-store');
    // Ohne `sandbox`: Die PDF braucht den Viewer des Browsers.
    expect(antwort.headers.get('content-security-policy')).toMatch(/^default-src 'none';/);
    expect(antwort.headers.get('content-security-policy')).not.toContain('sandbox');
  });

  it('XML und XRechnung als Download in einer Sandbox; Nachweis über eigenen Endpunkt', async () => {
    m.holeDatei.mockResolvedValue(datei('RE.xml', 'application/xml'));
    const xml = await belegdatei(anfrage('/x'), {
      params: Promise.resolve({ mandantId: MANDANT, id: BELEG, kind: 'xrechnung' }),
    });
    expect(m.holeDatei.mock.calls[0]![0]).toBe(ENDPUNKTE.portalXRechnungLesen);
    expect(xml.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(xml.headers.get('content-security-policy')).toContain('sandbox');
    m.holeDatei.mockResolvedValue(datei('Nachweis.pdf', 'application/octet-stream'));
    const nachweis = await belegdatei(anfrage('/x'), {
      params: Promise.resolve({ mandantId: MANDANT, id: BELEG, kind: 'nachweis' }),
    });
    expect(m.holeDatei.mock.calls[1]![0]).toBe(ENDPUNKTE.portalLeistungsnachweisLesen);
    expect(nachweis.headers.get('content-type')).toBe('application/pdf');
  });

  it('nach der Abholung (404 in fibu): Dokument der Konsole über die Auslieferung', async () => {
    m.holeDatei.mockRejectedValue(new FibuNichtGefunden({ status: 404 }));
    m.referenz.mockResolvedValue({ documentId: DOK });
    m.laden.mockResolvedValue({ sha256: Buffer.from(SHA, 'hex') });
    m.vorschau.mockResolvedValue({ body: 'pdf', headers: { 'content-type': 'application/pdf' } });
    const antwort = await belegdatei(anfrage('/x'), {
      params: Promise.resolve({ mandantId: MANDANT, id: BELEG, kind: 'pdf' }),
    });
    expect(antwort.status).toBe(200);
    expect(m.referenz.mock.calls[0]![0].where).toEqual({
      tenantId: TENANT,
      clientId: MANDANT,
      fibuSubject: 'ABHOLUNG',
      fibuBezugArt: 'BELEG',
      fibuBezugId: BELEG,
      fibuAblageklasse: { in: ['RECHNUNG_AUSGANG', 'RECHNUNG_STORNO', 'ANGEBOT'] },
      releasedAt: null,
    });
    expect(m.laden.mock.calls[0]![0]).toMatchObject({
      actorType: 'CLIENT_CONTACT',
      actorId: KONTAKT,
      action: 'document.download',
      where: {
        id: DOK,
        clientId: MANDANT,
        deletedAt: null,
        sharedWithClientAt: { not: null },
      },
    });
    expect(antwort.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('P17: Objektspeicher gestört – feste 503 statt Absturz, Ursache nur im Protokoll', async () => {
    m.holeDatei.mockRejectedValue(new FibuNichtGefunden({ status: 404 }));
    m.referenz.mockResolvedValue({ documentId: DOK });
    m.laden.mockResolvedValue({ sha256: Buffer.from(SHA, 'hex'), key: 'tenant/dok' });
    m.vorschau.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:9000'));
    const antwort = await belegdatei(anfrage('/x'), {
      params: Promise.resolve({ mandantId: MANDANT, id: BELEG, kind: 'pdf' }),
    });
    expect(antwort.status).toBe(503);
    expect(antwort.headers.get('cache-control')).toBe('private, no-store');
    const text = await antwort.text();
    expect(text).toContain('derzeit nicht abrufbar');
    expect(text).not.toContain('ECONNREFUSED');
    expect(m.log.error).toHaveBeenCalledTimes(1);
  });

  it('Gegenprobe: 403 von fibu (nicht freigeschaltet) liefert nichts aus der Konsole', async () => {
    m.holeDatei.mockRejectedValue(
      new FibuNichtBerechtigt({ status: 403, grund: 'PORTAL_GESPERRT', meldung: 'Dienst' }),
    );
    const antwort = await belegdatei(anfrage('/x'), {
      params: Promise.resolve({ mandantId: MANDANT, id: BELEG, kind: 'pdf' }),
    });
    expect(antwort.status).toBe(403);
    expect(await antwort.text()).not.toContain('Dienst');
    expect(m.referenz).not.toHaveBeenCalled();
    expect(m.laden).not.toHaveBeenCalled();
  });

  it('unbekannte Art oder ID: 404 ohne Aufruf', async () => {
    for (const params of [
      { mandantId: MANDANT, id: BELEG, kind: 'html' },
      { mandantId: MANDANT, id: 'kein-uuid', kind: 'pdf' },
    ]) {
      const antwort = await belegdatei(anfrage('/x'), { params: Promise.resolve(params) });
      expect(antwort.status).toBe(404);
    }
    expect(m.holeDatei).not.toHaveBeenCalled();
  });
});

describe('Zugang aller Datei-Routen', () => {
  const routen: Array<[string, (angezeigt?: string) => Promise<Response>]> = [
    [
      'beleg',
      (mandantId = MANDANT) =>
        belegdatei(anfrage('/x'), {
          params: Promise.resolve({ mandantId, id: BELEG, kind: 'pdf' }),
        }),
    ],
    ['logo', (angezeigt) => logo(anfrage('/x'), seite(angezeigt))],
    ['vorschau', (angezeigt) => vorschau(anfrage('/x'), seite(angezeigt))],
    [
      'eingangsdatei',
      (mandantId = MANDANT) =>
        eingangsdatei(anfrage('/x'), {
          params: Promise.resolve({ mandantId, id: BELEG, fileId: DATEI }),
        }),
    ],
    [
      'lesestand',
      (mandantId = MANDANT) =>
        lesestand(anfrage('/x'), { params: Promise.resolve({ mandantId, id: BELEG }) }),
    ],
    ['kontenexport', (angezeigt) => kontenexport(anfrage('/x?jahr=2027'), seite(angezeigt))],
  ];

  it.each(routen)('%s: ohne Sitzung 401, ohne Modul, Dienst oder fibu 404', async (_n, rufe) => {
    m.portalSession = null;
    expect((await rufe()).status).toBe(401);
    m.portalSession = { user: { tenantId: TENANT, contactId: KONTAKT, clientId: MANDANT } };
    for (const aus of [
      () => (m.module = { fibu: false }),
      () => (m.konfiguriert = false),
      () => (m.aktiv = false),
    ]) {
      aus();
      const antwort = await rufe();
      expect(antwort.status).toBe(404);
      expect(antwort.headers.get('cache-control')).toBe('private, no-store');
      m.module = { fibu: true };
      m.konfiguriert = true;
      m.aktiv = true;
    }
    expect(m.rufe).not.toHaveBeenCalled();
    expect(m.holeDatei).not.toHaveBeenCalled();
  });

  it.each(routen)(
    'K-N01 %s: Seite zeigt einen anderen Mandanten als die Sitzung → 409 ohne Abruf',
    async (_n, rufe) => {
      for (const angezeigt of [FREMD, '']) {
        const antwort = await rufe(angezeigt);
        expect(antwort.status).toBe(409);
        expect(await antwort.json()).toEqual({
          error: 'profile_switched',
          message: PROFILE_SWITCHED,
        });
      }
      expect(m.rufe).not.toHaveBeenCalled();
      expect(m.holeDatei).not.toHaveBeenCalled();
      expect(m.referenz).not.toHaveBeenCalled();
    },
  );

  // Lesestand (fetch) und Logo (Bild) öffnet die Oberfläche nie als Seite.
  const alsSeite: Array<[string, (kopf: HeadersInit, angezeigt?: string) => Promise<Response>]> = [
    [
      'beleg',
      (kopf, mandantId = MANDANT) =>
        belegdatei(anfrage('/x', kopf), {
          params: Promise.resolve({ mandantId, id: BELEG, kind: 'pdf' }),
        }),
    ],
    ['vorschau', (kopf, angezeigt) => vorschau(anfrage('/x', kopf), seite(angezeigt))],
    [
      'eingangsdatei',
      (kopf, mandantId = MANDANT) =>
        eingangsdatei(anfrage('/x', kopf), {
          params: Promise.resolve({ mandantId, id: BELEG, fileId: DATEI }),
        }),
    ],
    [
      'kontenexport',
      (kopf, angezeigt) => kontenexport(anfrage('/x?jahr=2027', kopf), seite(angezeigt)),
    ],
  ];

  it.each(alsSeite)(
    'PDF: %s im eigenen Tab zeigt Fehler lesbar statt als JSON',
    async (_n, rufe) => {
      const NAVIGATION = { 'sec-fetch-mode': 'navigate' };
      m.rufe.mockRejectedValue(new FibuNichtVerfuegbar('TRANSPORT'));
      m.holeDatei.mockRejectedValue(new FibuNichtVerfuegbar('TRANSPORT'));
      for (const [angezeigt, status, text] of [
        [FREMD, 409, PROFILE_SWITCHED],
        [MANDANT, 503, 'Die Finanzbuchführung ist derzeit nicht erreichbar.'],
      ] as const) {
        const antwort = await rufe(NAVIGATION, angezeigt);
        expect(antwort.status).toBe(status);
        expect(antwort.headers.get('content-type')).toBe('text/html; charset=utf-8');
        expect(antwort.headers.get('cache-control')).toBe('private, no-store');
        expect(antwort.headers.get('x-content-type-options')).toBe('nosniff');
        expect(await antwort.text()).toContain(`<p>${text}`);
        const json = await rufe({ 'sec-fetch-mode': 'cors' }, angezeigt);
        expect(json.status).toBe(status);
        expect(await json.json()).toMatchObject({ message: expect.stringContaining(text) });
      }
      m.leselimit = { ok: false, retryAfter: 30 };
      const gedrosselt = await rufe(NAVIGATION);
      expect(gedrosselt.status).toBe(429);
      expect(gedrosselt.headers.get('retry-after')).toBe('30');
      expect(await gedrosselt.text()).toContain('Zu viele Abrufe in kurzer Zeit.');
    },
  );

  it.each(routen)('%s: Leselimit vor jedem Abruf', async (_n, rufe) => {
    m.leselimit = { ok: false, retryAfter: 30 };
    const antwort = await rufe();
    expect(antwort.status).toBe(429);
    expect(antwort.headers.get('retry-after')).toBe('30');
    expect(m.rufe).not.toHaveBeenCalled();
    expect(m.holeDatei).not.toHaveBeenCalled();
  });
});

describe('Logo und Vorschau', () => {
  it('Logo nur zum passenden SHA-256, als Bild in einer Sandbox', async () => {
    m.holeDatei.mockResolvedValue(datei('logo.png', 'image/png'));
    expect((await logo(anfrage(`/x?v=${'cd'.repeat(32)}`), seite())).status).toBe(404);
    const antwort = await logo(anfrage(`/x?v=${SHA}`), seite());
    expect(antwort.status).toBe(200);
    expect(m.holeDatei.mock.calls[0]![0]).toBe(ENDPUNKTE.portalLogoLesen);
    expect(antwort.headers.get('content-type')).toBe('image/png');
    expect(antwort.headers.get('content-security-policy')).toContain('sandbox');
  });

  it('Vorschau als PDF zur Ansicht', async () => {
    m.holeDatei.mockResolvedValue(datei('beispiel-rechnung.pdf', 'application/pdf'));
    const antwort = await vorschau(anfrage('/x'), seite());
    expect(m.holeDatei.mock.calls[0]![0]).toBe(ENDPUNKTE.portalDesignvorschauLesen);
    expect(antwort.headers.get('content-disposition')).toMatch(/^inline;/);
  });
});

describe('Eingangsdateien', () => {
  const eingang = {
    invoice: { files: [{ id: DATEI, fileName: 'Bon.jpg', sha256: SHA.toUpperCase() }] },
  };

  it('fibu nennt die Datei, die Konsole liefert ihr Dokument mit diesen Bytes', async () => {
    m.rufe.mockResolvedValue({ daten: eingang, requestId: 'r', status: 200 });
    m.version.mockResolvedValue({ documentId: DOK });
    m.laden.mockResolvedValue({ sha256: Buffer.from(SHA, 'hex') });
    m.download.mockResolvedValue(new Response('x', { status: 200 }));
    const antwort = await eingangsdatei(anfrage('/x?download'), {
      params: Promise.resolve({ mandantId: MANDANT, id: BELEG, fileId: DATEI }),
    });
    expect(antwort.status).toBe(200);
    expect(m.rufe.mock.calls[0]![0]).toBe(ENDPUNKTE.portalEingangLesen);
    expect(m.rufe.mock.calls[0]![1]).toMatchObject({
      params: { mandantId: MANDANT, eingangId: BELEG },
    });
    const suche = m.version.mock.calls[0]![0] as { where: Record<string, unknown> };
    expect(Buffer.from(suche.where['sha256'] as Uint8Array).toString('hex')).toBe(SHA);
    expect(suche.where['document']).toEqual({
      tenantId: TENANT,
      clientId: MANDANT,
      deletedAt: null,
      sharedWithClientAt: { not: null },
    });
    expect(m.download).toHaveBeenCalled();
    expect(m.holeDatei).not.toHaveBeenCalled();
  });

  it('Gegenproben: unbekannte Datei, kein Dokument, andere Bytes → 404', async () => {
    m.rufe.mockResolvedValue({ daten: eingang, requestId: 'r', status: 200 });
    const andere = '99999999-9999-4999-8999-999999999999';
    expect(
      (
        await eingangsdatei(anfrage('/x'), {
          params: Promise.resolve({ mandantId: MANDANT, id: BELEG, fileId: andere }),
        })
      ).status,
    ).toBe(404);
    m.version.mockResolvedValue(null);
    expect(
      (
        await eingangsdatei(anfrage('/x'), {
          params: Promise.resolve({ mandantId: MANDANT, id: BELEG, fileId: DATEI }),
        })
      ).status,
    ).toBe(404);
    m.version.mockResolvedValue({ documentId: DOK });
    m.laden.mockResolvedValue({ sha256: Buffer.alloc(32, 1) });
    expect(
      (
        await eingangsdatei(anfrage('/x'), {
          params: Promise.resolve({ mandantId: MANDANT, id: BELEG, fileId: DATEI }),
        })
      ).status,
    ).toBe(404);
    expect(m.vorschau).not.toHaveBeenCalled();
  });
});

describe('Lesestand und Kontenexport', () => {
  it('Lesestand als { reading } ohne Zwischenspeicher', async () => {
    m.rufe.mockResolvedValue({ daten: { reading: true }, requestId: 'r', status: 200 });
    const antwort = await lesestand(anfrage('/x'), {
      params: Promise.resolve({ mandantId: MANDANT, id: BELEG }),
    });
    expect(m.rufe.mock.calls[0]![0]).toBe(ENDPUNKTE.portalEingangLesestandLesen);
    expect(await antwort.json()).toEqual({ reading: true });
    expect(antwort.headers.get('cache-control')).toBe('private, no-store');
  });

  it('Kontenexport: CSV aus den Zeilen des Kerns, ohne Jahr 404', async () => {
    expect((await kontenexport(anfrage('/x'), seite())).status).toBe(404);
    m.rufe.mockResolvedValue({
      daten: { period: { label: '2027', year: 2027 }, rows: [] },
      requestId: 'r',
      status: 200,
    });
    const antwort = await kontenexport(anfrage('/x?jahr=2027'), seite());
    expect(m.rufe.mock.calls[0]![0]).toBe(ENDPUNKTE.portalKontenexportLesen);
    expect(m.rufe.mock.calls[0]![1]).toMatchObject({
      params: { mandantId: MANDANT },
      query: { jahr: '2027' },
    });
    expect(antwort.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(antwort.headers.get('content-disposition')).toContain('buchungen-2027.csv');
  });
});
