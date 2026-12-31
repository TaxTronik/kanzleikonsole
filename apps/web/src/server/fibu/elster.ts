import 'server-only';

// =============================================================================
// ELSTER-Übermittlung der Umsatzsteuer-Voranmeldung (F6, ADR 0016 Punkt 5)
// Fachkatalog: FIBU-ELSTER-USTVA-001 (Konsole), ELSTER-PRIVACY-NOTICE-001;
// im Dienst FIBU-USTVA-001, FIBU-POST-STEPUP-001 (ungeprüfte Entwürfe)
//
// fibu friert ein, die Konsole übermittelt. Ablauf einer Übermittlung
// (Aktion `elsterUebermittelnAction`, `_aktionen/abgaben.ts`):
//
//   0. In der Transaktion von `fibuKanzleiAktion`, nach der erneuten Anmeldung
//      FIBU_ELSTER_SUBMIT: Drossel, Kenntnisnahme des Datenschutzhinweises,
//      Steuerverbindung mit Steuernummer im ELSTER-Format, Datenlieferant und
//      Unternehmer aus den Daten der Konsole (`elsterVorbereitenTx`). Scheitert
//      etwas davon, rollt die Transaktion zurück: Die erneute Anmeldung bleibt
//      unverbraucht, fibu wird nicht gerufen.
//   1. fibu `elsterVorgangEroeffnen` mit genau `{ mode }` und `stp` (der
//      einzige Aufruf mit erneuter Anmeldung): Vorgang REQUESTED, eingefrorene
//      Kennzahlen, Zeitraum und `payloadSha256`.
//   2. Konsole: Momentaufnahme im Übermittlungsprotokoll mit Prüfeintrag
//      (`legeElsterUebermittlungAn`, packages/db/src/elster-uebermittlung.ts).
//      Ohne Protokoll keine Übermittlung: Scheitert die Anlage, meldet die
//      Konsole den Vorgang als FAILED an fibu und bricht ab.
//   3. eric-bridge `/v1/ustva` über `packages/elster`, außerhalb jeder
//      Transaktion. Nur VALIDATE (`validieren`) und TEST (`testversand` mit
//      Testmerker); eine Echtübermittlung kennen weder Vertrag noch Client.
//   4. Ergebnis ins Protokoll (`protokolliereElsterErgebnis`, auch wenn der
//      Person der Mandant inzwischen entzogen ist), danach
//      `elsterErgebnisMelden` an fibu und dessen Antwort ins Protokoll
//      (`protokolliereFibuRueckmeldung`: ANGENOMMEN oder bei 409
//      VORGANG_ABGESCHLOSSEN ABGELEHNT).
//
// Steuernummer, Steuerverbindung, Testmerker und PIN erreichen fibu nie: An
// fibu gehen nur Betriebsart, Status, Rückgabecode, Meldungen und
// Transferkennung; die Steuernummer wird in Meldungstexten geschwärzt. Die PIN
// wird nur an die Bridge durchgereicht (nicht im Protokoll, nicht im Log).
//
// Wiederholbarkeit: fibu nimmt dieselbe Meldung beliebig oft an (gleiche
// Antwort) und weist eine abweichende mit 409 ab. Die Aktion wiederholt die
// Meldung deshalb bei Ausfall des Dienstes einmal mit demselben Inhalt. Bleibt
// sie aus, hält das Protokoll das Ergebnis ohne Rückmeldung; die Person holt
// sie über `elsterRueckmeldungNachholen` nach. Das Protokoll hält dafür
// Status, Rückgabecode, Meldung und Transferkennung, nicht aber die einzelnen
// Meldungen der Schnittstelle: Die nachgeholte Meldung trägt keine. fibu
// schließt Vorgänge ohne Ergebnis nach 15 Minuten als FAILED; danach lehnt es
// jede Meldung ab (im Protokoll: ABGELEHNT).
// Quellstand: feat/fibu-modul @ 76ca3380 (server/fibu/elster/submission.ts,
// `elsterSubmissionAction`).
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { withTenantContext, type TenantContext } from '@taxtronik/db/tenant-context';
import {
  ELSTER_PROTOKOLL_MODI,
  legeElsterUebermittlungAn,
  protokolliereElsterErgebnis,
  protokolliereFibuRueckmeldung,
  type ElsterFibuRueckmeldung,
  type ElsterProtokollAudit,
  type ElsterProtokollErgebnis,
  type ElsterProtokollModus,
} from '@taxtronik/db/elster-uebermittlung';
import {
  ElsterBridgeHttpError,
  ElsterUstvaInputError,
  type UstvaAngaben,
  type UstvaMeldung,
  type UstvaModus,
  type UstvaResponse,
} from '@taxtronik/elster';
import {
  FibuFehler,
  FibuKonflikt,
  FibuNichtVerfuegbar,
  FibuProtokollFehler,
} from '@taxtronik/fibu-client';
import {
  ENDPUNKTE,
  type ElsterErgebnisBodySchema,
  type ElsterVorgangAntwortSchema,
} from '@taxtronik/fibu-contract';
import { berlinerKalendertag } from '@taxtronik/fibu-contract/anzeige';
import { z } from 'zod';
import { ActionError } from '@/server/actions/action-error';
import { requireElsterPrivacyAcknowledgementTx } from '@/server/elster/privacy-notice';
import { log } from '@/server/logger';
import { checkRateLimit } from '@/server/rate-limit';
import { readSellerInfoTx } from '@/server/settings/tenant-settings';
import { evidenceService } from '@/server/container';
import type { FibuDienst, FibuKanzleiKontext } from './aktion';
import { FibuInaktivError } from './dienst';
import { protokolliereFibuFehler } from './zustand';

export type ElsterModus = ElsterProtokollModus;
export type ElsterStatus = ElsterProtokollErgebnis;
/** Stand der Rückmeldung an fibu; AUSSTEHEND = nicht protokolliert, nachholbar. */
export type ElsterRueckmeldung = ElsterFibuRueckmeldung | 'AUSSTEHEND';
export type ElsterVorgang = z.output<typeof ElsterVorgangAntwortSchema>;
type ErgebnisBody = z.input<typeof ElsterErgebnisBodySchema>;

const MAX_MELDUNG = 4000;
const MAX_MELDUNGEN = 50;
/** Meldung an fibu: ein Versuch und eine Wiederholung bei Ausfall. */
const MELDEVERSUCHE = 2;
const STEUERNUMMER_GESCHWAERZT = '[Steuernummer]';

export const ELSTER_TEXTE = {
  nichtKonfiguriert:
    'Die ELSTER-Bridge ist nicht konfiguriert; lokale Prüfung und Übermittlung sind nicht verfügbar.',
  gedrosselt: 'Zu viele ELSTER-Vorgänge – bitte einige Minuten warten.',
  keineSteuernummer:
    'Keine aktive Steuerverbindung mit Steuernummer im 13-stelligen ELSTER-Format hinterlegt.',
  keinDatenlieferant:
    'Für den Datenlieferanten fehlen Name, Straße, PLZ oder Ort in den Rechnungsstellerdaten, oder sie sind zu lang (Name 45, Straße 30, Ort 30 Zeichen).',
  mandantFehlt: 'Der Mandant wurde nicht gefunden.',
  nichtsNachzuholen: 'Für diese Übermittlung ist keine Rückmeldung an die Finanzbuchführung offen.',
  nachholenOffen:
    'Die Finanzbuchführung hat die Rückmeldung nicht bestätigt. Bitte versuchen Sie es in einigen Minuten erneut.',
  uebermittlungFehlt: 'Die Übermittlung wurde im Protokoll nicht gefunden.',
} as const;

// ---------------------------------------------------------------------------
// Eingabe
// ---------------------------------------------------------------------------

/**
 * Eingabe der Aktion. Testmerker und PIN gehören genau zum Testversand (wie
 * im Quellstand); an fibu geht nur `mode`.
 */
export const ElsterUebermittlungEingabeSchema = z
  .object({
    abgabeId: z.uuid(),
    mode: z.enum(ELSTER_PROTOKOLL_MODI),
    testmerker: z
      .string()
      .regex(/^[0-9]{9}$/)
      .optional(),
    /** PIN des Portalzertifikats, nur für TEST; wird nur durchgereicht. */
    pin: z.string().min(4).max(200).optional(),
  })
  .strict()
  .refine((e) => (e.mode === 'TEST') === (e.testmerker !== undefined), {
    message: 'Ein Testmerker gehört genau zum Testversand.',
    path: ['testmerker'],
  })
  .refine((e) => (e.mode === 'TEST') === (e.pin !== undefined), {
    message: 'Die PIN wird nur für den Testversand gebraucht.',
    path: ['pin'],
  });
export type ElsterUebermittlungEingabe = z.output<typeof ElsterUebermittlungEingabeSchema>;

export const ElsterNachholenEingabeSchema = z.object({ uebermittlungId: z.uuid() }).strict();

// ---------------------------------------------------------------------------
// Daten der Konsole
// ---------------------------------------------------------------------------

/** Steuernummer im 13-stelligen ELSTER-Format (fünfte Stelle 0). */
export function istElsterSteuernummer(wert: string | null | undefined): wert is string {
  return typeof wert === 'string' && /^[0-9]{4}0[0-9]{8}$/.test(wert);
}

const passt = (wert: string | null | undefined, max: number): wert is string =>
  typeof wert === 'string' && wert.trim().length > 0 && wert.trim().length <= max;

/**
 * Unternehmer aus den Mandantenstammdaten. Fehlt die Anschrift oder ist ein
 * Feld zu lang, entfällt der Kontext ganz (in der Anmeldung zulässig).
 */
export function unternehmerAusStammdaten(mandant: {
  readonly name: string;
  readonly street: string | null;
  readonly postalCode: string | null;
  readonly city: string | null;
}): UstvaAngaben['unternehmer'] | null {
  if (
    passt(mandant.name, 50) &&
    passt(mandant.street, 33) &&
    /^[0-9]{5}$/.test(mandant.postalCode ?? '') &&
    passt(mandant.city, 34)
  ) {
    return {
      bezeichnung: mandant.name.trim(),
      strasse: mandant.street.trim(),
      plz: mandant.postalCode!,
      ort: mandant.city.trim(),
    };
  }
  return null;
}

/** Datenlieferant aus den Rechnungsstellerdaten der Kanzlei (Pflichtangaben). */
export function datenLieferantAusStammdaten(kanzlei: {
  readonly name: string;
  readonly street: string | null;
  readonly postalCode: string | null;
  readonly city: string | null;
  readonly phone: string | null;
  readonly email: string | null;
}): UstvaAngaben['datenLieferant'] {
  if (
    !passt(kanzlei.name, 45) ||
    !passt(kanzlei.street, 30) ||
    !passt(kanzlei.postalCode, 12) ||
    !passt(kanzlei.city, 30)
  ) {
    throw new ActionError(ELSTER_TEXTE.keinDatenlieferant, 'VALIDATION_ERROR');
  }
  return {
    name: kanzlei.name.trim(),
    strasse: kanzlei.street.trim(),
    plz: kanzlei.postalCode.trim(),
    ort: kanzlei.city.trim(),
    ...(passt(kanzlei.phone, 20) ? { telefon: kanzlei.phone.trim() } : {}),
    ...(passt(kanzlei.email, 70) ? { email: kanzlei.email.trim() } : {}),
  };
}

export interface ElsterVorbereitung {
  /** Tenant-Kontext der handelnden Person (STAFF) für die Protokoll-Transaktionen. */
  readonly ctx: TenantContext;
  readonly staffId: string;
  readonly mandantId: string;
  readonly steuerverbindung: { readonly id: string; readonly steuernummer: string };
  readonly datenLieferant: UstvaAngaben['datenLieferant'];
  readonly unternehmer: UstvaAngaben['unternehmer'] | null;
}

/**
 * Steuerverbindung des Mandanten wie im Quellstand: die erste aktive (primäre
 * zuerst, dann die älteste); ihre Steuernummer muss im ELSTER-Format sein.
 */
async function steuerverbindungTx(tx: TxClient, tenantId: string, mandantId: string) {
  const verbindung = await tx.clientTaxRegistration.findFirst({
    where: { tenantId, clientId: mandantId, archivedAt: null },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    select: { id: true, numberElster: true },
  });
  if (verbindung === null || !istElsterSteuernummer(verbindung.numberElster)) {
    throw new ActionError(ELSTER_TEXTE.keineSteuernummer, 'VALIDATION_ERROR');
  }
  return { id: verbindung.id, steuernummer: verbindung.numberElster };
}

/** Drossel wie im Quellstand: je Person 10, je Kanzlei 40 Vorgänge in 10 Minuten. */
export async function elsterDrosseln(g: { staffId: string; tenantId: string }): Promise<void> {
  const person = await checkRateLimit(`fibu-elster:${g.staffId}`, { max: 10, windowSec: 600 });
  const kanzlei = await checkRateLimit(`fibu-elster-tenant:${g.tenantId}`, {
    max: 40,
    windowSec: 600,
  });
  if (!person.ok || !kanzlei.ok) throw new ActionError(ELSTER_TEXTE.gedrosselt, 'RATE_LIMITED');
}

/**
 * Schritt 0 in der Transaktion der Aktion (nach der erneuten Anmeldung):
 * Kenntnisnahme des Datenschutzhinweises und Daten der Konsole. Jede Ablehnung
 * wirft und rollt damit auch das Einlösen der erneuten Anmeldung zurück.
 */
export async function elsterVorbereitenTx(
  tx: TxClient,
  k: { ctx: TenantContext; staffId: string; tenantId: string; mandantId: string },
): Promise<ElsterVorbereitung> {
  await requireElsterPrivacyAcknowledgementTx(tx, k.ctx);
  const steuerverbindung = await steuerverbindungTx(tx, k.tenantId, k.mandantId);
  const datenLieferant = datenLieferantAusStammdaten(await readSellerInfoTx(tx, k.tenantId));
  const mandant = await tx.client.findFirst({
    where: { tenantId: k.tenantId, id: k.mandantId },
    select: { name: true, street: true, postalCode: true, city: true },
  });
  if (mandant === null) throw new ActionError(ELSTER_TEXTE.mandantFehlt, 'NOT_FOUND');
  return {
    ctx: k.ctx,
    staffId: k.staffId,
    mandantId: k.mandantId,
    steuerverbindung,
    datenLieferant,
    unternehmer: unternehmerAusStammdaten(mandant),
  };
}

// ---------------------------------------------------------------------------
// Angaben an die Bridge und Ergebnis
// ---------------------------------------------------------------------------

/** Kennzahlen des Vertrags (`Kz81`) im Format der Bridge (`81`); prüft der Client. */
export function kennzahlenFuerBridge(kennzahlen: Readonly<Record<string, string>>) {
  return Object.fromEntries(
    Object.entries(kennzahlen).map(([schluessel, wert]) => [schluessel.replace(/^Kz/, ''), wert]),
  );
}

/** Angaben an die Bridge: eingefrorene Kennzahlen von fibu, Steuerdaten der Konsole. */
export function ustvaAngaben(
  v: ElsterVorbereitung,
  vorgang: ElsterVorgang,
  jetzt: Date,
): UstvaAngaben {
  return {
    art: vorgang.returnType === 'VAT_ADVANCE' ? 'UStVA' : 'SVZ',
    periode: vorgang.period,
    steuernummer: v.steuerverbindung.steuernummer,
    kennzahlen: kennzahlenFuerBridge(vorgang.kennzahlen),
    datenLieferant: v.datenLieferant,
    ...(v.unternehmer === null ? {} : { unternehmer: v.unternehmer }),
    // Berliner Kalendertag der Erstellung (FIBU-UNIT-001), nicht der UTC-Tag.
    erstellungsdatum: berlinerKalendertag(jetzt).replaceAll('-', ''),
  };
}

export function ustvaModus(eingabe: ElsterUebermittlungEingabe): UstvaModus {
  if (eingabe.mode === 'VALIDATE') return { art: 'validieren' };
  if (eingabe.testmerker === undefined || eingabe.pin === undefined) {
    throw new ElsterUstvaInputError('Der Testversand braucht Testmerker und PIN.');
  }
  return { art: 'testversand', testmerker: eingabe.testmerker, pin: eingabe.pin };
}

export type BridgeAusgang =
  | { readonly art: 'ANTWORT'; readonly antwort: UstvaResponse }
  | { readonly art: 'FEHLER'; readonly meldung: string };

/** Abschlussstatus aus Betriebsart und Antwort der Bridge (Quellstand `elsterStatusFor`). */
export function elsterStatusFuer(mode: ElsterModus, ausgang: BridgeAusgang): ElsterStatus {
  if (ausgang.art === 'FEHLER') return 'FAILED';
  const { antwort } = ausgang;
  if (antwort.ok) return mode === 'VALIDATE' ? 'VALIDATED' : 'TRANSMITTED';
  if (mode === 'VALIDATE' || antwort.phase === 'transferheader') return 'INVALID';
  return antwort.meldungen.some((m) => m.art === 'FEHLER') ? 'INVALID' : 'REJECTED';
}

/** Meldung eines Bridge-Fehlers ohne Nutzdaten (Status und Fehlercode). */
export function bridgeFehlerText(fehler: unknown): string {
  if (fehler instanceof ElsterBridgeHttpError || fehler instanceof ElsterUstvaInputError) {
    return fehler.message;
  }
  return 'eric-bridge nicht erreichbar oder Antwort unlesbar';
}

function kuerzen(wert: string | null | undefined, max: number): string | null {
  return wert === null || wert === undefined ? null : wert.slice(0, max);
}

export interface ElsterErgebnis {
  readonly status: ElsterStatus;
  readonly returnCode: number | null;
  readonly meldung: string | null;
  /** Ticket der Bridge (`nutzdatenTicket`), genau bei TRANSMITTED. */
  readonly transferKennung: string | null;
  readonly meldungen: readonly UstvaMeldung[];
}

export function elsterErgebnisAus(mode: ElsterModus, ausgang: BridgeAusgang): ElsterErgebnis {
  const status = elsterStatusFuer(mode, ausgang);
  if (ausgang.art === 'FEHLER') {
    return {
      status,
      returnCode: null,
      meldung: kuerzen(ausgang.meldung, MAX_MELDUNG),
      transferKennung: null,
      meldungen: [],
    };
  }
  const { antwort } = ausgang;
  return {
    status,
    returnCode: antwort.returnCode,
    meldung: kuerzen(antwort.errorText, MAX_MELDUNG),
    transferKennung: status === 'TRANSMITTED' ? antwort.nutzdatenTicket : null,
    meldungen: antwort.meldungen,
  };
}

function schwaerzen(text: string | null, steuernummer: string): string | null {
  return text === null ? null : text.split(steuernummer).join(STEUERNUMMER_GESCHWAERZT);
}

/**
 * Body von `elsterErgebnisMelden`. Deterministisch (dieselbe Eingabe ergibt
 * denselben Body), damit fibu eine Wiederholung als dieselbe Meldung erkennt.
 * Die Steuernummer wird in allen Texten geschwärzt: fibu hält keine.
 */
export function ergebnisFuerFibu(ergebnis: ElsterErgebnis, steuernummer: string): ErgebnisBody {
  const text = (wert: string | null | undefined, max: number) =>
    kuerzen(schwaerzen(wert ?? null, steuernummer), max);
  return {
    status: ergebnis.status,
    returnCode: ergebnis.returnCode,
    message: text(ergebnis.meldung, MAX_MELDUNG),
    meldungen: ergebnis.meldungen.slice(0, MAX_MELDUNGEN).map((m) => ({
      art: m.art,
      text: text(m.text, MAX_MELDUNG),
      feld: text(m.feld, 200),
      regel: text(m.regel, 200),
      fehlerId: text(m.fehlerId, 40),
    })),
    transferTicket: ergebnis.transferKennung,
  };
}

// ---------------------------------------------------------------------------
// Ablauf
// ---------------------------------------------------------------------------

/**
 * Kontext der Konsole-Transaktionen einer ELSTER-Aktion nach dem Akteur. Jede
 * dieser Aktionen ist an einen geprüften Mandanten gebunden; fehlt er, ist das
 * ein Programmierfehler.
 */
export function elsterKonsolenKontext(k: FibuKanzleiKontext) {
  if (k.mandantId === null) throw new Error('fibu-elster: Aktion ohne Mandant');
  return { ctx: k.g.ctx, staffId: k.g.staffId, tenantId: k.g.tenantId, mandantId: k.mandantId };
}

/** Transaktionen und Prüfeintrag des Übermittlungsprotokolls für die handelnde Person. */
export function elsterProtokollDeps(
  ctx: TenantContext,
): Pick<ElsterAblaufDeps, 'inTx' | 'vermerkInTx' | 'audit'> {
  return {
    inTx: (arbeit) => withTenantContext(ctx, arbeit),
    vermerkInTx: (arbeit) => withTenantContext({ ...ctx, actorType: 'SYSTEM' }, arbeit),
    audit: (tx, eintrag) => evidenceService.record(tx, eintrag),
  };
}

export interface ElsterAblaufDeps {
  /** An Akteur und Mandanten der Aktion gebunden (server/fibu/aktion.ts). */
  readonly dienst: FibuDienst;
  /** Kurze Transaktion im Kontext der handelnden Person (withTenantContext). */
  readonly inTx: <T>(arbeit: (tx: TxClient) => Promise<T>) => Promise<T>;
  /**
   * Wie `inTx`, für Ergebnis und Rückmeldung einer Übermittlung, die mit Zugriff begonnen
   * hat: Systemkontext mit der handelnden Person. Der Vorgang ist geschehen; wird ihr der
   * Zugriff inzwischen entzogen, darf der Nachweis (Transferkennung) trotzdem nicht fehlen.
   */
  readonly vermerkInTx: <T>(arbeit: (tx: TxClient) => Promise<T>) => Promise<T>;
  /** Prüfeintrag über den Audit-Weg der Konsole (evidenceService.record). */
  readonly audit: ElsterProtokollAudit;
  readonly bridge: { ustva(angaben: UstvaAngaben, modus: UstvaModus): Promise<UstvaResponse> };
  readonly jetzt: () => Date;
}

export interface ElsterUebermittlungErgebnis {
  readonly uebermittlungId: string;
  readonly vorgangId: string;
  readonly mode: ElsterModus;
  readonly status: ElsterStatus;
  readonly returnCode: number | null;
  /** Anzahl der Meldungen der Schnittstelle (Texte zeigt die Seite aus fibu). */
  readonly meldungen: number;
  readonly rueckmeldung: ElsterRueckmeldung;
  /** Unternehmerangaben fehlten oder passten nicht in den Vordruck. */
  readonly unternehmerAusgelassen: boolean;
}

/** Fehler des Dienstes, nach denen die Meldung mit demselben Inhalt wiederholt wird. */
function wiederholbar(fehler: unknown): boolean {
  return fehler instanceof FibuNichtVerfuegbar || fehler instanceof FibuProtokollFehler;
}

/**
 * `elsterErgebnisMelden` mit einer Wiederholung bei Ausfall. 409
 * VORGANG_ABGESCHLOSSEN ist eine endgültige Ablehnung; jeder andere Fehler des
 * Dienstes lässt die Rückmeldung offen (nachholbar).
 */
async function ergebnisMelden(
  dienst: FibuDienst,
  ziel: { abgabeId: string; vorgangId: string },
  body: ErgebnisBody,
): Promise<ElsterRueckmeldung> {
  let letzterFehler: unknown = null;
  for (let versuch = 1; versuch <= MELDEVERSUCHE; versuch += 1) {
    try {
      await dienst.rufe(ENDPUNKTE.elsterErgebnisMelden, { params: ziel, body });
      return 'ANGENOMMEN';
    } catch (fehler) {
      if (fehler instanceof FibuKonflikt && fehler.konflikt === 'VORGANG_ABGESCHLOSSEN') {
        return 'ABGELEHNT';
      }
      if (!(fehler instanceof FibuFehler) && !(fehler instanceof FibuInaktivError)) throw fehler;
      letzterFehler = fehler;
      if (!wiederholbar(fehler)) break;
    }
  }
  protokolliereFibuFehler(
    { komponente: 'fibu-aktion', endpunkt: 'elsterErgebnisMelden' },
    letzterFehler,
  );
  return 'AUSSTEHEND';
}

/** Antwort von fibu ins Protokoll; scheitert das, bleibt sie offen (nachholbar). */
async function rueckmeldungProtokollieren(
  deps: Pick<ElsterAblaufDeps, 'vermerkInTx' | 'audit'>,
  v: { tenantId: string; mandantId: string; staffId: string },
  uebermittlungId: string,
  rueckmeldung: ElsterRueckmeldung,
): Promise<ElsterRueckmeldung> {
  if (rueckmeldung === 'AUSSTEHEND') return rueckmeldung;
  try {
    await deps.vermerkInTx((tx) =>
      protokolliereFibuRueckmeldung(tx, deps.audit, {
        tenantId: v.tenantId,
        clientId: v.mandantId,
        uebermittlungId,
        status: rueckmeldung,
        akteur: { art: 'STAFF', id: v.staffId },
      }),
    );
    return rueckmeldung;
  } catch (fehler) {
    log.error(
      { component: 'fibu-elster', schritt: 'rueckmeldung', fehler: fehlerName(fehler) },
      'ELSTER: Rückmeldung von fibu nicht protokolliert',
    );
    return 'AUSSTEHEND';
  }
}

function fehlerName(fehler: unknown): string {
  return fehler instanceof Error ? fehler.name : typeof fehler;
}

/**
 * Schritt 2: Momentaufnahme. Scheitert sie, geht nichts an die Bridge; der
 * offene Vorgang in fibu wird als FAILED geschlossen (ohne Steuerdaten), damit
 * er nicht bis zum Ablauf der Frist „angefordert“ bleibt.
 */
async function momentaufnahme(
  deps: ElsterAblaufDeps,
  eingabe: ElsterUebermittlungEingabe,
  v: ElsterVorbereitung,
  vorgang: ElsterVorgang,
): Promise<{ id: string }> {
  try {
    return await deps.inTx((tx) =>
      legeElsterUebermittlungAn(tx, deps.audit, {
        tenantId: v.ctx.tenantId,
        clientId: v.mandantId,
        taxRegistrationId: v.steuerverbindung.id,
        taxNumberSnapshot: v.steuerverbindung.steuernummer,
        mode: eingabe.mode,
        testmerker: eingabe.mode === 'TEST' ? (eingabe.testmerker ?? null) : null,
        fibuVorgangId: vorgang.vorgangId,
        fibuAbgabeId: eingabe.abgabeId,
        fibuSnapshotId: vorgang.snapshotId,
        anmeldungsart: vorgang.returnType,
        zeitraum: vorgang.period,
        payloadSha256: vorgang.payloadSha256,
        requestedBy: v.staffId,
      }),
    );
  } catch (fehler) {
    log.error(
      { component: 'fibu-elster', schritt: 'momentaufnahme', fehler: fehlerName(fehler) },
      'ELSTER: Übermittlungsprotokoll nicht angelegt; keine Übermittlung',
    );
    await ergebnisMelden(
      deps.dienst,
      { abgabeId: eingabe.abgabeId, vorgangId: vorgang.vorgangId },
      {
        status: 'FAILED',
        returnCode: null,
        message: 'Übermittlungsprotokoll der Konsole nicht angelegt; nichts übermittelt.',
        meldungen: [],
        transferTicket: null,
      },
    ).catch((folgefehler: unknown) =>
      // Der erste Fehler geht weiter; der Vorgang bleibt in fibu „angefordert“.
      log.error(
        {
          component: 'fibu-elster',
          schritt: 'vorgang-schliessen',
          vorgangId: vorgang.vorgangId,
          fehler: fehlerName(folgefehler),
        },
        'ELSTER: Vorgang ohne Übermittlung in fibu nicht geschlossen',
      ),
    );
    throw fehler;
  }
}

/** Schritt 3: Bridge-Aufruf außerhalb jeder Transaktion; jeder Fehler wird FAILED. */
async function bridgeAufrufen(
  deps: ElsterAblaufDeps,
  eingabe: ElsterUebermittlungEingabe,
  v: ElsterVorbereitung,
  vorgang: ElsterVorgang,
): Promise<BridgeAusgang> {
  try {
    const modus = ustvaModus(eingabe);
    const antwort = await deps.bridge.ustva(ustvaAngaben(v, vorgang, deps.jetzt()), modus);
    if (antwort.modus !== modus.art) {
      return { art: 'FEHLER', meldung: 'Antwort der eric-bridge passt nicht zur Betriebsart.' };
    }
    return { art: 'ANTWORT', antwort };
  } catch (fehler) {
    return { art: 'FEHLER', meldung: bridgeFehlerText(fehler) };
  }
}

/** Vollständiger Ablauf nach der Vorbereitung (Schritte 1 bis 4, Kopf dieser Datei). */
export async function elsterUebermitteln(
  deps: ElsterAblaufDeps,
  eingabe: ElsterUebermittlungEingabe,
  v: ElsterVorbereitung,
): Promise<ElsterUebermittlungErgebnis> {
  const { daten: vorgang } = await deps.dienst.rufe(ENDPUNKTE.elsterVorgangEroeffnen, {
    params: { abgabeId: eingabe.abgabeId },
    body: { mode: eingabe.mode },
  });
  const uebermittlung = await momentaufnahme(deps, eingabe, v, vorgang);
  const ergebnis = elsterErgebnisAus(eingabe.mode, await bridgeAufrufen(deps, eingabe, v, vorgang));
  // Ohne protokolliertes Ergebnis keine Meldung an fibu: Das Protokoll der
  // Konsole bleibt die Quelle der Übermittlung (Fehler geht an die Aktion).
  await deps.vermerkInTx((tx) =>
    protokolliereElsterErgebnis(tx, deps.audit, {
      tenantId: v.ctx.tenantId,
      clientId: v.mandantId,
      uebermittlungId: uebermittlung.id,
      status: ergebnis.status,
      returnCode: ergebnis.returnCode,
      meldung: ergebnis.meldung,
      transferKennung: ergebnis.transferKennung,
      akteur: { art: 'STAFF', id: v.staffId },
    }),
  );
  const gemeldet = await ergebnisMelden(
    deps.dienst,
    { abgabeId: eingabe.abgabeId, vorgangId: vorgang.vorgangId },
    ergebnisFuerFibu(ergebnis, v.steuerverbindung.steuernummer),
  );
  const rueckmeldung = await rueckmeldungProtokollieren(
    deps,
    { tenantId: v.ctx.tenantId, mandantId: v.mandantId, staffId: v.staffId },
    uebermittlung.id,
    gemeldet,
  );
  return {
    uebermittlungId: uebermittlung.id,
    vorgangId: vorgang.vorgangId,
    mode: eingabe.mode,
    status: ergebnis.status,
    returnCode: ergebnis.returnCode,
    meldungen: ergebnis.meldungen.length,
    rueckmeldung,
    unternehmerAusgelassen: v.unternehmer === null,
  };
}

// ---------------------------------------------------------------------------
// Rückmeldung nachholen
// ---------------------------------------------------------------------------

export interface OffeneRueckmeldung {
  readonly ctx: TenantContext;
  readonly staffId: string;
  readonly mandantId: string;
  readonly uebermittlungId: string;
  readonly fibuAbgabeId: string;
  readonly fibuVorgangId: string;
  readonly steuernummer: string;
  readonly ergebnis: ElsterErgebnis;
}

/**
 * Übermittlung mit protokolliertem Ergebnis, aber ohne Rückmeldung an fibu
 * (in der Transaktion der Aktion, RLS der handelnden Person).
 */
export async function offeneRueckmeldungTx(
  tx: TxClient,
  k: { ctx: TenantContext; staffId: string; tenantId: string; mandantId: string },
  uebermittlungId: string,
): Promise<OffeneRueckmeldung> {
  const zeile = await tx.elsterUebermittlung.findFirst({
    where: { id: uebermittlungId, tenantId: k.tenantId, clientId: k.mandantId },
    select: {
      id: true,
      fibuAbgabeId: true,
      fibuVorgangId: true,
      taxNumberSnapshot: true,
      ereignisse: {
        select: {
          art: true,
          status: true,
          returnCode: true,
          meldung: true,
          transferKennung: true,
        },
      },
    },
  });
  if (zeile === null) throw new ActionError(ELSTER_TEXTE.uebermittlungFehlt, 'NOT_FOUND');
  const ergebnis = zeile.ereignisse.find((e) => e.art === 'ERGEBNIS');
  if (ergebnis === undefined || zeile.ereignisse.some((e) => e.art === 'FIBU_GEMELDET')) {
    throw new ActionError(ELSTER_TEXTE.nichtsNachzuholen, 'CONFLICT');
  }
  return {
    ctx: k.ctx,
    staffId: k.staffId,
    mandantId: k.mandantId,
    uebermittlungId: zeile.id,
    fibuAbgabeId: zeile.fibuAbgabeId,
    fibuVorgangId: zeile.fibuVorgangId,
    steuernummer: zeile.taxNumberSnapshot,
    ergebnis: {
      status: ergebnis.status as ElsterStatus,
      returnCode: ergebnis.returnCode,
      meldung: ergebnis.meldung,
      transferKennung: ergebnis.transferKennung,
      // Die einzelnen Meldungen der Schnittstelle hält das Protokoll nicht.
      meldungen: [],
    },
  };
}

/**
 * Holt die Rückmeldung an fibu nach. Kennt fibu den Vorgang schon mit
 * demselben Status, gilt sie als angenommen (die erste Meldung kam an, nur die
 * Antwort ging verloren); sonst wird das protokollierte Ergebnis gemeldet.
 */
export async function elsterRueckmeldungNachholen(
  deps: Pick<ElsterAblaufDeps, 'dienst' | 'vermerkInTx' | 'audit'>,
  offen: OffeneRueckmeldung,
): Promise<{ rueckmeldung: ElsterRueckmeldung }> {
  const { daten } = await deps.dienst.rufe(ENDPUNKTE.abgabeLesen, {
    params: { abgabeId: offen.fibuAbgabeId },
  });
  const inFibu = daten.elster.find((vorgang) => vorgang.id === offen.fibuVorgangId);
  const gemeldet =
    inFibu !== undefined && inFibu.status === offen.ergebnis.status
      ? 'ANGENOMMEN'
      : await ergebnisMelden(
          deps.dienst,
          { abgabeId: offen.fibuAbgabeId, vorgangId: offen.fibuVorgangId },
          ergebnisFuerFibu(offen.ergebnis, offen.steuernummer),
        );
  const rueckmeldung = await rueckmeldungProtokollieren(
    deps,
    { tenantId: offen.ctx.tenantId, mandantId: offen.mandantId, staffId: offen.staffId },
    offen.uebermittlungId,
    gemeldet,
  );
  return { rueckmeldung };
}

// ---------------------------------------------------------------------------
// Lesen für die Seite
// ---------------------------------------------------------------------------

export interface ElsterProtokollZeile {
  readonly id: string;
  readonly mode: string;
  readonly erstelltAm: string;
  readonly fibuVorgangId: string;
  readonly ergebnis: { status: string; returnCode: number | null; erfasstAm: string } | null;
  readonly rueckmeldung: { status: string; erfasstAm: string } | null;
}

/** Übermittlungsprotokoll der Konsole zu einem Snapshot (RLS der handelnden Person). */
export async function elsterProtokollTx(
  tx: TxClient,
  k: { tenantId: string; mandantId: string; fibuSnapshotId: string },
): Promise<ElsterProtokollZeile[]> {
  const zeilen = await tx.elsterUebermittlung.findMany({
    where: { tenantId: k.tenantId, clientId: k.mandantId, fibuSnapshotId: k.fibuSnapshotId },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: {
      id: true,
      mode: true,
      createdAt: true,
      fibuVorgangId: true,
      ereignisse: { select: { art: true, status: true, returnCode: true, erfasstAm: true } },
    },
  });
  return zeilen.map((zeile) => {
    const ergebnis = zeile.ereignisse.find((e) => e.art === 'ERGEBNIS');
    const gemeldet = zeile.ereignisse.find((e) => e.art === 'FIBU_GEMELDET');
    return {
      id: zeile.id,
      mode: zeile.mode,
      erstelltAm: zeile.createdAt.toISOString(),
      fibuVorgangId: zeile.fibuVorgangId,
      ergebnis: ergebnis
        ? {
            status: ergebnis.status,
            returnCode: ergebnis.returnCode,
            erfasstAm: ergebnis.erfasstAm.toISOString(),
          }
        : null,
      rueckmeldung: gemeldet
        ? { status: gemeldet.status, erfasstAm: gemeldet.erfasstAm.toISOString() }
        : null,
    };
  });
}
