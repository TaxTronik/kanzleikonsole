// =============================================================================
// Prüferansicht gegen einen echten fibu-Dienst (ADR 0016, FP-A9-14).
// Fachkatalog: FIBU-AKTEUR-001; im Dienst FIBU-AUDITOR-ACCESS-001
//
// Läuft wie vertrag-dienst.test.ts nur über scripts/fibu/vertragstest.sh (hier
// auch mit dem fibu-Worker: Er erstellt den Export). Der Test richtet über den
// Vertrag eine Buchhaltung ein, schreibt Buchungen fest, erteilt Freigaben und
// liest als Prüfer:
//
//   - Eine Freigabe nur für die Umsatzsteuer und das zweite Halbjahr nennt
//     nichts außerhalb: keine Buchung, kein Konto, keinen Beleg, keine Zahl.
//   - Widerruf und fremde Freigabe weist fibu ab der nächsten Anfrage ab.
//   - Die Antworten stehen, von zufälligen Kennungen befreit, in
//     ../testing/pruefer-antworten.json. Damit rendern die Tests der Prüferseiten
//     (apps/web/src/app/staff/pruefer/__tests__/dienstantworten.test.tsx). Weicht
//     eine Antwort des Dienstes davon ab, ist dieser Test rot. Neu aufzeichnen:
//     FIBU_VERTRAG_AUFZEICHNEN=1 bash scripts/fibu/vertragstest.sh <fibu-checkout>
// =============================================================================

import { createHash, createPrivateKey, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ENDPUNKTE, type AkteurArt, type Endpunkt } from '@taxtronik/fibu-contract';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { NUR_SYSTEMAKTEUR } from '@taxtronik/http-utils/dienst-client';
import { FibuClient, PERSONEN_AKTEURE, type FibuAkteurAngaben, type FibuEingabe } from '../client';
import { FibuNichtBerechtigt, FibuNichtGefunden } from '../fehler';

const URL_DIENST = process.env['FIBU_VERTRAG_URL'] ?? '';
const AUFZEICHNEN = process.env['FIBU_VERTRAG_AUFZEICHNEN'] === '1';
const AUFZEICHNUNG = fileURLToPath(new URL('../testing/pruefer-antworten.json', import.meta.url));
const describeDienst = URL_DIENST ? describe : describe.skip;

/** Steht nur in Buchungen, die die Umsatzsteuer-Freigabe nicht umfasst. */
const AUSSERHALB = 'Nicht im Umfang';

function client(akteurArten: readonly AkteurArt[] = PERSONEN_AKTEURE): FibuClient {
  return new FibuClient({
    config: {
      url: URL_DIENST,
      serviceToken: readFileSync(process.env['FIBU_VERTRAG_TOKEN_DATEI']!, 'utf8').trim(),
      actorKeyId: process.env['FIBU_VERTRAG_KID']!,
      actorPrivateKey: createPrivateKey(
        readFileSync(process.env['FIBU_VERTRAG_SCHLUESSEL_DATEI']!, 'utf8'),
      ),
    },
    akteurArten,
    wiederholung: { retries: 0, baseDelayMs: 0 },
  });
}

type Zeile = { accountCode: string; debit?: string; credit?: string; taxCode?: string };

describeDienst('Prüferansicht gegen den echten fibu-Dienst', () => {
  const tenantId = randomUUID();
  const pruefer = { id: randomUUID(), name: 'Max Mustermann' };
  // Erst in beforeAll: Ohne Dienst (übersprungen) fehlen Token und Schlüssel.
  let personen: FibuClient;
  let alsSystem: FibuClient;
  const system: FibuAkteurAngaben = {
    tnt: tenantId,
    sub: randomUUID(),
    knd: 'SYSTEM',
    nam: 'Kanzleikonsole (Systemakteur)',
  };

  /** Ein Mandant mit eingerichteter Buchhaltung und die Wege der Kanzlei zu ihm. */
  async function mandantAnlegen(name: string) {
    const mandantId = randomUUID();
    const leitung = randomUUID();
    const kanzlei = async <E extends Endpunkt>(
      endpunkt: E,
      eingabe: { params?: Record<string, string>; body?: unknown; query?: unknown } = {},
      sub = leitung,
    ): Promise<z.output<E['antwortSchema']>> => {
      const { daten } = await personen.rufe(endpunkt, {
        ...eingabe,
        params: { mandantId, ...eingabe.params },
        akteur: {
          tnt: tenantId,
          sub,
          knd: 'KANZLEI',
          nam: 'Erika Beispiel',
          cli: { id: mandantId },
          rechte: ['buchen', 'festschreiben', 'verwalten'],
          ltg: true,
          ...(endpunkt.stp === null
            ? {}
            : {
                stp: { akt: endpunkt.stp, gid: randomUUID(), zt: Math.floor(Date.now() / 1000) },
              }),
        },
      } as unknown as FibuEingabe<E>);
      return daten as z.output<E['antwortSchema']>;
    };
    await alsSystem.rufe(ENDPUNKTE.mandantStammdatenSetzen, {
      params: { mandantId },
      body: { name, steuerregion: 'DE-BE' },
      akteur: system,
    });
    const { businessUnitId } = await kanzlei(ENDPUNKTE.buchhaltungEinrichten, {
      body: {
        firstYear: 2026,
        businessUnit: { name: 'Handel', fiscalYearStartMonth: 1 },
        vatFilingMode: 'QUARTERLY',
        vatDurationExtension: false,
      },
    });
    const beleg = async (nummer: number): Promise<string> => {
      const datei = Buffer.from(`%PDF-1.4\n% ${name} ${nummer}\n%%EOF\n`);
      const dokumentId = randomUUID();
      await alsSystem.rufe(ENDPUNKTE.belegEinreichen, {
        params: {},
        query: {
          mandantId,
          dokumentId,
          versionId: randomUUID(),
          sha256: createHash('sha256').update(datei).digest('hex'),
          dateiname: `rechnung-${nummer}.pdf`,
          mime: 'application/pdf',
          zweck: 'FIBU_BELEG',
          vonArt: 'KANZLEI',
          vonId: leitung,
        },
        datei,
        akteur: system,
      });
      return dokumentId;
    };
    const buche = async (
      reference: string,
      tag: string,
      description: string,
      lines: Zeile[],
      mehr: { documentIds?: string[]; offen?: boolean } = {},
    ): Promise<void> => {
      const erfasst = await kanzlei(ENDPUNKTE.buchungErfassen, {
        body: {
          businessUnitId,
          target: { kind: 'CUSTOM', label: `Stapel ${reference}` },
          reference,
          postingDate: tag,
          paymentDate: tag,
          serviceDate: tag,
          euerRecognition: { rule: 'REGULAR_CASH_DATE' },
          description,
          lines,
          invoiceFields: {
            supplierName: 'Beispiel Netz GmbH',
            invoiceNumber: reference,
            invoiceDate: tag,
            invoiceReceivedDate: tag,
          },
          documentIds: mehr.documentIds ?? [],
        },
      });
      if (mehr.offen) return;
      const params = { stapelId: erfasst.batchId };
      const eingereicht = await kanzlei(ENDPUNKTE.stapelEinreichen, {
        params,
        body: { expectedVersion: erfasst.version },
      });
      // Eine zweite Person schreibt fest (Vier-Augen-Prinzip).
      await kanzlei(
        ENDPUNKTE.stapelFestschreiben,
        { params, body: { expectedVersion: eingereicht.version } },
        randomUUID(),
      );
    };
    const erteile = async (umfang: Record<string, unknown>): Promise<string> =>
      (
        await kanzlei(ENDPUNKTE.prueferfreigabeErteilen, {
          body: {
            pruefer,
            scopeKind: 'PERIOD',
            periodFrom: '2026-01-01',
            periodTo: '2026-12-31',
            validFrom: '2026-12-01',
            validUntil: '2099-12-31',
            reason: 'Prüfungsanordnung vom 01.12.2026',
            ...umfang,
          },
        })
      ).grantId;
    return { mandantId, kanzlei, beleg, buche, erteile };
  }

  const vorsteuer = (netto: string, steuer: string, brutto: string): Zeile[] => [
    { accountCode: '4925', debit: netto, taxCode: '9' },
    { accountCode: '1576', debit: steuer, taxCode: '9' },
    { accountCode: '1200', credit: brutto },
  ];

  /** Lesezugriff als Prüfer unter einer Freigabe. */
  const lies = async <E extends Endpunkt>(
    freigabeId: string,
    endpunkt: E,
    eingabe: { params?: Record<string, string>; query?: Record<string, string> } = {},
  ): Promise<z.output<E['antwortSchema']>> => {
    const { daten } = await personen.rufe(endpunkt, {
      ...eingabe,
      params: { freigabeId, ...eingabe.params },
      akteur: {
        tnt: tenantId,
        sub: pruefer.id,
        knd: 'PRUEFER',
        nam: pruefer.name,
        pfg: freigabeId,
      },
    } as unknown as FibuEingabe<E>);
    return daten as z.output<E['antwortSchema']>;
  };

  async function ansichten(freigabeId: string) {
    const konten = await lies(freigabeId, ENDPUNKTE.prueferKontenLesen);
    const bank = konten.accounts.find((k) => k.code === '1200')!;
    return {
      freigabe: await lies(freigabeId, ENDPUNKTE.prueferFreigabeLesen),
      uebersicht: await lies(freigabeId, ENDPUNKTE.prueferUebersichtLesen),
      journal: await lies(freigabeId, ENDPUNKTE.prueferJournalLesen),
      konten,
      kontoblatt: await lies(freigabeId, ENDPUNKTE.prueferKontoblattLesen, {
        params: { kontoId: bank.id },
      }),
      belege: await lies(freigabeId, ENDPUNKTE.prueferBelegeLesen),
      exporte: await lies(freigabeId, ENDPUNKTE.prueferExporteLesen),
    };
  }

  let mandant: Awaited<ReturnType<typeof mandantAnlegen>>;
  let umsatzsteuer = '';
  let euer = '';
  const antworten: Record<string, Awaited<ReturnType<typeof ansichten>>> = {};
  /** Blatt eines Kontos ohne Buchung im Umfang: 404, hier `null`. */
  let blattAusserhalb: z.output<typeof ENDPUNKTE.prueferKontoblattLesen.antwortSchema> | null;
  /** Blatt eines Kontos im Umfang, dessen Buchungen alle vor dem gefilterten Zeitraum liegen. */
  let blattOhneTreffer: z.output<typeof ENDPUNKTE.prueferKontoblattLesen.antwortSchema>;

  beforeAll(async () => {
    personen = client();
    alsSystem = client(NUR_SYSTEMAKTEUR);
    mandant = await mandantAnlegen('Mustermann GmbH');
    const { beleg, buche, kanzlei, erteile } = mandant;
    const [einzeln, erster, zweiter, versicherung] = [
      await beleg(1),
      await beleg(2),
      await beleg(3),
      await beleg(4),
    ];
    await buche(
      'RE-100',
      '2026-08-14',
      'Internetanschluss',
      vorsteuer('100.00', '19.00', '119.00'),
      {
        documentIds: [einzeln],
      },
    );
    // Eine Zahlung für zwei Rechnungen: Der Betrag je Beleg ist nicht erfasst.
    await buche('RE-200', '2026-09-10', 'Zwei Rechnungen', vorsteuer('200.00', '38.00', '238.00'), {
      documentIds: [erster, zweiter],
    });
    await buche(
      'VS-300',
      '2026-09-15',
      `${AUSSERHALB}: ohne Umsatzsteuer`,
      [
        { accountCode: '4360', debit: '300.00' },
        { accountCode: '1200', credit: '300.00' },
      ],
      { documentIds: [versicherung] },
    );
    await buche(
      'RE-050',
      '2026-03-05',
      `${AUSSERHALB}: vor dem Zeitraum`,
      vorsteuer('50.00', '9.50', '59.50'),
    );
    await buche(
      'RE-400',
      '2026-10-01',
      `${AUSSERHALB}: nicht festgeschrieben`,
      vorsteuer('400.00', '76.00', '476.00'),
      { offen: true },
    );
    await kanzlei(ENDPUNKTE.exportAnfordern, {
      body: { exportType: 'GOBD_Z3', periodFrom: '2026-01-01', periodTo: '2026-12-31' },
    });
    // Der Worker erstellt das Archiv; die Konsole holt es ab und nennt ihr Dokument.
    const abholung = await vi.waitFor(async () => {
      const { daten } = await alsSystem.rufe(ENDPUNKTE.abholungLesen, {
        params: {},
        query: { limit: '100' },
        akteur: system,
      });
      const datei = daten.eintraege.find(
        (e) => e.art === 'DATEI' && e.klasse === 'EXPORT_GOBD' && e.mandantId === mandant.mandantId,
      );
      if (datei?.art !== 'DATEI') throw new Error('Export steht noch aus');
      return datei;
    }, 60_000);
    await alsSystem.rufe(ENDPUNKTE.abholungBestaetigen, {
      params: { abholungId: abholung.id },
      body: {
        art: 'DATEI',
        dokument: { dokumentId: randomUUID(), versionId: randomUUID(), sha256: abholung.sha256 },
        klasse: abholung.klasse,
      },
      akteur: system,
    });
    umsatzsteuer = await erteile({ taxScopes: ['VAT_ADVANCE'], periodFrom: '2026-07-01' });
    euer = await erteile({ taxScopes: ['EUER'] });
    antworten['umsatzsteuer'] = await ansichten(umsatzsteuer);
    antworten['euer'] = await ansichten(euer);
    const versicherungen = antworten['euer'].konten.accounts.find((k) => k.code === '4360')!;
    blattAusserhalb = await lies(umsatzsteuer, ENDPUNKTE.prueferKontoblattLesen, {
      params: { kontoId: versicherungen.id },
    }).catch((fehler: unknown) => {
      if (fehler instanceof FibuNichtGefunden) return null;
      throw fehler;
    });
    const bank = antworten['umsatzsteuer'].konten.accounts.find((k) => k.code === '1200')!;
    blattOhneTreffer = await lies(umsatzsteuer, ENDPUNKTE.prueferKontoblattLesen, {
      params: { kontoId: bank.id },
      query: { von: '2026-10-01' },
    });
  }, 180_000);

  it('Umsatzsteuer, zweites Halbjahr: nichts außerhalb des Umfangs, auch nicht als Zahl', () => {
    const a = antworten['umsatzsteuer']!;
    expect(a.journal.entries.map((b) => b.reference)).toEqual(['RE-100', 'RE-200']);
    expect(a.uebersicht).toMatchObject({
      entries: 2,
      documents: 3,
      exports: 0,
      firstPostingDate: '2026-08-14',
      lastPostingDate: '2026-09-10',
    });
    expect(a.konten.accounts.map((k) => [k.code, k.balance])).toEqual([
      ['1200', '-357.00'],
      ['1576', '57.00'],
      ['4925', '300.00'],
    ]);
    expect(a.kontoblatt).toMatchObject({ total: 2, balance: '-357.00' });
    expect(a.belege).toMatchObject({ total: 3 });
    expect(a.exporte).toMatchObject({ total: 0, exports: [] });
    const alles = JSON.stringify(a);
    for (const fremd of [AUSSERHALB, 'VS-300', 'RE-050', 'RE-400', '4360', '2026-03']) {
      expect(alles).not.toContain(fremd);
    }
  });

  it('nennt je Zuordnung, woher der Betrag stammt oder warum er fehlt', () => {
    const zuordnungen = antworten['euer']!.belege.documents.flatMap((d) => d.allocations);
    const je = (reference: string) =>
      zuordnungen
        .filter((z) => z.reference === reference)
        .map((z) => [z.amountStatus, z.grossAmount, z.taxAmount, z.taxCode]);
    expect(je('RE-100')).toEqual([['RECORDED', '119.00', '19.00', '9']]);
    expect(je('RE-200')).toEqual([
      ['MULTIPLE_DOCUMENTS', null, null, '9'],
      ['MULTIPLE_DOCUMENTS', null, null, '9'],
    ]);
    // Ein einziger Beleg an einer Zeile ohne Steuerregel: der Betrag der Zeile.
    expect(je('VS-300')).toEqual([['LINE', '300.00', null, null]]);
  });

  it('EÜR, ganzes Jahr: auch Buchungen ohne Umsatzsteuer und der Export, keine Entwürfe', () => {
    const a = antworten['euer']!;
    expect(a.journal.entries.map((b) => b.reference)).toEqual([
      'RE-050',
      'RE-100',
      'RE-200',
      'VS-300',
    ]);
    expect(a.uebersicht).toMatchObject({ entries: 4, exports: 1 });
    expect(a.exporte.exports).toMatchObject([
      { exportType: 'GOBD_Z3', dokument: { dokumentId: expect.any(String) } },
    ]);
    expect(JSON.stringify(a)).not.toContain('RE-400');
  });

  it('einzelne Gegenstände außerhalb des Umfangs: 404', async () => {
    const beleg = antworten['euer']!.belege.documents.find((d) =>
      d.allocations.some((z) => z.reference === 'VS-300'),
    )!;
    const exportId = antworten['euer']!.exporte.exports[0]!.id;
    await expect(
      lies(umsatzsteuer, ENDPUNKTE.prueferBelegLesen, {
        params: { dokumentId: beleg.beleg.dokumentId },
      }),
    ).rejects.toBeInstanceOf(FibuNichtGefunden);
    await expect(
      lies(umsatzsteuer, ENDPUNKTE.prueferExportLesen, { params: { exportId } }),
    ).rejects.toBeInstanceOf(FibuNichtGefunden);
    expect(blattAusserhalb).toBeNull();
  });

  it('Konto im Umfang, Zeitraum ohne Buchung: leeres Blatt mit Nummer und Namen', () => {
    expect(blattOhneTreffer).toMatchObject({ code: '1200', total: 0, lines: [], balance: '0.00' });
  });

  it('Widerruf wirkt ab der nächsten Anfrage; die Freigabe eines anderen Mandanten bleibt', async () => {
    const andere = await mandantAnlegen('Beispiel Einrichtung GmbH');
    const zweite = await andere.erteile({ taxScopes: ['EUER'] });
    const widerrufen = await mandant.erteile({ taxScopes: ['EUER'] });
    expect((await lies(widerrufen, ENDPUNKTE.prueferFreigabeLesen)).grant.mandantId).toBe(
      mandant.mandantId,
    );
    await mandant.kanzlei(ENDPUNKTE.prueferfreigabeWiderrufen, {
      params: { freigabeId: widerrufen },
      body: { reason: 'Prüfung abgeschlossen am 23.12.2026' },
    });
    for (const endpunkt of [ENDPUNKTE.prueferFreigabeLesen, ENDPUNKTE.prueferJournalLesen]) {
      const fehler = await lies(widerrufen, endpunkt).then(
        () => null,
        (e: unknown) => e,
      );
      expect(fehler).toBeInstanceOf(FibuNichtBerechtigt);
      expect(fehler).toMatchObject({ status: 403, grund: 'FREIGABE_NICHT_GUELTIG' });
    }
    expect((await lies(zweite, ENDPUNKTE.prueferFreigabeLesen)).grant.mandantId).toBe(
      andere.mandantId,
    );
    expect((await lies(zweite, ENDPUNKTE.prueferUebersichtLesen)).entries).toBe(0);
  });

  it('die aufgezeichneten Antworten der Prüferseiten entsprechen dem Dienst', () => {
    const gelesen = ohneZufall({
      umsatzsteuer: { ...antworten['umsatzsteuer'], blattAusserhalb, blattOhneTreffer },
      euer: antworten['euer'],
    });
    if (AUFZEICHNEN) {
      const vendor = JSON.parse(
        readFileSync(new URL('../../../fibu-contract/VENDOR.json', import.meta.url), 'utf8'),
      ) as { quelle: { commit: string } };
      const inhalt = {
        herkunft:
          'Antworten des echten fibu-Dienstes; packages/fibu-client/src/__tests__/vertrag-pruefer.test.ts',
        fibuCommit: vendor.quelle.commit,
        antworten: gelesen,
      };
      writeFileSync(AUFZEICHNUNG, `${JSON.stringify(inhalt, null, 2)}\n`);
    }
    const aufgezeichnet = JSON.parse(readFileSync(AUFZEICHNUNG, 'utf8')) as { antworten: unknown };
    expect(gelesen).toEqual(aufgezeichnet.antworten);
  });
});

/** Ersetzt Kennungen, Prüfsummen und Zeitpunkte des Laufs nach der Reihenfolge ihres Auftretens. */
function ohneZufall(antworten: unknown): unknown {
  const kennungen = new Map<string, string>();
  const summen = new Map<string, string>();
  const nummer = (karte: Map<string, string>, wert: string, stellen: number) => {
    if (!karte.has(wert)) karte.set(wert, String(karte.size + 1).padStart(stellen, '0'));
    return karte.get(wert)!;
  };
  return JSON.parse(
    JSON.stringify(antworten)
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
        (id) => `00000000-0000-4000-8000-${nummer(kennungen, id, 12)}`,
      )
      .replace(/(?<=")[0-9a-f]{64}(?=")/g, (sha) => nummer(summen, sha, 64))
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '2026-12-23T09:00:00.000Z'),
  );
}
