// =============================================================================
// Belege an fibu nachreichen (FP-A9-10; Fachkatalog: FIBU-NACHWEIS-001,
// ungeprüfter Entwurf). Kern; Verdrahtung in ./fibu-belege-nachreichen-lauf.ts.
//
// Die Übergabe eines Belegs (./fibu-belege.ts) wiederholt BullMQ rund zwei
// Stunden. Dieser Job schließt die beiden Lücken danach. Er liest nur die
// Bindungen (fibu_document_reference, BELEG: offene und abgelehnte, die niemand
// erledigt hat; „Erledigt“ während des Laufs gilt auch) und ruft denselben Kern wie der Auftrag; die Warteschlange nähme
// denselben Beleg nicht noch einmal an (gleiche Job-ID). fibu erkennt eine schon
// übernommene Version und antwortet mit dem gespeicherten Ergebnis
// (`neu: false`).
//
// 1. Nie angenommen (langer Ausfall, Ablehnung): Bindungen ohne Annahme erneut
//    übergeben.
//    Abstand und Grenze richten sich nach dem letzten Grund
//    (@taxtronik/db/fibu-bindung):
//      von einer Person         sofort, ein Versuch (uebergabe_angefordert_am);
//      angefordert              sonst übernimmt das der Auftrag der Web-App, hier
//                               nur, was er nicht erledigt hat (Redis fort oder
//                               angefordert, während ein Auftrag schon lief)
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
//    Sicherung): fibu meldet das nicht. Jeder Lauf vergleicht deshalb alle
//    angenommenen Belege, Mandant für Mandant in Blöcken, mit dem Bestand von
//    fibu (`belegeAbgleichen`: Version und Prüfsumme, nur lesend). Der Vergleich
//    nennt jeden Beleg einzeln; fehlen einige mitten im Bestand, etwa weil die
//    Sicherung während eines Nachreichens entstand, fallen sie genauso auf.
//      fehlt              erneut übergeben, höchstens FIBU_NACHREICHEN_JE_LAUF
//                         je Lauf; scheitert das, gelten Abstand und Grenze oben
//      andere Prüfsumme   nichts senden und nichts überschreiben; der Beleg steht
//                         mit IDEMPOTENZ_ABWEICHUNG bei der Kanzlei
//      vorhanden          fibu_geprueft_am; ein früherer Grund ist überholt
//    Belege, die fibu vor Migration 20261222202000 angenommen hat, gehen einmal
//    erneut hinaus: Erst die Antwort nennt Zweck, Abweisung und Hinweis (FP-A7-17).
//
// Belege ruhender und anonymisierter Mandanten bleiben liegen; nach der Zulassung
// nimmt sie der nächste Lauf mit.
//
// Dauerhaft gestörte Belege halten die übrigen nicht auf: Jeder Schritt übergibt zuerst,
// was am längsten nicht versucht wurde, und vergleicht zuletzt die Mandanten, deren
// Vergleich zuletzt ausfiel. Er endet, wenn fibu nicht antwortet oder fibu bzw. der Object
// Store dreimal in Folge ausfällt (fibu/ausfall.ts); der nächste Schritt läuft trotzdem.
// Als fehlend gilt nur, was fibu ausdrücklich nennt. Eine fehlende Datei ist ein Hindernis
// dieses Belegs und hält nichts auf.
// Kein Lease: Jede Übergabe ist je Version und Zweck idempotent (Kopf von
// ./fibu-belege.ts).
//
// Rückstand: Belege, die nach dem Lauf als nicht übergeben gelten
// (nichtUebergebeneBelege); dieselbe Liste zeigt /staff/fibu der Kanzlei mit
// Mandant, Beleg und Grund.
//
// Nie im Log: Titel, Mandanten-, Dokument- oder Personen-IDs.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { fibuBelegAuftrag, fibuBelegJobId, type FibuBelegJob } from '@taxtronik/config/job-queues';
import {
  FIBU_BELEG_ABGELEHNT,
  FIBU_BELEG_ABLEHNUNGEN,
  FIBU_BELEG_AUSFAELLE,
  nichtUebergebeneBelege,
} from '@taxtronik/db/fibu-bindung';
import { FibuFehler } from '@taxtronik/fibu-client';
import { BELEG_ABGLEICH_MAX } from '@taxtronik/fibu-contract';
import { beendetLauf, FIBU_AUSFAELLE_IN_FOLGE, type Gescheiterte } from '../fibu/ausfall';
import type { BelegAbgleichErgebnis } from '../fibu/dienst';
import { systemakteurVon, type LeaseDb } from '../fibu/systemakteur';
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
export interface FibuNachreichenDeps extends FibuBelegDeps {
  /** Owner-Client: Tenants und Systemakteur. */
  db: LeaseDb & { tenant: Pick<Db['tenant'], 'findMany'> };
  /** Entfernt den gescheiterten Auftrag eines nachgereichten Belegs aus der Queue. */
  entferneAuftrag: (jobId: string) => Promise<unknown>;
  /** Mandanten, deren Vergleich mit fibu zuletzt ausfiel; über die Läufe hinweg. */
  gestoert: Gescheiterte;
  /** Belege je Tenant, Lauf und Schritt; Vorgabe FIBU_NACHREICHEN_JE_LAUF (Tests kleiner). */
  jeLauf?: number;
  /** Bindungen je Abgleich; Vorgabe BELEG_ABGLEICH_MAX (Tests kleiner). */
  jeAbgleich?: number;
  /** Uhr der Abstände (Tests); Vorgabe Date.now. */
  jetzt?: () => number;
}

export interface FibuNachreichenErgebnis {
  tenants: number;
  /** Bisher nicht angenommene Belege, die fibu jetzt angenommen hat. */
  nachgereicht: number;
  /** Angenommene Belege, die fibu erstmals oder nach einem Verlust wieder bestätigt. */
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
  tenantId: true,
  clientId: true,
  documentId: true,
  documentVersionId: true,
  sha256: true,
  fibuBelegZweck: true,
  vonArt: true,
  vonId: true,
  fibuGeprueftAm: true,
  uebergabeGrund: true,
  uebergabeVersuchtAm: true,
  uebergabeAngefordertAm: true,
  uebergabeZweck: true,
} satisfies Prisma.FibuDocumentReferenceSelect;

type Bindung = Prisma.FibuDocumentReferenceGetPayload<{ select: typeof FELDER }>;

interface TenantLauf {
  deps: FibuNachreichenDeps;
  tenantId: string;
  ergebnis: FibuNachreichenErgebnis;
  /** Zeitpunkt des Laufs für alle Abstände. */
  jetzt: number;
  limit: number;
  jeAbgleich: number;
  /** Ausfälle in Folge im laufenden Schritt (fibu, Object Store oder Datenbank). */
  inFolge: number;
}

const ZUGELASSEN = { allowActive: true, anonymizedAt: null } satisfies Prisma.ClientWhereInput;

/** Offene Bindungen von Belegen. */
const OFFEN = { fibuSubject: 'BELEG', releasedAt: null } satisfies Wo;

/** Abstand und Grenze nach dem letzten Grund (Kopf). */
function faellig(jetzt: number): Wo[] {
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
            { uebergabeVersuchtAm: vor(FIBU_NACHREICHEN_AUSFALL_MS) },
            { uebergabeVersuchtAm: null, createdAt: vor(FIBU_NACHREICHEN_AUSFALL_MS) },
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

/** Bindungen zugelassener Mandanten; am längsten nicht versuchte zuerst (Kopf). */
function lies(l: TenantLauf, where: Wo, take = l.limit): Promise<Bindung[]> {
  return l.deps.runAtomic(l.tenantId, (tx) =>
    tx.fibuDocumentReference.findMany({
      where: { tenantId: l.tenantId, client: ZUGELASSEN, ...where },
      orderBy: [{ uebergabeVersuchtAm: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
      take,
      select: FELDER,
    }),
  );
}

/**
 * `erledigt`: nicht angenommen, aber dieselbe Datei ist schon übernommen, oder die Kanzlei
 * hat die Ablehnung während des Laufs erledigt (./fibu-belege.ts).
 * `abbruch`: Der Schritt endet (Kopf).
 */
type Ausgang = 'neu' | 'vorhanden' | 'erledigt' | 'nicht' | 'abbruch';

/** Woran vermerkeUebergabe die Bindung erkennt. */
const kennung = (tenantId: string, b: Bindung) => ({
  tenantId,
  versionId: b.documentVersionId,
  zweck: b.fibuBelegZweck as FibuBelegJob['zweck'],
});

/** Einen Beleg übergeben; Grund und Annahme hält der Kern an der Bindung fest. */
async function uebergib(l: TenantLauf, b: Bindung, erneut: boolean): Promise<Ausgang> {
  const { deps, tenantId, ergebnis } = l;
  const job = fibuBelegAuftrag(b);
  if (!job) {
    await vermerkeUebergabe(
      deps,
      kennung(tenantId, b),
      'URHEBER_UNBEKANNT',
      b.uebergabeAngefordertAm,
    );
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
  // Modul während des Laufs ausgeschaltet: nichts gesendet.
  if (antwort.ergebnis === 'UEBERSPRUNGEN') return 'abbruch';
  l.inFolge = 0;
  await entferneAuftrag(l, fibuBelegJobId(job.versionId, job.zweck));
  if (antwort.ergebnis === 'SCHON_UEBERNOMMEN' || antwort.ergebnis === 'ERLEDIGT') {
    return 'erledigt';
  }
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
async function reicheOffeneNach(l: TenantLauf): Promise<void> {
  const bindungen = await lies(l, {
    AND: [{ OR: [OFFEN, FIBU_BELEG_ABGELEHNT] }, { OR: faellig(l.jetzt) }],
    fibuAngenommenAm: null,
  });
  l.inFolge = 0;
  for (const b of bindungen) {
    const ausgang = await uebergib(l, b, false);
    if (ausgang === 'abbruch') return;
    if (ausgang === 'neu' || ausgang === 'vorhanden') l.ergebnis.nachgereicht += 1;
  }
}

/** Angenommene Belege dieser Mandanten ab `nach`, nach Mandant geordnet. */
function liesAngenommene(
  l: TenantLauf,
  mandanten: Prisma.UuidFilter,
  nach: Bindung | null,
): Promise<Bindung[]> {
  return l.deps.runAtomic(l.tenantId, (tx) =>
    tx.fibuDocumentReference.findMany({
      where: {
        tenantId: l.tenantId,
        client: ZUGELASSEN,
        ...OFFEN,
        clientId: mandanten,
        fibuAngenommenAm: { not: null },
        // Kein `cursor`: Fiele dessen Zeile inzwischen aus dem Filter, ginge die nächste verloren.
        ...(nach && {
          OR: [
            { clientId: { gt: nach.clientId } },
            { clientId: nach.clientId, id: { gt: nach.id } },
          ],
        }),
      },
      orderBy: [{ clientId: 'asc' }, { id: 'asc' }],
      take: l.jeAbgleich,
      select: FELDER,
    }),
  );
}

/**
 * Welche Belege dieses Blocks fibu nicht oder anders hat; `weiter`, wenn fibu dazu
 * nicht entschieden hat (dann fehlt auch nichts), `abbruch` bei einem Ausfall.
 */
async function frageAb(
  l: TenantLauf,
  mandantId: string,
  belege: readonly Bindung[],
): Promise<BelegAbgleichErgebnis | 'weiter' | 'abbruch'> {
  const dienst = l.deps.belegdienst();
  if (!dienst) return 'abbruch';
  const { akteur } = await systemakteurVon(l.deps.db, l.tenantId);
  // Eine Version kann mit zwei Zwecken gebunden sein; fibu führt sie einmal.
  const versionen = new Map(
    belege.map((b) => [b.documentVersionId, Buffer.from(b.sha256).toString('hex')]),
  );
  try {
    const antwort = await dienst.abgleichen(akteur, {
      mandantId,
      versionen: [...versionen].map(([versionId, sha256]) => ({ versionId, sha256 })),
    });
    l.inFolge = 0;
    l.deps.gestoert.vermerke(l.tenantId, mandantId, false);
    return antwort;
  } catch (fehler) {
    if (!(fehler instanceof FibuFehler)) throw fehler;
    l.ergebnis.fehler += 1;
    l.inFolge += 1;
    l.deps.gestoert.vermerke(l.tenantId, mandantId, true);
    l.deps.log.warn(
      { tenantId: l.tenantId, ...fehlerFelder(fehler) },
      'fibu-belege-nachreichen: Abgleich mit fibu gescheitert (nächster Lauf)',
    );
    return beendetLauf(fehler, l.inFolge) ? 'abbruch' : 'weiter';
  }
}

/** Hält am Bestand fest, was fibu hat; schreibt nur, wo sich etwas ändert. */
async function vermerkeBestand(
  l: TenantLauf,
  vorhanden: readonly Bindung[],
  nichtBestaetigt: readonly Bindung[],
): Promise<void> {
  // Ohne Ergebnis steht noch eine Übergabe aus: Ihr Grund und ihre Versuche bleiben.
  const ohneErgebnis = vorhanden.filter((b) => b.uebergabeZweck === null && !b.fibuGeprueftAm);
  const neu = vorhanden.filter(
    (b) =>
      b.uebergabeZweck !== null &&
      (!b.fibuGeprueftAm || b.uebergabeGrund !== null || b.uebergabeAngefordertAm),
  );
  const verloren = nichtBestaetigt.filter((b) => b.fibuGeprueftAm);
  if (ohneErgebnis.length + neu.length + verloren.length === 0) return;
  await l.deps.runAtomic(l.tenantId, async (tx) => {
    await tx.$executeRaw`
      UPDATE fibu_document_reference SET fibu_geprueft_am = clock_timestamp()
       WHERE id = ANY(${ohneErgebnis.map((b) => b.id)}::uuid[]) AND released_at IS NULL`;
    await tx.$executeRaw`
      UPDATE fibu_document_reference
         SET fibu_geprueft_am = clock_timestamp(), uebergabe_grund = NULL,
             uebergabe_versuche = 0, uebergabe_angefordert_am = NULL
       WHERE id = ANY(${neu.map((b) => b.id)}::uuid[]) AND released_at IS NULL`;
    await tx.$executeRaw`
      UPDATE fibu_document_reference SET fibu_geprueft_am = NULL
       WHERE id = ANY(${verloren.map((b) => b.id)}::uuid[]) AND released_at IS NULL`;
  });
  l.ergebnis.bestaetigt += neu.length;
}

/** Belege mit anderer Prüfsumme in fibu stehen einmal mit Grund bei der Kanzlei. */
async function meldeAbweichende(l: TenantLauf, belege: readonly Bindung[]): Promise<void> {
  const grund = 'IDEMPOTENZ_ABWEICHUNG';
  const neu = belege.filter((b) => b.uebergabeGrund !== grund || b.uebergabeAngefordertAm);
  for (const b of neu) {
    await vermerkeUebergabe(l.deps, kennung(l.tenantId, b), grund, b.uebergabeAngefordertAm);
  }
  if (neu.length === 0) return;
  l.ergebnis.nichtUebergeben += neu.length;
  l.deps.log.error(
    { tenantId: l.tenantId, abweichend: neu.length },
    'fibu-belege-nachreichen: fibu führt angenommene Belege mit anderer Prüfsumme; Klärung nötig',
  );
}

interface Bestand {
  /** Hat fibu nicht mehr. */
  fehlend: Bindung[];
  /** Hat fibu, aber die Konsole kennt das Ergebnis der Annahme nicht (FP-A7-17). */
  ohneErgebnis: Bindung[];
}

/** Vergleicht Belege eines Mandanten; `false` nach einem Ausfall, der den Vergleich beendet. */
async function vergleicheBlock(
  l: TenantLauf,
  mandantId: string,
  belege: readonly Bindung[],
  bestand: Bestand,
): Promise<boolean> {
  const antwort = await frageAb(l, mandantId, belege);
  if (antwort === 'abbruch') return false;
  if (antwort === 'weiter') return true;
  const fehlt = new Set(antwort.fehlend);
  const anders = new Set(antwort.abweichend);
  const fehlend = belege.filter((b) => fehlt.has(b.documentVersionId));
  const abweichend = belege.filter((b) => anders.has(b.documentVersionId));
  const vorhanden = belege.filter(
    (b) => !fehlt.has(b.documentVersionId) && !anders.has(b.documentVersionId),
  );
  await vermerkeBestand(l, vorhanden, [...fehlend, ...abweichend]);
  await meldeAbweichende(l, abweichend);
  bestand.fehlend.push(...fehlend);
  bestand.ohneErgebnis.push(...vorhanden.filter((b) => b.uebergabeZweck === null));
  return true;
}

/** Vergleicht alle angenommenen Belege dieser Mandanten; `false` nach einem Ausfall. */
async function vergleicheMandanten(
  l: TenantLauf,
  mandanten: Prisma.UuidFilter,
  bestand: Bestand,
): Promise<boolean> {
  let nach: Bindung | null = null;
  for (;;) {
    const seite: Bindung[] = await liesAngenommene(l, mandanten, nach);
    for (const mandantId of new Set(seite.map((b) => b.clientId))) {
      const belege = seite.filter((b) => b.clientId === mandantId);
      if (!(await vergleicheBlock(l, mandantId, belege, bestand))) return false;
    }
    if (seite.length < l.jeAbgleich) return true;
    nach = seite.at(-1)!;
  }
}

/** Vergleicht alle angenommenen Belege mit fibu, so weit fibu antwortet. */
async function vergleicheBestand(l: TenantLauf): Promise<Bestand> {
  const bestand: Bestand = { fehlend: [], ohneErgebnis: [] };
  const gestoert = l.deps.gestoert.ids(l.tenantId);
  l.inFolge = 0;
  for (const mandanten of [{ notIn: gestoert }, ...gestoert.map((equals) => ({ equals }))]) {
    if (!(await vergleicheMandanten(l, mandanten, bestand))) break;
  }
  return bestand;
}

/** Letzter Versuch als Zahl; nie versuchte zuerst, wie `lies`. */
const versuchtAm = (b: Bindung): number => b.uebergabeVersuchtAm?.getTime() ?? 0;

/**
 * Übergibt angenommene Belege erneut, soweit fällig und höchstens `hoechstens`; liefert,
 * wie viele der Lauf danach noch übergeben darf.
 */
async function uebergibErneut(
  l: TenantLauf,
  belege: readonly Bindung[],
  hoechstens: number,
): Promise<number> {
  // Über alle Blöcke geordnet: Sonst hielten gestörte Belege des ersten die übrigen auf.
  const ids = [...belege].sort((a, b) => versuchtAm(a) - versuchtAm(b)).map((b) => b.id);
  let rest = hoechstens;
  l.inFolge = 0;
  for (let i = 0; i < ids.length && rest > 0; i += l.jeAbgleich) {
    const faellige = await lies(
      l,
      {
        ...OFFEN,
        id: { in: ids.slice(i, i + l.jeAbgleich) },
        OR: [{ uebergabeGrund: null }, ...faellig(l.jetzt)],
      },
      rest,
    );
    for (const b of faellige) {
      rest -= 1;
      const ausgang = await uebergib(l, b, true);
      if (ausgang === 'vorhanden') l.ergebnis.bestaetigt += 1;
      if (ausgang === 'neu') l.ergebnis.wiederhergestellt += 1;
      if (ausgang === 'abbruch') return rest;
    }
  }
  return rest;
}

/** Schritt 2: angenommene Belege, die fibu noch haben muss. */
async function gleicheAngenommeneAb(l: TenantLauf): Promise<void> {
  const bestand = await vergleicheBestand(l);
  const rest = await uebergibErneut(l, bestand.fehlend, l.limit);
  if (rest < l.limit) {
    l.deps.log.warn(
      { tenantId: l.tenantId, fehlend: bestand.fehlend.length },
      'fibu-belege-nachreichen: fibu kennt angenommene Belege nicht mehr (Wiederherstellung?); sie gehen erneut hinaus',
    );
  }
  await uebergibErneut(l, bestand.ohneErgebnis, rest);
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
    jeAbgleich: deps.jeAbgleich ?? BELEG_ABGLEICH_MAX,
    inFolge: 0,
  };
  await reicheOffeneNach(l);
  // Während des Laufs ausgeschaltet: fibu nichts mehr fragen.
  if (await deps.istAktiv(tenantId)) await gleicheAngenommeneAb(l);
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
