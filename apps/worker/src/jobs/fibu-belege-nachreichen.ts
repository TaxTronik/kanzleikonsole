// =============================================================================
// Belege an fibu nachreichen (FP-A9-10; Fachkatalog: FIBU-NACHWEIS-001,
// ungeprüfter Entwurf). Kern; Verdrahtung in ./fibu-belege-nachreichen-lauf.ts.
//
// Die Übergabe eines Belegs (./fibu-belege.ts) wiederholt BullMQ rund zwei
// Stunden. Dieser Job schließt die beiden Lücken danach. Er liest nur die
// Bindungen (fibu_document_reference, BELEG: offene und abgelehnte, die niemand
// erledigt hat) und ruft denselben Kern wie der Auftrag; die Warteschlange nähme
// denselben Beleg nicht noch einmal an (gleiche Job-ID). fibu erkennt eine schon
// übernommene Version und antwortet mit dem gespeicherten Ergebnis
// (`neu: false`).
//
// 1. Nie angenommen (langer Ausfall, Ablehnung): Bindungen ohne Annahme erneut
//    übergeben.
//    Abstand und Grenze richten sich nach dem letzten Grund
//    (@taxtronik/db/fibu-bindung):
//      von einer Person         sofort, ein Versuch (uebergabe_angefordert_am)
//      angefordert
//      Ausfall oder kein Grund  nach 70 Minuten ohne Versuch (die Warteschlange
//                               wartet höchstens 64), ohne Grenze
//      Mandant ruhte            ebenso, sobald er zugelassen ist
//      Hindernis der Konsole    täglich, ohne Anfrage an fibu
//      Ablehnung durch fibu     täglich, höchstens FIBU_ABLEHNUNG_VERSUCHE-mal
//    Eine fachliche Ablehnung gibt die Bindung frei; jede Wiederholung bindet neu
//    und löst sie ab. So kommt ein Beleg an, dessen Buchhaltung erst danach
//    eingerichtet wird.
//
// 2. Angenommen, aber in fibu verloren (Wiederherstellung aus einer älteren
//    Sicherung): fibu meldet eine Wiederherstellung nicht, und sie kann
//    zwischen zwei Läufen liegen. Je Beleg hält fibu_geprueft_am fest, dass
//    fibu ihn nach der Annahme noch hatte.
//      a) Ein Beleg ohne diese Bestätigung geht eine Stunde nach der Annahme
//         noch einmal hinaus.
//      b) Stündlich, und immer bevor (a) etwas bestätigt, geht der jüngste
//         bestätigte Beleg hinaus. Kennt fibu ihn, fehlt auch kein älterer:
//         Eine ältere Sicherung verliert immer die jüngsten. Kennt fibu ihn
//         nicht mehr (`neu: true`), folgt der nächstältere, bis fibu einen
//         kennt; jede dieser Übergaben ersetzt zugleich den verlorenen Beleg.
//    Die Bestätigung fällt VOR dem Senden weg. Bricht der Lauf ab oder reicht
//    die Grenze je Lauf nicht, setzt der nächste beim nächstälteren bestätigten
//    Beleg fort; vorher bestätigt (a) nichts, damit ein jüngerer Beleg die noch
//    fehlenden nicht verdeckt. Grenze: Eine Sicherung, die während des
//    Nachreichens entstand und später eingespielt wird, kann Lücken haben, die
//    (b) nicht findet.
//
// Belege ruhender und anonymisierter Mandanten bleiben liegen, bis der Mandant
// wieder zugelassen ist. (b) sieht sie so lange nicht, und danach kann ein
// jüngerer Beleg eines anderen Mandanten einen Verlust verdecken. Deshalb nimmt
// jeder Lauf ihnen die Bestätigung; nach der Zulassung bestätigt (a) jeden neu.
// Ein Ausfall beendet den Lauf des Tenants
// (fibu/ausfall.ts). Kein Lease: Jede Übergabe ist je Version und Zweck
// idempotent (Kopf von ./fibu-belege.ts).
//
// Rückstand: Belege, die nach dem Lauf als nicht übergeben gelten
// (nichtUebergebeneBelege); dieselbe Liste zeigt /staff/fibu der Kanzlei mit
// Mandant, Beleg und Grund.
//
// Nie im Log: Titel, Mandanten-, Dokument- oder Personen-IDs.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { fibuBelegJobId, type FibuBelegJob } from '@taxtronik/config/job-queues';
import {
  FIBU_BELEG_ABGELEHNT,
  FIBU_BELEG_ABLEHNUNGEN,
  FIBU_BELEG_AUSFAELLE,
  nichtUebergebeneBelege,
} from '@taxtronik/db/fibu-bindung';
import { FIBU_AUSFAELLE_IN_FOLGE } from '../fibu/ausfall';
import type { LeaseDb } from '../fibu/systemakteur';
import { fehlerFelder } from './fibu-abholung';
import {
  BelegEndgueltig,
  BelegWiederholbar,
  reicheBelegEin,
  vermerkeUebergabe,
  type FibuBelegDeps,
  type FibuBelegErgebnis,
} from './fibu-belege';

type Db = Prisma.TransactionClient;
type Wo = Prisma.FibuDocumentReferenceWhereInput;

const MINUTE = 60_000;
const STUNDE = 60 * MINUTE;

/** Höchstens so viele Belege je Tenant, Lauf und Schritt (je bis 25 MiB). */
export const FIBU_NACHREICHEN_JE_LAUF = 50;
/** Länger als der größte Abstand zweier Versuche der Warteschlange (64 Minuten). */
export const FIBU_NACHREICHEN_AUSFALL_MS = 70 * MINUTE;
/** Abstand nach einem Hindernis oder einer Ablehnung. */
export const FIBU_NACHREICHEN_GRUND_MS = 24 * STUNDE;
/** So oft in Folge darf fibu denselben Beleg mit demselben Grund ablehnen. */
export const FIBU_ABLEHNUNG_VERSUCHE = 7;
/** Abstand der Prüfung, ob fibu angenommene Belege noch hat. */
export const FIBU_BESTAETIGUNG_MS = STUNDE;

export interface FibuNachreichenDeps extends FibuBelegDeps {
  /** Owner-Client: Tenants und Systemakteur. */
  db: LeaseDb & { tenant: Pick<Db['tenant'], 'findMany'> };
  /** Entfernt den gescheiterten Auftrag eines nachgereichten Belegs aus der Queue. */
  entferneAuftrag: (jobId: string) => Promise<unknown>;
  /** Belege je Tenant, Lauf und Schritt; Vorgabe FIBU_NACHREICHEN_JE_LAUF (Tests kleiner). */
  jeLauf?: number;
  /** Uhr der Abstände (Tests); Vorgabe Date.now. */
  jetzt?: () => number;
}

export interface FibuNachreichenErgebnis {
  tenants: number;
  /** Bisher nicht angenommene Belege, die fibu jetzt angenommen hat. */
  nachgereicht: number;
  /** Angenommene Belege, die fibu noch hat. */
  bestaetigt: number;
  /** Angenommene Belege, die fibu nicht mehr hatte und erneut erhalten hat. */
  wiederhergestellt: number;
  /** Ablehnungen durch fibu und Hindernisse der Konsole. */
  nichtUebergeben: number;
  /** Ausfälle von fibu, Speicher oder Datenbank. */
  fehler: number;
  /** Belege, die nach dem Lauf als nicht übergeben gelten. */
  rueckstand: number;
}

const FELDER = {
  id: true,
  clientId: true,
  documentId: true,
  documentVersionId: true,
  sha256: true,
  fibuBelegZweck: true,
  vonArt: true,
  vonId: true,
  fibuGeprueftAm: true,
} satisfies Prisma.FibuDocumentReferenceSelect;

type Bindung = Prisma.FibuDocumentReferenceGetPayload<{ select: typeof FELDER }>;

interface TenantLauf {
  deps: FibuNachreichenDeps;
  tenantId: string;
  ergebnis: FibuNachreichenErgebnis;
  /** Zeitpunkt des Laufs für alle Abstände. */
  jetzt: number;
  limit: number;
  /** Ausfälle in Folge. */
  inFolge: number;
}

const ZUGELASSEN = { allowActive: true, anonymizedAt: null } satisfies Prisma.ClientWhereInput;

/** Offene Bindungen von Belegen. */
const OFFEN = { fibuSubject: 'BELEG', releasedAt: null } satisfies Wo;

/**
 * Abstand und Grenze nach dem letzten Grund (Kopf). `ohneGrund` ist der Abstand
 * nach einem Ausfall oder ohne Fehlschlag, gerechnet ab dem letzten Versuch,
 * sonst ab `beginn`.
 */
function faellig(jetzt: number, ohneGrund: number, beginn: 'createdAt' | 'fibuAngenommenAm'): Wo[] {
  const vor = (ms: number) => ({ lt: new Date(jetzt - ms) });
  // Gelesen werden nur Belege zugelassener Mandanten: MANDANT_INAKTIV ist überholt.
  const ausfaelle: string[] = [...FIBU_BELEG_AUSFAELLE, 'MANDANT_INAKTIV'];
  const ablehnungen = [...FIBU_BELEG_ABLEHNUNGEN];
  return [
    { uebergabeAngefordertAm: { not: null } },
    {
      AND: [
        { OR: [{ uebergabeGrund: null }, { uebergabeGrund: { in: ausfaelle } }] },
        {
          OR: [
            { uebergabeVersuchtAm: vor(ohneGrund) },
            { uebergabeVersuchtAm: null, [beginn]: vor(ohneGrund) },
          ],
        },
      ],
    },
    {
      uebergabeGrund: { notIn: [...ausfaelle, ...ablehnungen] },
      uebergabeVersuchtAm: vor(FIBU_NACHREICHEN_GRUND_MS),
    },
    {
      uebergabeGrund: { in: ablehnungen },
      uebergabeVersuche: { lt: FIBU_ABLEHNUNG_VERSUCHE },
      uebergabeVersuchtAm: vor(FIBU_NACHREICHEN_GRUND_MS),
    },
  ];
}

function lies(
  l: TenantLauf,
  where: Wo,
  orderBy: Prisma.FibuDocumentReferenceOrderByWithRelationInput[],
  take = l.limit,
): Promise<Bindung[]> {
  return l.deps.runAtomic(l.tenantId, (tx) =>
    tx.fibuDocumentReference.findMany({
      where: { tenantId: l.tenantId, client: ZUGELASSEN, ...where },
      orderBy,
      take,
      select: FELDER,
    }),
  );
}

type Ausgang = 'neu' | 'vorhanden' | 'nicht' | 'abbruch';

/** Auftrag aus der Bindung; `null` ohne Urheber (Altbestand ohne erkennbaren Ersteller). */
function auftragAus(tenantId: string, b: Bindung): FibuBelegJob | null {
  if (b.vonArt === null || b.vonId === null) return null;
  return {
    tenantId,
    mandantId: b.clientId,
    dokumentId: b.documentId,
    versionId: b.documentVersionId,
    sha256: Buffer.from(b.sha256).toString('hex'),
    zweck: b.fibuBelegZweck as FibuBelegJob['zweck'],
    vonArt: b.vonArt as FibuBelegJob['vonArt'],
    vonId: b.vonId,
  };
}

/** Einen Beleg übergeben; Grund und Annahme hält der Kern an der Bindung fest. */
async function uebergib(l: TenantLauf, b: Bindung, erneut: boolean): Promise<Ausgang> {
  const { deps, tenantId, ergebnis } = l;
  const job = auftragAus(tenantId, b);
  if (!job) {
    const kennung = {
      tenantId,
      versionId: b.documentVersionId,
      zweck: b.fibuBelegZweck as FibuBelegJob['zweck'],
    };
    await vermerkeUebergabe(deps, kennung, 'URHEBER_UNBEKANNT');
    ergebnis.nichtUebergeben += 1;
    return 'nicht';
  }
  let antwort: FibuBelegErgebnis;
  try {
    antwort = await reicheBelegEin(deps, job, { letzterVersuch: false, erneut });
  } catch (fehler) {
    if (fehler instanceof BelegEndgueltig) {
      l.inFolge = 0;
      ergebnis.nichtUebergeben += 1;
      return 'nicht';
    }
    if (!(fehler instanceof BelegWiederholbar)) throw fehler;
    ergebnis.fehler += 1;
    l.inFolge += 1;
    return fehler.dienstFort || l.inFolge >= FIBU_AUSFAELLE_IN_FOLGE ? 'abbruch' : 'nicht';
  }
  // Modul während des Laufs ausgeschaltet: nichts gesendet, Lauf beenden.
  if (antwort.ergebnis === 'UEBERSPRUNGEN') return 'abbruch';
  l.inFolge = 0;
  await entferneAuftrag(l, fibuBelegJobId(job.versionId, job.zweck));
  return antwort.ergebnis === 'UEBERGEBEN' && antwort.neu ? 'neu' : 'vorhanden';
}

/** Der gescheiterte Auftrag ist erledigt; ohne Redis läuft er nach sieben Tagen ab. */
async function entferneAuftrag(l: TenantLauf, jobId: string): Promise<void> {
  try {
    await l.deps.entferneAuftrag(jobId);
  } catch (fehler) {
    l.deps.log.warn(
      { tenantId: l.tenantId, ...fehlerFelder(fehler) },
      'fibu-belege-nachreichen: gescheiterter Auftrag nicht aus der Warteschlange entfernt',
    );
  }
}

/** Schritt 1: Belege, die fibu nie angenommen hat (offen oder abgelehnt). */
async function reicheOffeneNach(l: TenantLauf): Promise<'fertig' | 'abbruch'> {
  const bindungen = await lies(
    l,
    {
      AND: [
        { OR: [OFFEN, FIBU_BELEG_ABGELEHNT] },
        { OR: faellig(l.jetzt, FIBU_NACHREICHEN_AUSFALL_MS, 'createdAt') },
      ],
      fibuAngenommenAm: null,
    },
    [{ uebergabeVersuchtAm: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
  );
  for (const b of bindungen) {
    const ausgang = await uebergib(l, b, false);
    if (ausgang === 'abbruch') return 'abbruch';
    if (ausgang !== 'nicht') l.ergebnis.nachgereicht += 1;
  }
  return 'fertig';
}

/** Ergebnis einer erneuten Übergabe zählen. */
function zaehleErneute(l: TenantLauf, ausgang: Ausgang): void {
  if (ausgang === 'vorhanden') l.ergebnis.bestaetigt += 1;
  if (ausgang === 'neu') l.ergebnis.wiederhergestellt += 1;
}

/** Nimmt die Bestätigung zurück (vor dem Senden bzw. solange der Mandant ruht). */
async function nimmBestaetigungZurueck(l: TenantLauf, where: Wo): Promise<void> {
  await l.deps.runAtomic(l.tenantId, (tx) =>
    tx.fibuDocumentReference.updateMany({
      where: { tenantId: l.tenantId, ...OFFEN, fibuGeprueftAm: { not: null }, ...where },
      data: { fibuGeprueftAm: null },
    }),
  );
}

/**
 * Schritt 2b: vom jüngsten bestätigten Beleg abwärts, bis fibu einen kennt;
 * ohne `sofort` nur, wenn dessen Bestätigung eine Stunde alt ist. `offen`: Der
 * Bestand ist nicht zu Ende geprüft (Ausfall, Grenze je Lauf).
 */
async function pruefeBestand(l: TenantLauf, sofort: boolean): Promise<'fertig' | 'offen'> {
  const frisch = (b: Bindung) => b.fibuGeprueftAm!.getTime() > l.jetzt - FIBU_BESTAETIGUNG_MS;
  let verlust = false;
  for (let i = 0; i < l.limit; i += 1) {
    const [b] = await lies(
      l,
      { ...OFFEN, fibuGeprueftAm: { not: null } },
      [{ fibuAngenommenAm: 'desc' }, { id: 'desc' }],
      1,
    );
    if (!b || (i === 0 && !sofort && frisch(b))) return 'fertig';
    await nimmBestaetigungZurueck(l, { id: b.id });
    const ausgang = await uebergib(l, b, true);
    zaehleErneute(l, ausgang);
    if (ausgang === 'abbruch') return 'offen';
    if (ausgang === 'vorhanden') return 'fertig';
    if (ausgang === 'neu' && !verlust) {
      verlust = true;
      l.deps.log.warn(
        { tenantId: l.tenantId },
        'fibu-belege-nachreichen: fibu kennt angenommene Belege nicht mehr (Wiederherstellung?); sie gehen erneut hinaus',
      );
    }
  }
  return 'offen';
}

/** Angenommene Belege, deren Bestätigung aussteht. */
const liesUnbestaetigte = (l: TenantLauf): Promise<Bindung[]> =>
  lies(
    l,
    {
      ...OFFEN,
      fibuAngenommenAm: { not: null },
      fibuGeprueftAm: null,
      OR: faellig(l.jetzt, FIBU_BESTAETIGUNG_MS, 'fibuAngenommenAm'),
    },
    [{ fibuAngenommenAm: 'asc' }, { id: 'asc' }],
  );

/** Schritt 2: angenommene Belege, die fibu noch haben muss. */
async function bestaetigeAngenommene(l: TenantLauf, ausstehend: Bindung[]): Promise<void> {
  if ((await pruefeBestand(l, ausstehend.length > 0)) === 'offen') return;
  for (const b of ausstehend) {
    const ausgang = await uebergib(l, b, true);
    zaehleErneute(l, ausgang);
    if (ausgang === 'abbruch') return;
  }
}

/** Ein Lauf für einen Tenant. */
async function reicheTenantNach(
  deps: FibuNachreichenDeps,
  tenantId: string,
  ergebnis: FibuNachreichenErgebnis,
): Promise<void> {
  if (!(await deps.istAktiv(tenantId))) return;
  ergebnis.tenants += 1;
  const l: TenantLauf = {
    deps,
    tenantId,
    ergebnis,
    jetzt: (deps.jetzt ?? Date.now)(),
    limit: deps.jeLauf ?? FIBU_NACHREICHEN_JE_LAUF,
    inFolge: 0,
  };
  await nimmBestaetigungZurueck(l, { client: { NOT: ZUGELASSEN } });
  // Vor jeder Übergabe gelesen: Was dieser Lauf erst übergibt, bestätigt der
  // nächste, und eine Wiederherstellung danach trifft auch diese Belege.
  const ausstehend = await liesUnbestaetigte(l);
  if ((await reicheOffeneNach(l)) === 'fertig') await bestaetigeAngenommene(l, ausstehend);
  ergebnis.rueckstand += await deps.runAtomic(tenantId, (tx) =>
    tx.fibuDocumentReference.count({
      where: { tenantId, ...nichtUebergebeneBelege(new Date(l.jetzt)) },
    }),
  );
}

/** Ein Lauf über alle Tenants (Regelbetrieb) oder genau einen. */
export async function reicheBelegeNach(
  deps: FibuNachreichenDeps,
  input: { tenantId?: string } = {},
): Promise<FibuNachreichenErgebnis> {
  const ergebnis: FibuNachreichenErgebnis = {
    tenants: 0,
    nachgereicht: 0,
    bestaetigt: 0,
    wiederhergestellt: 0,
    nichtUebergeben: 0,
    fehler: 0,
    rueckstand: 0,
  };
  if (!deps.belegdienst()) return ergebnis;
  const tenantIds = input.tenantId
    ? [input.tenantId]
    : (await deps.db.tenant.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map(
        (t) => t.id,
      );
  for (const tenantId of tenantIds) {
    try {
      await reicheTenantNach(deps, tenantId, ergebnis);
    } catch (fehler) {
      ergebnis.fehler += 1;
      deps.log.error(
        { tenantId, ...fehlerFelder(fehler) },
        'fibu-belege-nachreichen: Lauf gescheitert',
      );
    }
  }
  return ergebnis;
}

/** Was reiheGescheiterteNeuEin von einem Auftrag der Queue fibu-belege braucht (BullMQ Job). */
export interface GescheiterterAuftrag {
  timestamp: number;
  failedReason?: string;
  retry(
    state: 'failed',
    opts: { resetAttemptsMade: boolean; resetAttemptsStarted: boolean },
  ): Promise<void>;
}

/** So lange nach dem Hochladen reiht der Job einen gescheiterten Auftrag wieder ein. */
export const FIBU_AUFTRAG_HOECHSTALTER_MS = 14 * 24 * STUNDE;

/**
 * Aufträge, die ohne Bindung an einem Ausfall gescheitert sind (Datenbank,
 * abgebrochener Worker), hinterlassen keine Zeile in fibu_document_reference;
 * sie stehen nur in der Queue. Sie laufen von vorn.
 * Endgültig Beendete bleiben liegen; einen Ausfall von fibu (DIENST) deckt die
 * Bindung ab.
 */
export async function reiheGescheiterteNeuEin(
  gescheiterte: readonly GescheiterterAuftrag[],
  log: FibuBelegDeps['log'],
  jetzt: number = Date.now(),
): Promise<number> {
  let eingereiht = 0;
  for (const auftrag of gescheiterte) {
    const grund = auftrag.failedReason ?? '';
    if (grund.includes('endgültig nicht übergeben') || grund.includes('(DIENST)')) continue;
    if (jetzt - auftrag.timestamp > FIBU_AUFTRAG_HOECHSTALTER_MS) continue;
    try {
      await auftrag.retry('failed', { resetAttemptsMade: true, resetAttemptsStarted: true });
      eingereiht += 1;
    } catch (fehler) {
      log.warn(
        { ...fehlerFelder(fehler) },
        'fibu-belege-nachreichen: gescheiterter Auftrag nicht wieder eingereiht',
      );
    }
  }
  return eingereiht;
}
