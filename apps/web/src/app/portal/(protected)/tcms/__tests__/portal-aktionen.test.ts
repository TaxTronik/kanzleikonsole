// TCMS Stufe 3, Bereich D: Aktionen des Portals (Kontrollaufgabe, Meldung,
// Freigaben). Ablauf, Gate und Fehlerabbildung testet
// server/tcms/__tests__/aktion.test.ts; hier geht es darum, was die Aktion
// dem Helfer übergibt und wann sie den Dienst ruft. Schutzregeln:
//   - Mandant nur aus der Sitzung: keine Aktion nimmt eine Mandanten-ID an,
//     Formularfelder wie `mandantId` werden ignoriert.
//   - Dateien werden erst angenommen, nachdem das Tax-CMS das Recht meldet
//     (Aufgabe: `rechte.bearbeiten`, Meldung: `rechte.melden` und Programm).
//   - Übermitteln nur ohne Mängel laut Prüfung des Dienstes.
//   - Der Freigabe-Code geht nur in den Body des Dienstaufrufs; er erscheint
//     in keinem Ergebnis und keiner Weiterleitung.
//   - Anlagen einer Kontrollaufgabe sind Nachweise (TCMS-NACHWEIS-001): Das
//     Dokument wird beim Ablegen verknüpft, nach Annahme mit der Nachweis-ID
//     bestätigt, nach eindeutiger Ablehnung oder nach dem Entfernen
//     freigegeben; bei offenem Ausgang bleibt die Sperre.
//   - Anlagen einer Ereignismeldung (TCMS s7) ebenso: gebunden beim Ablegen,
//     Ereignis-ID nach Annahme, Freigabe nach eindeutiger Ablehnung.
// Fachkatalog: TCMS-AKTEUR-001, TCMS-NACHWEIS-001
import { TcmsKonflikt, TcmsNichtVerfuegbar } from '@taxtronik/tcms-client';
import { UploadRejectedError } from '@taxtronik/storage/errors';
import { ENDPUNKTE } from '@taxtronik/tcms-contract';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  spec: null as null | Record<string, unknown>,
  ergebnis: { ok: true } as Record<string, unknown>,
  ablegen: vi.fn(),
  nachweisAblegen: vi.fn(),
  bestaetigen: vi.fn(),
  freigeben: vi.fn(),
  meldungFreigeben: vi.fn(),
  beanspruchen: vi.fn(),
  gesendet: vi.fn(),
  nachfuehren: vi.fn(),
  klaeren: vi.fn(),
  kontext: vi.fn(),
  ansprech: vi.fn(),
  redirect: vi.fn((ziel: string) => {
    throw new Error(`REDIRECT ${ziel}`);
  }),
}));

// E21: Name der Instanz ohne Datenbank (server/settings/instanz-name.ts).
vi.mock('@/server/settings/instanz-name', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/settings/instanz-name')>()),
  readInstanzName: async () => 'Muster Steuerberatung',
  readInstanzNameTx: async () => 'Muster Steuerberatung',
}));
vi.mock('@/server/settings/portal-instanz-name', () => ({
  readPortalInstanzName: async () => 'Muster Steuerberatung',
}));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('next/navigation', () => ({ redirect: h.redirect }));
vi.mock('@/server/tcms/aktion', () => ({
  tcmsPortalAktion: vi.fn(async (spec: Record<string, unknown>) => {
    h.spec = spec;
    return h.ergebnis;
  }),
}));
// Ablage-Modul mit echtem Dateifeld, aber ohne Dokumentenpipeline.
vi.mock('@/server/actions/audit', () => ({}));
vi.mock('@/server/documents/journaled-upload', () => ({}));
vi.mock('@/server/documents/upload-helpers', () => ({}));
vi.mock('@/server/rate-limit', () => ({}));
vi.mock('@/server/settings/portal-features', () => ({}));
vi.mock('@/server/tcms/portal/anlagen', async (original) => ({
  ...(await original<typeof import('@/server/tcms/portal/anlagen')>()),
  portalAnlageAblegen: h.ablegen,
  portalNachweisAblegen: h.nachweisAblegen,
  portalAblageKontext: h.kontext,
}));
// Verknüpfungen (TCMS-NACHWEIS-001) ohne Datenbank; Ablauf aus nachweis-aktion.ts echt.
vi.mock('@/server/tcms/durchfuehrung/verweis', () => ({
  nachweisVerknuepfenTx: vi.fn(),
  nachweisVerknuepfungBestaetigen: h.bestaetigen,
  nachweisVerknuepfungFreigeben: h.freigeben,
  meldungsAnlagenFreigeben: h.meldungFreigeben,
}));
vi.mock('@/server/tcms/kanzlei-personen', () => ({ zustaendigePersonenTx: h.ansprech }));
// Meldevorgang (kk-tcms-s10nach) ohne Datenbank; Ablauf aus meldung.ts echt.
vi.mock('@/server/tcms/portal/meldevorgang', async (original) => ({
  ...(await original<typeof import('@/server/tcms/portal/meldevorgang')>()),
  meldevorgangBeanspruchen: h.beanspruchen,
  meldevorgangGesendet: h.gesendet,
  nachfuehren: h.nachfuehren,
  offeneMeldungenKlaeren: h.klaeren,
}));

import { GESEHEN_FEHLT } from '@/server/tcms/gesehen';
import { DEMO, tcmsFixtures } from '@/__tests__/tcms-fixtures';
import { TCMS_AKTION_TEXTE, TCMS_KEIN_RECHT, TCMS_KONFLIKT_TEXTE } from '@/server/tcms/zustand';
import { CODE_ANFORDERN_KONFLIKT, CODE_NICHT_MEHR_GUELTIG } from '@/components/tcms/portal/texte';
import {
  portalAnlageEntfernenAction,
  portalAnlagenHochladenAction,
  portalAufgabeBestaetigenAction,
  portalAufgabeSpeichernAction,
  portalAufgabeZurueckgebenAction,
} from '../aufgaben/[id]/actions';
import { portalEreignisMeldenAction, portalMeldungenKlaerenAction } from '../ereignis/actions';
import {
  MELDUNG_ABGELAUFEN,
  MELDUNG_AUSGANG_OFFEN,
  MELDUNG_LAEUFT,
} from '@/components/tcms/portal/texte';
import {
  portalFreigabeCodeAnfordernAction,
  portalFreigebenAction,
  portalKenntnisnahmeAction,
} from '../freigaben/actions';

const AUFGABE = 'cmvf9ne7i007kdy7d467junj7';
const NACHWEIS = 'cmvf9ne96007qdy7d0c2yfigq';
const FREIGABE = 'cmvf9nef30095dy7dsx5tay68';
const CODE = '481516';
const TX = { tx: true };
const G = { tenantId: DEMO.tenant, contactId: DEMO.murat, clientId: DEMO.talwind };
const CTX = { tenantId: DEMO.tenant, actorId: DEMO.murat, actorType: 'CLIENT_CONTACT' };
const K = { g: { ...G, ctx: CTX }, akteur: {}, mandantId: DEMO.talwind };
const ABLAGE = { ...G, ctx: CTX };
const VERKNUEPFUNG = 'e1000000-0000-4000-8000-0000000000c1';
const MELDUNG_VERKNUEPFUNG = 'e2000000-0000-4000-8000-0000000000c2';
const EREIGNIS = 'cmvf9ereignis0400abcdef';
const SCHLUESSEL = 'c0ffee00-0000-4000-8000-00000000a001';
const B = { tenantId: DEMO.tenant, mandantId: DEMO.talwind, kontaktId: DEMO.murat };

interface Spec {
  keinRecht?: string;
  mandantId?: unknown;
  parse?: () => { ok: boolean; data?: unknown; error?: string; fieldErrors?: unknown };
  vorbereiten?: (tx: unknown, k: unknown, data: unknown) => Promise<unknown>;
  aufruf: (dienst: unknown, data: unknown, vorbereitet: unknown) => Promise<unknown>;
}

function spec(): Spec {
  expect(h.spec).not.toBeNull();
  return h.spec as unknown as Spec;
}

/** Dienst-Attrappe: Antwort je Endpunktname; protokolliert die Reihenfolge. */
function dienst(antworten: Record<string, unknown>, ablauf: string[] = []) {
  const rufe = vi.fn(async (e: { name: string }) => {
    ablauf.push(e.name);
    return { daten: antworten[e.name] ?? {}, requestId: 'r' };
  });
  return { rufe };
}

function formular(felder: Array<[string, string | File]>): FormData {
  const fd = new FormData();
  for (const [k, v] of felder) fd.append(k, v);
  return fd;
}

function datei(name: string, inhalt = 'a;b\n1;2\n'): File {
  return new File([inhalt], name, { type: 'text/csv' });
}

/** Helfer meldet Fehlschlag: Aktionen mit Weiterleitung nach Erfolg bleiben im Test. */
function ohneWeiterleitung() {
  h.ergebnis = { ok: false, error: 'Test' };
}

/** parse → vorbereiten → aufruf wie der Helfer (ohne Gate). */
async function lauf(antworten: Record<string, unknown>, ablauf: string[] = []) {
  const s = spec();
  const p = s.parse ? s.parse() : { ok: true, data: undefined };
  expect(p.ok, JSON.stringify(p)).toBe(true);
  const v = s.vorbereiten ? await s.vorbereiten(TX, K, p.data) : undefined;
  const d = dienst(antworten, ablauf);
  const r = await s.aufruf(d, p.data, v);
  return { d, r };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.spec = null;
  h.ergebnis = { ok: true };
  h.kontext.mockResolvedValue(ABLAGE);
  h.ablegen.mockImplementation(async (_g, f: File) => ({
    verknuepfungId: MELDUNG_VERKNUEPFUNG,
    verweis: {
      dokumentId: 'd0c00000-0000-4000-8000-0000000000c1',
      dateiname: f.name,
      mime: 'text/csv',
      groesse: f.size,
      sha256: 'cd'.repeat(32),
    },
  }));
  h.meldungFreigeben.mockResolvedValue(1);
  h.beanspruchen.mockImplementation(async (_ctx, _b, schluessel: string) => ({
    art: 'neu',
    id: 'vorgang-1',
    schluessel,
    token: 'lease-1',
  }));
  // Markiert in eigener Lease (kk-tcms-fix4: `false` = Lease verloren, nicht senden).
  h.gesendet.mockResolvedValue(true);
  h.nachfuehren.mockResolvedValue(true);
  h.nachweisAblegen.mockImplementation(async (_g, f: File) => ({
    verknuepfungId: VERKNUEPFUNG,
    verweis: {
      dokumentId: 'd0c00000-0000-4000-8000-0000000000c1',
      dateiname: f.name,
      mime: 'text/csv',
      groesse: f.size,
      sha256: 'cd'.repeat(32),
    },
  }));
  h.bestaetigen.mockResolvedValue(true);
  h.freigeben.mockResolvedValue(1);
  h.ansprech.mockResolvedValue({
    berufstraeger: { id: DEMO.anna, name: 'StB Dr. Anna Muster' },
    hauptbearbeitung: { id: DEMO.leon, name: 'Leon Mustermann' },
  });
});

describe('Mandant nur aus der Sitzung', () => {
  it('keine Portal-Aktion übergibt einen Mandanten; Formularfelder ändern das nicht', async () => {
    const fd = formular([
      ['mandantId', DEMO.seestern],
      ['clientId', DEMO.seestern],
      ['absicht', 'speichern'],
    ]);
    const aufrufe = [
      () => portalAufgabeSpeichernAction(AUFGABE, null, fd),
      () => portalAnlagenHochladenAction(AUFGABE, null, fd),
      () => portalAnlageEntfernenAction(AUFGABE, NACHWEIS, null, fd),
      () => portalAufgabeZurueckgebenAction(AUFGABE, null, fd),
      () => portalAufgabeBestaetigenAction(AUFGABE, null, fd),
      () => portalFreigabeCodeAnfordernAction(FREIGABE, null, fd),
    ];
    for (const aufruf of aufrufe) {
      h.spec = null;
      await aufruf();
      expect(spec()).not.toHaveProperty('mandantId');
    }
    // Pfad-Parameter der Dienstaufrufe ohne Mandant (den setzt der Helfer aus der Sitzung).
    await portalAnlageEntfernenAction(AUFGABE, NACHWEIS, null, fd);
    const { d } = await lauf({});
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.portalAnlageEntfernen, {
      params: { durchfuehrungId: AUFGABE, nachweisId: NACHWEIS },
    });
    // Freigabe der Verknüpfung mit dem Mandanten der Sitzung, nie aus dem Formular.
    expect(h.freigeben).toHaveBeenCalledWith(
      CTX,
      { mandantId: DEMO.talwind, durchfuehrungId: AUFGABE, nachweisId: NACHWEIS },
      'REMOVED',
    );
  });

  it('Entfernen: Verknüpfung erst nach Erfolg im Tax-CMS frei (TCMS-NACHWEIS-001)', async () => {
    await portalAnlageEntfernenAction(AUFGABE, NACHWEIS, null, new FormData());
    const s = spec();
    const p = s.parse!();
    const v = await s.vorbereiten!(TX, K, p.data);
    const fehler = new TcmsKonflikt({ status: 409 });
    const rufe = vi.fn(async () => {
      throw fehler;
    });
    await expect(s.aufruf({ rufe }, p.data, v)).rejects.toBe(fehler);
    expect(h.freigeben).not.toHaveBeenCalled();
  });

  it('ungültige IDs: Ablehnung im Parse, kein Dienstaufruf', async () => {
    await portalAufgabeBestaetigenAction('../fremd', null, new FormData());
    expect(spec().parse!().ok).toBe(false);
    await portalFreigebenAction('x y', null, formular([['code', CODE]]));
    expect(spec().parse!().ok).toBe(false);
  });
});

describe('portalAufgabeSpeichernAction', () => {
  it('Body aus dem Formular nach dem Aufbau laut Dienst; Entwurf speichern', async () => {
    const aufgabe = tcmsFixtures.portalAufgabeK23Murat();
    await portalAufgabeSpeichernAction(
      AUFGABE,
      null,
      formular([
        ['absicht', 'speichern'],
        ['bisher', 'a'.repeat(64)],
        ['schritt_0_erledigt', 'on'],
        ['schritt_0_kommentar', ' exportiert '],
        ['schritt_1_kommentar', ''],
        ['schritt_7_erledigt', 'on'],
        ['ergebnis', 'OHNE_BEFUND'],
        ['ergebnisKommentar', '  '],
      ]),
    );
    expect(spec().keinRecht).toBe('PORTAL_ZUGEORDNET');
    const ablauf: string[] = [];
    const { d, r } = await lauf(
      { portalAufgabeLesen: aufgabe, portalAufgabeSpeichern: aufgabe },
      ablauf,
    );
    expect(ablauf).toEqual(['portalAufgabeLesen', 'portalAufgabeSpeichern']);
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.portalAufgabeSpeichern, {
      params: { durchfuehrungId: AUFGABE },
      body: {
        bisher: 'a'.repeat(64),
        schritte: [
          { erledigt: true, kommentar: 'exportiert' },
          { erledigt: false, kommentar: '' },
        ],
        werte: [],
        ergebnis: 'OHNE_BEFUND',
        ergebnisKommentar: null,
      },
    });
    expect(r).toEqual({ meldung: 'Entwurf gespeichert.' });
  });

  it('Übermitteln mit Mängeln laut Dienst: gespeichert, nicht eingereicht, Mängel als Hinweis', async () => {
    const aufgabe = tcmsFixtures.portalAufgabeK23Murat();
    await portalAufgabeSpeichernAction(
      AUFGABE,
      null,
      formular([
        ['absicht', 'einreichen'],
        ['bisher', 'a'.repeat(64)],
      ]),
    );
    const ablauf: string[] = [];
    const { r } = await lauf(
      { portalAufgabeLesen: aufgabe, portalAufgabeSpeichern: aufgabe },
      ablauf,
    );
    expect(ablauf).not.toContain('portalAufgabeEinreichen');
    expect(r).toEqual({
      warnung: `Entwurf gespeichert, aber noch nicht übermittelt: ${aufgabe.pruefung.maengel.join(' · ')}.`,
    });
  });

  it('Übermitteln ohne Mängel: einreichen nach dem Speichern', async () => {
    const aufgabe = tcmsFixtures.portalAufgabeK23Murat();
    const gespeichert = {
      ...aufgabe,
      inhalt: 'b'.repeat(64),
      pruefung: { ...aufgabe.pruefung, maengel: [] },
    };
    await portalAufgabeSpeichernAction(
      AUFGABE,
      null,
      formular([
        ['absicht', 'einreichen'],
        ['bisher', 'a'.repeat(64)],
      ]),
    );
    const ablauf: string[] = [];
    const { d, r } = await lauf(
      { portalAufgabeLesen: aufgabe, portalAufgabeSpeichern: gespeichert },
      ablauf,
    );
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.portalAufgabeEinreichen, {
      params: { durchfuehrungId: AUFGABE },
      body: { bisher: gespeichert.inhalt },
    });
    expect(ablauf).toEqual([
      'portalAufgabeLesen',
      'portalAufgabeSpeichern',
      'portalAufgabeEinreichen',
    ]);
    expect(r).toEqual({
      meldung: 'Übermittelt. Eine zweite Person bei Ihnen bestätigt nun die Vollständigkeit.',
    });
  });

  // Vollprüfung 2026-12-21 (M75): Das Speichern ist angenommen, das Einreichen nicht.
  it.each([
    [
      'Ausgang offen',
      new TcmsNichtVerfuegbar('STATUS', { status: 503 }),
      `Entwurf gespeichert. Ob er auch übermittelt wurde, steht noch nicht fest. ${TCMS_AKTION_TEXTE.unklar}`,
    ],
    [
      'abgelehnt',
      new TcmsKonflikt({ status: 409 }),
      `Entwurf gespeichert, aber noch nicht übermittelt. ${TCMS_AKTION_TEXTE.konflikt}`,
    ],
  ])(
    'Übermitteln scheitert nach dem Speichern (%s): Hinweis statt Fehlschlag',
    async (_fall, fehler, warnung) => {
      const aufgabe = tcmsFixtures.portalAufgabeK23Murat();
      await portalAufgabeSpeichernAction(
        AUFGABE,
        null,
        formular([
          ['absicht', 'einreichen'],
          ['bisher', 'a'.repeat(64)],
        ]),
      );
      const s = spec();
      const p = s.parse!();
      const v = await s.vorbereiten!(TX, K, p.data);
      const rufe = vi.fn(async (e: { name: string }) => {
        if (e.name === 'portalAufgabeEinreichen') throw fehler;
        return {
          daten: { ...aufgabe, pruefung: { ...aufgabe.pruefung, maengel: [] } },
          requestId: 'r',
        };
      });
      await expect(s.aufruf({ rufe }, p.data, v)).resolves.toEqual({ warnung });
    },
  );

  it('Betrag im falschen Format: Feldfehler, kein Speichern', async () => {
    const aufgabe = tcmsFixtures.portalAufgabeK23Murat();
    aufgabe.kontrolle.kennzahlen = [
      { key: 'umsatz', label: 'Umsatz', differenzAus: null } as never,
    ];
    await portalAufgabeSpeichernAction(
      AUFGABE,
      null,
      formular([
        ['absicht', 'speichern'],
        ['bisher', 'a'.repeat(64)],
        ['wert_umsatz', '12,3,4'],
      ]),
    );
    const ablauf: string[] = [];
    const { r } = await lauf({ portalAufgabeLesen: aufgabe }, ablauf);
    expect(ablauf).toEqual(['portalAufgabeLesen']);
    expect(r).toMatchObject({ ok: false, fieldErrors: { wert_umsatz: [expect.any(String)] } });
  });
});

// Vollprüfung 2026-12-21 (N64): multipart macht aus jedem Umbruch CRLF, das
// Eingabefeld zählt ihn als ein Zeichen.
describe('Freitexte an der Höchstlänge mit Zeilenumbrüchen', () => {
  const ueberMultipart = (fd: FormData): Promise<FormData> => new Response(fd).formData();
  const text = `${`${'x'.repeat(99)}\n`.repeat(39)}${'x'.repeat(99)}!`;

  it('Kontrollaufgabe: im Feld zulässiger Kommentar geht vollständig an den Dienst', async () => {
    const fd = await ueberMultipart(
      formular([
        ['bisher', 'a'.repeat(64)],
        ['absicht', 'speichern'],
        ['ergebnisKommentar', text],
      ]),
    );
    await portalAufgabeSpeichernAction(AUFGABE, null, fd);
    const { d } = await lauf({
      portalAufgabeLesen: tcmsFixtures.portalAufgabeK23Murat(),
      portalAufgabeSpeichern: { inhalt: 'b'.repeat(64), pruefung: { maengel: [] } },
    });
    expect(d.rufe).toHaveBeenLastCalledWith(ENDPUNKTE.portalAufgabeSpeichern, {
      params: { durchfuehrungId: AUFGABE },
      body: expect.objectContaining({ ergebnisKommentar: text }),
    });
  });

  it('Zurückgeben und Ereignismeldung ebenso', async () => {
    await portalAufgabeZurueckgebenAction(
      AUFGABE,
      null,
      await ueberMultipart(formular([['begruendung', text]])),
    );
    expect(spec().parse!()).toMatchObject({ ok: true, data: { body: { begruendung: text } } });
    ohneWeiterleitung();
    await portalEreignisMeldenAction(
      null,
      await ueberMultipart(
        formular([
          ['typ', 'T-01'],
          ['titel', 'Prüfungsanordnung liegt vor'],
          ['beschreibung', text],
          ['datum', '2026-12-01'],
          ['zusage', '1'],
        ]),
      ),
    );
    expect(spec().parse!()).toMatchObject({ ok: true, data: { beschreibung: text } });
  });
});

describe('portalAnlagenHochladenAction', () => {
  it('ohne Bearbeitungsrecht laut Dienst wird keine Datei abgelegt', async () => {
    const aufgabe = tcmsFixtures.portalAufgabeK23Murat();
    aufgabe.rechte.bearbeiten = {
      erlaubt: false,
      grund: 'Nur die durchführende Person.',
      verweigerung: 'PORTAL_ZUGEORDNET',
    };
    await portalAnlagenHochladenAction(AUFGABE, null, formular([['dateien', datei('a.csv')]]));
    const ablauf: string[] = [];
    const { r } = await lauf({ portalAufgabeLesen: aufgabe }, ablauf);
    // TCMS s6: Grund des Dienstes → fester Text der kanzleikonsole, nie dessen Text.
    expect(r).toEqual({
      ok: false,
      error: TCMS_KEIN_RECHT.PORTAL_ZUGEORDNET,
      errorCode: 'FORBIDDEN',
    });
    expect(h.nachweisAblegen).not.toHaveBeenCalled();
    expect(h.ablegen).not.toHaveBeenCalled();
    expect(ablauf).toEqual(['portalAufgabeLesen']);
  });

  it('nur der Zustand steht entgegen (keine Verweigerung): fester Hinweis, nichts abgelegt', async () => {
    const aufgabe = tcmsFixtures.portalAufgabeK23Murat();
    aufgabe.rechte.bearbeiten = {
      erlaubt: false,
      grund: 'Einreichung liegt vor — keine Änderung mehr möglich',
      verweigerung: null,
    };
    await portalAnlagenHochladenAction(AUFGABE, null, formular([['dateien', datei('a.csv')]]));
    const { r } = await lauf({ portalAufgabeLesen: aufgabe });
    expect(r).toEqual({
      ok: false,
      error: 'Für diese Aufgabe können Sie derzeit keine Anlagen hochladen.',
      errorCode: 'CONFLICT',
    });
    expect(h.nachweisAblegen).not.toHaveBeenCalled();
  });

  it('mit Recht: ablegen, Verweis aus der Ablage anhängen; gleicher Inhalt wird übersprungen', async () => {
    const aufgabe = tcmsFixtures.portalAufgabeK23Murat();
    const neu = datei('neu.csv', 'x;y\n');
    const schonDa = datei('alt.csv', 'gleich');
    // SHA-256 von „gleich“ als vorhandener Nachweis.
    const { createHash } = await import('node:crypto');
    aufgabe.nachweise[0]!.sha256 = createHash('sha256').update('gleich').digest('hex');
    await portalAnlagenHochladenAction(
      AUFGABE,
      null,
      formular([
        ['dateien', neu],
        ['dateien', schonDa],
      ]),
    );
    const { d, r } = await lauf({
      portalAufgabeLesen: aufgabe,
      portalAnlageAnhaengen: { nachweis: { id: NACHWEIS } },
    });
    expect(h.kontext).toHaveBeenCalledWith(K.g);
    expect(h.ablegen).not.toHaveBeenCalled();
    expect(h.nachweisAblegen).toHaveBeenCalledTimes(1);
    // Ablegen und Verknüpfen mit genau dieser Durchführung (eine Commit-Transaktion).
    expect(h.nachweisAblegen).toHaveBeenCalledWith(ABLAGE, neu, AUFGABE);
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.portalAnlageAnhaengen, {
      params: { durchfuehrungId: AUFGABE },
      body: {
        verweis: {
          dokumentId: 'd0c00000-0000-4000-8000-0000000000c1',
          dateiname: 'neu.csv',
          mime: 'text/csv',
          groesse: neu.size,
          sha256: 'cd'.repeat(32),
        },
      },
    });
    expect(r).toEqual({ meldung: '1 Datei hochgeladen; bereits vorhanden: alt.csv.' });
    // Annahme: Nachweis-ID an der Verknüpfung, keine Freigabe.
    expect(h.bestaetigen).toHaveBeenCalledWith(CTX, VERKNUEPFUNG, NACHWEIS);
    expect(h.freigeben).not.toHaveBeenCalled();
  });

  it('eindeutige Ablehnung: Verknüpfung frei („nicht angehängt“); offener Ausgang: Sperre bleibt', async () => {
    const aufgabe = tcmsFixtures.portalAufgabeK23Murat();
    const formularMitDatei = () => formular([['dateien', datei('neu.csv', 'x;y\n')]]);
    const mitFehler = async (fehler: Error) => {
      await portalAnlagenHochladenAction(AUFGABE, null, formularMitDatei());
      const s = spec();
      const p = s.parse!();
      const v = await s.vorbereiten!(TX, K, p.data);
      const rufe = vi.fn(async (e: { name: string }) => {
        if (e.name === 'portalAnlageAnhaengen') throw fehler;
        return { daten: aufgabe, requestId: 'r' };
      });
      await expect(s.aufruf({ rufe }, p.data, v)).rejects.toBe(fehler);
    };
    await mitFehler(new TcmsKonflikt({ status: 409 }));
    expect(h.freigeben).toHaveBeenCalledWith(CTX, { verknuepfungId: VERKNUEPFUNG }, 'NOT_ATTACHED');
    expect(h.bestaetigen).not.toHaveBeenCalled();
    h.freigeben.mockClear();
    await mitFehler(new TcmsNichtVerfuegbar('ZEITLIMIT'));
    expect(h.freigeben).not.toHaveBeenCalled();
    expect(h.bestaetigen).not.toHaveBeenCalled();
  });

  // Vollprüfung 2026-12-21 (M75): Teilerfolg statt „Nicht hochgeladen.“.
  describe('mehrere Dateien, eine scheitert', () => {
    const dreiDateien = () =>
      formular([
        ['dateien', datei('a.csv', 'a')],
        ['dateien', datei('b.csv', 'b')],
        ['dateien', datei('c.csv', 'c')],
      ]);
    const hochladen = async (anhaengen: () => unknown) => {
      await portalAnlagenHochladenAction(AUFGABE, null, dreiDateien());
      const s = spec();
      const p = s.parse!();
      const v = await s.vorbereiten!(TX, K, p.data);
      const rufe = vi.fn(async (e: { name: string }) =>
        e.name === 'portalAnlageAnhaengen'
          ? { daten: anhaengen(), requestId: 'r' }
          : { daten: tcmsFixtures.portalAufgabeK23Murat(), requestId: 'r' },
      );
      return { rufe, lauf: s.aufruf({ rufe }, p.data, v) };
    };
    const namen = (rufe: { mock: { calls: Array<[{ name: string }]> } }) =>
      rufe.mock.calls.map((c) => c[0].name);

    it('Ablage weist die zweite Datei ab: die übrigen werden angehängt, die Meldung nennt beides', async () => {
      const verknuepft = { verknuepfungId: VERKNUEPFUNG, verweis: {} };
      h.nachweisAblegen
        .mockResolvedValueOnce(verknuepft)
        .mockRejectedValueOnce(new UploadRejectedError('INFECTED', 'Eicar'))
        .mockResolvedValueOnce(verknuepft);
      const { rufe, lauf } = await hochladen(() => ({ nachweis: { id: NACHWEIS } }));
      await expect(lauf).resolves.toEqual({
        warnung:
          '2 von 3 Dateien hochgeladen. Nicht hochgeladen: b.csv – Die Datei wurde vom Virenscanner abgewiesen.',
      });
      expect(namen(rufe)).toEqual([
        'portalAufgabeLesen',
        'portalAnlageAnhaengen',
        'portalAnlageAnhaengen',
      ]);
    });

    it('Störung beim Anhängen: Ausgang dieser Datei offen, der Rest wird nicht versucht', async () => {
      let nr = 0;
      const { lauf } = await hochladen(() => {
        nr += 1;
        if (nr === 2) throw new TcmsNichtVerfuegbar('ZEITLIMIT');
        return { nachweis: { id: NACHWEIS } };
      });
      await expect(lauf).resolves.toEqual({
        warnung: `1 von 3 Dateien hochgeladen. Noch nicht bestätigt: b.csv – ${TCMS_AKTION_TEXTE.unklar} Noch nicht versucht: c.csv.`,
      });
      expect(h.nachweisAblegen).toHaveBeenCalledTimes(2);
    });

    it('Tax-CMS lehnt die zweite Datei ab (409): Verknüpfung frei, Teilerfolg gemeldet', async () => {
      let nr = 0;
      const { lauf } = await hochladen(() => {
        nr += 1;
        if (nr === 2) throw new TcmsKonflikt({ status: 409 });
        return { nachweis: { id: NACHWEIS } };
      });
      await expect(lauf).resolves.toEqual({
        warnung: `1 von 3 Dateien hochgeladen. Nicht hochgeladen: b.csv – ${TCMS_AKTION_TEXTE.konflikt} Noch nicht versucht: c.csv.`,
      });
      expect(h.freigeben).toHaveBeenCalledTimes(1);
    });

    it('jede Datei abgewiesen: Fehler je Datei, kein Erfolg', async () => {
      h.nachweisAblegen.mockRejectedValue(new UploadRejectedError('INFECTED', 'Eicar'));
      const { lauf } = await hochladen(() => ({ nachweis: { id: NACHWEIS } }));
      const text = 'Die Datei wurde vom Virenscanner abgewiesen.';
      await expect(lauf).resolves.toEqual({
        ok: false,
        error: `a.csv – ${text} b.csv – ${text} c.csv – ${text}`,
      });
    });
  });

  it('zu viele Dateien: Ablehnung im Parse', async () => {
    await portalAnlagenHochladenAction(
      AUFGABE,
      null,
      formular(
        Array.from({ length: 6 }, (_, i) => ['dateien', datei(`${i}.csv`)] as [string, File]),
      ),
    );
    expect(spec().parse!().ok).toBe(false);
  });
});

describe('Bestätigen und Zurückgeben (zweite Person beim Mandanten)', () => {
  it('Vier-Augen prüft der Dienst; die Aktion sendet ID, Begründung bzw. gesehene Fassung', async () => {
    const begruendung = 'Die Bankbelege für September fehlen noch vollständig in der Ablage.';
    await portalAufgabeZurueckgebenAction(AUFGABE, null, formular([['begruendung', begruendung]]));
    expect(spec().keinRecht).toBe('STANDARD');
    let { d } = await lauf({});
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.portalAufgabeZurueckgeben, {
      params: { durchfuehrungId: AUFGABE },
      body: { begruendung },
    });
    const bisher = 'f'.repeat(64);
    await portalAufgabeBestaetigenAction(AUFGABE, null, formular([['bisher', bisher]]));
    ({ d } = await lauf({}));
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.portalAufgabeBestaetigen, {
      params: { durchfuehrungId: AUFGABE },
      body: { bisher },
    });
  });

  it.each([[[]], [[['bisher', 'kaputt']]]] as Array<[Array<[string, string]>]>)(
    'Bestätigen ohne gültige gesehene Fassung: klare Meldung, kein Dienstaufruf (%j)',
    async (felder) => {
      await portalAufgabeBestaetigenAction(AUFGABE, null, formular(felder));
      expect(spec().parse!()).toEqual({
        ok: false,
        error: GESEHEN_FEHLT,
        errorCode: 'VALIDATION_ERROR',
      });
    },
  );
});

describe('portalEreignisMeldenAction', () => {
  const felder: Array<[string, string | File]> = [
    ['typ', 'T-01'],
    ['titel', 'Start auf Kaufland.de'],
    ['beschreibung', 'Ab Dezember verkaufen wir zusätzlich über Kaufland.de.'],
    ['datum', '2026-12-01'],
    ['zusage', '1'],
    ['anlagen', datei('plan.csv')],
    ['mandantId', DEMO.seestern],
    ['benachrichtigen', DEMO.thomas],
    ['idempotenzSchluessel', SCHLUESSEL],
  ];

  it('ohne Melderecht laut Dienst (`melden` der Meldungen, TCMS s7): keine Ablage, keine Meldung', async () => {
    const m = tcmsFixtures.portalMeldungenJana();
    m.melden = false;
    ohneWeiterleitung();
    await portalEreignisMeldenAction(null, formular(felder));
    expect(spec().keinRecht).toBe('PORTAL_ROLLE');
    const ablauf: string[] = [];
    const { r } = await lauf({ portalMeldungenLesen: m }, ablauf);
    expect(r).toEqual({ ok: false, error: TCMS_KEIN_RECHT.PORTAL_ROLLE, errorCode: 'FORBIDDEN' });
    expect(h.ablegen).not.toHaveBeenCalled();
    // Ein Lesezugriff vor dem Upload, keine Portal-Übersicht.
    expect(ablauf).toEqual(['portalMeldungenLesen']);
  });

  it('ohne Programm: keine Ablage', async () => {
    const m = tcmsFixtures.portalMeldungenJana();
    m.programmVorhanden = false;
    ohneWeiterleitung();
    await portalEreignisMeldenAction(null, formular(felder));
    const ablauf: string[] = [];
    const { r } = await lauf({ portalMeldungenLesen: m }, ablauf);
    expect(r).toMatchObject({ ok: false, errorCode: 'FORBIDDEN' });
    expect(h.ablegen).not.toHaveBeenCalled();
    expect(ablauf).toEqual(['portalMeldungenLesen']);
  });

  it('mit Recht: Anlagen ablegen, Meldung mit Verweisen; benachrichtigt wird die Hauptbearbeitung aus der kanzleikonsole', async () => {
    ohneWeiterleitung();
    await portalEreignisMeldenAction(null, formular(felder));
    const ablauf: string[] = [];
    const { d, r } = await lauf(
      {
        portalMeldungenLesen: tcmsFixtures.portalMeldungenJana(),
        portalMeldungErfassen: { id: EREIGNIS, nummer: '2026-T-0400' },
      },
      ablauf,
    );
    expect(ablauf).toEqual(['portalMeldungenLesen', 'portalMeldungErfassen']);
    expect(h.ansprech).toHaveBeenCalledWith(TX, { tenantId: DEMO.tenant, mandantId: DEMO.talwind });
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.portalMeldungErfassen, {
      body: {
        typ: 'T-01',
        titel: 'Start auf Kaufland.de',
        beschreibung: 'Ab Dezember verkaufen wir zusätzlich über Kaufland.de.',
        datum: '2026-12-01',
        anlagen: [expect.objectContaining({ dateiname: 'plan.csv', sha256: 'cd'.repeat(32) })],
        zusageAenderungen: true,
        benachrichtigen: { id: DEMO.leon, name: 'Leon Mustermann' },
        // kk-tcms-s10nach: Idempotenzschlüssel des Formulars.
        idempotenzSchluessel: SCHLUESSEL,
      },
    });
    expect(r).toEqual({ nummer: '2026-T-0400' });
    // TCMS-NACHWEIS-001: Vorgang nur für die Person der Sitzung; abgelegt im
    // Kontext des Kontakts, mit dem Schlüssel gebunden; nach der Annahme trägt
    // die Verknüpfung die Ereignis-ID des Dienstes (über den Vorgang).
    expect(h.beanspruchen).toHaveBeenCalledWith(CTX, B, SCHLUESSEL);
    expect(h.ablegen).toHaveBeenCalledWith(ABLAGE, expect.any(File), SCHLUESSEL);
    expect(h.nachfuehren).toHaveBeenCalledWith(
      CTX,
      B,
      expect.objectContaining({ id: 'vorgang-1' }),
      {
        art: 'angenommen',
        ereignisId: EREIGNIS,
      },
    );
    expect(h.meldungFreigeben).not.toHaveBeenCalled();
  });

  it('Anlagen (TCMS-NACHWEIS-001): eindeutige Ablehnung → Vorgang abgelehnt (frei); offener Ausgang → Hinweis, Vorgang bleibt', async () => {
    const mitFehler = async (fehler: Error) => {
      ohneWeiterleitung();
      await portalEreignisMeldenAction(null, formular(felder));
      const s = spec();
      const p = s.parse!();
      const v = await s.vorbereiten!(TX, K, p.data);
      const rufe = vi.fn(async (e: { name: string }) => {
        if (e.name === 'portalMeldungErfassen') throw fehler;
        return { daten: tcmsFixtures.portalMeldungenJana(), requestId: 'r' };
      });
      return s.aufruf({ rufe }, p.data, v);
    };
    const konflikt = new TcmsKonflikt({ status: 409, konflikt: 'ZWISCHENZEITLICH_GEAENDERT' });
    await expect(mitFehler(konflikt)).rejects.toBe(konflikt);
    expect(h.nachfuehren).toHaveBeenLastCalledWith(CTX, B, expect.anything(), { art: 'abgelehnt' });
    // Offener Ausgang: kein Fehler, sondern ein Hinweis (Formular bleibt mit demselben Schlüssel).
    await expect(mitFehler(new TcmsNichtVerfuegbar('ZEITLIMIT'))).resolves.toEqual({
      warnung: MELDUNG_AUSGANG_OFFEN,
    });
    expect(h.nachfuehren).toHaveBeenLastCalledWith(CTX, B, expect.anything(), { art: 'offen' });
    expect(h.meldungFreigeben).not.toHaveBeenCalled();
  });

  it('Wiederholung läuft bzw. Fenster abgelaufen: Hinweis bzw. feste Meldung, kein Dienstaufruf', async () => {
    for (const [art, erwartet] of [
      ['laeuft', { warnung: MELDUNG_LAEUFT }],
      ['abgelaufen', { ok: false, error: MELDUNG_ABGELAUFEN, errorCode: 'CONFLICT' }],
    ] as const) {
      h.spec = null;
      h.beanspruchen.mockResolvedValueOnce({ art });
      ohneWeiterleitung();
      await portalEreignisMeldenAction(null, formular(felder));
      const ablauf: string[] = [];
      const { r } = await lauf(
        { portalMeldungenLesen: tcmsFixtures.portalMeldungenJana() },
        ablauf,
      );
      expect(r, art).toEqual(erwartet);
      expect(ablauf).toEqual(['portalMeldungenLesen']);
    }
  });

  it('schon angenommen (Klärung war schneller, N67): Hinweis mit der vorhandenen Vorgangsnummer, keine neue Meldung', async () => {
    const meldungen = tcmsFixtures.portalMeldungenJana();
    const vorhanden = meldungen.meldungen[0]!;
    for (const [ereignisId, text] of [
      [vorhanden.id, `Vorgangsnummer ${vorhanden.nummer}`],
      // Nicht in der Liste (z. B. begrenzte Anzeige): Hinweis ohne Nummer.
      ['cmvf9nichtinderliste00', '„Ihre bisherigen Meldungen“'],
    ] as const) {
      h.beanspruchen.mockResolvedValueOnce({ art: 'angenommen', ereignisId });
      ohneWeiterleitung();
      await portalEreignisMeldenAction(null, formular(felder));
      const ablauf: string[] = [];
      const { r } = await lauf({ portalMeldungenLesen: meldungen }, ablauf);
      const { warnung } = r as { warnung: string };
      expect(warnung).toContain('bereits eingegangen');
      expect(warnung).toContain(text);
      expect(warnung).toContain('Änderungen im Formular wurden nicht übernommen');
      expect(ablauf).toEqual(['portalMeldungenLesen']);
      expect(h.ablegen).not.toHaveBeenCalled();
    }
  });

  it('ohne Schlüssel im Formular: neuer Schlüssel (UUID) beim ersten Absenden', async () => {
    ohneWeiterleitung();
    await portalEreignisMeldenAction(
      null,
      formular(felder.filter(([k]) => k !== 'idempotenzSchluessel')),
    );
    await lauf({
      portalMeldungenLesen: tcmsFixtures.portalMeldungenJana(),
      portalMeldungErfassen: { id: EREIGNIS, nummer: '2026-T-0400' },
    });
    const schluessel = h.beanspruchen.mock.calls[0]![2] as string;
    expect(schluessel).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(schluessel).not.toBe(SCHLUESSEL);
    // Ein ungültiger Schlüssel ist ein Formfehler, kein neuer Schlüssel.
    h.spec = null;
    await portalEreignisMeldenAction(
      null,
      formular(
        felder.map(
          ([k, v]) =>
            [k, k === 'idempotenzSchluessel' ? 'kein-uuid' : v] as [string, string | File],
        ),
      ),
    );
    expect(spec().parse!().ok).toBe(false);
  });

  it('Klärung offener Meldungen: nur Vorgänge der Person der Sitzung, Ergebnis als fester Text', async () => {
    h.klaeren.mockResolvedValue({
      angenommen: ['2026-T-0400'],
      geklaert: [SCHLUESSEL],
      aufgeloest: 0,
      offen: 0,
      ungeklaert: 0,
    });
    await portalMeldungenKlaerenAction(null, formular([['mandantId', DEMO.seestern]]));
    expect(spec().keinRecht).toBe('PORTAL_ROLLE');
    const { d, r } = await lauf({});
    expect(h.klaeren).toHaveBeenCalledWith(d, CTX, B);
    // Der Schlüssel der bestätigten Meldung geht an das Formular derselben Person (N67).
    expect(r).toEqual({
      meldung: 'Ihre Meldung ist eingegangen (Vorgangsnummer 2026-T-0400).',
      geklaert: [SCHLUESSEL],
    });
    h.klaeren.mockResolvedValue({
      angenommen: [],
      geklaert: [],
      aufgeloest: 0,
      offen: 1,
      ungeklaert: 0,
    });
    await portalMeldungenKlaerenAction(null, new FormData());
    const { r: offen } = await lauf({});
    expect(offen).toEqual({
      warnung: expect.stringContaining('nicht erreichbar'),
      geklaert: [],
    });
  });

  it('Titel einzeilig (TCMS s8): CR/LF und unsichtbare Zeichen als Feldfehler des Vertrags, kein Dienstaufruf', async () => {
    for (const titel of [
      'Start auf\nKaufland.de',
      `Start ${String.fromCodePoint(0x1f6d2, 0xfe0f)} Kaufland`,
    ]) {
      h.spec = null;
      ohneWeiterleitung();
      await portalEreignisMeldenAction(
        null,
        formular(felder.map(([k, v]) => [k, k === 'titel' ? titel : v] as [string, string | File])),
      );
      const p = spec().parse!();
      expect(p.ok, titel).toBe(false);
      expect((p.fieldErrors as Record<string, string[]>)['titel'], titel).toEqual([
        'Unzulässige Zeichen',
      ]);
    }
  });

  it('nach Erfolg zur Bestätigung mit der Vorgangsnummer des Dienstes', async () => {
    h.ergebnis = { ok: true, nummer: '2026-T-0400' };
    await expect(portalEreignisMeldenAction(null, formular(felder))).rejects.toThrow(
      'REDIRECT /portal/tcms/ereignis?gemeldet=2026-T-0400',
    );
  });
});

describe('Freigabe mit Bestätigungscode', () => {
  it('Code nur im Body des Dienstaufrufs; Ergebnis ohne Code', async () => {
    await portalFreigebenAction(FREIGABE, null, formular([['code', ` ${CODE} `]]));
    expect(spec().keinRecht).toBe('PORTAL_ZUGEORDNET');
    const { d, r } = await lauf({
      portalFreigabeErteilen: { freigegeben: false, grund: 'CODE_FALSCH', verbleibendeVersuche: 3 },
    });
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.portalFreigabeErteilen, {
      params: { freigabeId: FREIGABE },
      body: { code: CODE },
    });
    expect(JSON.stringify(r)).not.toContain(CODE);
  });

  it('falscher Code: fester Text mit Restversuchen, ohne Code', async () => {
    h.ergebnis = { ok: true, freigegeben: false, grund: 'CODE_FALSCH', verbleibend: 2 };
    const r = await portalFreigebenAction(FREIGABE, null, formular([['code', CODE]]));
    expect(r).toEqual({
      ok: false,
      error: 'Der Code stimmt nicht. Noch 2 Versuche.',
      errorCode: 'VALIDATION_ERROR',
    });
    expect(JSON.stringify(r)).not.toContain(CODE);
  });

  it('gesperrt: fester Text ohne Code', async () => {
    h.ergebnis = { ok: true, freigegeben: false, grund: 'GESPERRT', verbleibend: 0 };
    const r = await portalFreigebenAction(FREIGABE, null, formular([['code', CODE]]));
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(CODE);
  });

  it('ungültiger Code: Feldfehler ohne die Eingabe', async () => {
    await portalFreigebenAction(FREIGABE, null, formular([['code', '12345x']]));
    const p = spec().parse!();
    expect(p.ok).toBe(false);
    expect(JSON.stringify(p)).not.toContain('12345x');
  });

  it('Erfolg: Weiterleitung zur Liste ohne Code', async () => {
    h.ergebnis = { ok: true, freigegeben: true };
    await expect(portalFreigebenAction(FREIGABE, null, formular([['code', CODE]]))).rejects.toThrow(
      `REDIRECT /portal/tcms/freigaben?erledigt=${FREIGABE}`,
    );
    expect(String(h.redirect.mock.calls[0]![0])).not.toContain(CODE);
  });

  it('Code anfordern: nur die Freigabe-ID, Ablauf aus der Antwort', async () => {
    await portalFreigabeCodeAnfordernAction(FREIGABE, null, new FormData());
    const { d, r } = await lauf({
      portalFreigabeCodeAnfordern: { codeAblauf: '2026-10-19T18:00:00.000Z' },
    });
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.portalFreigabeCodeAnfordern, {
      params: { freigabeId: FREIGABE },
    });
    expect(r).toEqual({ meldung: expect.stringContaining('gültig bis') });
  });

  it('Code anfordern, 409 ohne Grund (Rückfall; TCMS s8, u. a. mehr als die erlaubten Codes je Stunde): fester Text, nie der des Dienstes', async () => {
    await portalFreigabeCodeAnfordernAction(FREIGABE, null, new FormData());
    const s = spec();
    const p = s.parse!();
    const DIENST_TEXT = 'Sie haben in der letzten Stunde bereits 5 Codes angefordert.';
    const rufe = vi.fn(async () => {
      throw new TcmsKonflikt({ status: 409, code: 'KONFLIKT', meldung: DIENST_TEXT });
    });
    const r = await s.aufruf({ rufe }, p.data, undefined);
    expect(r).toEqual({ ok: false, error: CODE_ANFORDERN_KONFLIKT, errorCode: 'CONFLICT' });
    expect(JSON.stringify(r)).not.toContain('5 Codes');
    // Andere Fehler gehen an die gemeinsame Abbildung des Helfers.
    const ausfall = new TcmsNichtVerfuegbar('ZEITLIMIT');
    await expect(
      s.aufruf(
        {
          rufe: vi.fn(async () => {
            throw ausfall;
          }),
        },
        p.data,
        undefined,
      ),
    ).rejects.toBe(ausfall);
  });

  it('Code anfordern und Freigeben, 409 mit Grund (TCMS s10): fester Text genau zu diesem Grund, nie der des Dienstes', async () => {
    const DIENST_TEXT = 'Text des Dienstes: Anforderung von Jana Beispiel';
    const faelle = [
      [portalFreigabeCodeAnfordernAction, ENDPUNKTE.portalFreigabeCodeAnfordern],
      [portalFreigebenAction, ENDPUNKTE.portalFreigabeErteilen],
    ] as const;
    for (const [aktion, endpunkt] of faelle) {
      h.spec = null;
      await aktion(FREIGABE, null, formular([['code', CODE]]));
      const s = spec();
      const p = s.parse!();
      // Jeder Grund, den der Registereintrag nennt (ein anderer ist ein Protokollfehler des Clients).
      expect(endpunkt.konflikte.length).toBeGreaterThan(0);
      for (const grund of endpunkt.konflikte) {
        const rufe = vi.fn(async () => {
          throw new TcmsKonflikt({
            status: 409,
            code: 'KONFLIKT',
            meldung: DIENST_TEXT,
            konflikt: grund,
          });
        });
        const r = await s.aufruf({ rufe }, p.data, undefined);
        expect(r, `${endpunkt.name} ${grund}`).toEqual({
          ok: false,
          error: TCMS_KONFLIKT_TEXTE[grund],
          errorCode: 'CONFLICT',
        });
        expect(JSON.stringify(r)).not.toContain('Jana');
        expect(JSON.stringify(r)).not.toContain(CODE);
      }
    }
    // Die Texte unterscheiden sich vom bisherigen Sammeltext.
    expect(TCMS_KONFLIKT_TEXTE.ZU_VIELE_CODES).not.toBe(CODE_ANFORDERN_KONFLIKT);
    expect(TCMS_KONFLIKT_TEXTE.CODE_ABGELAUFEN).not.toBe(CODE_NICHT_MEHR_GUELTIG);
  });

  it('Freigeben, 409 ohne Grund (Rückfall: Code abgelaufen – auch nach Schlüsselwechsel –, gesperrt oder erledigt): fester Text ohne Code', async () => {
    await portalFreigebenAction(FREIGABE, null, formular([['code', CODE]]));
    const s = spec();
    const p = s.parse!();
    const rufe = vi.fn(async () => {
      throw new TcmsKonflikt({ status: 409 });
    });
    const r = await s.aufruf({ rufe }, p.data, undefined);
    expect(r).toEqual({ ok: false, error: CODE_NICHT_MEHR_GUELTIG, errorCode: 'CONFLICT' });
    expect(JSON.stringify(r)).not.toContain(CODE);
  });

  it('Kenntnisnahme nur mit Bestätigung des Lesens', async () => {
    ohneWeiterleitung();
    await portalKenntnisnahmeAction(FREIGABE, null, new FormData());
    expect(spec().parse!().ok).toBe(false);
    await portalKenntnisnahmeAction(FREIGABE, null, formular([['gelesen', 'on']]));
    const { d } = await lauf({});
    expect(d.rufe).toHaveBeenCalledWith(ENDPUNKTE.portalKenntnisnahmeBestaetigen, {
      params: { freigabeId: FREIGABE },
      body: { gelesen: true },
    });
  });
});
