// Fachkatalog: FIBU-AKTEUR-001
// F6 (ADR 0016): Download von Belegen und Exportarchiven für Prüfer (offener
// Punkt aus 76ca3380 und den Berichten M4/M7). Eine Datei gibt es nur, wenn
// (1) die Freigabe eine eigene, nutzbare ist (fibuPrueferSeite), (2) fibu die
// Referenz für diese Freigabe jetzt liefert, (3) die Konsole das Dokument beim
// Mandanten der Freigabe mit offener Bindung an genau diese Fassung findet und
// (4) die neueste Fassung Fassung und SHA-256 der Referenz trägt. Gegenproben:
// fremde und widerrufene Freigabe, Verweigerung des Dienstes, Dokument außerhalb
// des Umfangs, andere Fassung, anderer Hash, anderer Mandant.
// FP-A3-08: gefragt wird nach dem einen Beleg oder Export, nicht nach der Liste.
// Die Listen kommen seitenweise; jenseits der ersten Seite gäbe es sonst 404.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { ENDPUNKTE } from '@taxtronik/fibu-contract';

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));

const FREIGABE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MANDANT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TENANT = '11111111-1111-4111-8111-111111111111';
const PRUEFER = '22222222-2222-4222-8222-222222222222';
const DOK = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const DOK_AUSSERHALB = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const VERSION = '99999999-9999-4999-8999-999999999999';
const ANDERE_VERSION = '88888888-8888-4888-8888-888888888888';
const EXPORT = '77777777-7777-4777-8777-777777777777';
/** Ausgangsrechnung: fibu nennt eine eigene Dokument-ID und als Version die Abhol-ID. */
const DOK_FIBU = '66666666-6666-4666-8666-666666666666';
const ABHOLUNG = '55555555-5555-4555-8555-555555555555';
const SHA_HEX = 'ab'.repeat(32);
const SHA_BYTES = new Uint8Array(32).fill(0xab);

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  liste: vi.fn(),
  laden: vi.fn(),
  bindungen: vi.fn(),
  antwort: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (ziel: string) => {
    throw new Error(`redirect:${ziel}`);
  },
}));
vi.mock('@/server/fibu/seite', () => ({
  fibuPrueferSeite: h.seite,
  fibuLesen: h.liste,
  fibuLesenOptional: h.lesen,
  fibuTenantLesen: (_seite: unknown, lesen: (tx: unknown) => Promise<unknown>) =>
    lesen({ fibuDocumentReference: { findMany: h.bindungen } }),
}));
vi.mock('@/server/documents/delivery', () => ({
  loadDocumentDelivery: h.laden,
  documentDownloadResponse: h.antwort,
}));

import { GET as belegGET } from '../[grantId]/belege/[dokumentId]/route';
import { GET as exportGET } from '../[grantId]/exporte/[exportId]/route';

const seite = {
  ok: true,
  art: 'PRUEFER',
  session: { user: { tenantId: TENANT, staffId: PRUEFER } },
  akteur: { knd: 'PRUEFER', pfg: FREIGABE },
  freigabe: { id: FREIGABE, mandantId: MANDANT },
};

const anfrage = (headers: HeadersInit = {}) =>
  new NextRequest(`https://kanzlei.example.test/staff/pruefer/x`, { headers });
const aufruf = (dokumentId: string, grantId = FREIGABE) => ({
  params: Promise.resolve({ grantId, dokumentId }),
});
const exportAufruf = (exportId: string, grantId = FREIGABE) => ({
  params: Promise.resolve({ grantId, exportId }),
});

type Referenz = { dokumentId: string; versionId: string; sha256: string };
const gelesen = (daten: unknown) => ({ ok: true, requestId: null, daten });
const beleg = (referenz: Referenz) =>
  gelesen({
    document: {
      beleg: referenz,
      documentType: 'INVOICE',
      logicalReference: null,
      allocations: [],
    },
  });
const exportAuftrag = (dokument: Referenz | null, id = EXPORT) =>
  gelesen({
    export: {
      id,
      exportType: 'GOBD_Z3',
      periodFrom: '2026-01-01',
      periodTo: '2026-12-31',
      completedAt: '2026-12-18T09:00:00.000Z',
      archiveSha256: SHA_HEX,
      manifestHash: null,
      dokument,
    },
  });
/** 404 des Dienstes: unbekannt oder außerhalb des Umfangs. */
const NICHT_IM_UMFANG = gelesen(null);

const bindung = (fibuAbholungId: string | null = null) => ({
  documentId: DOK,
  documentVersionId: VERSION,
  fibuAbholungId,
  document: { id: DOK, title: 'Rechnung' },
});

const REFERENZ = { dokumentId: DOK, versionId: VERSION, sha256: SHA_HEX };

async function status(antwort: Promise<Response>): Promise<number> {
  return (await antwort).status;
}

async function fehlerVon(aufruf: Promise<unknown>): Promise<string> {
  try {
    await aufruf;
    return 'kein Fehler';
  } catch (fehler) {
    return (fehler as Error).message;
  }
}

/** Die `authorize`-Prüfung des letzten Ladeaufrufs gegen eine neueste Fassung. */
async function autorisiert(
  neueste: { id: string; sha256: Uint8Array } | null,
  kandidat = { id: DOK, clientId: MANDANT },
): Promise<boolean> {
  const optionen = h.laden.mock.calls.at(-1)![0] as {
    authorize: (tx: unknown, kandidat: { id: string; clientId: string | null }) => Promise<boolean>;
  };
  const tx = { documentVersion: { findFirst: vi.fn().mockResolvedValue(neueste) } };
  return optionen.authorize(tx, kandidat);
}

beforeEach(() => {
  vi.clearAllMocks();
  h.seite.mockResolvedValue(seite);
  h.lesen.mockResolvedValue(beleg(REFERENZ));
  h.bindungen.mockResolvedValue([bindung()]);
  h.laden.mockResolvedValue({ title: 'Rechnung' });
  h.antwort.mockResolvedValue(new NextResponse('bytes', { status: 200 }));
});

describe('Download für Prüfer: Prüfkette', () => {
  it('prüft zuerst die Freigabe, dann die ID der Adresse (404 ohne Abruf)', async () => {
    expect(await status(belegGET(anfrage(), aufruf('kein-dokument')))).toBe(404);
    expect(await status(exportGET(anfrage(), exportAufruf('kein-export')))).toBe(404);
    expect(h.seite).toHaveBeenCalledTimes(2);
    expect(h.seite).toHaveBeenCalledWith(FREIGABE);
    expect(h.lesen).not.toHaveBeenCalled();
    expect(h.laden).not.toHaveBeenCalled();
  });

  it('fremde oder widerrufene Freigabe: 404 aus dem Einstieg, keine Datei', async () => {
    h.seite.mockRejectedValue(new Error('NEXT_NOT_FOUND'));
    expect(await fehlerVon(belegGET(anfrage(), aufruf(DOK)))).toBe('NEXT_NOT_FOUND');
    expect(await fehlerVon(exportGET(anfrage(), exportAufruf(EXPORT)))).toBe('NEXT_NOT_FOUND');
    expect(h.lesen).not.toHaveBeenCalled();
    expect(h.laden).not.toHaveBeenCalled();
  });

  it('Einstieg ohne Daten: feste Antworten 401/403/404/503', async () => {
    const faelle = [
      [{ art: 'KEIN_ZUGRIFF', neuAnmelden: false }, 403],
      [{ art: 'KEIN_ZUGRIFF', neuAnmelden: true }, 401],
      [{ art: 'NICHT_KONFIGURIERT' }, 404],
      [{ art: 'NICHT_ERREICHBAR', requestId: 'req-1' }, 503],
    ] as const;
    for (const [zustand, erwartet] of faelle) {
      h.seite.mockResolvedValueOnce({ ok: false, zustand });
      expect(await status(belegGET(anfrage(), aufruf(DOK))), zustand.art).toBe(erwartet);
    }
    expect(h.laden).not.toHaveBeenCalled();
  });

  it('PDF: ein Fehler im eigenen Tab ist lesbar, sonst bleibt die Antwort JSON', async () => {
    h.seite.mockResolvedValue({
      ok: false,
      zustand: { art: 'NICHT_ERREICHBAR', requestId: 'req-1' },
    });
    for (const rufe of [
      (kopf: HeadersInit) => belegGET(anfrage(kopf), aufruf(DOK)),
      (kopf: HeadersInit) => exportGET(anfrage(kopf), exportAufruf(EXPORT)),
    ]) {
      const seitenfehler = await rufe({ 'sec-fetch-mode': 'navigate' });
      expect(seitenfehler.status).toBe(503);
      expect(seitenfehler.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(await seitenfehler.text()).toContain('Vorgangsnummer req-1');
      expect(await (await rufe({})).json()).toMatchObject({ error: 'fibu_unavailable' });
    }
  });

  it('Widerruf zwischen Liste und Abruf: fibu verweigert (403), keine Datei', async () => {
    h.lesen.mockResolvedValue({ ok: false, zustand: { art: 'KEIN_ZUGRIFF', neuAnmelden: false } });
    const antwort = await belegGET(anfrage(), aufruf(DOK));
    expect(antwort.status).toBe(403);
    expect(antwort.headers.get('cache-control')).toBe('private, no-store');
    expect(h.laden).not.toHaveBeenCalled();
  });

  it('außerhalb des Umfangs: 404 ohne Zugriff auf die Dokumente der Konsole', async () => {
    h.lesen.mockResolvedValue(NICHT_IM_UMFANG);
    const antwort = await belegGET(anfrage(), aufruf(DOK_AUSSERHALB));
    expect(antwort.status).toBe(404);
    expect(antwort.headers.get('cache-control')).toBe('private, no-store');
    expect(h.lesen).toHaveBeenLastCalledWith(seite, ENDPUNKTE.prueferBelegLesen, {
      params: { dokumentId: DOK_AUSSERHALB },
    });
    // Ein Beleg ist kein Exportarchiv: die Export-Route fragt nur nach Exporten.
    expect(await status(exportGET(anfrage(), exportAufruf(DOK)))).toBe(404);
    expect(h.lesen).toHaveBeenLastCalledWith(seite, ENDPUNKTE.prueferExportLesen, {
      params: { exportId: DOK },
    });
    expect(h.laden).not.toHaveBeenCalled();
  });

  it('eine Antwort zu einem anderen Beleg oder Export gibt nichts frei', async () => {
    expect(await status(belegGET(anfrage(), aufruf(DOK_AUSSERHALB)))).toBe(404);
    h.lesen.mockResolvedValue(exportAuftrag(REFERENZ, VERSION));
    expect(await status(exportGET(anfrage(), exportAufruf(EXPORT)))).toBe(404);
    expect(h.laden).not.toHaveBeenCalled();
  });

  it('FP-A3-08: fragt nie die seitenweise Liste ab', async () => {
    await belegGET(anfrage(), aufruf(DOK));
    h.lesen.mockResolvedValue(exportAuftrag(REFERENZ));
    await exportGET(anfrage(), exportAufruf(EXPORT));
    expect(h.lesen).toHaveBeenCalledTimes(2);
    expect(h.liste).not.toHaveBeenCalled();
  });
});

describe('Download für Prüfer: Auslieferung durch die Konsole', () => {
  it('bindet Tenant, Mandant der Freigabe, offene Bindung und Fassung', async () => {
    const antwort = await belegGET(anfrage(), aufruf(DOK.toUpperCase()));
    expect(antwort.status).toBe(200);
    expect(h.laden).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        actorId: PRUEFER,
        actorType: 'STAFF',
        documentId: DOK,
        action: 'document.download',
        where: {
          id: DOK,
          tenantId: TENANT,
          clientId: MANDANT,
          deletedAt: null,
          fibuReferences: {
            some: {
              tenantId: TENANT,
              clientId: MANDANT,
              releasedAt: null,
              documentVersionId: VERSION,
            },
          },
        },
      }),
    );
    expect(h.antwort).toHaveBeenCalledWith(
      { title: 'Rechnung' },
      { mimeSource: 'validated-document' },
    );
  });

  it('liefert nur die von fibu genannte neueste Fassung mit gleichem SHA-256', async () => {
    await belegGET(anfrage(), aufruf(DOK));
    expect(await autorisiert({ id: VERSION, sha256: SHA_BYTES })).toBe(true);
    expect(await autorisiert({ id: ANDERE_VERSION, sha256: SHA_BYTES })).toBe(false);
    expect(await autorisiert({ id: VERSION, sha256: new Uint8Array(32) })).toBe(false);
    expect(await autorisiert(null)).toBe(false);
    expect(
      await autorisiert({ id: VERSION, sha256: SHA_BYTES }, { id: DOK, clientId: TENANT }),
    ).toBe(false);
  });

  it('Ausgangsrechnung: über die Abhol-ID zum Dokument und zur Fassung der Konsole', async () => {
    const referenz = { dokumentId: DOK_FIBU, versionId: ABHOLUNG, sha256: SHA_HEX };
    h.lesen.mockResolvedValue(beleg(referenz));
    h.bindungen.mockResolvedValue([bindung(ABHOLUNG)]);
    expect(await status(belegGET(anfrage(), aufruf(DOK_FIBU)))).toBe(200);
    // fibu entscheidet weiter über den Umfang, und zwar für seine eigene Dokument-ID.
    expect(h.lesen).toHaveBeenCalledWith(seite, ENDPUNKTE.prueferBelegLesen, {
      params: { dokumentId: DOK_FIBU },
    });
    expect(h.bindungen.mock.calls[0]?.[0]).toMatchObject({
      where: { tenantId: TENANT, clientId: MANDANT, releasedAt: null },
    });
    expect(h.laden.mock.calls[0]?.[0]).toMatchObject({
      documentId: DOK,
      where: {
        id: DOK,
        tenantId: TENANT,
        clientId: MANDANT,
        deletedAt: null,
        fibuReferences: { some: { releasedAt: null, documentVersionId: VERSION } },
      },
    });
    expect(await autorisiert({ id: VERSION, sha256: SHA_BYTES })).toBe(true);
    expect(await autorisiert({ id: ANDERE_VERSION, sha256: SHA_BYTES })).toBe(false);
    expect(await autorisiert({ id: VERSION, sha256: new Uint8Array(32) })).toBe(false);
  });

  it('ohne Bindung an genau diese Referenz: 404 ohne Auslieferung', async () => {
    for (const zeilen of [[], [bindung(ABHOLUNG)]]) {
      h.bindungen.mockResolvedValue(zeilen);
      h.lesen.mockResolvedValue(beleg({ ...REFERENZ, versionId: ANDERE_VERSION }));
      expect(await status(belegGET(anfrage(), aufruf(DOK)))).toBe(404);
    }
    expect(h.laden).not.toHaveBeenCalled();
  });

  it('findet die Konsole das Dokument nicht (Mandant, Bindung, Recht): 404', async () => {
    h.laden.mockResolvedValue(null);
    expect(await status(belegGET(anfrage(), aufruf(DOK)))).toBe(404);
    expect(h.antwort).not.toHaveBeenCalled();
  });

  it('Exportarchiv: das Dokument nennt fibu zum Export, nicht die Adresse', async () => {
    h.lesen.mockResolvedValue(exportAuftrag({ ...REFERENZ, dokumentId: DOK.toUpperCase() }));
    expect(await status(exportGET(anfrage(), exportAufruf(EXPORT.toUpperCase())))).toBe(200);
    expect(h.lesen).toHaveBeenCalledWith(seite, ENDPUNKTE.prueferExportLesen, {
      params: { exportId: EXPORT },
    });
    expect(h.laden).toHaveBeenCalledTimes(1);
    expect(h.laden).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: DOK,
        where: expect.objectContaining({ id: DOK, tenantId: TENANT, clientId: MANDANT }),
      }),
    );
    expect(await autorisiert({ id: VERSION, sha256: SHA_BYTES })).toBe(true);
    expect(await autorisiert({ id: ANDERE_VERSION, sha256: SHA_BYTES })).toBe(false);
  });

  it('Exportarchiv noch nicht in der Konsole abgelegt: 404', async () => {
    h.lesen.mockResolvedValue(exportAuftrag(null));
    expect(await status(exportGET(anfrage(), exportAufruf(EXPORT)))).toBe(404);
    expect(h.laden).not.toHaveBeenCalled();
  });
});
