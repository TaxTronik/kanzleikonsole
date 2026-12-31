// Fachkatalog: FIBU-AKTEUR-001
// Fachkatalog: FIBU-DIENST-001
// F6 (ADR 0016): Server-Actions der Aufträge (Erklärungen, Exporte, simulierte
// Prüfung) und der Shop-Anbindung über fibuKanzleiAktion mit gemocktem Dienst.
// Geprüft je Action: Endpunkt, Body, Pfad-IDs (Mandant setzt der Helfer, nie
// das Formular), erneute Anmeldung genau laut Vertrag (FIBU_EXPORT beim
// Export, FIBU_SETTINGS beim Einrichten und Entsperren des Shops, sonst keine;
// Vertragsregel FIBU-POST-STEPUP-001 von fibu), Eingabeprüfung vor jedem
// Aufruf. Rechte, Zeiträume und Sperren prüft fibu.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  rufe: vi.fn(),
  kanzleiAkteurTx: vi.fn(),
  erneuteAnmeldungTx: vi.fn(),
  tx: { marker: 'tx' },
}));

vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/actions/staff-action', async () => {
  const { createActionRunner } = await import('@/server/actions/action-runner');
  return {
    staffAction: createActionRunner(async () => ({
      ok: true,
      session: { user: { tenantId: TENANT, staffId: STAFF } },
      ctx: { tenantId: TENANT, actorId: STAFF, actorType: 'STAFF' },
      tenantId: TENANT,
      staffId: STAFF,
    })),
  };
});
vi.mock('@taxtronik/db/tenant-context', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) => fn(m.tx),
}));
vi.mock('@/server/fibu/dienst', async (original) => ({
  ...(await original<typeof import('@/server/fibu/dienst')>()),
  fibuClient: () => ({ rufe: m.rufe }),
  assertFibuAktivTx: async () => undefined,
}));
vi.mock('@/server/fibu/akteur', async (original) => ({
  ...(await original<typeof import('@/server/fibu/akteur')>()),
  kanzleiAkteurTx: m.kanzleiAkteurTx,
}));
vi.mock('@/server/fibu/erneute-anmeldung', () => ({ erneuteAnmeldungTx: m.erneuteAnmeldungTx }));

import {
  abgabeAnfordernAction,
  exportAnfordernAction,
  pruefungAnfordernAction,
} from '../_aktionen/auswertungen';
import { umsatzsteuerjahrSetzenAction } from '../_aktionen/einrichtung';
import {
  shopAbrufAnfordernAction,
  shopAnbindungSetzenAction,
  shopEntsperrenAction,
} from '../_aktionen/shop';

const TENANT = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const BETRIEB = '44444444-4444-4444-8444-444444444444';
const FREMD = '55555555-5555-4555-8555-555555555555';
const AUFTRAG = '66666666-6666-4666-8666-666666666666';
const GRANT = '77777777-7777-4777-8777-777777777777';
const AKTEUR = {
  tnt: TENANT,
  sub: STAFF,
  knd: 'KANZLEI',
  nam: 'Anna Muster',
  rechte: ['buchen', 'festschreiben', 'verwalten'],
  ltg: false,
  cli: { id: MANDANT },
};

beforeEach(() => {
  vi.clearAllMocks();
  m.kanzleiAkteurTx.mockResolvedValue(AKTEUR);
  m.erneuteAnmeldungTx.mockImplementation(async (_tx, _g, akteur: object, akt: string) => ({
    ...akteur,
    stp: { akt, gid: GRANT, zt: 1_800_000_000 },
  }));
  m.rufe.mockResolvedValue({ daten: { auftragId: AUFTRAG }, requestId: 'r', status: 201 });
});

/** Einziger Dienstaufruf: Endpunktname, Pfad, Body und `stp` der Bestätigung. */
function aufruf() {
  expect(m.rufe).toHaveBeenCalledTimes(1);
  const [endpunkt, eingabe] = m.rufe.mock.calls[0] as [
    { name: string },
    { params: Record<string, string>; body?: unknown; akteur: { stp?: { akt: string } } },
  ];
  return {
    name: endpunkt.name,
    params: eingabe.params,
    body: eingabe.body,
    stp: eingabe.akteur.stp?.akt ?? null,
  };
}

describe('Umsatzsteuerjahr (_aktionen/einrichtung.ts)', () => {
  it('FP-A9-05: sendet die Vorjahressumme und gibt die Hinweise des Dienstes zurück', async () => {
    const warnings = ['Voranmeldungen für 2026-01 passen nicht mehr zum Voranmeldungszeitraum.'];
    m.rufe.mockResolvedValue({ daten: { warnings }, requestId: 'r', status: 200 });
    const angaben = {
      filingMode: 'MONTHLY',
      durationExtension: true,
      specialPrepaymentBase: { amount: '11000.00', note: 'Voranmeldungen beim Vorberater' },
    };
    expect(await umsatzsteuerjahrSetzenAction(MANDANT, { jahr: '2026', angaben })).toEqual({
      ok: true,
      warnings,
    });
    expect(aufruf()).toEqual({
      name: 'umsatzsteuerjahrSetzen',
      params: { mandantId: MANDANT, jahr: '2026' },
      body: angaben,
      stp: null,
    });
  });
});

describe('Aufträge an den Worker (_aktionen/auswertungen.ts)', () => {
  it('Arbeitsstand einer Erklärung: abgabeAnfordern ohne erneute Anmeldung, Mandant aus dem Pfad', async () => {
    const ergebnis = await abgabeAnfordernAction(MANDANT, { returnType: 'OSS', period: '2026-Q4' });
    expect(ergebnis).toEqual({ ok: true, auftragId: AUFTRAG });
    expect(aufruf()).toEqual({
      name: 'abgabeAnfordern',
      params: { mandantId: MANDANT },
      body: { returnType: 'OSS', period: '2026-Q4' },
      stp: null,
    });
    expect(m.erneuteAnmeldungTx).not.toHaveBeenCalled();
    expect(m.kanzleiAkteurTx).toHaveBeenCalledWith(m.tx, expect.anything(), {
      mandantId: MANDANT,
    });
  });

  it('EÜR je Betrieb: Jahr und Betrieb im Body', async () => {
    await abgabeAnfordernAction(MANDANT, {
      returnType: 'EUER',
      period: '2026',
      businessUnitId: BETRIEB,
    });
    expect(aufruf().body).toEqual({ returnType: 'EUER', period: '2026', businessUnitId: BETRIEB });
  });

  it('Export verlangt FIBU_EXPORT und trägt sie genau an exportAnfordern', async () => {
    m.rufe.mockResolvedValue({ daten: { exportJobId: AUFTRAG }, requestId: 'r', status: 201 });
    const ergebnis = await exportAnfordernAction(MANDANT, {
      exportType: 'DATEV_EXTF',
      periodFrom: '2027-01-01',
      periodTo: '2027-12-31',
      businessUnitId: BETRIEB,
    });
    expect(ergebnis).toEqual({ ok: true, exportJobId: AUFTRAG });
    expect(m.erneuteAnmeldungTx).toHaveBeenCalledWith(
      m.tx,
      expect.objectContaining({ staffId: STAFF }),
      AKTEUR,
      'FIBU_EXPORT',
    );
    expect(aufruf()).toEqual({
      name: 'exportAnfordern',
      params: { mandantId: MANDANT },
      body: {
        exportType: 'DATEV_EXTF',
        periodFrom: '2027-01-01',
        periodTo: '2027-12-31',
        businessUnitId: BETRIEB,
      },
      stp: 'FIBU_EXPORT',
    });
  });

  it('simulierte Prüfung ohne erneute Anmeldung', async () => {
    m.rufe.mockResolvedValue({
      daten: { triggerReference: 'QUICK:x' },
      requestId: 'r',
      status: 201,
    });
    expect(
      await pruefungAnfordernAction(MANDANT, {
        auditMode: 'QUICK',
        periodFrom: '2027-01-01',
        periodTo: '2027-01-01',
      }),
    ).toEqual({ ok: true, triggerReference: 'QUICK:x' });
    expect(aufruf()).toMatchObject({ name: 'pruefungAnfordern', stp: null });
  });

  it('weist ungültige Eingaben vor Akteur und Dienst ab; der Mandant kommt nie aus dem Body', async () => {
    expect(
      await abgabeAnfordernAction(MANDANT, { returnType: 'LOHN', period: '2026' }),
    ).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
    expect(
      await exportAnfordernAction(MANDANT, {
        exportType: 'GOBD_Z3',
        periodFrom: '2027-01-01',
        periodTo: '2027-12-31',
        mandantId: FREMD,
      }),
    ).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });
    expect(m.kanzleiAkteurTx).not.toHaveBeenCalled();
    expect(m.erneuteAnmeldungTx).not.toHaveBeenCalled();
    expect(m.rufe).not.toHaveBeenCalled();
  });
});

const ANBINDUNG = {
  baseUrl: 'https://m2m.shop.test',
  clientCertSha256: 'A'.repeat(64),
  hmacKeyIds: ['k2026b'],
  feedKeys: [
    {
      keyId: '0123456789abcdef',
      publicKeyPem: '-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----',
      validFrom: '2026-12-01T00:00:00Z',
      validUntil: null,
    },
  ],
};

describe('Shop-Anbindung (_aktionen/shop.ts)', () => {
  it('einrichten: FIBU_SETTINGS, Vorgaben des Vertrags im Body, Zertifikat klein geschrieben', async () => {
    m.rufe.mockResolvedValue({
      daten: { endpointId: AUFTRAG, revision: 2, changed: true },
      requestId: 'r',
      status: 200,
    });
    expect(await shopAnbindungSetzenAction(MANDANT, ANBINDUNG)).toEqual({
      ok: true,
      endpointId: AUFTRAG,
      revision: 2,
      changed: true,
    });
    const a = aufruf();
    expect(a).toMatchObject({
      name: 'shopAnbindungSetzen',
      params: { mandantId: MANDANT },
      stp: 'FIBU_SETTINGS',
    });
    expect(a.body).toEqual({
      ...ANBINDUNG,
      clientCertSha256: 'a'.repeat(64),
      expectedProducerEnv: 'production',
      signerKeys: [],
      pageLimit: 200,
      active: true,
    });
  });

  it('entsperren: FIBU_SETTINGS und Begründung', async () => {
    m.rufe.mockResolvedValue({ daten: { endpointId: AUFTRAG }, requestId: 'r', status: 200 });
    expect(await shopEntsperrenAction(MANDANT, { reason: 'kurz' })).toMatchObject({ ok: false });
    expect(m.rufe).not.toHaveBeenCalled();
    expect(await shopEntsperrenAction(MANDANT, { reason: 'Gabelung im Shop geklärt' })).toEqual({
      ok: true,
      endpointId: AUFTRAG,
    });
    expect(aufruf()).toEqual({
      name: 'shopEntsperren',
      params: { mandantId: MANDANT },
      body: { reason: 'Gabelung im Shop geklärt' },
      stp: 'FIBU_SETTINGS',
    });
  });

  it('Abruf und Tagesabgleich ohne erneute Anmeldung; ein Tag nur beim Tagesabgleich', async () => {
    expect(
      await shopAbrufAnfordernAction(MANDANT, { mode: 'PULL', day: '2026-12-31' }),
    ).toMatchObject({ ok: false });
    expect(m.rufe).not.toHaveBeenCalled();
    expect(
      await shopAbrufAnfordernAction(MANDANT, { mode: 'RECONCILE', day: '2026-12-31' }),
    ).toEqual({ ok: true, auftragId: AUFTRAG });
    expect(aufruf()).toEqual({
      name: 'shopAbrufAnfordern',
      params: { mandantId: MANDANT },
      body: { mode: 'RECONCILE', day: '2026-12-31' },
      stp: null,
    });
    expect(m.erneuteAnmeldungTx).not.toHaveBeenCalled();
  });
});
