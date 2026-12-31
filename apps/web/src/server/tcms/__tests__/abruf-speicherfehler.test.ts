// Datei-Abrufe des Tax-CMS bei gestörtem Objektspeicher (Vollprüfung
// 2026-12-21, N115): Alle drei Routen antworten mit derselben festen Meldung
// (503) statt mit einem allgemeinen Serverfehler. Echt laufen die Route Handler,
// die gemeinsame Auslieferung und documentDownloadResponse; der Speicher wirft.
// Fachkatalog: TCMS-NACHWEIS-001, TCMS-DIENST-001
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  lesen: vi.fn(),
  laden: vi.fn(),
  speicher: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/auth/rbac', () => ({ canAccessClientTx: async () => true }));
vi.mock('@/server/logger', () => ({ log: h.log }));
vi.mock('@/server/container', () => ({ evidenceService: { record: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => null,
  checkPortalReadLimit: async () => ({ ok: true }),
}));
vi.mock('@taxtronik/storage', async (original) => ({
  ...(await original<typeof import('@taxtronik/storage')>()),
  streamVerifiedObject: h.speicher,
}));
vi.mock('@/server/documents/delivery', async (original) => ({
  ...(await original<typeof import('@/server/documents/delivery')>()),
  loadDocumentDelivery: h.laden,
}));
vi.mock('@/server/tcms/route', async (original) => {
  const { DEMO } = await import('@/__tests__/tcms-fixtures');
  return {
    ...(await original<typeof import('@/server/tcms/route')>()),
    tcmsMandantRoute: async () => ({
      ok: true,
      akteur: {},
      mandantId: DEMO.talwind,
      art: 'MANDANT',
      session: { user: { tenantId: DEMO.tenant, staffId: DEMO.leon } },
    }),
    tcmsRouteLesen: h.lesen,
  };
});
vi.mock('@/server/tcms/portal-route', async (original) => {
  const { DEMO } = await import('@/__tests__/tcms-fixtures');
  return {
    ...(await original<typeof import('@/server/tcms/portal-route')>()),
    tcmsPortalRoute: async () => ({
      ok: true,
      akteur: {},
      mandantId: DEMO.talwind,
      art: 'PORTAL',
      session: { user: { tenantId: DEMO.tenant, contactId: DEMO.murat, clientId: DEMO.talwind } },
    }),
    tcmsRouteLesen: h.lesen,
  };
});

import { DEMO } from '@/__tests__/tcms-fixtures';
import { GET as portalAnlage } from '@/app/api/portal/tcms/aufgaben/[id]/anlagen/[nachweisId]/route';
import { GET as ereignisAnlage } from '@/app/api/staff/clients/[id]/tcms/ereignisse/anlage/route';
import { GET as nachweis } from '@/app/api/staff/clients/[id]/tcms/nachweise/[nachweisId]/route';

const SHA = 'ab'.repeat(32);
const AUFGABE = 'cmvf9ne7i007kdy7d467junj7';
const NACHWEIS = 'cmvf9ne96007qdy7d0c2yfigq';
const EREIGNIS = 'cmvf9ned0008hdy7dlufu2vuo';
const VERWEIS = {
  id: NACHWEIS,
  dokumentId: 'd0c00000-0000-4000-8000-0000000000a1',
  dateiname: 'a.csv',
  mime: 'text/csv',
  groesse: 117,
  sha256: SHA,
};
const anfrage = (pfad: string) => new NextRequest(`http://localhost${pfad}`);

const ROUTEN: ReadonlyArray<[string, () => Promise<Response>]> = [
  [
    'Nachweis (Kanzlei)',
    () =>
      nachweis(anfrage(`/api/staff/clients/${DEMO.talwind}/tcms/nachweise/${NACHWEIS}`), {
        params: Promise.resolve({ id: DEMO.talwind, nachweisId: NACHWEIS }),
      }),
  ],
  [
    'Anlage eines Ereignisses (Kanzlei)',
    () =>
      ereignisAnlage(
        anfrage(`/api/staff/clients/${DEMO.talwind}/tcms/ereignisse/anlage?e=${EREIGNIS}&h=${SHA}`),
        { params: Promise.resolve({ id: DEMO.talwind }) },
      ),
  ],
  [
    'Anlage einer Kontrollaufgabe (Portal)',
    () =>
      portalAnlage(anfrage(`/api/portal/tcms/aufgaben/${AUFGABE}/anlagen/${NACHWEIS}`), {
        params: Promise.resolve({ id: AUFGABE, nachweisId: NACHWEIS }),
      }),
  ],
];

beforeEach(() => {
  vi.clearAllMocks();
  h.lesen.mockResolvedValue({
    ok: true,
    daten: { ...VERWEIS, durchfuehrungId: AUFGABE, nachweis: VERWEIS },
    requestId: null,
  });
  const fassung = { sha256: Buffer.from(SHA, 'hex'), sizeBytes: 117n };
  h.laden.mockImplementation(
    async (o: {
      authorize: (tx: unknown, k: { id: string; clientId: string }) => Promise<boolean>;
    }) => {
      const tx = { documentVersion: { findFirst: async () => fassung } };
      if (!(await o.authorize(tx, { id: VERWEIS.dokumentId, clientId: DEMO.talwind }))) return null;
      return {
        ...fassung,
        title: 'a.csv',
        mimeType: 'text/csv',
        classification: 'GENERAL',
        clientId: DEMO.talwind,
        bucket: 'general',
        key: 'k',
        storageVersionId: null,
        isPoaDocument: false,
      };
    },
  );
});

describe('Datei-Abrufe des Tax-CMS (N115)', () => {
  it.each(ROUTEN)('%s: Speicher gestört → 503 mit fester Meldung', async (_name, aufruf) => {
    h.speicher.mockRejectedValue(new Error('ECONNREFUSED 10.0.0.3:8333'));
    const antwort = await aufruf();
    expect(antwort.status).toBe(503);
    expect(antwort.headers.get('cache-control')).toBe('private, no-store');
    const text = await antwort.text();
    expect(JSON.parse(text)).toEqual({
      error: 'storage_unavailable',
      message: 'Die Datei ist derzeit nicht abrufbar. Bitte versuchen Sie es später erneut.',
    });
    expect(text).not.toContain('10.0.0.3');
    expect(h.log.error).toHaveBeenCalledOnce();
    expect(JSON.stringify(h.log.error.mock.calls)).not.toContain('10.0.0.3');
  });

  it.each(ROUTEN)('%s: Speicher erreichbar → Bytes', async (_name, aufruf) => {
    h.speicher.mockResolvedValue({ body: 'a;b', contentLength: 3, contentType: 'text/csv' });
    const antwort = await aufruf();
    expect(antwort.status).toBe(200);
    expect(antwort.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await antwort.text()).toBe('a;b');
  });
});
