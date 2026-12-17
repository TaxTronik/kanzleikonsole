// =============================================================================
// Abbildung von fibu-Fehlern auf Seiten- und Aktionszustände (F5, ADR 0016).
// Muster: server/tcms/zustand.ts.
//
// Eine Stelle für die Übersetzung „Dienst sagt X → Oberfläche zeigt Y“. Seiten
// (./seite.ts), Aktionen (./aktion.ts) und Routen (./route.ts) nutzen sie.
//
// Sicherheitsregeln wie beim Tax-CMS:
// - Texte des Dienstes (`meldung`, `felder`-Meldungen) erreichen die Oberfläche
//   nie. Angezeigt werden nur feste Texte aus den Tabellen unten; die Gründe
//   eines 403 (`grund`) und 409 (`konflikt`) wählen nur einen festen Text aus
//   den Listen des Vertrags (VERWEIGERUNG_GRUENDE, KONFLIKT_GRUENDE). Einzige
//   Ausnahme (Entscheidung F6, zur Bestätigung durch Rey): Bei
//   TAXONE_ABGELEHNT, dessen `meldung` der Vertrag als Text für die Mandantin
//   beschreibt, zeigen die taxone-Bereiche diese Meldung bereinigt
//   (server/fibu/taxone/aktion.ts); hier bleibt der feste Text die Vorgabe.
// - Logs enthalten nur Fehlerklasse, HTTP-Status, Fehlercode, Endpunktname,
//   Ausfall-/Protokollgrund und die requestId des Dienstes – keine
//   Antwortkörper, Meldungen, Feldwerte oder Personenangaben (§ 203 StGB).
// - Fehler, die nicht aus fibu stammen, werden nicht verschluckt: Die
//   Klassifikation liefert `null`/`undefined`, der Aufrufer wirft sie weiter
//   (Fehlergrenze bzw. zentrales Fehler-Mapping der Actions, das z. B.
//   StepUpRequiredError als STEP_UP_REQUIRED abbildet).
// =============================================================================

import {
  FibuFehler,
  FibuKonflikt,
  FibuNichtAuthentifiziert,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtVerfuegbar,
  FibuProtokollFehler,
  FibuUngueltig,
} from '@taxtronik/fibu-client';
import type { KonfliktGrund, VerweigerungGrund } from '@taxtronik/fibu-contract';
import type { ActionFailure } from '@/server/actions/action-runner';
import { log } from '@/server/logger';
import { FibuAkteurVerweigert } from './akteur';
import { FibuInaktivError } from './dienst';

// ---------------------------------------------------------------------------
// Seiten
// ---------------------------------------------------------------------------

/** Zustand einer fibu-Seite, die keine Daten zeigen kann. */
export type FibuSeitenZustand =
  /** Modul an, aber FIBU_DEPLOYMENT=disabled (oder Schalter zwischenzeitlich aus). */
  | { art: 'NICHT_KONFIGURIERT' }
  /** Keine Bestätigung (Konsole) oder 403 des Dienstes. */
  | { art: 'KEIN_ZUGRIFF'; neuAnmelden: boolean }
  /** Dienst nicht erreichbar, gestört oder Vertragsbruch (Transport, 5xx, 401, Schema). */
  | { art: 'NICHT_ERREICHBAR'; requestId: string | null }
  /** 400/409 auf einem Lesepfad: Anfrage der Seite passt nicht. */
  | { art: 'ANFRAGE_UNGUELTIG'; requestId: string | null };

export type FibuSeitenZustandArt = FibuSeitenZustand['art'];

/** Feste Texte je Zustand (Titel und Erklärung); Ausgabe folgt mit F6. */
export const FIBU_SEITEN_TEXTE: Readonly<
  Record<FibuSeitenZustandArt, { titel: string; text: string }>
> = {
  NICHT_KONFIGURIERT: {
    titel: 'Finanzbuchführung nicht eingerichtet',
    text: 'Die Finanzbuchführung ist für diese Installation noch nicht angebunden. Bitte wenden Sie sich an die Administration Ihrer Kanzlei.',
  },
  KEIN_ZUGRIFF: {
    titel: 'Kein Zugriff',
    text: 'Sie haben keinen Zugriff auf diesen Bereich der Finanzbuchführung.',
  },
  NICHT_ERREICHBAR: {
    titel: 'Finanzbuchführung derzeit nicht erreichbar',
    text: 'Die Daten der Finanzbuchführung können gerade nicht geladen werden. Bitte versuchen Sie es in einigen Minuten erneut.',
  },
  ANFRAGE_UNGUELTIG: {
    titel: 'Anfrage nicht möglich',
    text: 'Die Ansicht konnte mit diesen Angaben nicht geladen werden. Bitte öffnen Sie sie erneut über die Navigation.',
  },
};

/** Zusatzhinweis bei veralteter oder abgelaufener Sitzung (feste Tabelle, kein Rohgrund). */
export const FIBU_NEU_ANMELDEN =
  'Bitte melden Sie sich erneut an, damit Ihre aktuellen Rechte gelten.';

/** Gründe einer Verweigerung, die mit einer neuen Anmeldung entfallen. */
export const NEU_ANMELDEN_GRUENDE: ReadonlySet<FibuAkteurVerweigert['grund']> = new Set([
  'SITZUNG_ABGELAUFEN',
  'SITZUNG_VERALTET',
]);

/** requestId nur im Format des Clients (dort schon geprüft); sonst nicht anzeigen. */
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export function fibuRequestId(fehler: FibuFehler): string | null {
  return fehler.requestId !== null && REQUEST_ID.test(fehler.requestId) ? fehler.requestId : null;
}

/**
 * Seitenzustand zu einem Fehler. `'NICHT_GEFUNDEN'`: 404 des Dienstes (die
 * Seite ruft notFound() bzw. behandelt ihn selbst); `null`: kein fibu-Fehler,
 * der Aufrufer wirft weiter.
 */
export function seitenZustandAus(fehler: unknown): FibuSeitenZustand | 'NICHT_GEFUNDEN' | null {
  if (fehler instanceof FibuInaktivError) return { art: 'NICHT_KONFIGURIERT' };
  if (fehler instanceof FibuAkteurVerweigert) {
    return { art: 'KEIN_ZUGRIFF', neuAnmelden: NEU_ANMELDEN_GRUENDE.has(fehler.grund) };
  }
  if (!(fehler instanceof FibuFehler)) return null;
  if (fehler instanceof FibuNichtGefunden) return 'NICHT_GEFUNDEN';
  if (fehler instanceof FibuNichtBerechtigt) return { art: 'KEIN_ZUGRIFF', neuAnmelden: false };
  if (fehler instanceof FibuUngueltig || fehler instanceof FibuKonflikt) {
    return { art: 'ANFRAGE_UNGUELTIG', requestId: fibuRequestId(fehler) };
  }
  // FibuNichtVerfuegbar, FibuProtokollFehler, FibuNichtAuthentifiziert und jede
  // künftige Unterklasse: für Nutzer „nicht erreichbar“ (fail closed).
  return { art: 'NICHT_ERREICHBAR', requestId: fibuRequestId(fehler) };
}

// ---------------------------------------------------------------------------
// Aktionen
// ---------------------------------------------------------------------------

/**
 * Feste Meldungen je Verweigerungsgrund des Dienstes (`fehler.grund` jedes
 * 403; VERWEIGERUNG_GRUENDE im Vertrag). Vollständig über alle Gründe
 * (`satisfies`): Ein neuer Grund im Vertrag bricht die Typprüfung, bis er hier
 * einen festen Text hat. Neue Texte werden ergänzt, nie umformuliert.
 */
const KEIN_RECHT_JE_GRUND = {
  /** Einzelrecht fehlt (FIBU_BOOK, FIBU_POST oder FIBU_ADMIN). */
  RECHT_FEHLT:
    'Für diesen Schritt fehlt Ihnen das nötige Recht in der Finanzbuchführung. Rechte vergibt die Administration Ihrer Kanzlei.',
  /** Erneute Anmeldung fehlt, ist zu alt oder wurde schon verwendet. */
  ERNEUTE_ANMELDUNG: 'Bitte bestätigen Sie diesen Schritt erneut mit Ihrem Anmeldeverfahren.',
  /** Vier-Augen-Prinzip (Vertragsregel FIBU-POST-FOUREYES-001). */
  VIER_AUGEN: 'Vier-Augen-Prinzip: Diesen Schritt muss eine andere Person ausführen.',
  /** taxone ist für den Mandanten nicht freigeschaltet. */
  PORTAL_GESPERRT: 'Dieser Bereich ist für Ihr Unternehmen derzeit nicht freigeschaltet.',
  /** Prüferfreigabe nicht (mehr) gültig. */
  FREIGABE_NICHT_GUELTIG: 'Ihre Freigabe ist nicht oder nicht mehr gültig.',
} as const satisfies Readonly<Record<VerweigerungGrund, string>>;

export const FIBU_KEIN_RECHT: Readonly<Record<VerweigerungGrund, string>> = KEIN_RECHT_JE_GRUND;

export const FIBU_AKTION_TEXTE = {
  keinZugriff: 'Kein Zugriff auf die Finanzbuchführung.',
  neuAnmelden: `Kein Zugriff auf die Finanzbuchführung. ${FIBU_NEU_ANMELDEN}`,
  nichtAktiv: 'Die Finanzbuchführung ist für diese Kanzlei nicht aktiv.',
  keinRecht: 'Dieser Schritt ist zuständigen Personen vorbehalten.',
  konflikt: 'Wurde zwischenzeitlich geändert – bitte neu laden.',
  nichtGefunden:
    'Der Eintrag wurde in der Finanzbuchführung nicht gefunden. Bitte laden Sie die Seite neu.',
  ungueltig: 'Bitte prüfen Sie die markierten Angaben.',
  feld: 'Bitte prüfen Sie diese Angabe.',
  ungueltigOhneFeld:
    'Die Angaben wurden nicht angenommen. Bitte prüfen Sie sie und versuchen Sie es erneut.',
  nichtErreichbar:
    'Die Finanzbuchführung ist derzeit nicht erreichbar. Bitte versuchen Sie es in einigen Minuten erneut.',
  /** Schreibender Aufruf ohne verlässliche Antwort: Ausgang unbekannt. */
  unklar:
    'Die Finanzbuchführung hat nicht rechtzeitig oder nicht lesbar geantwortet. Bitte laden Sie die Seite neu und prüfen Sie, ob die Änderung übernommen wurde.',
} as const;

/**
 * Feste Meldungen je Konfliktgrund (`fehler.konflikt` eines 409;
 * KONFLIKT_GRUENDE im Vertrag). Vollständig über alle Gründe (`satisfies`).
 */
const KONFLIKT_JE_GRUND = {
  ZWISCHENZEITLICH_GEAENDERT: FIBU_AKTION_TEXTE.konflikt,
  STATUS_UNPASSEND:
    'Der Eintrag steht nicht mehr im passenden Bearbeitungsstand. Bitte laden Sie die Seite neu.',
  NICHT_AUSGEGLICHEN: 'Soll und Haben sind nicht ausgeglichen, oder der Stapel ist leer.',
  ZEITRAUM_GESPERRT: 'Der Zeitraum oder das Wirtschaftsjahr ist gesperrt.',
  BERICHTIGUNG_NOETIG:
    'Eine geprüfte oder abgegebene Erklärung ist betroffen. Bitte bestätigen Sie zuerst die Berichtigung.',
  BEREITS_VORHANDEN: 'Dieser Wert ist bereits vergeben.',
  BEREITS_STORNIERT: 'Die Buchung ist bereits storniert.',
  ZEITRAUM_NICHT_BEENDET: 'Der Voranmeldungszeitraum ist noch nicht abgelaufen.',
  VORGANG_ABGESCHLOSSEN: 'Der Vorgang ist bereits abgeschlossen. Bitte laden Sie die Seite neu.',
  IDEMPOTENZ_ABWEICHUNG:
    'Diese Angabe wurde bereits mit anderem Inhalt übermittelt. Bitte laden Sie die Seite neu.',
  SHOP_GESPERRT: 'Die Shop-Anbindung ist gesperrt; bitte entsperren Sie sie zuerst.',
  TAXONE_ABGELEHNT: 'Die Angaben wurden nicht angenommen. Bitte prüfen Sie sie.',
} as const satisfies Readonly<Record<KonfliktGrund, string>>;

export const FIBU_KONFLIKT_TEXTE: Readonly<Record<KonfliktGrund, string>> = KONFLIKT_JE_GRUND;

/** Fester Text zu einer Verweigerung; unbekannte Werte fallen auf den Standard zurück. */
export function keinRechtText(grund: VerweigerungGrund | null | undefined): string {
  return typeof grund === 'string' && Object.hasOwn(KEIN_RECHT_JE_GRUND, grund)
    ? KEIN_RECHT_JE_GRUND[grund]
    : FIBU_AKTION_TEXTE.keinRecht;
}

/** Fester Text zu einem Konflikt (409); unbekannte Werte fallen zurück. */
export function konfliktText(konflikt: KonfliktGrund | null | undefined): string {
  return typeof konflikt === 'string' && Object.hasOwn(KONFLIKT_JE_GRUND, konflikt)
    ? KONFLIKT_JE_GRUND[konflikt]
    : FIBU_AKTION_TEXTE.konflikt;
}

export interface FibuAktionsAbbildung {
  /**
   * Feldpfad des Dienstes (erstes Segment, ohne `body.`/`query.`) → Feldname
   * im Formular. Ohne Zuordnung landen Feldfehler unter dem gleichnamigen
   * Feld; mit Zuordnung nur die zugeordneten (übrige: nur die Sammelmeldung).
   */
  felder?: Readonly<Record<string, string>>;
}

const FELD_PFAD = /^[A-Za-z0-9_.[\]-]{1,120}$/;
const MAX_FELDER = 20;

function feldFehler(
  felder: Readonly<Record<string, readonly string[]>>,
  zuordnung: Readonly<Record<string, string>> | undefined,
): Record<string, string[]> {
  const ergebnis: Record<string, string[]> = {};
  for (const pfad of Object.keys(felder).slice(0, MAX_FELDER)) {
    if (!FELD_PFAD.test(pfad)) continue;
    const segment = pfad.replace(/^(?:body|query|params)\./, '').split(/[.[]/)[0] ?? '';
    if (segment === '' || segment === '__proto__' || segment === 'constructor') continue;
    const feld =
      zuordnung === undefined
        ? segment
        : Object.hasOwn(zuordnung, segment)
          ? zuordnung[segment]
          : undefined;
    if (feld) ergebnis[feld] = [FIBU_AKTION_TEXTE.feld];
  }
  return ergebnis;
}

function ungueltigErgebnis(fehler: FibuUngueltig, abbildung: FibuAktionsAbbildung): ActionFailure {
  const fieldErrors = feldFehler(fehler.felder, abbildung.felder);
  const mitFeld = Object.keys(fieldErrors).length > 0;
  return {
    ok: false,
    error: mitFeld ? FIBU_AKTION_TEXTE.ungueltig : FIBU_AKTION_TEXTE.ungueltigOhneFeld,
    errorCode: 'VALIDATION_ERROR',
    ...(mitFeld ? { fieldErrors } : {}),
  };
}

function ausfallErgebnis(fehler: FibuFehler, schreibend: boolean): ActionFailure {
  const ausgangOffen =
    schreibend &&
    (fehler instanceof FibuProtokollFehler ||
      (fehler instanceof FibuNichtVerfuegbar &&
        (fehler.grund === 'ZEITLIMIT' || fehler.grund === 'TRANSPORT')));
  return {
    ok: false,
    error: ausgangOffen ? FIBU_AKTION_TEXTE.unklar : FIBU_AKTION_TEXTE.nichtErreichbar,
    errorCode: 'INTERNAL_ERROR',
  };
}

/**
 * Ergebnis einer Server-Aktion zu einem Fehler oder `undefined` (kein
 * fibu-Fehler: zentrales Fehler-Mapping von staffAction/portalAction, z. B.
 * STEP_UP_REQUIRED aus requireStepUp). Ein 403 mit `ERNEUTE_ANMELDUNG` (fibu
 * nimmt `stp` nicht an: zu alt, schon verwendet) wird ebenfalls
 * STEP_UP_REQUIRED, damit die Oberfläche neu bestätigen lässt.
 * `schreibend`: Bei Zeitlimit, Transportabbruch oder unlesbarer Antwort ist
 * der Ausgang offen (keine Wiederholung bei POST/PUT/PATCH/DELETE).
 */
export function aktionsFehlerAus(
  fehler: unknown,
  abbildung: FibuAktionsAbbildung & { schreibend: boolean },
): ActionFailure | undefined {
  if (fehler instanceof FibuInaktivError) {
    return { ok: false, error: FIBU_AKTION_TEXTE.nichtAktiv, errorCode: 'FORBIDDEN' };
  }
  if (fehler instanceof FibuAkteurVerweigert) {
    const neu = NEU_ANMELDEN_GRUENDE.has(fehler.grund);
    return {
      ok: false,
      error: neu ? FIBU_AKTION_TEXTE.neuAnmelden : FIBU_AKTION_TEXTE.keinZugriff,
      errorCode: neu ? 'UNAUTHORIZED' : 'FORBIDDEN',
    };
  }
  if (!(fehler instanceof FibuFehler)) return undefined;
  if (fehler instanceof FibuUngueltig) return ungueltigErgebnis(fehler, abbildung);
  if (fehler instanceof FibuKonflikt) {
    return { ok: false, error: konfliktText(fehler.konflikt), errorCode: 'CONFLICT' };
  }
  if (fehler instanceof FibuNichtBerechtigt) {
    return {
      ok: false,
      error: keinRechtText(fehler.grund),
      errorCode: fehler.grund === 'ERNEUTE_ANMELDUNG' ? 'STEP_UP_REQUIRED' : 'FORBIDDEN',
    };
  }
  if (fehler instanceof FibuNichtGefunden) {
    return { ok: false, error: FIBU_AKTION_TEXTE.nichtGefunden, errorCode: 'NOT_FOUND' };
  }
  return ausfallErgebnis(fehler, abbildung.schreibend);
}

// ---------------------------------------------------------------------------
// Protokoll
// ---------------------------------------------------------------------------

/** Log-Felder eines fibu-Fehlers: nur Klassifikation, nie Inhalte des Dienstes. */
export function fibuLogFelder(fehler: unknown): Record<string, string | number | null> {
  if (fehler instanceof FibuAkteurVerweigert) return { fehler: fehler.name, grund: fehler.grund };
  if (fehler instanceof FibuInaktivError) return { fehler: fehler.name };
  if (!(fehler instanceof FibuFehler)) return { fehler: 'unbekannt' };
  return {
    fehler: fehler.name,
    status: fehler.status,
    code: fehler.code,
    fibuRequestId: fibuRequestId(fehler),
    ...(fehler instanceof FibuNichtVerfuegbar ? { grund: fehler.grund } : {}),
    ...(fehler instanceof FibuProtokollFehler ? { grund: fehler.grund } : {}),
    ...(fehler instanceof FibuUngueltig ? { lokal: fehler.lokal ? 1 : 0 } : {}),
    // Gründe nur als Wert der festen Listen des Vertrags (nie Text des Dienstes).
    ...(fehler instanceof FibuNichtBerechtigt ? { verweigerung: fehler.grund } : {}),
    ...(fehler instanceof FibuKonflikt ? { konflikt: fehler.konflikt } : {}),
  };
}

/**
 * Protokolliert einen fibu-Fehler einer Seite, Aktion oder Route. Erwartbares
 * (404, 403, 409, 400, Verweigerung) als `info`, Störungen als `warn`.
 */
export function protokolliereFibuFehler(
  ort: { komponente: 'fibu-seite' | 'fibu-aktion' | 'fibu-route'; endpunkt: string | null },
  fehler: unknown,
): void {
  const stoerung =
    fehler instanceof FibuNichtVerfuegbar ||
    fehler instanceof FibuProtokollFehler ||
    fehler instanceof FibuNichtAuthentifiziert;
  const zeile = { component: ort.komponente, endpunkt: ort.endpunkt, ...fibuLogFelder(fehler) };
  if (stoerung) log.warn(zeile, 'fibu-Aufruf gestört');
  else log.info(zeile, 'fibu-Aufruf abgewiesen');
}
