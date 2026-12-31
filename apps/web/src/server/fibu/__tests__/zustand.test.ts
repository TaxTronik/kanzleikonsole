// Fachkatalog: FIBU-DIENST-001
// F5 (ADR 0016): Abbildung der fibu-Fehler auf Seiten- und Aktionszustände.
// Texte des Dienstes erreichen weder Oberfläche noch Log; jeder Grund der
// festen Listen des Vertrags hat einen festen Text; fremde Fehler bleiben
// unberührt (zentrales Mapping, z. B. STEP_UP_REQUIRED).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock('@/server/logger', () => ({ log }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));

import { generateKeyPairSync } from 'node:crypto';
import {
  FibuClient,
  FibuKonflikt,
  FibuNichtAuthentifiziert,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
  FibuNichtZugelassen,
  FibuProtokollFehler,
  FibuUngueltig,
  PERSONEN_AKTEURE,
} from '@taxtronik/fibu-client';
import {
  ENDPUNKTE,
  KONFLIKT_GRUENDE,
  STATUS_URSACHEN,
  VERWEIGERUNG_GRUENDE,
} from '@taxtronik/fibu-contract';
import { StepUpRequiredError } from '@/server/auth/step-up-grant';
import { FibuAkteurVerweigert } from '../akteur';
import { FibuInaktivError } from '../dienst';
import { UNGUELTIG_JE_GRUND } from '../ungueltig-texte';
import { TEXT_JE_URSACHE } from '../ursache-texte';
import {
  FIBU_AKTION_TEXTE,
  FIBU_AUFTRAG_FEHLER_TEXTE,
  FIBU_KEIN_RECHT,
  FIBU_KONFLIKT_TEXTE,
  auftragFehlerText,
  ungueltigText,
  aktionsFehlerAus,
  ausgangOffen,
  fibuLogFelder,
  protokolliereFibuFehler,
  seitenZustandAus,
} from '../zustand';

const DIENST_TEXT = 'Geheimer Text des Dienstes mit Max Mustermann';
const [TENANT, MANDANT, PERSON] = ['1', '2', '3'].map(
  (n) => `00000000-0000-4000-8000-00000000000${n}`,
);

describe('seitenZustandAus', () => {
  it.each([
    [new FibuInaktivError(), { art: 'NICHT_KONFIGURIERT' }],
    [
      new FibuAkteurVerweigert('KEIN_MANDANTENZUGRIFF'),
      { art: 'KEIN_ZUGRIFF', neuAnmelden: false },
    ],
    [new FibuAkteurVerweigert('SITZUNG_VERALTET'), { art: 'KEIN_ZUGRIFF', neuAnmelden: true }],
    [new FibuAkteurVerweigert('SITZUNG_ABGELAUFEN'), { art: 'KEIN_ZUGRIFF', neuAnmelden: true }],
    [new FibuNichtGefunden({ status: 404 }), 'NICHT_GEFUNDEN'],
    [
      new FibuNichtBerechtigt({ status: 403, grund: 'RECHT_FEHLT' }),
      // E3 (D-83): der Grund des Dienstes bleibt als Schlüssel für den festen Text.
      { art: 'KEIN_ZUGRIFF', neuAnmelden: false, grund: 'RECHT_FEHLT' },
    ],
    [
      new FibuKonflikt({ status: 409, konflikt: 'STATUS_UNPASSEND', requestId: 'r-1' }),
      { art: 'ANFRAGE_UNGUELTIG', requestId: 'r-1' },
    ],
    [new FibuUngueltig({}, { lokal: true }), { art: 'ANFRAGE_UNGUELTIG', requestId: null }],
    [new FibuNichtVerfuegbar('TRANSPORT'), { art: 'NICHT_ERREICHBAR', requestId: null }],
    [
      new FibuNichtAuthentifiziert({ status: 401, requestId: 'kaputt mit leerzeichen' }),
      { art: 'NICHT_ERREICHBAR', requestId: null },
    ],
    [
      // Zugang dieses Prozesses falsch eingerichtet: kein fehlendes Recht der Person.
      new FibuNichtZugelassen({ status: 403, requestId: 'r-2' }),
      { art: 'NICHT_ERREICHBAR', requestId: 'r-2' },
    ],
    [new FibuProtokollFehler('SCHEMA'), { art: 'NICHT_ERREICHBAR', requestId: null }],
    [new Error('fremd'), null],
  ] as const)('%o → %o', (fehler, erwartet) => {
    expect(seitenZustandAus(fehler)).toEqual(erwartet);
  });
});

describe('aktionsFehlerAus', () => {
  const abbilden = (fehler: unknown, felder?: Record<string, string>) =>
    aktionsFehlerAus(fehler, { schreibend: true, ...(felder ? { felder } : {}) });

  it('hat für jeden Grund des Vertrags einen festen Text', () => {
    for (const grund of VERWEIGERUNG_GRUENDE) expect(FIBU_KEIN_RECHT[grund]).toMatch(/\S/);
    for (const konflikt of KONFLIKT_GRUENDE) expect(FIBU_KONFLIKT_TEXTE[konflikt]).toMatch(/\S/);
    // Eine Datei mit mehreren Konten weist fibu mit 200 ab (MEHRERE_KONTEN); ein anderes
    // Bankkonto einzurichten hülfe dort nicht (FP-A7-06).
    expect(FIBU_KONFLIKT_TEXTE.BANKKONTO_ABWEICHEND).not.toMatch(/mehrere/);
  });

  it('zeigt nie den Text des Dienstes, auch nicht bei TAXONE_ABGELEHNT', () => {
    for (const fehler of [
      new FibuKonflikt({ status: 409, konflikt: 'TAXONE_ABGELEHNT', meldung: DIENST_TEXT }),
      new FibuNichtBerechtigt({ status: 403, grund: 'PORTAL_GESPERRT', meldung: DIENST_TEXT }),
      new FibuUngueltig({ 'body.name': [DIENST_TEXT] }, { status: 400, meldung: DIENST_TEXT }),
      new FibuNichtGefunden({ status: 404, meldung: DIENST_TEXT }),
    ]) {
      expect(JSON.stringify(abbilden(fehler))).not.toContain('Geheimer');
    }
  });

  it('ordnet Feldfehler zu (mit und ohne Zuordnung) und verwirft gefährliche Pfade', () => {
    const fehler = new FibuUngueltig(
      {
        'body.name': ['PFLICHTANGABE_FEHLT'],
        'body.__proto__': ['x'],
        'query.von': ['FORMAT_UNGUELTIG'],
        'body.<script>': ['x'],
      },
      { status: 400 },
    );
    expect(abbilden(fehler)).toEqual({
      ok: false,
      error: FIBU_AKTION_TEXTE.ungueltig,
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: {
        name: [UNGUELTIG_JE_GRUND.PFLICHTANGABE_FEHLT],
        von: [UNGUELTIG_JE_GRUND.FORMAT_UNGUELTIG],
      },
      gruende: ['PFLICHTANGABE_FEHLT', 'FORMAT_UNGUELTIG'],
    });
    expect(abbilden(fehler, { name: 'bezeichnung' })).toMatchObject({
      fieldErrors: { bezeichnung: [UNGUELTIG_JE_GRUND.PFLICHTANGABE_FEHLT] },
    });
    expect(abbilden(new FibuUngueltig({}, { status: 400 }))).toEqual({
      ok: false,
      error: FIBU_AKTION_TEXTE.ungueltigOhneFeld,
      errorCode: 'VALIDATION_ERROR',
    });
  });

  it('FP-V2-N01: betroffene Buchungen eines Stapels mit festen Texten, nicht als Eingabefelder', () => {
    // Einreichen und Festschreiben nennen neben `_` jede Buchung; markieren lässt sich nichts.
    const fehler = new FibuUngueltig(
      {
        _: ['PFLICHTANGABE_FEHLT', 'KONTO_UNBEKANNT'],
        'buchungen.11111111-1111-4111-8111-111111111111': ['PFLICHTANGABE_FEHLT'],
        'buchungen.2222222A-2222-4222-8222-222222222222': ['KONTO_UNBEKANNT', 'Text des Dienstes'],
        'buchungen.keine-kennung': ['KONTO_UNBEKANNT'],
      },
      { status: 400 },
    );
    expect(abbilden(fehler)).toEqual({
      ok: false,
      error: FIBU_AKTION_TEXTE.ungueltigOhneFeld,
      errorCode: 'VALIDATION_ERROR',
      buchungen: {
        '11111111-1111-4111-8111-111111111111': [UNGUELTIG_JE_GRUND.PFLICHTANGABE_FEHLT],
        '2222222a-2222-4222-8222-222222222222': [
          UNGUELTIG_JE_GRUND.KONTO_UNBEKANNT,
          FIBU_AKTION_TEXTE.feld,
        ],
      },
      gruende: ['PFLICHTANGABE_FEHLT', 'KONTO_UNBEKANNT'],
    });
  });

  it('E3 (K-R02): fester Text je Prüfcode, Zeile aus dem Pfad, ganze Anfrage ohne Feld, fremde Werte nie', () => {
    // Ein Code an einer Zeile: sein Text mit Zeilennummer als Meldung und am Feld.
    expect(
      abbilden(new FibuUngueltig({ 'lines.2.accountCode': ['KONTO_UNBEKANNT'] }, { status: 400 })),
    ).toEqual({
      ok: false,
      error: `Zeile 3: ${UNGUELTIG_JE_GRUND.KONTO_UNBEKANNT}`,
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: { lines: [`Zeile 3: ${UNGUELTIG_JE_GRUND.KONTO_UNBEKANNT}`] },
      gruende: ['KONTO_UNBEKANNT'],
    });
    // Ganze Anfrage (`_`): nur die Meldung, kein Feldfehler.
    expect(abbilden(new FibuUngueltig({ _: ['WIRTSCHAFTSJAHR_FEHLT'] }, { status: 400 }))).toEqual({
      ok: false,
      error: UNGUELTIG_JE_GRUND.WIRTSCHAFTSJAHR_FEHLT,
      errorCode: 'VALIDATION_ERROR',
      gruende: ['WIRTSCHAFTSJAHR_FEHLT'],
    });
    // Unbekannter Wert (älterer Dienst, Freitext): nie der Text, sondern der Standard.
    expect(
      abbilden(new FibuUngueltig({ 'body.name': ['Text des Dienstes'] }, { status: 400 })),
    ).toEqual({
      ok: false,
      error: FIBU_AKTION_TEXTE.feld,
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: { name: [FIBU_AKTION_TEXTE.feld] },
    });
    expect(ungueltigText('Text des Dienstes')).toBe(FIBU_AKTION_TEXTE.feld);
    // Vollständig: jeder Code hat einen nicht leeren Text ohne Platzhalter.
    for (const text of Object.values(UNGUELTIG_JE_GRUND)) {
      expect(text.length).toBeGreaterThan(5);
      expect(text).not.toMatch(/[{}$]/);
    }
  });

  it('A2: nennt Grund, Prüfcodes und geprüfte Konfliktschlüssel für den nächsten Schritt', () => {
    expect(
      abbilden(
        new FibuKonflikt({
          status: 409,
          konflikt: 'BERICHTIGUNG_NOETIG',
          meldung: DIENST_TEXT,
          felder: { conflictKeys: ['VAT_ANNUAL:2025', 'OSS:2025-Q4', DIENST_TEXT], x: ['y'] },
        }),
      ),
    ).toEqual({
      ok: false,
      error: FIBU_KONFLIKT_TEXTE.BERICHTIGUNG_NOETIG,
      errorCode: 'CONFLICT',
      konflikt: 'BERICHTIGUNG_NOETIG',
      conflictKeys: ['VAT_ANNUAL:2025', 'OSS:2025-Q4'],
    });
    expect(
      abbilden(
        new FibuUngueltig({
          correctionOfEntryId: ['WEITERE_NEUBUCHUNG_BESTAETIGEN', DIENST_TEXT],
        }),
      ),
    ).toMatchObject({ gruende: ['WEITERE_NEUBUCHUNG_BESTAETIGEN'] });
    // „Zwischenzeitlich geändert“ kann auch eine laufende Änderung sein.
    expect(FIBU_KONFLIKT_TEXTE.ZWISCHENZEITLICH_GEAENDERT).toMatch(/läuft noch.*erneut/);
  });

  describe('Ursache eines 409 STATUS_UNPASSEND', () => {
    const unpassend = (felder: Record<string, string[]>) =>
      abbilden(
        new FibuKonflikt({
          status: 409,
          konflikt: 'STATUS_UNPASSEND',
          meldung: DIENST_TEXT,
          felder,
        }),
      );

    it.each(STATUS_URSACHEN)('%s hat einen eigenen festen Text', (ursache) => {
      expect(unpassend({ ursache: [ursache] })).toEqual({
        ok: false,
        error: TEXT_JE_URSACHE[ursache],
        errorCode: 'CONFLICT',
        konflikt: 'STATUS_UNPASSEND',
        ursache,
      });
      expect(TEXT_JE_URSACHE[ursache]).toMatch(/^\S.{20,}\.$/);
      expect(TEXT_JE_URSACHE[ursache]).not.toBe(FIBU_KONFLIKT_TEXTE.STATUS_UNPASSEND);
    });

    it('ohne oder mit unbekannter Ursache bleibt der allgemeine Text', () => {
      for (const felder of [{}, { ursache: [] }, { ursache: [DIENST_TEXT] }] as const) {
        expect(unpassend(felder as unknown as Record<string, string[]>)).toEqual({
          ok: false,
          error: FIBU_KONFLIKT_TEXTE.STATUS_UNPASSEND,
          errorCode: 'CONFLICT',
          konflikt: 'STATUS_UNPASSEND',
        });
      }
    });

    it('nennt betroffene Buchungen mit dem Text der Ursache', () => {
      const id = '11111111-1111-4111-8111-111111111111';
      expect(
        unpassend({
          ursache: ['STEUERSCHLUESSEL_NEU_BELEGT'],
          [`buchungen.${id}`]: ['STEUERSCHLUESSEL_NEU_BELEGT'],
        }),
      ).toMatchObject({
        buchungen: { [id]: [TEXT_JE_URSACHE.STEUERSCHLUESSEL_NEU_BELEGT] },
      });
    });

    it('protokolliert nur den Code der festen Liste', () => {
      const felder = (ursache: string) =>
        fibuLogFelder(
          new FibuKonflikt({
            status: 409,
            konflikt: 'STATUS_UNPASSEND',
            felder: { ursache: [ursache] },
          }),
        );
      expect(felder('BETRIEB_INAKTIV')).toMatchObject({ ursache: 'BETRIEB_INAKTIV' });
      expect(felder(DIENST_TEXT)).not.toHaveProperty('ursache');
    });
  });

  it('A2: Fehler der Buchungsmaske nennen die Komponente, Fehler der Zeilen die Zeile', () => {
    const texte = (pfad: string) =>
      (abbilden(new FibuUngueltig({ [pfad]: ['KONTO_UNBEKANNT'] })) as { error: string }).error;
    expect(texte('components.1.accountCode')).toMatch(/^Komponente 2: /);
    expect(texte('lines.1.accountCode')).toMatch(/^Zeile 2: /);
  });

  it('E3 (D-83): fester Text je Fehlercode eines Auftrags, unbekannte Codes INTERNAL', () => {
    expect(auftragFehlerText('DATEV_SETTINGS_MISSING')).toBe(
      FIBU_AUFTRAG_FEHLER_TEXTE.DATEV_SETTINGS_MISSING,
    );
    expect(auftragFehlerText('UNBEKANNT' as never)).toBe(FIBU_AUFTRAG_FEHLER_TEXTE.INTERNAL);
    expect(auftragFehlerText(null)).toBe(FIBU_AUFTRAG_FEHLER_TEXTE.INTERNAL);
  });

  it('403 ERNEUTE_ANMELDUNG verlangt die erneute Anmeldung (STEP_UP_REQUIRED)', () => {
    expect(abbilden(new FibuNichtBerechtigt({ status: 403, grund: 'ERNEUTE_ANMELDUNG' }))).toEqual({
      ok: false,
      error: FIBU_KEIN_RECHT.ERNEUTE_ANMELDUNG,
      errorCode: 'STEP_UP_REQUIRED',
    });
    // Ohne Grund (nur ohne Antwort denkbar): fester Rückfall.
    expect(abbilden(new FibuNichtBerechtigt({}))).toEqual({
      ok: false,
      error: FIBU_AKTION_TEXTE.keinRecht,
      errorCode: 'FORBIDDEN',
    });
  });

  it('meldet bei schreibenden Aufrufen ohne verlässliche Antwort einen offenen Ausgang', () => {
    expect(abbilden(new FibuNichtVerfuegbar('TRANSPORT'))).toMatchObject({
      error: FIBU_AKTION_TEXTE.unklar,
    });
    expect(abbilden(new FibuProtokollFehler('SCHEMA'))).toMatchObject({
      error: FIBU_AKTION_TEXTE.unklar,
    });
    expect(
      aktionsFehlerAus(new FibuNichtVerfuegbar('TRANSPORT'), { schreibend: false }),
    ).toMatchObject({ error: FIBU_AKTION_TEXTE.nichtErreichbar });
    // Kein fehlendes Recht der Person und keine erneute Anmeldung: Der Zugang ist falsch eingerichtet.
    expect(abbilden(new FibuNichtZugelassen({ status: 403 }))).toEqual({
      ok: false,
      error: FIBU_AKTION_TEXTE.nichtErreichbar,
      errorCode: 'INTERNAL_ERROR',
    });
    expect(abbilden(new FibuNichtVerfuegbar('BREAKER'))).toMatchObject({
      error: FIBU_AKTION_TEXTE.nichtErreichbar,
    });
  });

  it('FP-A4-02: 500 INTERN mit Meldung lässt den Ausgang beim Speichern offen', () => {
    // Im Dienst riss die Datenbankverbindung während des COMMIT. Wer sofort wiederholt,
    // bucht vielleicht doppelt.
    const ungewiss = new FibuNichtVerfuegbar('INTERN', { status: 500, meldung: DIENST_TEXT });
    expect(aktionsFehlerAus(ungewiss, { schreibend: true })).toEqual({
      ok: false,
      error: FIBU_AKTION_TEXTE.ungewiss,
      errorCode: 'INTERNAL_ERROR',
    });
    expect(FIBU_AKTION_TEXTE.ungewiss).toContain('steht nicht fest');
    // Beim Lesen ist der Ausgang gleichgültig.
    expect(aktionsFehlerAus(ungewiss, { schreibend: false })).toMatchObject({
      error: FIBU_AKTION_TEXTE.nichtErreichbar,
    });
  });

  it('FP-A4-02: 500 INTERN ohne Meldung sagt über den Ausgang nichts, also erst den Stand prüfen', () => {
    // fibu sendet es auch für einen Fehler nach dem COMMIT.
    const fehler = new FibuNichtVerfuegbar('INTERN', { status: 500 });
    expect(aktionsFehlerAus(fehler, { schreibend: true })).toEqual({
      ok: false,
      error: FIBU_AKTION_TEXTE.dienstfehler,
      errorCode: 'INTERNAL_ERROR',
    });
    expect(FIBU_AKTION_TEXTE.dienstfehler).toContain(
      'prüfen Sie, ob die Änderung übernommen wurde',
    );
    expect(aktionsFehlerAus(fehler, { schreibend: false })).toMatchObject({
      error: FIBU_AKTION_TEXTE.nichtErreichbar,
    });
  });

  it('FP-A5-01: 503 ZEITLIMIT heißt „nichts geändert, gleich noch einmal“', () => {
    const ausgelastet = new FibuNichtVerfuegbar('STATUS', {
      status: 503,
      code: 'ZEITLIMIT',
      meldung: DIENST_TEXT,
    });
    for (const schreibend of [true, false]) {
      expect(aktionsFehlerAus(ausgelastet, { schreibend })).toEqual({
        ok: false,
        error: FIBU_AKTION_TEXTE.ausgelastet,
        errorCode: 'INTERNAL_ERROR',
      });
    }
    expect(FIBU_AKTION_TEXTE.ausgelastet).toContain('gleich noch einmal');
    // Das Portal übernimmt eine Frage nur dann als vielleicht angelegt.
    expect(ausgangOffen(ausgelastet)).toBe(false);
    expect(ausgangOffen(new FibuNichtVerfuegbar('STATUS', { status: 503 }))).toBe(true);
    expect(ausgangOffen(new FibuNichtZugelassen({ status: 403 }))).toBe(false);
  });

  // fibu kann gespeichert haben, bevor ein Proxy seine Antwort ersetzt; Schreibaufrufe
  // haben keinen Idempotenzschlüssel.
  it.each([502, 503, 504])(
    'FP-A4-02: ersetzt ein Proxy die Antwort durch %i mit HTML, ist der Ausgang offen',
    async (status) => {
      let anfragen = 0;
      const client = new FibuClient({
        config: {
          url: 'http://fibu.test',
          serviceToken: 'test',
          actorKeyId: 'kk-test',
          actorPrivateKey: generateKeyPairSync('ed25519').privateKey,
        },
        akteurArten: PERSONEN_AKTEURE,
        fetchImpl: async () => {
          anfragen += 1;
          return new Response(`<html><h1>${status}</h1></html>`, {
            status,
            headers: { 'content-type': 'text/html' },
          });
        },
      });
      const fehler: unknown = await client
        .rufe(ENDPUNKTE.bankkontoSpeichern, {
          params: { mandantId: MANDANT },
          body: { label: 'Konto', iban: 'DE02120300000000202051' },
          akteur: {
            tnt: TENANT,
            sub: PERSON,
            knd: 'KANZLEI',
            nam: 'Anna Muster',
            cli: { id: MANDANT },
            rechte: ['verwalten'],
            ltg: true,
          },
        } as never)
        .catch((e: unknown) => e);
      expect(fehler).toMatchObject({ name: 'FibuNichtVerfuegbar', status, code: null });
      expect(anfragen).toBe(1);
      expect(aktionsFehlerAus(fehler, { schreibend: true })).toEqual({
        ok: false,
        error: FIBU_AKTION_TEXTE.unklar,
        errorCode: 'INTERNAL_ERROR',
      });
      expect(FIBU_AKTION_TEXTE.unklar).not.toMatch(/erneut|noch einmal/);
      expect(aktionsFehlerAus(fehler, { schreibend: false })).toMatchObject({
        error: FIBU_AKTION_TEXTE.nichtErreichbar,
      });
    },
  );

  it('lässt fremde Fehler dem zentralen Mapping (z. B. STEP_UP_REQUIRED)', () => {
    expect(abbilden(new StepUpRequiredError('FIBU_EXPORT'))).toBeUndefined();
    expect(abbilden(new Error('x'))).toBeUndefined();
  });
});

describe('Protokoll', () => {
  beforeEach(() => vi.clearAllMocks());

  it('enthält nur Klassifikation und requestId, nie Texte des Dienstes', () => {
    const fehler = new FibuKonflikt({
      status: 409,
      code: 'KONFLIKT',
      konflikt: 'ZEITRAUM_GESPERRT',
      requestId: 'r-9',
      meldung: DIENST_TEXT,
    });
    expect(fibuLogFelder(fehler)).toEqual({
      fehler: 'FibuKonflikt',
      status: 409,
      code: 'KONFLIKT',
      fibuRequestId: 'r-9',
      konflikt: 'ZEITRAUM_GESPERRT',
    });
    protokolliereFibuFehler({ komponente: 'fibu-aktion', endpunkt: 'stapelFestschreiben' }, fehler);
    protokolliereFibuFehler(
      { komponente: 'fibu-seite', endpunkt: null },
      new FibuNichtVerfuegbar('ZEITLIMIT'),
    );
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([log.info.mock.calls, log.warn.mock.calls])).not.toContain('Geheimer');
    expect(fibuLogFelder(new FibuAkteurVerweigert('KONTOART'))).toEqual({
      fehler: 'FibuAkteurVerweigert',
      grund: 'KONTOART',
    });
  });

  it('meldet einen nicht zugelassenen Zugang als Störung (FIBU-DIENST-001)', () => {
    protokolliereFibuFehler(
      { komponente: 'fibu-seite', endpunkt: 'portalUebersichtLesen' },
      new FibuNichtZugelassen({ status: 403, code: 'ZUGANG_NICHT_ZUGELASSEN', requestId: 'r-3' }),
    );
    expect(log.info).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledExactlyOnceWith(
      {
        component: 'fibu-seite',
        endpunkt: 'portalUebersichtLesen',
        fehler: 'FibuNichtZugelassen',
        status: 403,
        code: 'ZUGANG_NICHT_ZUGELASSEN',
        fibuRequestId: 'r-3',
      },
      'fibu-Aufruf gestört',
    );
  });
});
