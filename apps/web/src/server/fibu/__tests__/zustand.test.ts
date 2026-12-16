// Fachkatalog: FIBU-DIENST-001
// F5 (ADR 0016): Abbildung der fibu-Fehler auf Seiten- und Aktionszustände.
// Texte des Dienstes erreichen weder Oberfläche noch Log; jeder Grund der
// festen Listen des Vertrags hat einen festen Text; fremde Fehler bleiben
// unberührt (zentrales Mapping, z. B. STEP_UP_REQUIRED).
import { describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock('@/server/logger', () => ({ log }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/actions/audit', () => ({ audit: vi.fn() }));

import {
  FibuKonflikt,
  FibuNichtAuthentifiziert,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
  FibuProtokollFehler,
  FibuUngueltig,
} from '@taxtronik/fibu-client';
import { KONFLIKT_GRUENDE, VERWEIGERUNG_GRUENDE } from '@taxtronik/fibu-contract';
import { StepUpRequiredError } from '@/server/auth/step-up-grant';
import { FibuAkteurVerweigert } from '../akteur';
import { FibuInaktivError } from '../dienst';
import {
  FIBU_AKTION_TEXTE,
  FIBU_KEIN_RECHT,
  FIBU_KONFLIKT_TEXTE,
  aktionsFehlerAus,
  fibuLogFelder,
  protokolliereFibuFehler,
  seitenZustandAus,
} from '../zustand';

const DIENST_TEXT = 'Geheimer Text des Dienstes mit Max Mustermann';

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
      { art: 'KEIN_ZUGRIFF', neuAnmelden: false },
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
      { 'body.name': ['x'], 'body.__proto__': ['x'], 'query.von': ['x'], 'body.<script>': ['x'] },
      { status: 400 },
    );
    expect(abbilden(fehler)).toEqual({
      ok: false,
      error: FIBU_AKTION_TEXTE.ungueltig,
      errorCode: 'VALIDATION_ERROR',
      fieldErrors: { name: [FIBU_AKTION_TEXTE.feld], von: [FIBU_AKTION_TEXTE.feld] },
    });
    expect(abbilden(fehler, { name: 'bezeichnung' })).toMatchObject({
      fieldErrors: { bezeichnung: [FIBU_AKTION_TEXTE.feld] },
    });
    expect(abbilden(new FibuUngueltig({}, { status: 400 }))).toEqual({
      ok: false,
      error: FIBU_AKTION_TEXTE.ungueltigOhneFeld,
      errorCode: 'VALIDATION_ERROR',
    });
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
    expect(abbilden(new FibuNichtVerfuegbar('BREAKER'))).toMatchObject({
      error: FIBU_AKTION_TEXTE.nichtErreichbar,
    });
  });

  it('lässt fremde Fehler dem zentralen Mapping (z. B. STEP_UP_REQUIRED)', () => {
    expect(abbilden(new StepUpRequiredError('FIBU_EXPORT'))).toBeUndefined();
    expect(abbilden(new Error('x'))).toBeUndefined();
  });
});

describe('Protokoll', () => {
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
});
