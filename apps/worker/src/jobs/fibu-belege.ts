// =============================================================================
// Übergabe von Belegen an fibu (fibu-Anbindung F6, ADR 0016 Entscheidung 4;
// Fachkatalog: FIBU-NACHWEIS-001, ungeprüfter Entwurf). Verdrahtung in
// ./fibu-belege-einreichen.ts; den Auftrag stellt die Web-App ein
// (apps/web/src/server/fibu/belege.ts, fibuBelegEinreichenLassen).
//
// Die Web-App hat eine Datei gespeichert und gescannt (Dokument, Version,
// SHA-256). Je Auftrag (eine Version und ein Zweck, Job-ID aus beiden):
//   1. Gate wie bei der Abholung: Dienst konfiguriert und Modul `fibu` an;
//      sonst ohne Anfrage beendet (kein Retry).
//   2. Systemakteur des Tenants (feste ID, fibu/systemakteur.ts), ohne den
//      Lauf-Lease der Abholung: Die Übergabe ist je Version und Zweck
//      idempotent (Job-ID, Bindung, fibu), ein Lease hielte Abholung und
//      Belege nur gegenseitig auf.
//   3. Prüfung in einer Tenant-Transaktion (App-Rolle, SYSTEM, RLS): Dokument
//      genau dieses Mandanten, nicht gelöscht, nicht im ausgeschlossenen
//      Rahmen (dieselben Bedingungen wie app.guard_fibu_document_reference),
//      neueste Version, Scan CLEAN, SHA-256 gleich dem Auftrag, höchstens
//      MAX_UPLOAD_BYTES, Urheber (Kontakt dieses Mandanten bzw. Person dieses
//      Tenants), Mandant zugelassen und nicht anonymisiert, Titel des
//      Dokuments und MIME-Typ der Version (documentVersionMime) als Dateiname
//      und MIME des Vertrags. Eine offene, von fibu schon angenommene Bindung
//      beendet ohne Anfrage, außer eine erneute Übergabe steht aus
//      (offeneBindung). Ebenso endet ein Beleg, dessen Ablehnung erledigt ist
//      (ablehnungErledigt): Die Kanzlei übergibt ihn nicht mehr, auch wenn ein
//      Auftrag noch wartet oder ein Lauf des Nachreichens ihn schon eingelesen hat.
//   4. Bytes aus dem Speicher der Konsole, geprüft gegen Größe und SHA-256 der
//      Version (fetchVerifiedObjectBytes).
//   5. Bindung in fibu_document_reference (BELEG, Zweck; Prüfeintrag
//      `fibu.beleg.einreichen`) VOR der Übergabe: Ab hier sperrt die
//      Datenbank Löschen, neue Version, Umklassifizieren in einen
//      ausgeschlossenen Rahmen und Mandantenwechsel. Höchstens eine offene
//      Bindung je Version und Zweck (Advisory-Lock und eindeutiger Index).
//      Ein Upload im Portal bindet seinen Beleg schon mit der Ablage
//      (fibuBelegBindenTx in apps/web/src/server/fibu/belege.ts). Eine frühere
//      Ablehnung derselben Version löst die neue Bindung ab; ist sie seit der
//      Prüfung erledigt, entsteht keine Bindung, und nichts wird gesendet.
//   6. `POST /v1/system/belege` als Systemakteur (Bytes und Query):
//        2xx → Bindung „von fibu angenommen“, Ergebnis nur als Zähler im Log.
//        Hat ein paralleler Versuch die Bindung nach einer Ablehnung schon
//        freigegeben, entsteht dafür eine neue (halteAnnahmeFest), auch wenn die
//        Ablehnung inzwischen erledigt ist; eine Ablehnung nach der Annahme zählt
//        nicht mehr (gibFrei).
//        Zweck laut fibu, Abweisung und Hinweis (Kontoauszug nicht oder nicht
//        ganz übernommen) stehen für Kanzlei und Mandantin an der Bindung
//        (FP-A7-17, FIBU_BELEG_AUSZUGSHINWEIS).
//        409 (IDEMPOTENZ_ABWEICHUNG: andere Bytes für dieselbe Version,
//        BANKKONTO_FEHLT, BANKKONTO_ABWEICHEND, TAXONE_ABGELEHNT), 400, 403,
//        404 → endgültig: Bindung freigegeben (NICHT_ANGENOMMEN, Prüfeintrag
//        `fibu.beleg.freigeben`). Der Grund bleibt an ihr stehen; Kanzlei und
//        Mandantin sehen den Beleg, bis er übergeben oder erledigt ist
//        (FIBU_BELEG_ABGELEHNT). Nach der Einrichtung des Bankkontos nimmt fibu
//        dieselbe Version an (FP-A7-16). Hat fibu dieselbe Datei aus einem
//        früheren Hochladen schon als Kontoauszug übernommen und passt nur das
//        Bankkonto nicht mehr, fehlt nichts: Die Bindung ist dann zugleich
//        erledigt, niemand sieht einen Eintrag (uebernommenerAuszug).
//        Protokollfehler → endgültig, die Bindung bleibt (Ausgang offen).
//        Ausfall (Transport, Zeitlimit, 5xx, 401) → wiederholbar über den
//        Backoff von BullMQ; die Bindung bleibt, eine Wiederholung sendet
//        dieselbe Version erneut (fibu idempotent). Nach dem letzten Versuch
//        bleibt sie offen (fail closed: lieber gesperrt als ungesperrt
//        referenziert) und wird als Fehler protokolliert; danach reicht
//        fibu-belege-nachreichen den Beleg weiter nach (FP-A9-10).
// Fehler der Schritte 3 und 4 sind endgültig, außer dem Speicherausfall. Lässt
// die Datenbank die Bindung zu (Mandant ruht, Urheber nicht mehr erkennbar,
// Titel nicht übertragbar, Datei nicht lesbar), entsteht sie trotzdem: Sonst
// sähe niemand den Beleg, und niemand reichte ihn nach (halteFest). Die Bindung
// hält Grund, Zeitpunkt und Zahl der Versuche fest (vermerkeUebergabe).
//
// Erneute Übergabe (`erneut`, nur fibu-belege-nachreichen): Ein schon
// angenommener Beleg geht noch einmal hinaus, weil er nach dem Abgleich in fibu
// fehlt oder die Konsole das Ergebnis der Annahme nicht kennt. Meldet fibu ihn als vorhanden
// (`neu: false`), gilt er als bestätigt (fibu_geprueft_am). Eine Ablehnung gibt
// diese Bindung nicht frei: fibu hatte den Beleg angenommen.
//
// Abweichender Zweck: fibu bestimmt TAXONE_EINGANG bzw. KONTOAUSZUG am
// Inhalt (für diese Zwecke ist die Angabe der Konsole ein Vorschlag); die
// Bindung behält den Zweck der Übergabe, das Log zählt den Zweck von fibu.
//
// Nie im Log, im Job-Ergebnis oder in Fehlermeldungen: Titel bzw. Dateiname,
// Inhalte, Hinweise von fibu, Mandanten- oder Personen-IDs. Geloggt werden
// Tenant, Zweck, feste Codes, Zähler und die Fehlerklasse; die Job-ID trägt
// der Log-Kontext des Workers.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { FibuBelegJob } from '@taxtronik/config/job-queues';
import { databaseErrorInfo } from '@taxtronik/db/database-error';
import { documentVersionMime } from '@taxtronik/db/document-version-mime';
import {
  FIBU_BELEG_ABGELEHNT,
  FIBU_BELEG_ABLEHNUNGEN,
  FIBU_BELEG_AUSFAELLE,
  FIBU_BELEG_BANKKONTO,
  istFibuAusgeschlossen,
  type FibuBelegAblehnung,
  type FibuBelegAusfall,
  type FibuBelegHindernis,
  type FibuUebergabeGrund,
} from '@taxtronik/db/fibu-bindung';
import {
  FibuFehler,
  FibuKonflikt,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuProtokollFehler,
  FibuUngueltig,
  type FibuAkteurAngaben,
} from '@taxtronik/fibu-client';
import { BELEG_ABGLEICH_MAX, BelegQuerySchema } from '@taxtronik/fibu-contract';
import { MAX_UPLOAD_BYTES, StoredObjectError } from '@taxtronik/storage';
import { mandantMangel, type AbholAudit } from '../fibu/ablage';
import type { BelegAntwort, BelegQuery, FibuBelegdienst } from '../fibu/dienst';
import { beendetLauf } from '../fibu/ausfall';
import { systemakteurVon, type LeaseDb } from '../fibu/systemakteur';
import { fehlerFelder } from './fibu-abholung';

type Db = Prisma.TransactionClient;

/** Aktionen im Audit-Log. */
export const FIBU_BELEG_AKTIONEN = {
  einreichen: 'fibu.beleg.einreichen',
  freigeben: 'fibu.beleg.freigeben',
} as const;

/** Auftrag aus der Queue: die Felder des Vertrags ohne Dateiname und MIME, dazu der Tenant. */
export const FibuBelegJobSchema = BelegQuerySchema.pick({
  mandantId: true,
  dokumentId: true,
  versionId: true,
  sha256: true,
  zweck: true,
  vonArt: true,
  vonId: true,
})
  .extend({ tenantId: BelegQuerySchema.shape.mandantId })
  .strict();

/** Feste Gründe einer endgültig nicht übergebenen Version (Log, Fehlermeldung). */
export type BelegGrund = FibuBelegHindernis | FibuBelegAblehnung;

/** Endgültig nicht übergeben: kein Retry (die Verdrahtung macht daraus UnrecoverableError). */
export class BelegEndgueltig extends Error {
  constructor(readonly grund: BelegGrund) {
    super(`fibu-belege: endgültig nicht übergeben (${grund})`);
    this.name = 'BelegEndgueltig';
  }
}

/** Ausfall von fibu oder Speicher: Wiederholung über BullMQ. Meldung ohne Inhalte. */
export class BelegWiederholbar extends Error {
  constructor(
    readonly grund: FibuBelegAusfall,
    /** fibu antwortet gar nicht: Weitere Belege träfen dieselbe Störung (fibu/ausfall.ts). */
    readonly dienstFort = false,
  ) {
    super(`fibu-belege: vorübergehend nicht übergeben (${grund})`);
    this.name = 'BelegWiederholbar';
  }
}

export interface FibuBelegDeps {
  /** Owner-Client: Systemakteur (fibu_systemakteur gehört allein dem Worker). */
  db: LeaseDb;
  /** Tenant-Transaktion im SYSTEM-Kontext (App-Rolle, RLS). */
  runAtomic: <T>(tenantId: string, fn: (tx: Db) => Promise<T>) => Promise<T>;
  /** Modul `fibu` an UND Dienst konfiguriert (isWorkerFibuActive). */
  istAktiv: (tenantId: string) => Promise<boolean>;
  /** Belegdienst über den Systemclient; `null` = fibu nicht konfiguriert. */
  belegdienst: () => FibuBelegdienst | null;
  /** Bytes einer Version, geprüft gegen Größe und SHA-256 (fetchVerifiedObjectBytes). */
  leseBytes: (
    ref: { bucket: string; key: string; versionId: string | null },
    erwartet: { sizeBytes: bigint; sha256: Uint8Array },
  ) => Promise<Uint8Array>;
  audit: AbholAudit;
  log: {
    info(obj: Record<string, unknown>, msg: string): void;
    warn(obj: Record<string, unknown>, msg: string): void;
    error(obj: Record<string, unknown>, msg: string): void;
  };
}

/** Ergebnis des Jobs (liegt in Redis): nur Codes und Zähler. */
export type FibuBelegErgebnis =
  | { ergebnis: 'UEBERSPRUNGEN'; grund: 'NICHT_KONFIGURIERT' | 'MODUL_AUS' }
  | { ergebnis: 'BEREITS_ANGENOMMEN' }
  /** Nicht angenommen, aber dieselbe Datei steht schon als Kontoauszug in fibu. */
  | { ergebnis: 'SCHON_UEBERNOMMEN' }
  /** Die Ablehnung ist erledigt: nichts gesendet, nichts gebunden. */
  | { ergebnis: 'ERLEDIGT' }
  | ({ ergebnis: 'UEBERGEBEN'; zweck: FibuBelegJob['zweck'] } & Zaehler);

type Zaehler = { neu: boolean } & Record<string, string | number | boolean>;

interface Pruefstand {
  query: BelegQuery;
  ref: { bucket: string; key: string; versionId: string | null };
  erwartet: { sizeBytes: bigint; sha256: Uint8Array };
}

type Vorab =
  /** `bindbar`: Dokument, Version und Mandant lassen die Bindung zu (halteFest). */
  | { art: 'abgelehnt'; grund: BelegGrund; bindbar: boolean }
  | { art: 'angenommen' }
  | { art: 'erledigt' }
  /** `erneut`: fibu hatte den Beleg schon angenommen; eine Ablehnung gibt ihn nicht frei. */
  | ({ art: 'bereit'; erneut: boolean } & Pruefstand);

async function ladeVersion(tx: Db, job: FibuBelegJob) {
  const version = await tx.documentVersion.findFirst({
    where: { id: job.versionId, documentId: job.dokumentId, document: { tenantId: job.tenantId } },
    select: {
      id: true,
      mimeType: true,
      sha256: true,
      sizeBytes: true,
      scanStatus: true,
      scanCompletedAt: true,
      storageBucket: true,
      storageKey: true,
      storageVersionId: true,
      document: {
        select: {
          clientId: true,
          deletedAt: true,
          gwgDestroyedAt: true,
          classification: true,
          requiresPayrollAccess: true,
          gwgOnboardingInviteId: true,
          formSubmissionId: true,
          title: true,
          mimeType: true,
          client: { select: { anonymizedAt: true } },
        },
      },
    },
  });
  if (!version) return null;
  const neueste = await tx.documentVersion.findFirst({
    where: { documentId: job.dokumentId },
    orderBy: { versionNo: 'desc' },
    select: { id: true },
  });
  return { version, neuesteId: neueste?.id ?? null };
}

type Geladen = NonNullable<Awaited<ReturnType<typeof ladeVersion>>>;

/** Dokument: dieser Mandant, nicht gelöscht, im Rahmen einer Bindung. */
function dokumentGrund(job: FibuBelegJob, d: Geladen['version']['document']): BelegGrund | null {
  if (d.clientId !== job.mandantId) return 'VERSION_UNBEKANNT';
  if (d.deletedAt !== null || d.gwgDestroyedAt !== null) return 'DOKUMENT_GELOESCHT';
  if (
    istFibuAusgeschlossen(d.classification) ||
    d.requiresPayrollAccess ||
    d.gwgOnboardingInviteId !== null ||
    d.formSubmissionId !== null
  ) {
    return 'DOKUMENT_AUSGESCHLOSSEN';
  }
  return null;
}

/** Version: sauber, Hash und Größe wie gespeichert, neueste Fassung. */
function versionGrund(job: FibuBelegJob, g: Geladen): BelegGrund | null {
  const v = g.version;
  if (v.scanStatus !== 'CLEAN' || v.scanCompletedAt === null) return 'NICHT_SAUBER';
  if (Buffer.from(v.sha256).toString('hex') !== job.sha256) return 'HASH_ABWEICHUNG';
  if (v.sizeBytes > BigInt(MAX_UPLOAD_BYTES)) return 'ZU_GROSS';
  if (g.neuesteId !== v.id) return 'NICHT_NEUESTE_VERSION';
  return null;
}

/**
 * Urheber: ein Kontakt genau dieses Mandanten bzw. eine Person (kein
 * Prüferkonto) dieses Tenants. Bewusst nicht gegen created_by der Version: Ein
 * im Postfach angenommener Anhang trägt dort die annehmende Person.
 */
async function urheberGrund(tx: Db, job: FibuBelegJob): Promise<BelegGrund | null> {
  const bekannt =
    job.vonArt === 'MANDANT'
      ? await tx.clientContact.findFirst({
          where: { id: job.vonId, tenantId: job.tenantId, clientId: job.mandantId },
          select: { id: true },
        })
      : await tx.staffUser.findFirst({
          where: { id: job.vonId, tenantId: job.tenantId, accountKind: 'STAFF' },
          select: { id: true },
        });
  return bekannt ? null : 'URHEBER_UNBEKANNT';
}

/** Grund, nach dem ein angenommener Beleg noch einmal hinausmuss (`offeneBindung`). */
const stehtAusNach = (grund: string | null, bestaetigt: boolean): boolean =>
  (FIBU_BELEG_ABLEHNUNGEN as readonly (string | null)[]).includes(grund) ||
  (!bestaetigt && (FIBU_BELEG_AUSFAELLE as readonly (string | null)[]).includes(grund));

/**
 * Offene Bindung dieser Version. Von fibu angenommen ist nichts mehr zu tun, außer
 * eine erneute Übergabe steht aus: eine Person verlangt sie, fibu hat den Beleg bei der
 * letzten abgelehnt, etwa weil nach einer Wiederherstellung das Bankkonto fehlt
 * (FP-A7-16), oder er fehlt in fibu und die letzte scheiterte an einem Ausfall.
 */
async function offeneBindung(
  tx: Db,
  job: FibuBelegJob,
): Promise<{ id: string; angenommen: boolean; stehtAus: boolean } | null> {
  const offen = await tx.fibuDocumentReference.findFirst({
    where: {
      tenantId: job.tenantId,
      documentVersionId: job.versionId,
      fibuSubject: 'BELEG',
      fibuBelegZweck: job.zweck,
      releasedAt: null,
    },
    select: {
      id: true,
      fibuAngenommenAm: true,
      fibuGeprueftAm: true,
      uebergabeAngefordertAm: true,
      uebergabeGrund: true,
    },
  });
  if (!offen) return null;
  return {
    id: offen.id,
    angenommen: offen.fibuAngenommenAm !== null,
    stehtAus:
      offen.uebergabeAngefordertAm !== null ||
      stehtAusNach(offen.uebergabeGrund, offen.fibuGeprueftAm !== null),
  };
}

/**
 * Die jüngste Bindung dieser Version ist eine erledigte Ablehnung (eine offene geht vor):
 * Der Beleg soll nicht mehr an fibu. Eine nur abgelöste Ablehnung ist nie die jüngste.
 */
async function ablehnungErledigt(tx: Db, job: BelegKennung): Promise<boolean> {
  const juengste = await tx.fibuDocumentReference.findFirst({
    where: {
      tenantId: job.tenantId,
      documentVersionId: job.versionId,
      fibuSubject: 'BELEG',
      fibuBelegZweck: job.zweck,
    },
    orderBy: { releasedAt: { sort: 'desc', nulls: 'first' } },
    select: { releaseReason: true, erledigtAm: true },
  });
  return juengste?.releaseReason === 'NICHT_ANGENOMMEN' && juengste.erledigtAm !== null;
}

/** Schritt 3: alle Prüfungen vor dem Lesen der Bytes, in einer Transaktion. */
async function pruefe(tx: Db, job: FibuBelegJob, erneut: boolean): Promise<Vorab> {
  if (await ablehnungErledigt(tx, job)) return { art: 'erledigt' };
  const geladen = await ladeVersion(tx, job);
  if (!geladen) return { art: 'abgelehnt', grund: 'VERSION_UNBEKANNT', bindbar: false };
  const { document: d, ...v } = geladen.version;
  const unbindbar = dokumentGrund(job, d) ?? versionGrund(job, geladen);
  if (unbindbar) return { art: 'abgelehnt', grund: unbindbar, bindbar: false };
  // Dokumente eines anonymisierten Mandanten sperrt keine neue Bindung mehr.
  const bindbar = d.client !== null && d.client.anonymizedAt === null;
  const grund =
    (await urheberGrund(tx, job)) ?? (await mandantMangel(tx, job.tenantId, job.mandantId));
  if (grund) return { art: 'abgelehnt', grund, bindbar };
  const offen = await offeneBindung(tx, job);
  const angenommen = offen?.angenommen ?? false;
  if (angenommen && !erneut && !offen?.stehtAus) return { art: 'angenommen' };
  const query = BelegQuerySchema.safeParse({
    mandantId: job.mandantId,
    dokumentId: job.dokumentId,
    versionId: job.versionId,
    sha256: job.sha256,
    dateiname: d.title,
    mime: documentVersionMime(d, v),
    zweck: job.zweck,
    vonArt: job.vonArt,
    vonId: job.vonId,
  });
  if (!query.success) return { art: 'abgelehnt', grund: 'METADATEN_UNGUELTIG', bindbar };
  return {
    art: 'bereit',
    erneut: erneut || angenommen,
    query: query.data,
    ref: { bucket: v.storageBucket, key: v.storageKey, versionId: v.storageVersionId },
    erwartet: { sizeBytes: v.sizeBytes, sha256: v.sha256 },
  };
}

/** So meldet der Object Store, dass es genau dieses Objekt nicht (mehr) gibt (404). */
const OBJEKT_FEHLT: ReadonlySet<string> = new Set(['NoSuchKey', 'NoSuchVersion', 'NotFound']);

/** Schritt 4: Bytes der gebundenen Fassung; fehlend oder abweichend endgültig, Ausfall wiederholbar. */
async function leseGeprueft(deps: FibuBelegDeps, job: FibuBelegJob, p: Pruefstand) {
  try {
    return await deps.leseBytes(p.ref, p.erwartet);
  } catch (fehler) {
    if (fehler instanceof StoredObjectError) {
      throw new BelegEndgueltig(fehler.integrityViolation ? 'DATEI_ABWEICHUNG' : 'DATEI_FEHLT');
    }
    if (fehler instanceof Error && OBJEKT_FEHLT.has(fehler.name)) {
      throw new BelegEndgueltig('DATEI_FEHLT');
    }
    deps.log.warn(
      { tenantId: job.tenantId, zweck: job.zweck, ...fehlerFelder(fehler) },
      'fibu-belege: Speicher nicht lesbar (Wiederholung)',
    );
    throw new BelegWiederholbar('SPEICHER');
  }
}

/** Bezug eines Belegs auf seine Bindungen. */
type BelegKennung = Pick<FibuBelegJob, 'tenantId' | 'versionId' | 'zweck'>;

/** Abgelehnte Bindungen dieser Version und dieses Zwecks, die noch niemand erledigt hat. */
const abgelehnteBindungen = (job: BelegKennung) =>
  ({
    ...FIBU_BELEG_ABGELEHNT,
    tenantId: job.tenantId,
    documentVersionId: job.versionId,
    fibuBelegZweck: job.zweck,
  }) satisfies Prisma.FibuDocumentReferenceWhereInput;

/** Anlegen, Annahme und Freigabe der Bindungen eines Belegs laufen nacheinander (bis zum Commit). */
const sperre = (tx: Db, job: BelegKennung) =>
  tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`fibu-beleg:${job.tenantId}:${job.versionId}:${job.zweck}`}, 0))`;

/**
 * Schritt 5: Bindung anlegen oder die offene übernehmen (eine je Version und
 * Zweck). Eine frühere Ablehnung löst die neue Bindung ab und gibt ihr den Stand
 * der Versuche mit, damit die Zählung und ihre Grenze weiterlaufen, dazu eine
 * angeforderte Übergabe. Vor dem Senden (`gesendet` falsch) bindet sie nicht, wenn
 * die Ablehnung inzwischen erledigt ist (`null`); nach einer Annahme immer.
 */
async function bindeTx(
  tx: Db,
  deps: FibuBelegDeps,
  job: FibuBelegJob,
  akteurId: string,
  gesendet: boolean,
): Promise<string | null> {
  await sperre(tx, job);
  const offen = await offeneBindung(tx, job);
  if (offen) return offen.id;
  const stand = await tx.fibuDocumentReference.findFirst({
    where: abgelehnteBindungen(job),
    orderBy: { releasedAt: 'desc' },
    select: {
      uebergabeGrund: true,
      uebergabeVersuche: true,
      uebergabeVersuchtAm: true,
      uebergabeAngefordertAm: true,
    },
  });
  const { count: abgeloest } = await tx.fibuDocumentReference.updateMany({
    where: abgelehnteBindungen(job),
    data: { erledigtAm: new Date(), erledigtVon: akteurId },
  });
  // Erst nach dem Ablösen: „Erledigt“ der Kanzlei nimmt die Sperre nicht, nur die Zeile.
  if (!gesendet && abgeloest === 0 && (await ablehnungErledigt(tx, job))) return null;
  const referenz = await tx.fibuDocumentReference.create({
    data: {
      tenantId: job.tenantId,
      clientId: job.mandantId,
      documentId: job.dokumentId,
      documentVersionId: job.versionId,
      sha256: new Uint8Array(Buffer.from(job.sha256, 'hex')),
      fibuSubject: 'BELEG',
      fibuBelegZweck: job.zweck,
      vonArt: job.vonArt,
      vonId: job.vonId,
      createdBy: akteurId,
      ...stand,
    },
    select: { id: true },
  });
  await deps.audit(tx, {
    tenantId: job.tenantId,
    actorType: 'SYSTEM',
    actorId: akteurId,
    action: FIBU_BELEG_AKTIONEN.einreichen,
    resourceType: 'document',
    resourceId: job.dokumentId,
    after: { versionId: job.versionId, zweck: job.zweck, sha256: job.sha256, von: job.vonArt },
  });
  return referenz.id;
}

/** Transaktion, die bindet; weist die Datenbank die Bindung ab, ist das endgültig. */
async function mitBindung<T>(
  deps: FibuBelegDeps,
  job: FibuBelegJob,
  fn: (tx: Db) => Promise<T>,
): Promise<T> {
  try {
    return await deps.runAtomic(job.tenantId, fn);
  } catch (fehler) {
    // Guard der Bindung (check_violation): inzwischen nicht mehr bindbar, etwa
    // eine neuere Version oder ein Wechsel des Rahmens seit der Prüfung.
    if (databaseErrorInfo(fehler)?.sqlState === '23514')
      throw new BelegEndgueltig('BINDUNG_ABGELEHNT');
    throw fehler;
  }
}

/** Bindung vor dem Senden; `null`, wenn die Ablehnung erledigt ist. */
const binde = (deps: FibuBelegDeps, job: FibuBelegJob, akteurId: string): Promise<string | null> =>
  mitBindung(deps, job, (tx) => bindeTx(tx, deps, job, akteurId, false));

/**
 * Ein Beleg, dessen Übergabe vor der Bindung scheitert, bekommt sie trotzdem:
 * Nur an ihr sehen die Kanzlei und das Nachreichen den Beleg (FP-A9-10). Ein
 * schon abgelehnter ist sichtbar und bleibt frei, ein erledigter bleibt erledigt.
 * Weist die Datenbank die Bindung ab, gilt der eigentliche Grund.
 */
async function halteFest(deps: FibuBelegDeps, job: FibuBelegJob, akteurId: string): Promise<void> {
  const abgelehnt = await deps.runAtomic(job.tenantId, (tx) =>
    tx.fibuDocumentReference.count({ where: abgelehnteBindungen(job) }),
  );
  if (abgelehnt > 0) return;
  try {
    await binde(deps, job, akteurId);
  } catch (fehler) {
    if (!(fehler instanceof BelegEndgueltig)) throw fehler;
  }
}

/** Ablehnung von fibu (oder lokal vor dem Senden) → fester Grund. */
function abgelehntGrund(fehler: unknown): FibuBelegAblehnung | null {
  if (fehler instanceof FibuKonflikt) {
    return FIBU_BELEG_ABLEHNUNGEN.find((g) => g === fehler.konflikt) ?? 'KONFLIKT';
  }
  if (fehler instanceof FibuUngueltig) return 'UNGUELTIG';
  if (fehler instanceof FibuNichtGefunden) return 'NICHT_GEFUNDEN';
  if (fehler instanceof FibuNichtBerechtigt) return 'NICHT_BERECHTIGT';
  return null;
}

/**
 * Bindung freigeben (fibu hat nicht angenommen), mit Prüfeintrag. Mit
 * `uebernommenMit` (Version des schon übernommenen Kontoauszugs) ist sie zugleich
 * erledigt. `ueberholt`: fibu hat den Beleg inzwischen in einem parallelen Versuch
 * angenommen; die Bindung bleibt.
 */
async function gibFrei(
  deps: FibuBelegDeps,
  { job, akteurId, referenzId, anforderung }: Uebergabe,
  grund: FibuBelegAblehnung,
  uebernommenMit: string | null,
): Promise<'frei' | 'ueberholt'> {
  const erledigt = uebernommenMit !== null;
  return deps.runAtomic(job.tenantId, async (tx) => {
    await sperre(tx, job);
    if ((await offeneBindung(tx, job))?.angenommen) return 'ueberholt';
    // Den Grund einer nicht erledigten Ablehnung hält reicheBelegEin fest.
    if (erledigt) await vermerkeTx(tx, job, grund, anforderung);
    const geaendert = await tx.$executeRaw`
      UPDATE fibu_document_reference
         SET released_at = clock_timestamp(), released_by = ${akteurId}::uuid,
             release_reason = 'NICHT_ANGENOMMEN',
             erledigt_am = CASE WHEN ${erledigt} THEN clock_timestamp() END,
             erledigt_von = CASE WHEN ${erledigt} THEN ${akteurId}::uuid END
       WHERE id = ${referenzId}::uuid AND released_at IS NULL AND fibu_angenommen_am IS NULL`;
    if (geaendert !== 1) return 'frei';
    await deps.audit(tx, {
      tenantId: job.tenantId,
      actorType: 'SYSTEM',
      actorId: akteurId,
      action: FIBU_BELEG_AKTIONEN.freigeben,
      resourceType: 'fibu_document_reference',
      resourceId: referenzId,
      after: {
        documentId: job.dokumentId,
        versionId: job.versionId,
        zweck: job.zweck,
        releaseReason: 'NICHT_ANGENOMMEN',
        grund,
        ...(erledigt ? { uebernommenMit } : {}),
      },
    });
    return 'frei';
  });
}

/** Was fibu zum Beleg sagt, für Kanzlei und Mandantin an der Bindung; nie ins Log. */
function ergebnisVon(a: BelegAntwort): { abgewiesen: string | null; hinweis: string | null } {
  // Einzeilig und ohne Steuerzeichen; ein leerer Hinweis ist keiner.
  const text = 'hinweis' in a ? a.hinweis?.replace(/[\s\p{Cc}]+/gu, ' ').trim() : null;
  return {
    abgewiesen: a.zweck === 'KONTOAUSZUG' ? (a.abgewiesen ?? null) : null,
    hinweis: text || null,
  };
}

/** Zähler der Antwort, nie Inhalte (kein Hinweis, keine IDs). */
function zaehler(a: BelegAntwort): Zaehler {
  switch (a.zweck) {
    case 'FIBU_BELEG':
      return { zweckFibu: a.zweck, neu: a.neu, eRechnung: a.eRechnung };
    case 'TAXONE_EINGANG':
      return {
        zweckFibu: a.zweck,
        neu: a.neu,
        eingaenge: a.eingangIds.length,
        duplikat: a.duplikatVon !== null,
      };
    case 'KONTOAUSZUG':
      return {
        zweckFibu: a.zweck,
        neu: a.neu,
        importiert: a.importiert,
        duplikate: a.duplikate,
        ...(a.abgewiesen ? { abgewiesen: a.abgewiesen } : {}),
      };
  }
}

interface Uebergabe {
  job: FibuBelegJob;
  akteur: FibuAkteurAngaben;
  akteurId: string;
  referenzId: string;
  query: BelegQuery;
  bytes: Uint8Array;
  letzterVersuch: boolean;
  erneut: boolean;
  /** Stand von `angefordertAm` beim Beginn des Versuchs. */
  anforderung: Date | null;
}

/** Wann eine Person die Übergabe zuletzt angefordert hat; `null` ohne offene Anforderung. */
async function angefordertAm(deps: FibuBelegDeps, job: FibuBelegJob): Promise<Date | null> {
  const bindung = await deps.runAtomic(job.tenantId, (tx) =>
    tx.fibuDocumentReference.findFirst({
      where: {
        tenantId: job.tenantId,
        documentVersionId: job.versionId,
        fibuBelegZweck: job.zweck,
        uebergabeAngefordertAm: { not: null },
        OR: [{ releasedAt: null }, abgelehnteBindungen(job)],
      },
      orderBy: { uebergabeAngefordertAm: 'desc' },
      select: { uebergabeAngefordertAm: true },
    }),
  );
  return bindung?.uebergabeAngefordertAm ?? null;
}

const vermerkeTx = (
  tx: Db,
  job: BelegKennung,
  grund: FibuUebergabeGrund,
  anforderung: Date | null,
) =>
  tx.$executeRaw`
    UPDATE fibu_document_reference
       SET uebergabe_versuche =
             CASE WHEN uebergabe_grund = ${grund} THEN uebergabe_versuche + 1 ELSE 1 END,
           uebergabe_grund = ${grund},
           uebergabe_versucht_am = clock_timestamp(),
           uebergabe_angefordert_am =
             CASE WHEN date_trunc('milliseconds', uebergabe_angefordert_am)
                       IS DISTINCT FROM ${anforderung}::timestamptz
                  THEN uebergabe_angefordert_am END
     WHERE tenant_id = ${job.tenantId}::uuid
       AND document_version_id = ${job.versionId}::uuid
       AND fibu_subject = 'BELEG' AND fibu_beleg_zweck = ${job.zweck}
       AND (released_at IS NULL
            OR (release_reason = 'NICHT_ANGENOMMEN' AND erledigt_am IS NULL))`;

/**
 * Hält an der offenen oder abgelehnten Bindung fest, warum die Übergabe
 * scheiterte: Grund, Zeitpunkt und Versuche in Folge mit diesem Grund. Erledigt
 * ist damit nur `anforderung`, die beim Beginn des Versuchs vorlag; eine spätere
 * bleibt für den nächsten Lauf stehen. Ohne solche Bindung geschieht nichts. Ein
 * Datenbankfehler hier verdeckt den eigentlichen Grund nicht; er steht im Log.
 */
export async function vermerkeUebergabe(
  deps: Pick<FibuBelegDeps, 'runAtomic' | 'log'>,
  job: BelegKennung,
  grund: FibuUebergabeGrund,
  anforderung: Date | null,
): Promise<void> {
  try {
    await deps.runAtomic(job.tenantId, (tx) => vermerkeTx(tx, job, grund, anforderung));
  } catch (fehler) {
    deps.log.warn(
      { tenantId: job.tenantId, zweck: job.zweck, grund, ...fehlerFelder(fehler) },
      'fibu-belege: Grund der gescheiterten Übergabe nicht vermerkt',
    );
  }
}

/**
 * Version, mit der fibu dieselbe Datei dieses Mandanten schon als Kontoauszug
 * übernommen hat; `null`, wenn es keine gibt. Maßgeblich ist, was fibu jetzt hat:
 * Nach einer Wiederherstellung kann der frühere Auszug fehlen, dann bleibt dieser
 * Beleg offen, ebenso ohne Antwort.
 */
async function uebernommenerAuszug(
  deps: FibuBelegDeps,
  dienst: FibuBelegdienst,
  { job, akteur }: Uebergabe,
): Promise<string | null> {
  const gleiche = await deps.runAtomic(job.tenantId, (tx) =>
    tx.fibuDocumentReference.findMany({
      where: {
        tenantId: job.tenantId,
        clientId: job.mandantId,
        sha256: new Uint8Array(Buffer.from(job.sha256, 'hex')),
        documentVersionId: { not: job.versionId },
        fibuSubject: 'BELEG',
        uebergabeZweck: 'KONTOAUSZUG',
        uebergabeAbgewiesen: null,
        fibuAngenommenAm: { not: null },
        releasedAt: null,
      },
      orderBy: { fibuAngenommenAm: 'desc' },
      take: BELEG_ABGLEICH_MAX,
      select: { documentVersionId: true },
    }),
  );
  const versionen = [...new Set(gleiche.map((b) => b.documentVersionId))];
  if (versionen.length === 0) return null;
  try {
    const { fehlend, abweichend } = await dienst.abgleichen(akteur, {
      mandantId: job.mandantId,
      versionen: versionen.map((versionId) => ({ versionId, sha256: job.sha256 })),
    });
    const ohne = new Set([...fehlend, ...abweichend]);
    return versionen.find((id) => !ohne.has(id)) ?? null;
  } catch (fehler) {
    if (!(fehler instanceof FibuFehler)) throw fehler;
    deps.log.warn(
      { tenantId: job.tenantId, zweck: job.zweck, ...fehlerFelder(fehler) },
      'fibu-belege: Abgleich mit einem früheren Kontoauszug gescheitert; der Beleg bleibt offen',
    );
    return null;
  }
}

const amBankkonto = (grund: FibuBelegAblehnung): boolean =>
  (FIBU_BELEG_BANKKONTO as readonly string[]).includes(grund);

/**
 * fibu hat einen nie angenommenen Beleg abgelehnt: Bindung freigeben. Hat ein
 * paralleler Versuch ihn inzwischen übergeben, zählt die Ablehnung nicht mehr.
 */
async function weiseAb(
  deps: FibuBelegDeps,
  dienst: FibuBelegdienst,
  u: Uebergabe,
  grund: FibuBelegAblehnung,
  fehler: unknown,
): Promise<FibuBelegErgebnis> {
  const { job } = u;
  const felder = { tenantId: job.tenantId, zweck: job.zweck, ablehnung: grund };
  const uebernommenMit = amBankkonto(grund) ? await uebernommenerAuszug(deps, dienst, u) : null;
  if ((await gibFrei(deps, u, grund, uebernommenMit)) === 'ueberholt') {
    return { ergebnis: 'BEREITS_ANGENOMMEN' };
  }
  if (uebernommenMit === null) {
    // Eigener Schlüssel `ablehnung`: `grund` belegen die Fehlerfelder des Clients (403).
    deps.log.error(
      { ...felder, ...fehlerFelder(fehler) },
      'fibu-belege: von fibu abgewiesen; Bindung freigegeben',
    );
    throw new BelegEndgueltig(grund);
  }
  deps.log.info(felder, 'fibu-belege: Kontoauszug schon übernommen; Bindung erledigt');
  return { ergebnis: 'SCHON_UEBERNOMMEN' };
}

/**
 * Hält die Annahme an der offenen Bindung fest. Hat ein paralleler Versuch sie
 * nach einer Ablehnung schon freigegeben, entsteht eine neue: fibu hat den Beleg,
 * also bleibt das Dokument gesperrt, auch wenn die Kanzlei die Ablehnung schon erledigt hat.
 */
async function halteAnnahmeFest(
  deps: FibuBelegDeps,
  { job, akteurId }: Uebergabe,
  antwort: BelegAntwort,
  bestaetigt: boolean,
): Promise<void> {
  const { abgewiesen, hinweis } = ergebnisVon(antwort);
  try {
    // „Erledigt“ gilt für das Ergebnis, das die Kanzlei gesehen hat; ein anderes öffnet neu.
    await mitBindung(deps, job, async (tx) => {
      const referenzId = await bindeTx(tx, deps, job, akteurId, true);
      const geaendert = await tx.$executeRaw`
        UPDATE fibu_document_reference
           SET fibu_angenommen_am = coalesce(fibu_angenommen_am, clock_timestamp()),
               fibu_geprueft_am = CASE WHEN ${bestaetigt} THEN clock_timestamp() END,
               uebergabe_grund = NULL, uebergabe_versuche = 0,
               uebergabe_versucht_am = clock_timestamp(), uebergabe_angefordert_am = NULL,
               uebergabe_zweck = ${antwort.zweck},
               uebergabe_abgewiesen = ${abgewiesen}::text, uebergabe_hinweis = ${hinweis}::text,
               erledigt_am = CASE WHEN uebergabe_abgewiesen IS NOT DISTINCT FROM ${abgewiesen}::text
                 AND uebergabe_hinweis IS NOT DISTINCT FROM ${hinweis}::text THEN erledigt_am END,
               erledigt_von = CASE WHEN uebergabe_abgewiesen IS NOT DISTINCT FROM ${abgewiesen}::text
                 AND uebergabe_hinweis IS NOT DISTINCT FROM ${hinweis}::text THEN erledigt_von END
         WHERE id = ${referenzId}::uuid AND released_at IS NULL`;
      if (geaendert !== 1) throw new Error('fibu-belege: Annahme nicht festgehalten');
    });
  } catch (fehler) {
    if (fehler instanceof BelegEndgueltig) {
      deps.log.error(
        { tenantId: job.tenantId, zweck: job.zweck },
        'fibu-belege: von fibu angenommen, aber das Dokument lässt sich nicht mehr binden; Klärung nötig',
      );
    }
    throw fehler;
  }
}

/** Schritt 6: senden und den Ausgang an der Bindung festhalten. */
async function sende(
  deps: FibuBelegDeps,
  dienst: FibuBelegdienst,
  u: Uebergabe,
): Promise<FibuBelegErgebnis> {
  const { job } = u;
  const felder = { tenantId: job.tenantId, zweck: job.zweck };
  let antwort: BelegAntwort;
  try {
    antwort = await dienst.einreichen(u.akteur, u.query, u.bytes);
  } catch (fehler) {
    const grund = abgelehntGrund(fehler);
    if (grund && !u.erneut) return weiseAb(deps, dienst, u, grund, fehler);
    if (grund) {
      deps.log.error(
        { ...felder, ...fehlerFelder(fehler), ablehnung: grund },
        'fibu-belege: angenommener Beleg bei erneuter Übergabe abgewiesen; Bindung bleibt, Klärung nötig',
      );
      throw new BelegEndgueltig(grund);
    }
    if (fehler instanceof FibuProtokollFehler) {
      deps.log.error(
        { ...felder, ...fehlerFelder(fehler) },
        'fibu-belege: Antwort verletzt den Vertrag; Bindung bleibt, Klärung nötig',
      );
      throw new BelegEndgueltig('PROTOKOLL');
    }
    const log = { ...felder, ...fehlerFelder(fehler) };
    if (u.letzterVersuch) {
      deps.log.error(
        log,
        'fibu-belege: fibu nicht erreichbar, letzter Versuch; Bindung bleibt offen',
      );
    } else {
      deps.log.warn(log, 'fibu-belege: fibu nicht erreichbar (Wiederholung)');
    }
    throw new BelegWiederholbar('DIENST', beendetLauf(fehler, 1));
  }
  const ergebnis = zaehler(antwort);
  // Bestätigt ist der Beleg erst, wenn fibu ihn nach der Annahme noch hat.
  const bestaetigt = u.erneut && !ergebnis.neu;
  await halteAnnahmeFest(deps, u, antwort, bestaetigt);
  deps.log.info({ ...felder, ...ergebnis }, 'fibu-belege: Beleg übergeben');
  return { ergebnis: 'UEBERGEBEN', zweck: job.zweck, ...ergebnis };
}

/** Auftrag lesen; ein ungültiger Auftrag ist endgültig (Programmierfehler des Erzeugers). */
function auftrag(daten: unknown): FibuBelegJob {
  const geprueft = FibuBelegJobSchema.safeParse(daten);
  if (!geprueft.success) throw new BelegEndgueltig('AUFTRAG_UNGUELTIG');
  return geprueft.data;
}

/**
 * Ein Auftrag (Schritte 1–6 oben). Wirft nur BelegEndgueltig (kein Retry) und
 * BelegWiederholbar (Retry über BullMQ): Ein unerwarteter Fehler (Datenbank)
 * erscheint im Log nur mit seiner Klasse und wird wiederholt; seine Meldung
 * (sie kann Zeilenwerte tragen) gelangt nicht in das Fehlerprotokoll des
 * Workers.
 */
export async function reicheBelegEin(
  deps: FibuBelegDeps,
  daten: unknown,
  { letzterVersuch, erneut = false }: UebergabeOptionen = { letzterVersuch: true },
): Promise<FibuBelegErgebnis> {
  const job = auftrag(daten);
  let anforderung: Date | null = null;
  try {
    anforderung = await angefordertAm(deps, job);
    return await uebergib(deps, job, { letzterVersuch, erneut, anforderung });
  } catch (fehler) {
    const gemeldet = belegFehler(deps, fehler);
    await vermerkeUebergabe(deps, job, gemeldet.grund, anforderung);
    throw gemeldet;
  }
}

export interface UebergabeOptionen {
  letzterVersuch: boolean;
  /** Auch einen schon angenommenen Beleg senden (fehlt in fibu, fibu-belege-nachreichen). */
  erneut?: boolean;
}

function belegFehler(deps: FibuBelegDeps, fehler: unknown): BelegEndgueltig | BelegWiederholbar {
  if (fehler instanceof BelegEndgueltig || fehler instanceof BelegWiederholbar) return fehler;
  deps.log.error({ ...fehlerFelder(fehler) }, 'fibu-belege: unerwarteter Fehler (Wiederholung)');
  return new BelegWiederholbar('INTERN');
}

async function uebergib(
  deps: FibuBelegDeps,
  job: FibuBelegJob,
  {
    letzterVersuch,
    erneut,
    anforderung,
  }: Pick<Uebergabe, 'letzterVersuch' | 'erneut' | 'anforderung'>,
): Promise<FibuBelegErgebnis> {
  const felder = { tenantId: job.tenantId, zweck: job.zweck };
  const uebersprungen = (grund: 'NICHT_KONFIGURIERT' | 'MODUL_AUS'): FibuBelegErgebnis => {
    deps.log.info({ ...felder, grund }, 'fibu-belege: übersprungen (fibu nicht aktiv)');
    return { ergebnis: 'UEBERSPRUNGEN', grund };
  };
  const dienst = deps.belegdienst();
  if (!dienst) return uebersprungen('NICHT_KONFIGURIERT');
  if (!(await deps.istAktiv(job.tenantId))) return uebersprungen('MODUL_AUS');
  const { akteurId, akteur } = await systemakteurVon(deps.db, job.tenantId);
  const erledigt = (): FibuBelegErgebnis => {
    deps.log.info(felder, 'fibu-belege: Ablehnung erledigt, Beleg nicht mehr übergeben');
    return { ergebnis: 'ERLEDIGT' };
  };
  const vorab = await deps.runAtomic(job.tenantId, (tx) => pruefe(tx, job, erneut));
  if (vorab.art === 'erledigt') return erledigt();
  if (vorab.art === 'abgelehnt') {
    deps.log.error({ ...felder, grund: vorab.grund }, 'fibu-belege: Beleg nicht übergeben');
    if (vorab.bindbar) await halteFest(deps, job, akteurId);
    throw new BelegEndgueltig(vorab.grund);
  }
  if (vorab.art === 'angenommen') return { ergebnis: 'BEREITS_ANGENOMMEN' };
  let bytes: Uint8Array;
  try {
    bytes = await leseGeprueft(deps, job, vorab);
  } catch (fehler) {
    await halteFest(deps, job, akteurId);
    throw fehler;
  }
  const referenzId = await binde(deps, job, akteurId);
  if (referenzId === null) return erledigt();
  return sende(deps, dienst, {
    job,
    akteur,
    akteurId,
    referenzId,
    query: vorab.query,
    bytes,
    letzterVersuch,
    erneut: vorab.erneut,
    anforderung,
  });
}
