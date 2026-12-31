// Fachkatalog: FIBU-PORTAL-001
// Fachkatalog: FIBU-SOURCE-IMPORT-001
// F6 (ADR 0016 Punkt 4): Hineinwerfen in den taxone-Eingang. Die Bytes bleiben
// in der Konsole: Das Portal legt sie im Eingang ab und trägt sie ungeprüft ein
// (Stufe GOBD, GOBD_INVOICE, im Portal sichtbar, Audit). Die Ablage bindet den
// Beleg in derselben Transaktion an fibu (Zweck TAXONE_EINGANG, Mandantin als
// Urheberin; FP-A9-10, FIBU-NACHWEIS-001); nach seiner Prüfung reicht der Worker
// ihn ein. Grenzen vor jedem Scan; Schadsoftware und Ausfälle ohne Zeile; ehrliche
// Antwort ohne vorgetäuschte Eingangs-IDs. FP-A7-17: Ein erkannter Kontoauszug, den der
// Kern nicht liest, kommt gar nicht erst in den Speicher und nennt den Grund des Kerns.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  reihenfolge: [] as string[],
  runPortalUpload: vi.fn(),
  createUncheckedDocumentTx: vi.fn(),
  audit: vi.fn(),
  binden: vi.fn(),
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/actions/audit', () => ({ audit: m.audit }));
vi.mock('@/server/documents/journaled-upload', () => ({
  uploadFailureCause: (fehler: unknown) =>
    fehler instanceof Error && 'phase' in fehler
      ? (fehler as Error & { cause: unknown }).cause
      : fehler,
}));
vi.mock('@/server/documents/portal-upload', () => ({
  runPortalUpload: (...args: unknown[]) => m.runPortalUpload(...args),
  createUncheckedDocumentTx: (...args: unknown[]) => m.createUncheckedDocumentTx(...args),
}));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: (kontext: unknown, fn: (tx: unknown) => unknown) => fn({ kontext }),
}));
vi.mock('@/server/fibu/belege', () => ({
  fibuBelegBindenTx: async (...args: unknown[]) => {
    m.reihenfolge.push('binden');
    return m.binden(...args);
  },
}));

import { bankRefusalText, MAX_STATEMENT_BYTES, MAX_STATEMENT_LINES } from '@taxone/core';
import { UploadRejectedError } from '@taxtronik/storage/errors';
import {
  EINGANG_GRUENDE,
  eingangAntwort,
  eingangDateiname,
  taxoneEingangAnnehmen,
  type EingangKontext,
} from '../eingang';

const TENANT = '11111111-1111-4111-8111-111111111111';
const MANDANT = '33333333-3333-4333-8333-333333333333';
const KONTAKT = '55555555-5555-4555-8555-555555555555';
const DOK = '66666666-6666-4666-8666-666666666666';
const VERSION = '77777777-7777-4777-8777-777777777777';
const SHA = Buffer.alloc(32, 0xab);
const K: EingangKontext = {
  tenantId: TENANT,
  mandantId: MANDANT,
  kontaktId: KONTAKT,
  ip: '203.0.113.7',
  userAgent: 'vitest',
};

const pdf = (name = 'rechnung.pdf') =>
  new File([new TextEncoder().encode('%PDF-1.7\n1 0 obj\n')], name, { type: 'application/pdf' });

beforeEach(() => {
  vi.clearAllMocks();
  m.reihenfolge = [];
  m.createUncheckedDocumentTx.mockResolvedValue({ documentId: DOK, versionId: VERSION });
  // Ablauf der Pipeline: Vorprüfung, Bytes, Commit-Transaktion mit Nachprüfung.
  m.runPortalUpload.mockImplementation(async (opts: Record<string, unknown>) => {
    m.reihenfolge.push('ablegen');
    const tx = { client: { findFirst: async () => ({ id: MANDANT }) } };
    const check = opts['check'] as (tx: unknown, phase: string) => Promise<void>;
    await check(tx, 'pre');
    await (opts['readBytes'] as () => Promise<Buffer>)();
    await check(tx, 'post');
    const eintragen = opts['eintragen'] as (tx: unknown, i: unknown) => Promise<unknown>;
    return eintragen(tx, { prepared: { sha256: SHA, detectedMime: 'application/pdf' } });
  });
});

describe('taxoneEingangAnnehmen', () => {
  it('trägt den Beleg ungeprüft ein und bindet ihn an fibu', async () => {
    const ergebnis = await taxoneEingangAnnehmen(K, [pdf()]);
    expect(ergebnis).toEqual({
      angenommen: ['rechnung.pdf'],
      abgewiesen: [],
      kontoauszug: false,
    });
    expect(m.reihenfolge).toEqual(['ablegen', 'binden']);
    expect(m.binden).toHaveBeenCalledWith(
      expect.objectContaining({ client: expect.anything() }),
      { tenantId: TENANT, actorId: KONTAKT, actorType: 'CLIENT_CONTACT' },
      {
        tenantId: TENANT,
        mandantId: MANDANT,
        dokumentId: DOK,
        versionId: VERSION,
        sha256: SHA.toString('hex'),
        zweck: 'TAXONE_EINGANG',
        vonArt: 'MANDANT',
        vonId: KONTAKT,
      },
    );
    const upload = m.runPortalUpload.mock.calls[0]![0] as {
      runTx: (fn: (tx: unknown) => unknown) => unknown;
      tenantId: string;
      storage: unknown;
    };
    expect(upload.tenantId).toBe(TENANT);
    expect(upload.runTx((tx) => tx)).toEqual({
      kontext: { tenantId: TENANT, actorId: KONTAKT, actorType: 'CLIENT_CONTACT' },
    });
    expect(upload.storage).toEqual({ tier: 'GOBD', classification: 'GOBD_INVOICE' });
    const dokument = m.createUncheckedDocumentTx.mock.calls[0]![1] as {
      documentData: Record<string, unknown>;
      createdById: string;
      mimeType: string;
    };
    expect(dokument.documentData).toMatchObject({
      tenantId: TENANT,
      clientId: MANDANT,
      title: 'rechnung.pdf',
      classification: 'GOBD_INVOICE',
      origin: 'PORTAL_UPLOAD',
    });
    expect(dokument.mimeType).toBe('application/pdf');
    expect(dokument.documentData['sharedWithClientAt']).toBeInstanceOf(Date);
    expect(dokument.createdById).toBe(KONTAKT);
    expect(m.audit).toHaveBeenCalledWith(
      expect.anything(),
      { tenantId: TENANT, actorId: KONTAKT, actorType: 'CLIENT_CONTACT' },
      expect.objectContaining({
        action: 'document.upload',
        resourceId: DOK,
        after: expect.objectContaining({ source: 'portal.taxone' }),
      }),
    );
  });

  it('FP-A9-14: liest die Datei nur einmal ein und legt genau diese Bytes ab', async () => {
    const datei = pdf();
    const lesen = vi.spyOn(datei, 'arrayBuffer');
    let abgelegt: Buffer | null = null;
    m.runPortalUpload.mockImplementationOnce(async (opts: Record<string, unknown>) => {
      abgelegt = await (opts['readBytes'] as () => Promise<Buffer>)();
    });
    await taxoneEingangAnnehmen(K, [datei]);
    expect(abgelegt).toEqual(Buffer.from('%PDF-1.7\n1 0 obj\n'));
    expect(lesen).toHaveBeenCalledTimes(1);
  });

  it('weist vor jedem Scan ab: leer, zu groß, fremdes Format, mehr als 20', async () => {
    const leer = new File([], 'leer.pdf');
    const gross = new File([new Uint8Array(15 * 1024 * 1024 + 1)], 'gross.pdf');
    const text = new File(['nur Text, kein Beleg'], 'notiz.txt');
    const ergebnis = await taxoneEingangAnnehmen(K, [leer, gross, text]);
    expect(ergebnis.abgewiesen).toEqual([
      { fileName: 'leer.pdf', reason: EINGANG_GRUENDE.leer },
      { fileName: 'gross.pdf', reason: EINGANG_GRUENDE.zuGross },
      { fileName: 'notiz.txt', reason: EINGANG_GRUENDE.format },
    ]);
    expect(m.runPortalUpload).not.toHaveBeenCalled();

    const viele = Array.from({ length: 22 }, (_, i) => pdf(`b${i}.pdf`));
    const zuViele = await taxoneEingangAnnehmen(K, viele);
    expect(zuViele.angenommen).toHaveLength(20);
    expect(zuViele.abgewiesen).toEqual([
      { fileName: 'b20.pdf, b21.pdf', reason: EINGANG_GRUENDE.zuViele, count: 2 },
    ]);
  });

  it('FP-A7-17: Kontoauszug zu lang, zu groß, kaputt oder unbekannt aufgebaut: Grund genannt, nichts gespeichert', async () => {
    const kopf = 'Buchungstag;Verwendungszweck;Auftraggeber;Betrag;Währung\n';
    const zeile = '01.12.2026;Miete Dezember;Beispiel GmbH;-1,00;EUR\n';
    const lang = new File([kopf, zeile.repeat(MAX_STATEMENT_LINES + 1)], 'lang.csv');
    const gross = new File(
      [kopf, zeile.repeat(Math.ceil(MAX_STATEMENT_BYTES / zeile.length))],
      'gross.csv',
    );
    const camt = '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt>';
    const kaputt = new File([`<?xml version="1.0" encoding="UTF-8"?>${camt}<Stmt>`], 'kaputt.xml');
    const fremd = new File(
      ['Kontoumsätze;;;\nDatum;Text;Soll;Haben\n01.12.2026;Miete;800,00;\n'],
      'fremd.csv',
    );
    // Ohne Zeile mit Tag und Betrag erkennt der Kern keine Umsatzliste; CSV ist aber
    // ein mögliches Format, „Dieses Format geht nicht“ wäre falsch.
    const andere = new File(['Artikel;Menge\nSattel;2\n'], 'Liste.CSV');
    const ergebnis = await taxoneEingangAnnehmen(K, [lang, gross, kaputt, fremd, andere]);
    expect(ergebnis.abgewiesen).toEqual([
      { fileName: 'lang.csv', reason: bankRefusalText('lines') },
      { fileName: 'gross.csv', reason: bankRefusalText('bytes') },
      { fileName: 'kaputt.xml', reason: bankRefusalText('unreadable') },
      { fileName: 'fremd.csv', reason: bankRefusalText('format') },
      { fileName: 'Liste.CSV', reason: bankRefusalText('format') },
    ]);
    expect(m.runPortalUpload).not.toHaveBeenCalled();
    // Ein lesbarer Kontoauszug geht seinen Weg.
    const gut = await taxoneEingangAnnehmen(K, [new File([kopf, zeile], 'gut.csv')]);
    expect(gut).toMatchObject({ angenommen: ['gut.csv'], kontoauszug: true });
  });

  it('zu groß und Speicherausfall: nichts eingetragen, Grund genannt', async () => {
    m.runPortalUpload.mockRejectedValueOnce(new UploadRejectedError('TOO_LARGE', 'x'));
    m.runPortalUpload.mockRejectedValueOnce(new Error('S3 weg'));
    const ergebnis = await taxoneEingangAnnehmen(K, [pdf('a.pdf'), pdf('b.pdf')]);
    expect(ergebnis.abgewiesen.map((a) => a.reason)).toEqual([
      EINGANG_GRUENDE.zuGross,
      EINGANG_GRUENDE.nichtGespeichert,
    ]);
    expect(m.binden).not.toHaveBeenCalled();
    // Nur der unerwartete Fehler wird als Störung protokolliert, ohne Inhalt.
    expect(m.log.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(m.log.error.mock.calls)).not.toContain('S3 weg');
  });

  it('Mandant zwischenzeitlich weg: nichts gespeichert', async () => {
    m.runPortalUpload.mockImplementationOnce(async (opts: Record<string, unknown>) => {
      const check = opts['check'] as (tx: unknown, phase: string) => Promise<void>;
      await check({ client: { findFirst: async () => null } }, 'pre');
    });
    const ergebnis = await taxoneEingangAnnehmen(K, [pdf()]);
    expect(ergebnis.abgewiesen).toEqual([
      { fileName: 'rechnung.pdf', reason: EINGANG_GRUENDE.nichtGespeichert },
    ]);
    expect(m.binden).not.toHaveBeenCalled();
  });
});

describe('eingangAntwort', () => {
  const LEER = { angenommen: [], abgewiesen: [], kontoauszug: false };

  it('FP-A7-16: sagt zu einem Kontoauszug, dass die Kanzlei erst das Bankkonto einrichtet', () => {
    const auszug = { ...LEER, angenommen: ['auszug.csv'], kontoauszug: true };
    const zusatz = 'Den Kontoauszug übernimmt Ihre Kanzlei, sobald sie das Bankkonto';
    for (const stand of ['FEHLT', 'MEHRDEUTIG'] as const) {
      const { status, body } = eingangAntwort(auszug, stand);
      expect(status).toBe(202);
      expect(body.error).toContain('„auszug.csv“ ist angekommen.');
      expect(body.error).toContain(zusatz);
      expect(eingangAntwort({ ...auszug, kontoauszug: false }, stand).body.error).not.toContain(
        zusatz,
      );
    }
    for (const stand of ['VORHANDEN', null] as const) {
      expect(eingangAntwort(auszug, stand).body.error).not.toContain('Bankkonto');
    }
  });

  it('angenommen: 202, ok:false mit ehrlichem Text, keine erfundenen IDs', () => {
    const antwort = eingangAntwort({ ...LEER, angenommen: ['a.pdf'] });
    expect(antwort.status).toBe(202);
    expect(antwort.body).toEqual({
      ok: false,
      error: expect.stringContaining(
        '„a.pdf“ ist angekommen. Virenprüfung und Auswertung laufen noch',
      ),
    });
    expect(antwort.body).not.toHaveProperty('data');
  });

  it('nennt Abgewiesenes, Status nach dem Schwersten', () => {
    expect(
      eingangAntwort({
        ...LEER,
        angenommen: ['a.pdf', 'b.pdf'],
        abgewiesen: [{ fileName: 'x.txt', reason: EINGANG_GRUENDE.format }],
      }).body.error,
    ).toMatch(/^2 Dateien sind angekommen\..*Eine Datei ist nicht angekommen\./);
    expect(
      eingangAntwort({
        ...LEER,
        abgewiesen: [{ fileName: 'g.pdf', reason: EINGANG_GRUENDE.zuGross }],
      }).status,
    ).toBe(413);
    expect(
      eingangAntwort({
        ...LEER,
        abgewiesen: [{ fileName: 'v.pdf', reason: EINGANG_GRUENDE.nichtGespeichert }],
      }).status,
    ).toBe(422);
  });
});

describe('eingangDateiname', () => {
  it('behält gültige Namen, ersetzt ungültige durch einen neutralen', () => {
    expect(eingangDateiname('Rechnung März.pdf')).toBe('Rechnung März.pdf');
    expect(eingangDateiname('a/b\u0000.PDF')).toBe('beleg.pdf');
    expect(eingangDateiname('   ')).toBe('beleg');
  });
});
