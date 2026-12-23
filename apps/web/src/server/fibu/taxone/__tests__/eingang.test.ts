// Fachkatalog: FIBU-PORTAL-001
// Fachkatalog: FIBU-SOURCE-IMPORT-001
// F6 (ADR 0016 Punkt 4): Hineinwerfen in den taxone-Eingang. Die Bytes bleiben
// in der Konsole: erst Ablage über die Upload-Pipeline (Stufe GOBD,
// GOBD_INVOICE, im Portal sichtbar, Audit), dann der Auftrag an den Worker
// (`fibuBelegEinreichenLassen`, Zweck TAXONE_EINGANG, Mandantin als Urheberin).
// Die Ablage bindet den Beleg in derselben Transaktion (FP-A9-10,
// FIBU-NACHWEIS-001): Ohne Auftrag reicht der Worker ihn später nach.
// Grenzen vor jedem Scan; Schadsoftware und Ausfälle ohne Auftrag; ehrliche
// Antwort ohne vorgetäuschte Eingangs-IDs. FP-A7-17: Ein erkannter Kontoauszug, den der
// Kern nicht liest, kommt gar nicht erst in den Speicher und nennt den Grund des Kerns.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  reihenfolge: [] as string[],
  runJournaledUpload: vi.fn(),
  createDocumentWithVersion: vi.fn(),
  audit: vi.fn(),
  binden: vi.fn(),
  einreichen: vi.fn(),
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ log: m.log }));
vi.mock('@/server/actions/audit', () => ({ audit: m.audit }));
vi.mock('@/server/documents/journaled-upload', () => ({
  runJournaledUpload: (...args: unknown[]) => m.runJournaledUpload(...args),
  uploadFailureCause: (fehler: unknown) =>
    fehler instanceof Error && 'phase' in fehler
      ? (fehler as Error & { cause: unknown }).cause
      : fehler,
}));
vi.mock('@/server/documents/upload-helpers', () => ({
  createDocumentWithVersion: (...args: unknown[]) => m.createDocumentWithVersion(...args),
}));
vi.mock('@/server/fibu/belege', () => ({
  fibuBelegBindenTx: async (...args: unknown[]) => {
    m.reihenfolge.push('binden');
    return m.binden(...args);
  },
  fibuBelegEinreichenLassen: async (auftrag: unknown) => {
    m.reihenfolge.push('einreichen');
    return m.einreichen(auftrag);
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
  m.einreichen.mockResolvedValue(undefined);
  m.createDocumentWithVersion.mockResolvedValue({
    document: { id: DOK },
    version: { id: VERSION },
  });
  // Ablauf der Pipeline: Vorprüfung, Bytes, Commit-Transaktion mit Nachprüfung.
  m.runJournaledUpload.mockImplementation(async (opts: Record<string, unknown>) => {
    m.reihenfolge.push('ablegen');
    const tx = { client: { findFirst: async () => ({ id: MANDANT }) } };
    const check = opts['check'] as (tx: unknown, phase: string) => Promise<void>;
    await check(tx, 'pre');
    await (opts['readBytes'] as () => Promise<Buffer>)();
    await check(tx, 'post');
    const commitTx = opts['commitTx'] as (tx: unknown, i: unknown) => Promise<unknown>;
    const result = await commitTx(tx, {
      commit: { sha256: SHA, detectedMime: 'application/pdf', retentionUntil: null },
    });
    return { result };
  });
});

describe('taxoneEingangAnnehmen', () => {
  it('legt zuerst in der Konsole ab und beauftragt danach die Einreichung', async () => {
    const ergebnis = await taxoneEingangAnnehmen(K, [pdf()]);
    expect(ergebnis).toEqual({
      angenommen: ['rechnung.pdf'],
      abgewiesen: [],
      nichtBeauftragt: [],
      kontoauszug: false,
    });
    expect(m.reihenfolge).toEqual(['ablegen', 'binden', 'einreichen']);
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
    const pipeline = m.runJournaledUpload.mock.calls[0]![0] as Record<string, unknown>;
    expect(pipeline['context']).toEqual({
      tenantId: TENANT,
      actorId: KONTAKT,
      actorType: 'CLIENT_CONTACT',
    });
    expect((pipeline['storage'] as () => unknown)()).toEqual({
      tier: 'GOBD',
      classification: 'GOBD_INVOICE',
    });
    const dokument = m.createDocumentWithVersion.mock.calls[0]![1] as {
      documentData: Record<string, unknown>;
      createdById: string;
    };
    expect(dokument.documentData).toMatchObject({
      tenantId: TENANT,
      clientId: MANDANT,
      title: 'rechnung.pdf',
      classification: 'GOBD_INVOICE',
      mimeType: 'application/pdf',
    });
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
    expect(m.einreichen).toHaveBeenCalledWith({
      tenantId: TENANT,
      mandantId: MANDANT,
      dokumentId: DOK,
      versionId: VERSION,
      sha256: SHA.toString('hex'),
      dateiname: 'rechnung.pdf',
      mime: 'application/pdf',
      zweck: 'TAXONE_EINGANG',
      vonArt: 'MANDANT',
      vonId: KONTAKT,
    });
  });

  it('FP-A9-14: liest die Datei nur einmal ein und legt genau diese Bytes ab', async () => {
    const datei = pdf();
    const lesen = vi.spyOn(datei, 'arrayBuffer');
    let abgelegt: Buffer | null = null;
    m.runJournaledUpload.mockImplementationOnce(async (opts: Record<string, unknown>) => {
      abgelegt = await (opts['readBytes'] as () => Promise<Buffer>)();
      return { result: { dokumentId: DOK, versionId: VERSION, sha256: 'ab', mime: 'x/y' } };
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
    expect(m.runJournaledUpload).not.toHaveBeenCalled();
    expect(m.einreichen).not.toHaveBeenCalled();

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
    expect(m.runJournaledUpload).not.toHaveBeenCalled();
    // Ein lesbarer Kontoauszug geht seinen Weg.
    const gut = await taxoneEingangAnnehmen(K, [new File([kopf, zeile], 'gut.csv')]);
    expect(gut).toMatchObject({ angenommen: ['gut.csv'], kontoauszug: true });
  });

  it('Schadsoftware und Scan-Ausfall: nichts beauftragt, Grund genannt', async () => {
    m.runJournaledUpload.mockRejectedValueOnce(new UploadRejectedError('INFECTED', 'x'));
    m.runJournaledUpload.mockRejectedValueOnce(new UploadRejectedError('SCAN_ERROR', 'x'));
    m.runJournaledUpload.mockRejectedValueOnce(new Error('S3 weg'));
    const ergebnis = await taxoneEingangAnnehmen(K, [pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')]);
    expect(ergebnis.abgewiesen.map((a) => a.reason)).toEqual([
      EINGANG_GRUENDE.schadsoftware,
      EINGANG_GRUENDE.nichtGeprueft,
      EINGANG_GRUENDE.nichtGespeichert,
    ]);
    expect(m.einreichen).not.toHaveBeenCalled();
    // Nur der unerwartete Fehler wird als Störung protokolliert, ohne Inhalt.
    expect(m.log.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(m.log.error.mock.calls)).not.toContain('S3 weg');
  });

  it('FP-A9-10: scheitert der Auftrag, bleibt die Datei gespeichert und gebunden', async () => {
    m.einreichen.mockRejectedValueOnce(new Error('Redis weg'));
    const ergebnis = await taxoneEingangAnnehmen(K, [pdf()]);
    expect(ergebnis).toEqual({
      angenommen: [],
      abgewiesen: [],
      nichtBeauftragt: ['rechnung.pdf'],
      kontoauszug: false,
    });
    expect(m.binden).toHaveBeenCalledTimes(1);
    expect(m.log.error).toHaveBeenCalledTimes(1);
  });

  it('Mandant zwischenzeitlich weg: nichts gespeichert, nichts beauftragt', async () => {
    m.runJournaledUpload.mockImplementationOnce(async (opts: Record<string, unknown>) => {
      const check = opts['check'] as (tx: unknown, phase: string) => Promise<void>;
      await check({ client: { findFirst: async () => null } }, 'pre');
      return { result: null };
    });
    const ergebnis = await taxoneEingangAnnehmen(K, [pdf()]);
    expect(ergebnis.abgewiesen).toEqual([
      { fileName: 'rechnung.pdf', reason: EINGANG_GRUENDE.nichtGespeichert },
    ]);
    expect(m.einreichen).not.toHaveBeenCalled();
  });
});

describe('eingangAntwort', () => {
  const LEER = { angenommen: [], abgewiesen: [], nichtBeauftragt: [], kontoauszug: false };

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
      error: expect.stringContaining('„a.pdf“ ist angekommen. Die Auswertung läuft noch'),
    });
    expect(antwort.body).not.toHaveProperty('data');
  });

  it('nennt Abgewiesenes und Nicht-Beauftragtes, Status nach dem Schwersten', () => {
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
        abgewiesen: [{ fileName: 'v.pdf', reason: EINGANG_GRUENDE.schadsoftware }],
      }).status,
    ).toBe(422);
    const offen = eingangAntwort({ ...LEER, nichtBeauftragt: ['a.pdf'] });
    // Angekommen und gebunden: Der Worker reicht nach, nochmals hochladen wäre doppelt.
    expect(offen.status).toBe(202);
    expect(offen.body.error).toBe(
      '„a.pdf“ ist angekommen. Die Auswertung verzögert sich gerade und startet später von selbst. Bitte laden Sie die Datei nicht noch einmal hoch.',
    );
  });
});

describe('eingangDateiname', () => {
  it('behält gültige Namen, ersetzt ungültige durch einen neutralen', () => {
    expect(eingangDateiname('Rechnung März.pdf')).toBe('Rechnung März.pdf');
    expect(eingangDateiname('a/b\u0000.PDF')).toBe('beleg.pdf');
    expect(eingangDateiname('   ')).toBe('beleg');
  });
});
