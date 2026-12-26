// TCMS Stufe 3, Bereich C: Verdrahtung der Aktionen der Feststellungen.
// Ablauf, Gate und Fehlerabbildung testet server/tcms/__tests__/aktion.test.ts;
// hier: Mandant und Objekt aus den gebundenen Argumenten, Prüfung der Eingaben
// nach dem Vertrag (ohne Dienstaufruf bei Fehlern), Personen über personen.ts,
// Endpunkt und Body.
// Fachkatalog: TCMS-AKTEUR-001
import { ENDPUNKTE } from '@taxtronik/tcms-contract';
import { TcmsKonflikt, TcmsNichtVerfuegbar, TcmsUngueltig } from '@taxtronik/tcms-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  spec: null as null | Record<string, unknown>,
  kanzlei: vi.fn(),
  kontakte: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/tcms/aktion', () => ({
  tcmsKanzleiAktion: vi.fn(async (spec: Record<string, unknown>) => {
    h.spec = spec;
    return { ok: true };
  }),
}));
vi.mock('@/server/tcms/personen', () => ({
  kanzleiPersonenFuerMandantTx: h.kanzlei,
  mandantKontakteTx: h.kontakte,
}));

import * as aktionen from '../actions';

const MANDANT = 'a1000000-0000-4000-8000-000000004711';
const TENANT = '7a1e0000-0000-4000-8000-00000000d3e0';
const FID = 'cmvf9q0c40082fu7dh1ef2q31';
const LAND_MELDUNG = 'Bitte das Land als Ländercode angeben (z. B. FR).';
const K = { g: { tenantId: TENANT }, akteur: {}, mandantId: MANDANT };
const BEGRUENDUNG = 'Registrierungspflicht in CZ wird mit der Beraterin vor Ort geklärt.';

interface Spec {
  mandantId: string | null;
  keinRecht?: string;
  felder?: Record<string, string>;
  parse?: () => { ok: boolean; data?: unknown; fieldErrors?: Record<string, string[]> };
  vorbereiten?: (tx: unknown, k: unknown, data: unknown) => Promise<unknown>;
  aufruf: (dienst: unknown, data: unknown, vorbereitet: unknown) => Promise<unknown>;
}

function spec(): Spec {
  expect(h.spec).not.toBeNull();
  return h.spec as unknown as Spec;
}

function dienst(antwort: unknown = {}) {
  return {
    rufe: vi.fn(async (..._eingabe: unknown[]) => {
      if (antwort instanceof Error) throw antwort;
      return { daten: antwort, requestId: 'r' };
    }),
  };
}

function formular(felder: Array<[string, string]>): FormData {
  const fd = new FormData();
  for (const [k, v] of felder) fd.append(k, v);
  return fd;
}

function geparst(): unknown {
  const p = spec().parse!();
  expect(p, JSON.stringify(p.fieldErrors)).toMatchObject({ ok: true });
  return p.data;
}

function fehler(): Record<string, string[]> {
  const p = spec().parse!();
  expect(p.ok).toBe(false);
  return p.fieldErrors ?? {};
}

beforeEach(() => {
  vi.clearAllMocks();
  h.spec = null;
});

describe('Freitexte an der Höchstlänge mit Zeilenumbrüchen', () => {
  // Vollprüfung 2026-12-21 (N64): multipart macht aus jedem Umbruch CRLF, das
  // Eingabefeld (maxLength) zählt ihn als ein Zeichen.
  it('Begründung der §-153-Würdigung und Antrag auf Verwerfen: vollständig, Umbrüche als LF', async () => {
    const text = (laenge: number) => `${'x'.repeat(laenge - 12)}${'\n'.repeat(10)}yz`;
    const ueberMultipart = (fd: FormData): Promise<FormData> => new Response(fd).formData();
    await aktionen.p153EntscheidenAction(
      MANDANT,
      FID,
      null,
      await ueberMultipart(
        formular([
          ['entscheidung', 'KEINE_PFLICHT'],
          ['begruendung', text(4000)],
          ['frist', ''],
          ['bisher', ''],
        ]),
      ),
    );
    expect(geparst()).toMatchObject({ begruendung: text(4000) });
    await aktionen.verwerfenBeantragenAction(
      MANDANT,
      FID,
      null,
      await ueberMultipart(formular([['begruendung', text(2000)]])),
    );
    expect(geparst()).toMatchObject({ begruendung: text(2000) });
  });
});

describe('§-153-Würdigung', () => {
  it('ohne gewählte Option kein Dienstaufruf (keine Vorauswahl), Begründung ≥ 30 Zeichen', async () => {
    await aktionen.p153EntscheidenAction(MANDANT, FID, null, formular([['begruendung', 'kurz']]));
    expect(spec().keinRecht).toBe('WUERDIGEN');
    const fe = fehler();
    expect(fe.entscheidung).toEqual(['Bitte eine der vier Optionen wählen.']);
    expect(fe.begruendung).toBeDefined();
  });

  it('Body mit Entscheidung, Begründung, Frist und bisherigem Stand', async () => {
    await aktionen.p153EntscheidenAction(
      MANDANT,
      FID,
      null,
      formular([
        ['entscheidung', 'WEITERE_KLAERUNG'],
        ['begruendung', BEGRUENDUNG],
        ['frist', '2026-11-15'],
        ['bisher', ''],
      ]),
    );
    const d = dienst({ id: FID, entscheidung: 'WEITERE_KLAERUNG', wiedervorlageNr: 130 });
    await expect(spec().aufruf(d, geparst(), undefined)).resolves.toEqual({
      meldung: 'Entscheidung dokumentiert: Weitere Klärung · Wiedervorlage #130.',
    });
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.p153Entscheiden, {
      params: { feststellungId: FID },
      body: {
        entscheidung: 'WEITERE_KLAERUNG',
        begruendung: BEGRUENDUNG,
        frist: '2026-11-15',
        bisher: null,
      },
    });
  });

  it('ohne Frist kein Fristfeld; bisheriger Stand wird mitgegeben', async () => {
    await aktionen.p153EntscheidenAction(
      MANDANT,
      FID,
      null,
      formular([
        ['entscheidung', 'KEINE_PFLICHT'],
        ['begruendung', BEGRUENDUNG],
        ['frist', ''],
        ['bisher', 'WEITERE_KLAERUNG'],
      ]),
    );
    const d = dienst({ id: FID, entscheidung: 'KEINE_PFLICHT', wiedervorlageNr: null });
    await spec().aufruf(d, geparst(), undefined);
    expect(d.rufe.mock.calls[0]![1]).toEqual({
      params: { feststellungId: FID },
      body: { entscheidung: 'KEINE_PFLICHT', begruendung: BEGRUENDUNG, bisher: 'WEITERE_KLAERUNG' },
    });
  });

  // Befund 62 des Tax-CMS: Eine Frist ohne Wirkung wird abgewiesen, nicht still verworfen.
  it('Frist: Pflicht bei Berichtigung und weiterer Klärung, sonst unzulässig', async () => {
    const mit = async (entscheidung: string, frist: string) => {
      await aktionen.p153EntscheidenAction(
        MANDANT,
        FID,
        null,
        formular([
          ['entscheidung', entscheidung],
          ['begruendung', 'Ausführliche Begründung der Entscheidung im Einzelfall.'],
          ['frist', frist],
          ['bisher', ''],
        ]),
      );
    };
    for (const ohne of ['KEINE_PFLICHT', 'UEBERGABE']) {
      await mit(ohne, '2026-11-15');
      expect(fehler().frist, ohne).toEqual([
        'Diese Entscheidung hat keine Frist. Bitte das Datum entfernen.',
      ]);
      await mit(ohne, '');
      expect(geparst(), ohne).toMatchObject({ entscheidung: ohne });
    }
    for (const pflicht of ['BERICHTIGUNG', 'WEITERE_KLAERUNG']) {
      await mit(pflicht, '');
      expect(fehler().frist, pflicht).toEqual(['Bitte eine Frist angeben.']);
      await mit(pflicht, '0202-11-15');
      expect(fehler().frist, pflicht).toEqual(['Bitte ein Datum ab dem 01.01.1990 angeben.']);
    }
  });
});

describe('Weiterschalten, Verwerfen, Vertraulichkeit', () => {
  it('weiter: gesehener Status im Body; 409 nur „zwischenzeitlich geändert“', async () => {
    await aktionen.feststellungWeiterAction(
      MANDANT,
      FID,
      null,
      formular([['von', 'IN_WUERDIGUNG']]),
    );
    let d = dienst({ id: FID, nummer: 'F-2026-007', status: 'MASSNAHMEN_OFFEN' });
    await expect(spec().aufruf(d, geparst(), undefined)).resolves.toEqual({
      meldung: 'Status: Maßnahmen offen.',
    });
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.feststellungWeiterschalten, {
      params: { feststellungId: FID },
      body: { von: 'IN_WUERDIGUNG' },
    });
    d = dienst(new TcmsKonflikt({ status: 409, meldung: 'Rohtext Anna …' }));
    const r = (await spec().aufruf(d, geparst(), undefined)) as Record<string, string>;
    expect(r).toEqual({
      ok: false,
      error: 'Die Feststellung wurde zwischenzeitlich geändert. Bitte laden Sie die Seite neu.',
      errorCode: 'CONFLICT',
    });
    // Andere Fehler gehen an die Abbildung des Helfers.
    const aus = new TcmsNichtVerfuegbar('ZEITLIMIT');
    await expect(spec().aufruf(dienst(aus), geparst(), undefined)).rejects.toBe(aus);
  });

  it('weiter: gesperrter Schritt (400 mit felder.von) als fester Feldfehler am Schritt', async () => {
    await aktionen.feststellungWeiterAction(
      MANDANT,
      FID,
      null,
      formular([['von', 'MASSNAHMEN_OFFEN']]),
    );
    const gesperrt = (texte: string[], pfad = 'von') =>
      spec().aufruf(
        dienst(new TcmsUngueltig({ [pfad]: texte }, { status: 400, code: 'UNGUELTIG' })),
        geparst(),
        undefined,
      ) as Promise<Record<string, unknown>>;
    // Bekannter Sperrgrund der Domain: Text der kanzleikonsole mit diesem Grund.
    const r = await gesperrt(['Noch nicht möglich: offene Maßnahmen erledigen.']);
    expect(r).toEqual({
      ok: false,
      error: 'Noch nicht möglich: offene Maßnahmen erledigen.',
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: { von: ['Noch nicht möglich: offene Maßnahmen erledigen.'] },
    });
    expect(
      await gesperrt(
        ['Noch nicht möglich: §-153-Würdigung durch Berufsträger steht aus.'],
        'body.von',
      ),
    ).toMatchObject({
      fieldErrors: { von: ['Noch nicht möglich: §-153-Würdigung durch Berufsträger steht aus.'] },
    });
    // Unbekannter Text (z. B. geschlossen): fester Rückfall, nie der Rohtext.
    const u = await gesperrt(['Die Feststellung ist geschlossen <b>Rohtext</b>']);
    expect(u.fieldErrors).toEqual({
      von: [
        'Dieser Schritt ist auf dem aktuellen Stand nicht möglich. Bitte prüfen Sie die Voraussetzungen unter „Nächster Schritt“ und laden Sie die Seite neu.',
      ],
    });
    expect(JSON.stringify(u)).not.toContain('Rohtext');
    // 400 ohne `von`: gemeinsame Abbildung (Fehler geht weiter).
    const anders = new TcmsUngueltig({ titel: ['x'] }, { status: 400 });
    await expect(spec().aufruf(dienst(anders), geparst(), undefined)).rejects.toBe(anders);
    // Lokal abgewiesen (nicht gesendet): ebenfalls die gemeinsame Abbildung.
    const lokal = new TcmsUngueltig({ von: ['x'] }, { lokal: true });
    await expect(spec().aufruf(dienst(lokal), geparst(), undefined)).rejects.toBe(lokal);
  });

  it('Verwerfen beantragen mit Begründung ≥ 30; bestätigen und ablehnen ohne Body', async () => {
    await aktionen.verwerfenBeantragenAction(
      MANDANT,
      FID,
      null,
      formular([['begruendung', 'kurz']]),
    );
    expect(fehler().begruendung).toBeDefined();
    await aktionen.verwerfenBeantragenAction(
      MANDANT,
      FID,
      null,
      formular([['begruendung', BEGRUENDUNG]]),
    );
    let d = dienst({ id: FID, nummer: 'F', status: 'IN_WUERDIGUNG' });
    await spec().aufruf(d, geparst(), undefined);
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.feststellungVerwerfenBeantragen, {
      params: { feststellungId: FID },
      body: { begruendung: BEGRUENDUNG },
    });
    await aktionen.verwerfenBestaetigenAction(
      MANDANT,
      FID,
      null,
      formular([
        ['antragId', MANDANT],
        ['auswirkung', 'UNKLAR'],
      ]),
    );
    expect(spec().keinRecht).toBe('VERWERFEN_BESTAETIGEN');
    d = dienst({ id: FID, nummer: 'F', status: 'VERWORFEN' });
    await spec().aufruf(d, geparst(), undefined);
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.feststellungVerwerfenBestaetigen, {
      body: { antragId: MANDANT, auswirkung: 'UNKLAR' },
      params: { feststellungId: FID },
    });
    await aktionen.verwerfenAblehnenAction(MANDANT, FID, null, formular([]));
    d = dienst({ id: FID, zurueckgezogen: true });
    await expect(spec().aufruf(d, undefined, undefined)).resolves.toEqual({
      meldung: 'Antrag zurückgezogen.',
    });
  });

  it('vertraulich: nur 0/1, Recht VERTRAULICH', async () => {
    await aktionen.vertraulichAction(MANDANT, FID, null, formular([['vertraulich', 'ja']]));
    expect(fehler().vertraulich).toBeDefined();
    await aktionen.vertraulichAction(MANDANT, FID, null, formular([['vertraulich', '1']]));
    expect(spec().keinRecht).toBe('WUERDIGEN');
    const d = dienst({ id: FID, vertraulich: true, geaendert: true });
    await expect(spec().aufruf(d, geparst(), undefined)).resolves.toEqual({
      meldung: 'Als vertraulich markiert – nur für Beteiligte sichtbar.',
    });
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.feststellungVertraulichSetzen, {
      params: { feststellungId: FID },
      body: { vertraulich: true },
    });
  });

  it('ungültige gebundene Feststellung: kein Dienstaufruf', async () => {
    await aktionen.verwerfenBestaetigenAction(MANDANT, 'F-2026-007', null, formular([]));
    const d = dienst();
    await expect(spec().aufruf(d, undefined, undefined)).rejects.toThrow(
      'Feststellung nicht gefunden.',
    );
    expect(d.rufe).not.toHaveBeenCalled();
  });
});

describe('Maßnahmen', () => {
  it('Verantwortliche Kanzleiperson nur über kanzleiPersonenFuerMandantTx dieses Mandanten', async () => {
    const STAFF = 'b1000000-0000-4000-8000-000000000002';
    await aktionen.massnahmeAnlegenAction(
      MANDANT,
      FID,
      null,
      formular([
        ['beschreibung', 'Registrierung in CZ beauftragen'],
        ['verantwortlich', `KANZLEI:${STAFF.toUpperCase()}`],
        ['frist', '2026-11-30'],
        ['mandantId', 'a1000000-0000-4000-8000-000000004720'],
      ]),
    );
    const s = spec();
    expect(s.mandantId).toBe(MANDANT);
    h.kanzlei.mockResolvedValue([{ id: STAFF, name: 'Leon Mustermann' }]);
    const v = await s.vorbereiten!({ tx: 1 }, K, geparst());
    expect(h.kanzlei).toHaveBeenCalledWith(
      { tx: 1 },
      { tenantId: TENANT, mandantId: MANDANT },
      [STAFF],
      {
        feld: 'verantwortlich',
      },
    );
    expect(h.kontakte).not.toHaveBeenCalled();
    const d = dienst({ id: 'm', wiedervorlageNr: 131 });
    await expect(s.aufruf(d, geparst(), v)).resolves.toEqual({
      meldung: 'Maßnahme angelegt · Wiedervorlage #131.',
    });
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.massnahmeAnlegen, {
      params: { feststellungId: FID },
      body: {
        beschreibung: 'Registrierung in CZ beauftragen',
        verantwortlich: { id: STAFF, art: 'KANZLEI' },
        frist: '2026-11-30',
      },
    });
  });

  it('Verantwortlicher Kontakt nur über mandantKontakteTx; ungültiger Wert ohne Dienstaufruf', async () => {
    const KONTAKT = 'b1000000-0000-4000-8000-000000000011';
    await aktionen.massnahmeAnlegenAction(
      MANDANT,
      FID,
      null,
      formular([
        ['beschreibung', 'Verbringensmeldung nachholen'],
        ['verantwortlich', `MANDANT:${KONTAKT}`],
        ['frist', '2026-11-30'],
      ]),
    );
    h.kontakte.mockResolvedValue([{ id: KONTAKT, name: 'Jana', aktiv: true }]);
    await expect(spec().vorbereiten!({}, K, geparst())).resolves.toEqual({
      id: KONTAKT,
      art: 'MANDANT',
    });
    expect(h.kontakte).toHaveBeenCalledWith(
      {},
      { tenantId: TENANT, mandantId: MANDANT },
      [KONTAKT],
      {
        feld: 'verantwortlich',
      },
    );
    await aktionen.massnahmeAnlegenAction(
      MANDANT,
      FID,
      null,
      formular([
        ['beschreibung', 'Verbringensmeldung nachholen'],
        ['verantwortlich', KONTAKT],
        ['frist', '2026-11-30'],
      ]),
    );
    expect(fehler().verantwortlich).toEqual(['Bitte eine verantwortliche Person wählen.']);
  });

  it('erledigen: Nachweis ≥ 10 Zeichen, Maßnahme gebunden', async () => {
    await aktionen.massnahmeErledigenAction(
      MANDANT,
      'cmassnahme00000000001',
      null,
      formular([['nachweis', 'Beleg im DMS, Vorgang 4711.']]),
    );
    const d = dienst({ id: 'cmassnahme00000000001', wiedervorlageNr: 121 });
    await expect(spec().aufruf(d, geparst(), undefined)).resolves.toEqual({
      meldung: 'Maßnahme #121 erledigt.',
    });
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.massnahmeErledigen, {
      params: { massnahmeId: 'cmassnahme00000000001' },
      body: { nachweis: 'Beleg im DMS, Vorgang 4711.' },
    });
  });
});

describe('Erfassen, Würdigung, Erklärung, Nachkontrolle', () => {
  it('erfassen: Durchführung nur bei Quelle Kontrolle, Risiken ohne Dubletten', async () => {
    const R = 'cmvf9pzjt000bfu7d577g29ub';
    const felder: Array<[string, string]> = [
      ['titel', 'Clearingkonto Klarna mit Restsaldo'],
      ['sachverhalt', 'Restsaldo zum Monatsende auf dem Klarna-Clearingkonto.'],
      ['quelle', 'HINWEIS'],
      ['quelleText', 'Hinweis Buchhaltung'],
      ['durchfuehrungId', 'cmvf9q02e005efu7dgfw846up'],
      ['klasse', 'DURCHFUEHRUNGSMANGEL'],
      ['schwere', 'GERING'],
      ['auswirkung', 'NEIN'],
      ['risiken', R],
      ['risiken', R],
    ];
    await aktionen.feststellungErfassenAction(MANDANT, null, formular(felder));
    expect(spec().keinRecht).toBe('BEARBEITEN');
    const daten = geparst() as Record<string, unknown>;
    expect(daten).not.toHaveProperty('durchfuehrungId');
    expect(daten.risikoIds).toEqual([R]);
    const d = dienst({
      id: 'f',
      nummer: 'F-2026-008',
      auswirkung: 'UNKLAR',
      auswirkungHerabgestuft: true,
    });
    await expect(spec().aufruf(d, daten, undefined)).resolves.toEqual({
      meldung:
        'Feststellung F-2026-008 erfasst. Die steuerliche Auswirkung „nein“ stufen nur Berufsträger:innen ein; sie ist als „unklar“ zur Würdigung erfasst.',
    });
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.feststellungErfassen, { body: daten });

    felder[2] = ['quelle', 'KONTROLLE'];
    await aktionen.feststellungErfassenAction(MANDANT, null, formular(felder));
    expect(geparst()).toMatchObject({ durchfuehrungId: 'cmvf9q02e005efu7dgfw846up' });
  });

  it('erfassen: Titel einzeilig (TCMS s8) – CR/LF, Richtungs- und unsichtbare Zeichen als Feldfehler des Vertrags', async () => {
    const z = (...cps: number[]) => String.fromCodePoint(...cps);
    for (const titel of [
      'Clearingkonto\r\nKlarna',
      `Clearing${z(0x202e)}konto Klarna`,
      `Clearingkonto Klarna ${z(0x26a0, 0xfe0f)}`,
      `Clearing${z(0x034f)}konto`,
      `Clearing${z(0x180b)}konto`,
      `Clearing${z(0xe0041)}konto`,
    ]) {
      h.spec = null;
      await aktionen.feststellungErfassenAction(
        MANDANT,
        null,
        formular([
          ['titel', titel],
          ['sachverhalt', 'Restsaldo zum Monatsende auf dem Klarna-Clearingkonto.'],
          ['quelle', 'HINWEIS'],
          ['quelleText', 'Hinweis Buchhaltung'],
          ['klasse', 'DURCHFUEHRUNGSMANGEL'],
          ['schwere', 'GERING'],
          ['auswirkung', 'NEIN'],
        ]),
      );
      expect(fehler().titel, titel).toEqual(['Unzulässige Zeichen']);
    }
  });

  it('erfassen: Quellangabe einzeilig (TCMS s10) – Zeilenumbruch, TAB, Richtungs- und unsichtbare Zeichen als Feldfehler des Vertrags', async () => {
    const z = (...cps: number[]) => String.fromCodePoint(...cps);
    for (const quelleText of [
      'Außenprüfung\nUSt 2024',
      'Außenprüfung\r\nUSt 2024',
      'Außenprüfung\tUSt 2024',
      `Außenprüfung ${z(0x202e)}USt 2024`,
      `Außen${z(0x200b)}prüfung`,
      `Außenprüfung${z(0x2028)}USt`,
    ]) {
      h.spec = null;
      await aktionen.feststellungErfassenAction(
        MANDANT,
        null,
        formular([
          ['titel', 'Clearingkonto Klarna mit Restsaldo'],
          ['sachverhalt', 'Restsaldo zum Monatsende auf dem Klarna-Clearingkonto.'],
          ['quelle', 'HINWEIS'],
          ['quelleText', quelleText],
          ['klasse', 'DURCHFUEHRUNGSMANGEL'],
          ['schwere', 'GERING'],
          ['auswirkung', 'NEIN'],
        ]),
      );
      expect(fehler().quelleText, JSON.stringify(quelleText)).toEqual(['Unzulässige Zeichen']);
    }
  });

  it('Erklärung: Steuerart, Land und Zeitraum einzeilig (TCMS s10) – Feldfehler des Vertrags, kein Dienstaufruf', async () => {
    const z = (...cps: number[]) => String.fromCodePoint(...cps);
    const gut: Record<string, string> = { steuerart: 'USt (OSS)', land: 'CZ', zeitraum: 'Q3 2026' };
    for (const feld of ['steuerart', 'land', 'zeitraum']) {
      for (const schlecht of [
        `${gut[feld]}\n2`,
        `${gut[feld]}\t2`,
        `${z(0x202e)}${gut[feld]}`,
        `${gut[feld]}${z(0x200b)}`,
      ]) {
        h.spec = null;
        await aktionen.erklaerungAction(
          MANDANT,
          FID,
          null,
          formular([
            ...Object.entries({ ...gut, [feld]: schlecht }),
            ['auswirkungEur', ''],
          ] as Array<[string, string]>),
        );
        // Das Land ist ein Ländercode (Tax-CMS 84fc031): eigener Text des Vertrags.
        expect(fehler(), `${feld} ${JSON.stringify(schlecht)}`).toEqual({
          [feld]: [feld === 'land' ? LAND_MELDUNG : 'Unzulässige Zeichen'],
        });
      }
    }
  });

  it('Erklärung: Land nur als Ländercode, ausgeschrieben = Feldfehler', async () => {
    const mit = (land: string) =>
      aktionen.erklaerungAction(
        MANDANT,
        FID,
        null,
        formular([
          ['steuerart', 'USt (OSS)'],
          ['land', land],
          ['zeitraum', 'Q3 2026'],
          ['auswirkungEur', ''],
        ]),
      );
    for (const schlecht of ['Frankreich', '', 'F1']) {
      await mit(schlecht);
      expect(fehler(), schlecht).toEqual({ land: [LAND_MELDUNG] });
    }
    await mit('FR');
    expect(geparst()).toMatchObject({ land: 'FR' });
  });

  it('Erklärung: deutscher Betrag, leer = zu klären, unlesbar = Feldfehler', async () => {
    const basis: Array<[string, string]> = [
      ['steuerart', 'USt (OSS)'],
      ['land', 'CZ'],
      ['zeitraum', 'Q3 2026'],
    ];
    await aktionen.erklaerungAction(
      MANDANT,
      FID,
      null,
      formular([...basis, ['auswirkungEur', '1.234,50']]),
    );
    expect(geparst()).toMatchObject({ auswirkungEur: 1234.5 });
    await aktionen.erklaerungAction(
      MANDANT,
      FID,
      null,
      formular([...basis, ['auswirkungEur', '']]),
    );
    expect(geparst()).toMatchObject({ auswirkungEur: null });
    // Vollprüfung 2026-12-21 (M74): „1,234.56“ wurde als 1,23 gespeichert.
    for (const unlesbar of ['viel', '1,234.56', '12,345.00', '1.23,4']) {
      await aktionen.erklaerungAction(
        MANDANT,
        FID,
        null,
        formular([...basis, ['auswirkungEur', unlesbar]]),
      );
      expect(fehler().auswirkungEur).toEqual(['Bitte einen Betrag im Format 1.234,56 angeben.']);
    }
  });

  // Vollprüfung 2026-12-21 (S2): Den Vergleich macht der Dienst unter der Zeilensperre.
  it('überschreibt keine inzwischen geänderten Würdigungsangaben', async () => {
    const gesehen = { schwere: 'MITTEL', auswirkung: 'UNKLAR', ursache: 'Zeile 1\nZeile 2' };
    await aktionen.wuerdigungAction(
      MANDANT,
      FID,
      null,
      formular([
        ['schwere', 'HOCH'],
        ['auswirkung', 'UNKLAR'],
        ['ursache', ''],
        ['bisher', JSON.stringify(gesehen)],
      ]),
    );
    const daten = geparst();
    const veraltet = { rufe: vi.fn().mockRejectedValue(new TcmsKonflikt({ status: 409 })) };
    await expect(spec().aufruf(veraltet, daten, undefined)).resolves.toEqual({
      ok: false,
      errorCode: 'CONFLICT',
      error: expect.stringMatching(/^Die Würdigungsangaben wurden inzwischen geändert/),
    });
    // Gesendet wird der gesehene Stand; nichts wird nachgelesen.
    expect(veraltet.rufe).toHaveBeenCalledExactlyOnceWith(ENDPUNKTE.wuerdigungAktualisieren, {
      params: { feststellungId: FID },
      body: { schwere: 'HOCH', auswirkung: 'UNKLAR', ursache: null, bisher: gesehen },
    });
  });

  it.each([null, '', '{}', '{"schwere":"HOCH","auswirkung":"JA"}'])(
    'Würdigungsangaben ohne gesehenen Stand (%j): Hinweis zum Neuladen, kein Dienstaufruf',
    async (bisher) => {
      await aktionen.wuerdigungAction(
        MANDANT,
        FID,
        null,
        formular([
          ['schwere', 'HOCH'],
          ['auswirkung', 'JA'],
          ['ursache', ''],
          ...(bisher === null ? [] : [['bisher', bisher] as [string, string]]),
        ]),
      );
      expect(fehler().bisher).toEqual([
        'Der angezeigte Stand fehlt. Bitte laden Sie die Seite neu.',
      ]);
    },
  );

  it('Würdigung und Nachkontrolle: Body nach Vertrag', async () => {
    await aktionen.wuerdigungAction(
      MANDANT,
      FID,
      null,
      formular([
        ['schwere', 'HOCH'],
        ['auswirkung', 'JA'],
        ['ursache', ''],
        ['bisher', '{"schwere":"MITTEL","auswirkung":"UNKLAR","ursache":null}'],
      ]),
    );
    let d = dienst({ id: FID, nummer: 'F', status: 'IN_WUERDIGUNG' });
    await spec().aufruf(d, geparst(), undefined);
    expect(d.rufe.mock.calls[0]![1]).toEqual({
      params: { feststellungId: FID },
      body: {
        schwere: 'HOCH',
        auswirkung: 'JA',
        ursache: null,
        bisher: { schwere: 'MITTEL', auswirkung: 'UNKLAR', ursache: null },
      },
    });
    await aktionen.nachkontrolleAction(
      MANDANT,
      FID,
      null,
      formular([
        ['kontrolleId', 'cmvf9pzqd001nfu7dv1wne7oy'],
        ['faelligAm', '2026-11-02'],
      ]),
    );
    d = dienst({ durchfuehrungId: 'neu', kontrolleCode: 'K-EC-04' });
    await expect(spec().aufruf(d, geparst(), undefined)).resolves.toEqual({
      meldung: 'Nachkontrolle K-EC-04 angelegt und verknüpft.',
    });
  });
});
