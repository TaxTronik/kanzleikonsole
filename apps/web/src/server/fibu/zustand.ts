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
//   den Listen des Vertrags (VERWEIGERUNG_GRUENDE, KONFLIKT_GRUENDE), ebenso die
//   Ursache eines STATUS_UNPASSEND (STATUS_URSACHEN, ./ursache-texte.ts). Einzige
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
  FibuNichtZugelassen,
  FibuProtokollFehler,
  FibuUngueltig,
} from '@taxtronik/fibu-client';
import type { AusfallGrund } from '@taxtronik/http-utils/dienst-client';
import {
  statusUrsache,
  type AuftragFehlercode,
  type KonfliktGrund,
  type StatusUrsache,
  type UngueltigGrund,
  type VerweigerungGrund,
} from '@taxtronik/fibu-contract';
import { UNGUELTIG_JE_GRUND } from './ungueltig-texte';
import { TEXT_JE_URSACHE } from './ursache-texte';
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
  /**
   * Keine Bestätigung (Konsole) oder 403 des Dienstes; `grund` ist der
   * Verweigerungsgrund des Dienstes (fester Text je Grund, E3, Prüfbericht D-83).
   */
  | { art: 'KEIN_ZUGRIFF'; neuAnmelden: boolean; grund?: VerweigerungGrund }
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
    text: 'Die Finanzbuchführung ist für diese Installation noch nicht angebunden. Bitte wenden Sie sich an die zuständige Administration.',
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
  if (fehler instanceof FibuNichtBerechtigt) {
    return fehler.grund
      ? { art: 'KEIN_ZUGRIFF', neuAnmelden: false, grund: fehler.grund }
      : { art: 'KEIN_ZUGRIFF', neuAnmelden: false };
  }
  if (fehler instanceof FibuUngueltig || fehler instanceof FibuKonflikt) {
    return { art: 'ANFRAGE_UNGUELTIG', requestId: fibuRequestId(fehler) };
  }
  // FibuNichtVerfuegbar, FibuProtokollFehler, FibuNichtAuthentifiziert,
  // FibuNichtZugelassen (falsch eingerichteter Zugang dieses Prozesses) und jede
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
    'Für diesen Schritt fehlt Ihnen das nötige Recht in der Finanzbuchführung. Rechte vergibt die zuständige Administration.',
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
  nichtAktiv: 'Die Finanzbuchführung ist nicht aktiv.',
  keinRecht: 'Dieser Schritt ist zuständigen Personen vorbehalten.',
  /** Deckt auch die laufende Änderung einer anderen Person ab (409 nach Wartezeit). */
  konflikt:
    'Wurde zwischenzeitlich geändert, oder eine andere Änderung läuft noch. Bitte laden Sie die Seite neu und versuchen Sie es in einem Moment erneut.',
  nichtGefunden:
    'Der Eintrag wurde in der Finanzbuchführung nicht gefunden. Bitte laden Sie die Seite neu.',
  ungueltig: 'Bitte prüfen Sie die markierten Angaben.',
  feld: 'Bitte prüfen Sie diese Angabe.',
  ungueltigOhneFeld:
    'Die Angaben wurden nicht angenommen. Bitte prüfen Sie sie und versuchen Sie es erneut.',
  nichtErreichbar:
    'Die Finanzbuchführung ist derzeit nicht erreichbar. Bitte versuchen Sie es in einigen Minuten erneut.',
  /** 503 `ZEITLIMIT` des Dienstes: Er hat den Schritt abgebrochen und nichts geändert. */
  ausgelastet:
    'Die Finanzbuchführung ist gerade ausgelastet und hat diesen Schritt nicht ausgeführt. Bitte versuchen Sie es gleich noch einmal.',
  /** 500 `INTERN` ohne Meldung: Der Fehler kann nach dem Speichern aufgetreten sein. */
  dienstfehler:
    'In der Finanzbuchführung ist ein Fehler aufgetreten. Bitte laden Sie die Seite neu und prüfen Sie, ob die Änderung übernommen wurde, bevor Sie den Schritt wiederholen.',
  /** 500 `INTERN` mit Meldung: Beim Speichern riss die Verbindung der Datenbank (FP-A4-02). */
  ungewiss:
    'Beim Speichern ist in der Finanzbuchführung eine Verbindung abgerissen; ob die Änderung übernommen wurde, steht nicht fest. Bitte laden Sie die Seite neu und prüfen Sie den Stand, bevor Sie den Schritt wiederholen.',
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
  BANKKONTO_FEHLT:
    'Für diesen Kontoauszug ist kein Bankkonto festgelegt. Bitte richten Sie zuerst das Bankkonto ein und legen Sie bei mehreren das Standardkonto fest.',
  BANKKONTO_ABWEICHEND:
    'Der Kontoauszug gehört zu einem anderen Bankkonto. Bitte prüfen Sie das eingerichtete Bankkonto.',
} as const satisfies Readonly<Record<KonfliktGrund, string>>;

export const FIBU_KONFLIKT_TEXTE: Readonly<Record<KonfliktGrund, string>> = KONFLIKT_JE_GRUND;

/**
 * Feste Texte je Fehlercode eines gescheiterten Auftrags des fibu-Workers
 * (`AUFTRAG_FEHLERCODES` im Vertrag, E3, Prüfbericht D-83). Vollständig über
 * alle Codes (`satisfies`); die Meldung des Auftrags bleibt im Dienst.
 */
const AUFTRAG_FEHLER_JE_CODE = {
  INVALID_JOB: 'Der Auftrag war unvollständig oder ungültig. Bitte fordern Sie ihn erneut an.',
  NO_ACCESS: 'Für diesen Mandanten ist keine Buchhaltung eingerichtet oder sichtbar.',
  NOT_FOUND: 'Der gewählte Betrieb gehört nicht zu diesem Mandanten.',
  INVALID_SCOPE: 'Zeitraum oder Umfang des Auftrags sind nicht zulässig.',
  FISCAL_YEAR_MISSING: 'Für den Zeitraum ist kein Wirtschaftsjahr eingerichtet.',
  VAT_YEAR_MISSING: 'Für den Zeitraum ist kein Umsatzsteuerjahr eingerichtet.',
  PROFIT_METHOD: 'Der Betrieb ermittelt seinen Gewinn nicht durch Einnahmenüberschussrechnung.',
  SNAPSHOT_LOCKED:
    'Für den Zeitraum liegt eine geprüfte oder abgegebene Fassung vor; eine neue Fassung braucht eine bestätigte Berichtigung.',
  DATEV_SETTINGS_MISSING:
    'Für den DATEV-Export fehlen Berater- oder Mandantennummer des Betriebs, oder sie sind ungültig.',
  DATEV_FORMAT:
    'Die Daten lassen sich nicht im DATEV-Format ausgeben (etwa ein nicht numerisches Konto).',
  EXPORT_TOO_LARGE: 'Der Export ist zu groß. Bitte teilen Sie den Zeitraum.',
  CALCULATION_FAILED: 'Die fachliche Prüfung der Berechnung ist gescheitert.',
  STORAGE_FAILED: 'Eine benötigte Datei lag nicht vor. Bitte fordern Sie den Auftrag erneut an.',
  STATE_CONFLICT: 'Der Auftrag passt nicht zum aktuellen Stand. Bitte laden Sie die Seite neu.',
  INTERNAL: 'Der Auftrag ist fehlgeschlagen. Bitte fordern Sie ihn erneut an.',
} as const satisfies Readonly<Record<AuftragFehlercode, string>>;

export const FIBU_AUFTRAG_FEHLER_TEXTE: Readonly<Record<AuftragFehlercode, string>> =
  AUFTRAG_FEHLER_JE_CODE;

/** Fester Text zum Fehlercode eines Auftrags; unbekannte Werte fallen auf INTERNAL zurück. */
export function auftragFehlerText(code: AuftragFehlercode | null | undefined): string {
  return typeof code === 'string' && Object.hasOwn(AUFTRAG_FEHLER_JE_CODE, code)
    ? AUFTRAG_FEHLER_JE_CODE[code]
    : AUFTRAG_FEHLER_JE_CODE.INTERNAL;
}

/** Fester Text zu einem Prüfcode eines UNGUELTIG (E3); unbekannte Werte: Standardtext. */
export function ungueltigText(code: string): string {
  return Object.hasOwn(UNGUELTIG_JE_GRUND, code)
    ? UNGUELTIG_JE_GRUND[code as UngueltigGrund]
    : FIBU_AKTION_TEXTE.feld;
}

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

/**
 * Fester Text zur Ursache eines 409 STATUS_UNPASSEND; ohne oder mit unbekannter Ursache
 * der allgemeine Text des Konflikts.
 */
export function ursacheText(ursache: string | undefined): string {
  return ursache !== undefined && Object.hasOwn(TEXT_JE_URSACHE, ursache)
    ? TEXT_JE_URSACHE[ursache as StatusUrsache]
    : KONFLIKT_JE_GRUND.STATUS_UNPASSEND;
}

export interface FibuAktionsAbbildung {
  /**
   * Feldpfad des Dienstes (erstes Segment, ohne `body.`/`query.`) → Feldname
   * im Formular. Ohne Zuordnung landen Feldfehler unter dem gleichnamigen
   * Feld; mit Zuordnung nur die zugeordneten (übrige: nur die Sammelmeldung).
   */
  felder?: Readonly<Record<string, string>>;
}

/**
 * Fehlschlag einer fibu-Aktion. Gründe und Schlüssel sind Werte der festen Listen
 * des Vertrags, damit die Oberfläche den nächsten Schritt anbieten kann; Texte des
 * Dienstes stehen nicht darin.
 */
export type FibuFehlschlag = ActionFailure & {
  /**
   * Buchungen des Stapels, an denen Einreichen oder Festschreiben scheitert, mit
   * festen Texten je Buchungs-ID (klein geschrieben; FP-V2-N01).
   */
  readonly buchungen?: Readonly<Record<string, readonly string[]>>;
  /** Konfliktgrund eines 409. */
  readonly konflikt?: KonfliktGrund;
  /** Ursache eines 409 STATUS_UNPASSEND; fehlt, wenn der Dienst keine bekannte nennt. */
  readonly ursache?: StatusUrsache;
  /** Prüfcodes eines 400, etwa WEITERE_NEUBUCHUNG_BESTAETIGEN. */
  readonly gruende?: readonly UngueltigGrund[];
  /** Zeiträume einer nötigen Berichtigung (409 BERICHTIGUNG_NOETIG), Form geprüft. */
  readonly conflictKeys?: readonly string[];
};

/** Schlüssel, die `berichtigungBestaetigen` annimmt (`periodConflicts` in fibu). */
const KONFLIKTSCHLUESSEL =
  /^(?:(?:LOCKED_TAX_YEAR|EUER|VAT_ANNUAL):\d{4}|(?:OSS|ZM|VOEC):\d{4}-Q[1-4])$/;
const MAX_KONFLIKTSCHLUESSEL = 50;

const FELD_PFAD = /^[A-Za-z0-9_.[\]-]{1,120}$/;
const MAX_FELDER = 20;
/**
 * Keine Eingabefelder: `_` meint die ganze Anfrage, `buchungen.<ID>` eine Buchung
 * des Stapels, an der Einreichen oder Festschreiben scheitert (FP-V2-N01).
 */
const BUCHUNG_PFAD = /^buchungen\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const KEIN_FELD: ReadonlySet<string> = new Set(['', '_', 'buchungen', '__proto__', 'constructor']);

/**
 * Zeile aus einem Feldpfad wie `lines.2.taxKey` (1-basiert), sonst null. Zeilen der
 * Buchungsmaske heißen dort „Komponente“.
 */
function zeileAus(pfad: string): string | null {
  const treffer = /^([A-Za-z_]+)\.(\d{1,4})(?:\.|$)/.exec(pfad);
  if (!treffer) return null;
  return `${treffer[1] === 'components' ? 'Komponente' : 'Zeile'} ${Number(treffer[2]) + 1}`;
}

/** Feste Texte zu den Codes eines Feldes (E3); fremde Werte werden der Standard. */
function texteZu(
  codes: readonly string[],
  zeile: string | null,
  textZu: (code: string) => string = ungueltigText,
): string[] {
  const texte = [...new Set(codes.map((code) => textZu(code)))];
  return zeile === null ? texte : texte.map((text) => `${zeile}: ${text}`);
}

function feldFehler(
  felder: Readonly<Record<string, readonly string[]>>,
  zuordnung: Readonly<Record<string, string>> | undefined,
): Record<string, string[]> {
  const ergebnis: Record<string, string[]> = {};
  for (const [roh, codes] of Object.entries(felder).slice(0, MAX_FELDER)) {
    if (!FELD_PFAD.test(roh)) continue;
    const pfad = roh.replace(/^(?:body|query|params)\./, '');
    const segment = pfad.split(/[.[]/)[0] ?? '';
    if (KEIN_FELD.has(segment)) continue;
    const feld =
      zuordnung === undefined
        ? segment
        : Object.hasOwn(zuordnung, segment)
          ? zuordnung[segment]
          : undefined;
    if (feld) ergebnis[feld] = [...(ergebnis[feld] ?? []), ...texteZu(codes, zeileAus(pfad))];
  }
  return ergebnis;
}

/**
 * Sammelmeldung eines UNGUELTIG (E3, Prüfbericht K-R02/D-83): genau ein Prüfcode
 * → sein fester Text (mit Zeile, falls der Pfad eine nennt); mehrere → die
 * Sammelmeldung, die Einzeltexte stehen an den Feldern. Texte des Dienstes
 * (`meldung`) erreichen die Oberfläche nie.
 */
function ungueltigMeldung(
  felder: Readonly<Record<string, readonly string[]>>,
  mitFeld: boolean,
): string {
  const eintraege = Object.entries(felder).filter(([pfad]) => FELD_PFAD.test(pfad));
  const codes = [...new Set(eintraege.flatMap(([, liste]) => liste))];
  if (codes.length === 1) {
    const zeilen = [
      ...new Set(eintraege.map(([pfad]) => zeileAus(pfad.replace(/^(?:body|query|params)\./, '')))),
    ];
    return texteZu(codes, zeilen.length === 1 ? (zeilen[0] ?? null) : null)[0]!;
  }
  return mitFeld ? FIBU_AKTION_TEXTE.ungueltig : FIBU_AKTION_TEXTE.ungueltigOhneFeld;
}

function betroffeneBuchungen(
  felder: Readonly<Record<string, readonly string[]>>,
  textZu: (code: string) => string = ungueltigText,
): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(felder).flatMap(([pfad, codes]) => {
      const id = BUCHUNG_PFAD.exec(pfad)?.[1];
      return id === undefined ? [] : [[id.toLowerCase(), texteZu(codes, null, textZu)]];
    }),
  );
}

/** Prüfcodes der Ablehnung, die der Vertrag kennt. */
function pruefcodes(felder: Readonly<Record<string, readonly string[]>>): UngueltigGrund[] {
  return [...new Set(Object.values(felder).flat())].filter((code): code is UngueltigGrund =>
    Object.hasOwn(UNGUELTIG_JE_GRUND, code),
  );
}

function ungueltigErgebnis(fehler: FibuUngueltig, abbildung: FibuAktionsAbbildung): FibuFehlschlag {
  const fieldErrors = feldFehler(fehler.felder, abbildung.felder);
  const mitFeld = Object.keys(fieldErrors).length > 0;
  const buchungen = betroffeneBuchungen(fehler.felder);
  const gruende = pruefcodes(fehler.felder);
  return {
    ok: false,
    error: ungueltigMeldung(fehler.felder, mitFeld),
    errorCode: 'VALIDATION_ERROR',
    ...(mitFeld ? { fieldErrors } : {}),
    ...(Object.keys(buchungen).length > 0 ? { buchungen } : {}),
    ...(gruende.length > 0 ? { gruende } : {}),
  };
}

/** Ursache eines STATUS_UNPASSEND, sofern der Vertrag sie kennt. */
const ursacheVon = (fehler: FibuKonflikt): StatusUrsache | undefined =>
  statusUrsache({ konflikt: fehler.konflikt ?? undefined, felder: fehler.felder });

function konfliktErgebnis(fehler: FibuKonflikt): FibuFehlschlag {
  const schluessel = (fehler.felder.conflictKeys ?? [])
    .filter((wert) => KONFLIKTSCHLUESSEL.test(wert))
    .slice(0, MAX_KONFLIKTSCHLUESSEL);
  const ursache = ursacheVon(fehler);
  const buchungen = ursache === undefined ? {} : betroffeneBuchungen(fehler.felder, ursacheText);
  return {
    ok: false,
    error: ursache === undefined ? konfliktText(fehler.konflikt) : ursacheText(ursache),
    errorCode: 'CONFLICT',
    ...(fehler.konflikt === null ? {} : { konflikt: fehler.konflikt }),
    ...(ursache === undefined ? {} : { ursache }),
    ...(Object.keys(buchungen).length > 0 ? { buchungen } : {}),
    ...(schluessel.length > 0 ? { conflictKeys: schluessel } : {}),
  };
}

/**
 * Gesendet, aber ohne Aussage über den Ausgang. `STATUS` sind 502, 503 und 504 ohne den Umschlag
 * des Dienstes: Ein Proxy hat geantwortet, fibu kann vorher gespeichert haben. `INTERN` sendet
 * fibu auch für einen Fehler nach dem COMMIT.
 */
const OHNE_AUSSAGE: ReadonlySet<AusfallGrund> = new Set([
  'TRANSPORT',
  'ZEITLIMIT',
  'STATUS',
  'INTERN',
]);

/** Kann fibu einen schreibenden Aufruf ausgeführt haben, obwohl er mit diesem Fehler endete? */
export function ausgangOffen(fehler: unknown): boolean {
  if (fehler instanceof FibuProtokollFehler) return true;
  return (
    fehler instanceof FibuNichtVerfuegbar &&
    fehler.code !== 'ZEITLIMIT' &&
    OHNE_AUSSAGE.has(fehler.grund)
  );
}

/** Eine Meldung nennt der Dienst bei `INTERN` nur, wenn beim Speichern die Verbindung riss. */
function offenText(fehler: FibuFehler): string {
  if (!(fehler instanceof FibuNichtVerfuegbar) || fehler.grund !== 'INTERN') {
    return FIBU_AKTION_TEXTE.unklar;
  }
  return fehler.meldung === null ? FIBU_AKTION_TEXTE.dienstfehler : FIBU_AKTION_TEXTE.ungewiss;
}

function ausfallText(fehler: FibuFehler, schreibend: boolean): string {
  if (fehler instanceof FibuNichtVerfuegbar && fehler.code === 'ZEITLIMIT') {
    return FIBU_AKTION_TEXTE.ausgelastet;
  }
  return schreibend && ausgangOffen(fehler) ? offenText(fehler) : FIBU_AKTION_TEXTE.nichtErreichbar;
}

function ausfallErgebnis(fehler: FibuFehler, schreibend: boolean): ActionFailure {
  return { ok: false, error: ausfallText(fehler, schreibend), errorCode: 'INTERNAL_ERROR' };
}

/**
 * Ergebnis einer Server-Aktion zu einem Fehler oder `undefined` (kein
 * fibu-Fehler: zentrales Fehler-Mapping von staffAction/portalAction, z. B.
 * STEP_UP_REQUIRED aus requireStepUp). Ein 403 mit `ERNEUTE_ANMELDUNG` (fibu
 * nimmt `stp` nicht an: zu alt, schon verwendet) wird ebenfalls
 * STEP_UP_REQUIRED, damit die Oberfläche neu bestätigen lässt.
 * `schreibend`: Bei Zeitlimit des Clients, Transportabbruch, unlesbarer Antwort, einem 500
 * des Dienstes oder dem 502, 503 oder 504 eines Proxys ist der Ausgang offen: erst den Stand
 * prüfen (keine Wiederholung bei POST/PUT/PATCH/DELETE). Nennt der Dienst selbst sein
 * Zeitlimit (503 `ZEITLIMIT`), ist nichts geändert: gleich noch einmal.
 */
export function aktionsFehlerAus(
  fehler: unknown,
  abbildung: FibuAktionsAbbildung & { schreibend: boolean },
): FibuFehlschlag | undefined {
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
  if (fehler instanceof FibuKonflikt) return konfliktErgebnis(fehler);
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

function konfliktLogFelder(fehler: FibuKonflikt): Record<string, string | null> {
  const ursache = ursacheVon(fehler);
  return { konflikt: fehler.konflikt, ...(ursache === undefined ? {} : { ursache }) };
}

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
    ...(fehler instanceof FibuKonflikt ? konfliktLogFelder(fehler) : {}),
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
    fehler instanceof FibuNichtAuthentifiziert ||
    fehler instanceof FibuNichtZugelassen;
  const zeile = { component: ort.komponente, endpunkt: ort.endpunkt, ...fibuLogFelder(fehler) };
  if (stoerung) log.warn(zeile, 'fibu-Aufruf gestört');
  else log.info(zeile, 'fibu-Aufruf abgewiesen');
}
