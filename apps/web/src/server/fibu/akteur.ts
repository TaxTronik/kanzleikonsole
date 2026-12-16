// =============================================================================
// Akteursabbildung kanzleikonsole → fibu (F5, ADR 0016; Vertrag `akteur.ts`).
// Sicherheitskritisch. Muster: server/tcms/akteur.ts.
//
// Die Akteursbestätigung sagt fibu, wer handelt, mit welchen fibu-Rechten, ob
// die Person zur Leitung gehört, auf welchen Mandanten sie zugreifen darf, ob
// sie sich für eine kritische Aktion erneut angemeldet hat und – bei Prüfern –
// unter welcher Freigabe sie liest. fibu leitet daraus seine Entscheidungen ab
// (Rechte, Vier-Augen-Prinzip über `sub`, Prüferfreigabe). Deshalb gilt wie beim
// Tax-CMS:
// - Quelle ist ausschließlich die serverseitig geprüfte Sitzung (staffAuth,
//   portalAuth, fibuAuditorAuth) und der aktuelle Datenbestand der Konsole –
//   nie Formular- oder Clientdaten. Eingabewerte sind nur die Mandanten-ID des
//   Aufrufziels und (Prüfer) die Freigabe samt ihrem Mandanten; sie werden
//   geprüft.
// - Bestätigt wird nie mehr, als die Konsole selbst gewährt: Mandantenzugriff
//   nur nach `canStaffAccessClientTx` (ACCESS-CLIENT-MODE-001), Listen nach
//   `accessibleClientsWhereFor`, Portalzugang nach
//   `findPortalProfilesForContactTx`. `rechte` und `ltg` kommen aus den
//   Einzelrechten und Rollen der Datenbank (ADMIN/PARTNER haben wie in
//   `hasStaffPermission` alle drei Rechte).
// - Personen werden je Bestätigung frisch geladen: deaktivierte oder
//   tenantfremde Personen, die falsche Kontoart, abgelaufene Sitzungen und
//   Sitzungen mit veraltetem Rollen- oder Rechtestand erhalten keine
//   Bestätigung; es kommt dann auch zu keinem Aufruf. Die Login-Sperre zählt
//   wie beim Tax-CMS bewusst nicht.
//
// Abbildung (Claims des Vertrags):
//   Kanzleiperson   → knd KANZLEI, sub StaffUser-ID, nam, rechte, ltg,
//                     cli nur mit Mandantenzugriff; stp setzt aktion.ts nach
//                     dem Einlösen der erneuten Anmeldung (erneuteAnmeldungTx).
//   Prüferkonto     → knd PRUEFER, sub StaffUser-ID, nam, pfg nur für eine
//                     Freigabe, deren Mandant im Tenant existiert und nicht
//                     anonymisiert ist; Konto aktiv, Kontoart FIBU_AUDITOR,
//                     Modul `fibu` an und Dienst konfiguriert. Ob die Freigabe
//                     gilt und was sie umfasst, entscheidet allein fibu.
//   Mandantenkontakt → knd MANDANT, sub Kontakt-ID, cli = Mandant der
//                     Portal-Sitzung, nur aktive Kontakte mit Portalzugang.
//   SYSTEM bildet allein der Worker (Abholung, Belege), nie die Web-App.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import { canStaffAccessClientTx } from '@taxtronik/db/staff-client-access';
import type { FibuAkteurAngaben } from '@taxtronik/fibu-client';
import {
  AkteurNameSchema,
  ArbeitslisteBodySchema,
  MAX_MANDANTEN_JE_ANFRAGE,
  RECHTE,
  RECHT_AUS_BERECHTIGUNG,
  STP_MAX_ALTER_S,
  UNZULAESSIG_KLASSE,
  type Recht,
  type StpAktion,
} from '@taxtronik/fibu-contract';
import { ForbiddenError, UnauthorizedError } from '@/server/actions/action-error';
import type { StaffCtx } from '@/server/actions/staff-action';
import { accessibleClientsWhereFor, isStaffAdmin, requireStaffSession } from '@/server/auth/rbac';
import { portalAuth, type PortalSession } from '@/server/auth/portal';
import { findPortalProfilesForContactTx } from '@/server/auth/portal-profiles';
import { fibuAuditorAuth, type StaffSession } from '@/server/auth/staff';
import { requireStepUp, StepUpRequiredError } from '@/server/auth/step-up-grant';
import { fibuAktivTx } from './dienst';

export type FibuVerweigerungsGrund =
  | 'SITZUNG_UNGUELTIG'
  | 'SITZUNG_ABGELAUFEN'
  | 'SITZUNG_VERALTET'
  | 'PERSON_INAKTIV'
  | 'KONTOART'
  | 'NAME_UNGUELTIG'
  | 'KEIN_MANDANTENZUGRIFF'
  | 'MANDANT_ANONYMISIERT'
  | 'ZU_VIELE_MANDANTEN'
  | 'KEIN_PORTALZUGANG'
  | 'NICHT_AKTIV'
  | 'KEINE_ERNEUTE_ANMELDUNG';

/** Keine Bestätigung: die Meldung ist UI-tauglich, der Grund nur für Logs und Tests. */
export class FibuAkteurVerweigert extends ForbiddenError {
  readonly grund: FibuVerweigerungsGrund;
  constructor(grund: FibuVerweigerungsGrund) {
    super('Kein Zugriff auf die Finanzbuchführung.');
    this.name = 'FibuAkteurVerweigert';
    this.grund = grund;
  }
}

export interface AbbildungsOptionen {
  /** Zeitpunkt der Prüfung (Tests); Standard: jetzt. */
  jetzt?: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Grenze von `nam` im Vertrag (UTF-16-Codeeinheiten wie zod `max`). */
const MAX_NAME = 200;
/**
 * Abstand zur Altersgrenze von `stp` (STP_MAX_ALTER_S, fünf Minuten): Die
 * Bestätigung wird erst beim Senden signiert (`iat`), höchstens Sekunden nach
 * dem Ausstellen der Angaben. Ist die erneute Anmeldung älter als die Grenze
 * minus dieser Spanne, löst die Aktion sie nicht ein und verlangt eine neue
 * (fibu würde sie sonst als zu alt abweisen, nachdem sie verbraucht ist).
 */
export const STP_PUFFER_S = 30;

function verweigert(grund: FibuVerweigerungsGrund): FibuAkteurVerweigert {
  return new FibuAkteurVerweigert(grund);
}

function istUuid(wert: unknown): wert is string {
  return typeof wert === 'string' && UUID.test(wert);
}

function pruefeAblauf(expires: unknown, jetzt: Date): void {
  const ende = typeof expires === 'string' ? Date.parse(expires) : Number.NaN;
  if (!Number.isFinite(ende) || ende <= jetzt.getTime()) throw verweigert('SITZUNG_ABGELAUFEN');
}

/** Alle Zeichen der Zeichenregel des Vertrags (global, zum Bereinigen). */
const UNZULAESSIG_ALLE = new RegExp(`[${UNZULAESSIG_KLASSE}]`, 'gu');
/** Zeilen- und Spaltentrenner: werden Leerzeichen statt zu verschwinden. */
const TRENNER = /[\t\n\v\f\r\u0085\u2028\u2029]/gu;

function kuerzen(text: string, max: number): string {
  if (text.length <= max) return text;
  let ergebnis = '';
  for (const zeichen of text) {
    if (ergebnis.length + zeichen.length > max) break;
    ergebnis += zeichen;
  }
  return ergebnis;
}

/**
 * Anzeigename für `nam`: mit der Zeichenregel des Vertrags still bereinigt
 * (wie server/tcms/zeichen.ts für Stammdaten), getrimmt, höchstens 200
 * Codeeinheiten ohne halbe Surrogate und danach mit `AkteurNameSchema` des
 * Vertrags geprüft (er steht byte-gleich im Prüfpfad von fibu). Was danach
 * nicht passt (leer, Zeichenstapel), ergibt keine Bestätigung.
 */
export function anzeigename(roh: string): string {
  const bereinigt = roh
    .replace(TRENNER, ' ')
    .replace(UNZULAESSIG_ALLE, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const name = kuerzen(bereinigt, MAX_NAME).trim();
  if (name === '' || !AkteurNameSchema.safeParse(name).success) throw verweigert('NAME_UNGUELTIG');
  return name;
}

function gleicheMenge(a: readonly string[], b: readonly string[]): boolean {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((wert) => y.has(wert));
}

/**
 * fibu-Rechte aus den Einzelrechten der Konsole (RECHT_AUS_BERECHTIGUNG des
 * Vertrags), eindeutig und in der kanonischen Reihenfolge von `RECHTE`.
 * Leitung (ADMIN/PARTNER) hat wie in `hasStaffPermission` alle Rechte.
 */
export function rechteAus(leitung: boolean, berechtigungen: readonly string[]): Recht[] {
  const vorhanden = new Set(berechtigungen);
  const zuordnung = Object.entries(RECHT_AUS_BERECHTIGUNG) as Array<[string, Recht]>;
  return RECHTE.filter(
    (recht) =>
      leitung ||
      zuordnung.some(([berechtigung, ziel]) => ziel === recht && vorhanden.has(berechtigung)),
  );
}

interface Person {
  tenantId: string;
  staffId: string;
  name: string;
  leitung: boolean;
  rechte: Recht[];
}

interface SitzungsDaten {
  tenantId: string;
  staffId: string;
  roles: string[];
  permissions: string[];
  accountKind: unknown;
}

function sitzungsDaten(session: StaffSession, jetzt: Date): SitzungsDaten {
  const { tenantId, staffId, roles, permissions, accountKind } =
    session.user ?? ({} as StaffSession['user']);
  if (
    !istUuid(tenantId) ||
    !istUuid(staffId) ||
    !Array.isArray(roles) ||
    !Array.isArray(permissions)
  ) {
    throw verweigert('SITZUNG_UNGUELTIG');
  }
  pruefeAblauf(session.expires, jetzt);
  return { tenantId, staffId, roles, permissions, accountKind };
}

async function ladeKonto(tx: TxClient, daten: SitzungsDaten) {
  const konto = await tx.staffUser.findFirst({
    where: { id: daten.staffId, tenantId: daten.tenantId, active: true },
    select: {
      fullName: true,
      accountKind: true,
      roles: { select: { role: true } },
      permissions: { select: { permission: true } },
    },
  });
  if (!konto) throw verweigert('PERSON_INAKTIV');
  return {
    fullName: konto.fullName,
    accountKind: konto.accountKind as string,
    roles: konto.roles.map((r) => r.role as string),
    permissions: konto.permissions.map((p) => p.permission as string),
  };
}

/**
 * Lädt die Kanzleiperson frisch und prüft Sitzung, Aktivität, Tenant,
 * Kontoart und Rollen- sowie Rechtestand. `ltg` und `rechte` entstehen erst,
 * wenn feststeht, dass die Sitzung exakt dem aktuellen Stand entspricht.
 */
async function ladePerson(tx: TxClient, session: StaffSession, jetzt: Date): Promise<Person> {
  const daten = sitzungsDaten(session, jetzt);
  if (daten.accountKind !== undefined && daten.accountKind !== 'STAFF') {
    throw verweigert('KONTOART');
  }
  const konto = await ladeKonto(tx, daten);
  if (konto.accountKind !== 'STAFF') throw verweigert('KONTOART');
  if (
    !gleicheMenge(daten.roles, konto.roles) ||
    !gleicheMenge(daten.permissions, konto.permissions)
  ) {
    throw verweigert('SITZUNG_VERALTET');
  }
  const leitung = isStaffAdmin(session);
  return {
    tenantId: daten.tenantId,
    staffId: daten.staffId,
    name: anzeigename(konto.fullName),
    leitung,
    rechte: rechteAus(leitung, konto.permissions),
  };
}

function kanzleiAngaben(person: Person): FibuAkteurAngaben {
  return {
    tnt: person.tenantId,
    sub: person.staffId,
    knd: 'KANZLEI',
    nam: person.name,
    rechte: [...person.rechte],
    ltg: person.leitung,
  };
}

/**
 * Akteur einer Kanzleiperson, mit `cli` genau dann, wenn `mandantId` angegeben
 * ist und die Person nach den Regeln der Konsole auf diesen Mandanten
 * zugreifen darf; sonst `FibuAkteurVerweigert` (kein Aufruf). Ohne
 * `mandantId` entsteht ein Akteur ohne Mandantenbezug (Stammdaten, `/v1/ich`).
 */
export async function kanzleiAkteurTx(
  tx: TxClient,
  session: StaffSession,
  opts: AbbildungsOptionen & { mandantId?: string } = {},
): Promise<FibuAkteurAngaben> {
  const person = await ladePerson(tx, session, opts.jetzt ?? new Date());
  const angaben = kanzleiAngaben(person);
  if (opts.mandantId === undefined) return angaben;
  if (!istUuid(opts.mandantId)) throw verweigert('KEIN_MANDANTENZUGRIFF');
  const mandantId = opts.mandantId.toLowerCase();
  if (!(await canStaffAccessClientTx(tx, person.tenantId, person.staffId, mandantId))) {
    throw verweigert('KEIN_MANDANTENZUGRIFF');
  }
  return { ...angaben, cli: { id: mandantId } };
}

/**
 * Akteur ohne `cli` plus die Liste der zugreifbaren Mandanten für die
 * mandantenübergreifende Arbeitsliste (`POST /v1/arbeitsliste`, Body
 * `ArbeitslisteBodySchema`, über `req.b` gebunden). Mehr als
 * `MAX_MANDANTEN_JE_ANFRAGE` Mandanten: keine Bestätigung statt stiller Kürzung.
 */
export async function kanzleiMandantenListeTx(
  tx: TxClient,
  session: StaffSession,
  opts: AbbildungsOptionen = {},
): Promise<{ akteur: FibuAkteurAngaben; liste: { mandantIds: string[] } }> {
  const person = await ladePerson(tx, session, opts.jetzt ?? new Date());
  const sichtbar = await accessibleClientsWhereFor(tx, session);
  const mandanten = await tx.client.findMany({
    where: { AND: [{ tenantId: person.tenantId }, sichtbar] },
    select: { id: true },
    orderBy: { id: 'asc' },
    take: MAX_MANDANTEN_JE_ANFRAGE + 1,
  });
  if (mandanten.length > MAX_MANDANTEN_JE_ANFRAGE) throw verweigert('ZU_VIELE_MANDANTEN');
  const liste = { mandantIds: mandanten.map((m) => m.id) };
  // Fail closed, falls sich die Grenze des Vertrags ändert.
  if (!ArbeitslisteBodySchema.safeParse(liste).success) throw verweigert('ZU_VIELE_MANDANTEN');
  return { akteur: kanzleiAngaben(person), liste };
}

// ---------------------------------------------------------------------------
// Erneute Anmeldung (Claim `stp`)
// ---------------------------------------------------------------------------

/**
 * Löst die erneute Anmeldung für `aktion` in DERSELBEN Transaktion ein, in
 * der die Akteursbestätigung entsteht (`requireStepUp`: genau eine offene,
 * noch gültige Bestätigung derselben Person, Sitzung und Aktion, mit Audit
 * `auth.step_up.consume`), und schreibt sie als `stp` in die Angaben:
 * `akt` = Aktion, `gid` = ID der verbrauchten Bestätigung, `zt` = Zeitpunkt
 * der erneuten Anmeldung (Unix-Sekunden, höchstens `jetzt`: Uhr der Datenbank
 * gegen Uhr der Anwendung). fibu nimmt jede `gid` nur einmal an.
 *
 * Fehlt die Bestätigung, wirft `requireStepUp` StepUpRequiredError
 * (`STEP_UP_REQUIRED`). Ist sie zu alt für den Vertrag (`STP_MAX_ALTER_S`
 * minus `STP_PUFFER_S`), wirft diese Funktion dasselbe, bevor die Transaktion
 * endet – das Einlösen rollt zurück, die Person bestätigt neu.
 */
export async function erneuteAnmeldungTx(
  tx: TxClient,
  g: StaffCtx,
  akteur: FibuAkteurAngaben,
  aktion: StpAktion,
  opts: AbbildungsOptionen = {},
): Promise<FibuAkteurAngaben> {
  if (akteur.knd !== 'KANZLEI' || akteur.sub !== g.staffId || akteur.tnt !== g.tenantId) {
    throw verweigert('KEINE_ERNEUTE_ANMELDUNG');
  }
  const grant = await requireStepUp(tx, g, aktion);
  const jetztS = Math.floor((opts.jetzt ?? new Date()).getTime() / 1000);
  const zt = Math.min(Math.floor(grant.confirmedAt.getTime() / 1000), jetztS);
  if (jetztS - zt > STP_MAX_ALTER_S - STP_PUFFER_S) throw new StepUpRequiredError(aktion);
  return { ...akteur, stp: { akt: aktion, gid: grant.id, zt } };
}

// ---------------------------------------------------------------------------
// Prüfer
// ---------------------------------------------------------------------------

/** Prüferfreigabe einer Anfrage und ihr Mandant (aus der eigenen Liste in fibu). */
export interface PrueferFreigabe {
  id: string;
  mandantId: string;
}

/**
 * Akteur eines Prüferkontos (Vertragsregel FIBU-AUDITOR-ACCESS-001). Nur für
 * ein aktives Konto der Art FIBU_AUDITOR ohne Rollen und Rechte, mit Modul
 * `fibu` an und konfiguriertem Dienst. Mit `freigabe` zusätzlich `pfg`, aber
 * nur, wenn ihr Mandant im Tenant existiert und nicht anonymisiert ist. Den
 * Mandanten der Freigabe kennt die Konsole nur aus der eigenen Freigabeliste
 * des Prüfers in fibu (server/fibu/seite.ts); ob die Freigabe dem Prüfer
 * gehört, gilt und den Zugriff deckt, prüft fibu.
 */
export async function prueferAkteurTx(
  tx: TxClient,
  session: StaffSession,
  opts: AbbildungsOptionen & { freigabe?: PrueferFreigabe } = {},
): Promise<FibuAkteurAngaben> {
  const daten = sitzungsDaten(session, opts.jetzt ?? new Date());
  if (daten.accountKind !== 'FIBU_AUDITOR') throw verweigert('KONTOART');
  const konto = await ladeKonto(tx, daten);
  if (konto.accountKind !== 'FIBU_AUDITOR') throw verweigert('KONTOART');
  // Die Datenbank verbietet Rollen und Rechte an Prüferkonten (Trigger); fail closed.
  if (konto.roles.length > 0 || konto.permissions.length > 0) throw verweigert('KONTOART');
  if (daten.roles.length > 0 || daten.permissions.length > 0) throw verweigert('SITZUNG_VERALTET');
  if (!(await fibuAktivTx(tx, daten.tenantId))) throw verweigert('NICHT_AKTIV');
  const angaben: FibuAkteurAngaben = {
    tnt: daten.tenantId,
    sub: daten.staffId,
    knd: 'PRUEFER',
    nam: anzeigename(konto.fullName),
  };
  if (opts.freigabe === undefined) return angaben;
  const { id, mandantId } = opts.freigabe;
  if (!istUuid(id) || !istUuid(mandantId)) throw verweigert('KEIN_MANDANTENZUGRIFF');
  const mandant = await tx.client.findFirst({
    where: { id: mandantId.toLowerCase(), tenantId: daten.tenantId },
    select: { anonymizedAt: true },
  });
  if (!mandant) throw verweigert('KEIN_MANDANTENZUGRIFF');
  if (mandant.anonymizedAt !== null) throw verweigert('MANDANT_ANONYMISIERT');
  return { ...angaben, pfg: id.toLowerCase() };
}

// ---------------------------------------------------------------------------
// Mandantenkontakt (Portal, taxone)
// ---------------------------------------------------------------------------

/**
 * Akteur eines Mandantenkontakts aus der Portal-Sitzung: nur aktive Kontakte
 * mit Portalzugang (aktiver Kontakt, Mandant zugelassen, nicht anonymisiert,
 * Mandat nicht beendet, E-Mail der Sitzung) und nur für den Mandanten der
 * Sitzung. Ob taxone für den Mandanten freigeschaltet ist, prüft fibu
 * (403 PORTAL_GESPERRT).
 */
export async function portalAkteurTx(
  tx: TxClient,
  session: PortalSession,
  opts: AbbildungsOptionen = {},
): Promise<FibuAkteurAngaben> {
  const { tenantId, contactId, clientId, email } = session.user ?? ({} as PortalSession['user']);
  if (
    !istUuid(tenantId) ||
    !istUuid(contactId) ||
    !istUuid(clientId) ||
    typeof email !== 'string'
  ) {
    throw verweigert('SITZUNG_UNGUELTIG');
  }
  pruefeAblauf(session.expires, opts.jetzt ?? new Date());
  const profile = await findPortalProfilesForContactTx(tx, { tenantId, contactId, email });
  const eigenes = profile.find((p) => p.contactId === contactId && p.clientId === clientId);
  if (!eigenes) throw verweigert('KEIN_PORTALZUGANG');
  return {
    tnt: tenantId,
    sub: contactId,
    knd: 'MANDANT',
    nam: anzeigename(eigenes.contactName),
    cli: { id: clientId.toLowerCase() },
  };
}

// ---------------------------------------------------------------------------
// Einstiege mit eigener Sitzungsprüfung (für Server-Aktionen und Routen).
// ---------------------------------------------------------------------------

function staffKontext(session: StaffSession) {
  return {
    tenantId: session.user.tenantId,
    actorId: session.user.staffId,
    actorType: 'STAFF' as const,
  };
}

/** Akteur der angemeldeten Kanzleiperson, optional mit geprüftem Mandantenbezug. */
export async function kanzleiAkteur(opts: { mandantId?: string } = {}): Promise<FibuAkteurAngaben> {
  const session = await requireStaffSession();
  return withTenantContext(staffKontext(session), (tx) => kanzleiAkteurTx(tx, session, opts));
}

/** Akteur und Mandantenliste der angemeldeten Kanzleiperson (Arbeitsliste). */
export async function kanzleiMandantenListe(): Promise<{
  akteur: FibuAkteurAngaben;
  liste: { mandantIds: string[] };
}> {
  const session = await requireStaffSession();
  return withTenantContext(staffKontext(session), (tx) => kanzleiMandantenListeTx(tx, session));
}

/** Akteur des angemeldeten Mandantenkontakts (Portal-Endpunkte von fibu). */
export async function portalAkteur(): Promise<FibuAkteurAngaben> {
  const session = await portalAuth();
  if (!session) throw new UnauthorizedError();
  return withTenantContext(
    {
      tenantId: session.user.tenantId,
      actorId: session.user.contactId,
      actorType: 'CLIENT_CONTACT',
    },
    (tx) => portalAkteurTx(tx, session),
  );
}

/**
 * Akteur des angemeldeten Prüferkontos. Die Transaktion läuft im Kontext
 * `STAFF` mit der ID des Prüferkontos: Die Konsole kennt keinen eigenen
 * Prüferkontext mehr (die Daten liegen in fibu); gelesen werden nur das
 * eigene Konto, der Modulschalter und der Mandant der Freigabe.
 */
export async function prueferAkteur(
  opts: { freigabe?: PrueferFreigabe } = {},
): Promise<FibuAkteurAngaben> {
  const session = await fibuAuditorAuth();
  if (!session?.user) throw new UnauthorizedError();
  return withTenantContext(staffKontext(session), (tx) => prueferAkteurTx(tx, session, opts));
}
