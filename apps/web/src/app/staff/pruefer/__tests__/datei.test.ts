// Fachkatalog: FIBU-AKTEUR-001
// F6 (ADR 0016): Download von Belegen und Exportarchiven für Prüfer (offener
// Punkt aus 76ca3380 und den Berichten M4/M7). Eine Datei gibt es nur, wenn
// (1) die Freigabe eine eigene, nutzbare ist (fibuPrueferSeite), (2) fibu die
// Referenz für diese Freigabe jetzt liefert, (3) die Konsole das Dokument beim
// Mandanten der Freigabe mit offener Bindung an genau diese Fassung findet und
// (4) die neueste Fassung Fassung und SHA-256 der Referenz trägt. Gegenproben:
// fremde und widerrufene Freigabe, Verweigerung des Dienstes, Dokument außerhalb
// des Umfangs, andere Fassung, anderer Hash, anderer Mandant.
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
const SHA_HEX = 'ab'.repeat(32);
const SHA_BYTES = new Uint8Array(32).fill(0xab);

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  laden: vi.fn(),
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
vi.mock('@/server/fibu/seite', () => ({ fibuPrueferSeite: h.seite, fibuLesen: h.lesen }));
vi.mock('@/server/documents/delivery', () => ({
  loadDocumentDelivery: h.laden,
  documentDownloadResponse: h.antwort,
}));

import { GET as belegGET } from '../[grantId]/belege/[dokumentId]/route';
import { GET as exportGET } from '../[grantId]/exporte/[dokumentId]/route';

const seite = {
  ok: true,
  art: 'PRUEFER',
  session: { user: { tenantId: TENANT, staffId: PRUEFER } },
  akteur: { knd: 'PRUEFER', pfg: FREIGABE },
  freigabe: { id: FREIGABE, mandantId: MANDANT },
};

const anfrage = () => new NextRequest(`https://kanzlei.example.test/staff/pruefer/x`);
const aufruf = (dokumentId: string, grantId = FREIGABE) => ({
  params: Promise.resolve({ grantId, dokumentId }),
});

function belege(...referenzen: Array<{ dokumentId: string; versionId: string; sha256: string }>) {
  return {
    ok: true,
    requestId: null,
    daten: {
      documents: referenzen.map((beleg) => ({
        beleg,
        documentType: 'INVOICE',
        logicalReference: null,
        allocations: [],
      })),
    },
  };
}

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
  h.lesen.mockResolvedValue(belege(REFERENZ));
  h.laden.mockResolvedValue({ title: 'Rechnung' });
  h.antwort.mockResolvedValue(new NextResponse('bytes', { status: 200 }));
});

describe('Download für Prüfer: Prüfkette', () => {
  it('prüft zuerst die Freigabe, dann die Dokument-ID (404 ohne Abruf)', async () => {
    expect(await status(belegGET(anfrage(), aufruf('kein-dokument')))).toBe(404);
    expect(h.seite).toHaveBeenCalledWith(FREIGABE);
    expect(h.lesen).not.toHaveBeenCalled();
    expect(h.laden).not.toHaveBeenCalled();
  });

  it('fremde oder widerrufene Freigabe: 404 aus dem Einstieg, keine Datei', async () => {
    h.seite.mockRejectedValue(new Error('NEXT_NOT_FOUND'));
    expect(await fehlerVon(belegGET(anfrage(), aufruf(DOK)))).toBe('NEXT_NOT_FOUND');
    expect(await fehlerVon(exportGET(anfrage(), aufruf(DOK)))).toBe('NEXT_NOT_FOUND');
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

  it('Widerruf zwischen Liste und Abruf: fibu verweigert (403), keine Datei', async () => {
    h.lesen.mockResolvedValue({ ok: false, zustand: { art: 'KEIN_ZUGRIFF', neuAnmelden: false } });
    const antwort = await belegGET(anfrage(), aufruf(DOK));
    expect(antwort.status).toBe(403);
    expect(antwort.headers.get('cache-control')).toBe('private, no-store');
    expect(h.laden).not.toHaveBeenCalled();
  });

  it('Dokument außerhalb des Umfangs: 404 ohne Zugriff auf die Dokumente der Konsole', async () => {
    expect(await status(belegGET(anfrage(), aufruf(DOK_AUSSERHALB)))).toBe(404);
    expect(h.lesen).toHaveBeenCalledWith(seite, ENDPUNKTE.prueferBelegeLesen);
    expect(h.laden).not.toHaveBeenCalled();
    // Ein Beleg ist kein Exportarchiv: die Export-Route fragt nur die Exporte.
    h.lesen.mockResolvedValue({ ok: true, requestId: null, daten: { exports: [] } });
    expect(await status(exportGET(anfrage(), aufruf(DOK)))).toBe(404);
    expect(h.lesen).toHaveBeenLastCalledWith(seite, ENDPUNKTE.prueferExporteLesen);
    expect(h.laden).not.toHaveBeenCalled();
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
              documentVersionId: { in: [VERSION] },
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

  it('findet die Konsole das Dokument nicht (Mandant, Bindung, Recht): 404', async () => {
    h.laden.mockResolvedValue(null);
    expect(await status(belegGET(anfrage(), aufruf(DOK)))).toBe(404);
    expect(h.antwort).not.toHaveBeenCalled();
  });

  it('Exportarchiv: Referenz aus den Exporten der Freigabe', async () => {
    h.lesen.mockResolvedValue({
      ok: true,
      requestId: null,
      daten: {
        exports: [
          { id: VERSION, dokument: null },
          {
            id: ANDERE_VERSION,
            dokument: { dokumentId: DOK, versionId: VERSION, sha256: SHA_HEX },
          },
        ],
      },
    });
    expect(await status(exportGET(anfrage(), aufruf(DOK)))).toBe(200);
    expect(h.lesen).toHaveBeenCalledWith(seite, ENDPUNKTE.prueferExporteLesen);
    expect(h.laden).toHaveBeenCalledTimes(1);
  });
});
