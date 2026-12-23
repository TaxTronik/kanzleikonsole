// Fachkatalog: FIBU-PORTAL-001
// Fachkatalog: FIBU-SOURCE-IMPORT-001
// F6 (ADR 0016 Punkt 4): Upload-Route des taxone-Eingangs mit dem echten
// Einstieg (server/fibu/route.ts). Reihenfolge: gleiche Herkunft, Sitzung,
// Modul, Dienst, Schreiblimit, Freischaltung durch fibu, Größe – erst danach
// wird etwas gespeichert. Mandant nur aus der Sitzung; der Pfad nennt den
// angezeigten und muss mit ihr übereinstimmen (K-N01). Jede Antwort in der Form
// von @taxone/ui (`{ ok: false, error }` mit festem Text, nie Texte des Dienstes).
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  reihenfolge: [] as string[],
  portalSession: null as unknown,
  module: { fibu: true } as Record<string, boolean>,
  konfiguriert: true,
  rufe: vi.fn(),
  annehmen: vi.fn(),
  schreiblimit: { ok: true, retryAfter: 0 },
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => {
    m.reihenfolge.push('sitzung');
    return m.portalSession;
  },
}));
vi.mock('@/server/settings/modules', () => ({
  readModules: async () => m.module,
  readModulesTx: async () => m.module,
}));
vi.mock('@/server/rate-limit', () => ({
  checkPortalReadLimit: async () => ({ ok: true, retryAfter: 0 }),
  checkPortalWriteLimit: async () => {
    m.reihenfolge.push('limit');
    return m.schreiblimit;
  },
  getClientIp: () => '203.0.113.7',
}));
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) => fn({}),
}));
vi.mock('@/server/fibu/dienst', async (original) => ({
  ...(await original<typeof import('@/server/fibu/dienst')>()),
  fibuKonfiguriert: () => m.konfiguriert,
  fibuAktivTx: async () => true,
  fibuClient: () => ({
    rufe: async (...args: unknown[]) => {
      m.reihenfolge.push('freischaltung');
      return m.rufe(...args);
    },
  }),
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
vi.mock('@/server/fibu/taxone/eingang', async (original) => ({
  ...(await original<typeof import('@/server/fibu/taxone/eingang')>()),
  taxoneEingangAnnehmen: async (...args: unknown[]) => {
    m.reihenfolge.push('annehmen');
    return m.annehmen(...args);
  },
}));

import { FibuNichtBerechtigt, FibuNichtVerfuegbar } from '@taxtronik/fibu-client';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { PROFILE_SWITCHED } from '@/lib/shown-client';
import { POST } from '../[mandantId]/eingang/route';

const TENANT = '11111111-1111-4111-8111-111111111111';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const FREMD = '44444444-4444-4444-8444-444444444444';
const KONTAKT = '55555555-5555-4555-8555-555555555555';
const ORIGIN = 'http://localhost:3000';

/**
 * Sendung mit fertigen Bytes und Content-Type, wie sie aus dem Netz kommt. Ein
 * FormData-Body liefe im Test über den Generator von undici: Bricht die Route
 * das Lesen ab (413), schreibt er noch in den geschlossenen Stream, und Vitest
 * endet mit einer unbehandelten Ablehnung (K-N02).
 */
async function hochladen(dateien: File[], origin: string | null = ORIGIN, extra?: FormData) {
  const form = extra ?? new FormData();
  for (const datei of dateien) form.append('files', datei);
  const kodiert = new Response(form);
  return new NextRequest(`${ORIGIN}/api/portal/taxone/${MANDANT}/eingang`, {
    method: 'POST',
    body: await kodiert.arrayBuffer(),
    headers: {
      'content-type': kodiert.headers.get('content-type')!,
      ...(origin ? { origin } : {}),
    },
  });
}

/** Schickt die Sendung an die Route, von der Seite des Mandanten der Sitzung. */
async function senden(anfrage: Promise<NextRequest>) {
  return POST(await anfrage, { params: Promise.resolve({ mandantId: MANDANT }) });
}

const pdf = () => new File(['%PDF-1.7 Inhalt'], 'rechnung.pdf', { type: 'application/pdf' });

async function antwort(response: Response) {
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.reihenfolge = [];
  m.portalSession = {
    user: { tenantId: TENANT, contactId: KONTAKT, clientId: MANDANT, email: 'a@example.test' },
  };
  m.module = { fibu: true };
  m.konfiguriert = true;
  m.schreiblimit = { ok: true, retryAfter: 0 };
  m.rufe.mockResolvedValue({
    daten: { advisorLabel: 'Ihre Betreuung' },
    requestId: 'r',
    status: 200,
  });
  m.annehmen.mockResolvedValue({
    angenommen: ['rechnung.pdf'],
    abgewiesen: [],
    nichtBeauftragt: [],
    kontoauszug: false,
  });
});

describe('POST /api/portal/taxone/[mandantId]/eingang', () => {
  it('prüft alles vor dem Speichern und antwortet ehrlich (202, Auswertung läuft)', async () => {
    const { status, body } = await antwort(await senden(hochladen([pdf()])));
    expect(m.reihenfolge).toEqual(['sitzung', 'limit', 'freischaltung', 'annehmen']);
    expect(m.rufe.mock.calls[0]![0]).toBe(ENDPUNKTE.portalEinstellungenLesen);
    expect(m.rufe.mock.calls[0]![1]).toMatchObject({ params: { mandantId: MANDANT } });
    const [kontext, dateien] = m.annehmen.mock.calls[0]!;
    expect(kontext).toEqual({
      tenantId: TENANT,
      mandantId: MANDANT,
      kontaktId: KONTAKT,
      ip: '203.0.113.7',
      userAgent: null,
    });
    expect((dateien as File[]).map((d) => d.name)).toEqual(['rechnung.pdf']);
    expect(status).toBe(202);
    expect(body).toEqual({
      ok: false,
      error: expect.stringContaining('ist angekommen. Die Auswertung läuft noch'),
    });
  });

  it('FP-A7-16: Zu einem Kontoauszug liest die Route das Bankkonto und nennt, dass es fehlt', async () => {
    const auszug = {
      angenommen: ['a.csv'],
      abgewiesen: [],
      nichtBeauftragt: [],
      kontoauszug: true,
    };
    m.annehmen.mockResolvedValue(auszug);
    m.rufe.mockImplementation(async (endpunkt: unknown) => ({
      daten:
        endpunkt === ENDPUNKTE.portalAuszugskontoLesen
          ? { stand: 'FEHLT', konto: null }
          : { advisorLabel: 'Ihre Betreuung' },
      requestId: 'r',
      status: 200,
    }));
    const ohneKonto = await antwort(await senden(hochladen([pdf()])));
    expect(m.rufe.mock.calls.map((c) => c[0])).toEqual([
      ENDPUNKTE.portalEinstellungenLesen,
      ENDPUNKTE.portalAuszugskontoLesen,
    ]);
    expect(ohneKonto.status).toBe(202);
    expect(String(ohneKonto.body.error)).toContain('sobald sie das Bankkonto eingerichtet hat');
    // Lässt sich der Stand nicht lesen, bleibt die Datei angekommen.
    m.rufe.mockImplementation(async (endpunkt: unknown) => {
      if (endpunkt === ENDPUNKTE.portalAuszugskontoLesen) throw new FibuNichtVerfuegbar('STATUS');
      return { daten: {}, requestId: 'r', status: 200 };
    });
    const gestoert = await antwort(await senden(hochladen([pdf()])));
    expect(gestoert.status).toBe(202);
    expect(String(gestoert.body.error)).not.toContain('Bankkonto');
  });

  it('fremde Herkunft: abgewiesen, bevor Sitzung oder Daten gelesen werden', async () => {
    const { status, body } = await antwort(
      await senden(hochladen([pdf()], 'https://boese.example')),
    );
    expect(status).toBe(403);
    expect(body.ok).toBe(false);
    expect(m.reihenfolge).toEqual([]);
  });

  it('K-N01: Seite zeigt einen anderen Mandanten → 409, Inhalt ungelesen, nichts gespeichert', async () => {
    for (const angezeigt of [FREMD, '', undefined as never]) {
      m.reihenfolge = [];
      const anfrage = await hochladen([pdf()]);
      const response = await POST(anfrage, { params: Promise.resolve({ mandantId: angezeigt }) });
      expect(await antwort(response)).toEqual({
        status: 409,
        body: { ok: false, error: PROFILE_SWITCHED },
      });
      expect(anfrage.bodyUsed).toBe(false);
      expect(m.reihenfolge).toEqual(['sitzung']);
    }
    expect(m.annehmen).not.toHaveBeenCalled();
  });

  it('ohne Sitzung 401, ohne Modul oder Dienst 404 – jeweils ohne Speichern', async () => {
    m.portalSession = null;
    expect((await antwort(await senden(hochladen([pdf()])))).status).toBe(401);
    m.portalSession = { user: { tenantId: TENANT, contactId: KONTAKT, clientId: MANDANT } };
    m.module = { fibu: false };
    expect(await antwort(await senden(hochladen([pdf()])))).toEqual({
      status: 404,
      body: { ok: false, error: 'Nicht gefunden.' },
    });
    m.module = { fibu: true };
    m.konfiguriert = false;
    expect((await antwort(await senden(hochladen([pdf()])))).status).toBe(404);
    expect(m.annehmen).not.toHaveBeenCalled();
  });

  it('nicht freigeschaltet (403 von fibu): fester Text, nichts gespeichert', async () => {
    m.rufe.mockRejectedValue(
      new FibuNichtBerechtigt({ status: 403, grund: 'PORTAL_GESPERRT', meldung: 'Dienst' }),
    );
    const { status, body } = await antwort(await senden(hochladen([pdf()])));
    expect(status).toBe(403);
    expect(body).toEqual({
      ok: false,
      error: 'Sie haben keinen Zugriff auf diese Daten der Finanzbuchführung.',
    });
    expect(m.annehmen).not.toHaveBeenCalled();
  });

  it('Schreiblimit: 429 mit retry-after, ohne fibu und ohne Speichern', async () => {
    m.schreiblimit = { ok: false, retryAfter: 42 };
    const response = await senden(hochladen([pdf()]));
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('42');
    expect(m.rufe).not.toHaveBeenCalled();
    expect(m.annehmen).not.toHaveBeenCalled();
  });

  it('ohne Datei 400; nur Dateien aus dem Feld `files`', async () => {
    const form = new FormData();
    form.append('anderes', new File(['x'], 'x.pdf'));
    const { status, body } = await antwort(await senden(hochladen([], ORIGIN, form)));
    expect(status).toBe(400);
    expect(body).toEqual({ ok: false, error: 'Bitte eine Datei auswählen.' });
    expect(m.annehmen).not.toHaveBeenCalled();
  });

  it('Sendung über 25 MiB: 413 „zu viel auf einmal“, nichts gespeichert', async () => {
    const gross = () => new File([new Uint8Array(13 * 1024 * 1024)], 'scan.pdf');
    const { status, body } = await antwort(await senden(hochladen([gross(), gross()])));
    expect(status).toBe(413);
    expect(body).toEqual({
      ok: false,
      error: 'Das ist zu viel auf einmal. Bitte in kleineren Teilen hochladen.',
    });
    expect(m.annehmen).not.toHaveBeenCalled();
  });

  it('endlose Sendung ohne Längenangabe: 413, und der Rest wird nicht mehr gelesen', async () => {
    const abgebrochen = vi.fn();
    const stueck = new Uint8Array(4 * 1024 * 1024);
    const strom = new ReadableStream<Uint8Array>({
      pull: (steuerung) => steuerung.enqueue(stueck),
      cancel: abgebrochen,
    });
    const anfrage = new NextRequest(`${ORIGIN}/api/portal/taxone/${MANDANT}/eingang`, {
      method: 'POST',
      body: strom,
      duplex: 'half',
      headers: { 'content-type': 'multipart/form-data; boundary=x', origin: ORIGIN },
    });
    const { status } = await antwort(await senden(Promise.resolve(anfrage)));
    expect(status).toBe(413);
    expect(abgebrochen).toHaveBeenCalledOnce();
    expect(m.annehmen).not.toHaveBeenCalled();
  });

  // Next kürzt den Inhalt einer Anfrage ohne Fehler auf `experimental.proxyClientMaxBodySize`,
  // wenn sie durch proxy.ts läuft; die gesendete Länge steht weiter im Kopf. Der Wert liegt
  // über der Grenze der Route (lib/__tests__/upload-limits.test.ts); hier der Fall, dass er fehlt.
  it('unterwegs gekürzte Sendung: 413 mit einem Rat, der hilft, nichts gespeichert', async () => {
    const ganz = await hochladen([pdf(), pdf()]);
    const bytes = await ganz.arrayBuffer();
    const headers = new Headers(ganz.headers);
    headers.set('content-length', String(bytes.byteLength));
    const gekuerzt = new NextRequest(ganz.url, {
      method: 'POST',
      body: bytes.slice(0, bytes.byteLength - 60),
      headers,
    });
    const { status, body } = await antwort(await senden(Promise.resolve(gekuerzt)));
    expect(status).toBe(413);
    expect(body).toEqual({ ok: false, error: expect.stringMatching(/nicht vollständig.*einzeln/) });
    expect(m.annehmen).not.toHaveBeenCalled();
  });

  it('nichts angenommen: Status und Text aus dem Ergebnis', async () => {
    m.annehmen.mockResolvedValue({
      angenommen: [],
      abgewiesen: [
        { fileName: 'virus.pdf', reason: 'Die Prüfung auf Schadsoftware hat angeschlagen.' },
      ],
      nichtBeauftragt: [],
    });
    const { status, body } = await antwort(await senden(hochladen([pdf()])));
    expect(status).toBe(422);
    expect(String(body.error)).toContain('„virus.pdf"');
  });
});
