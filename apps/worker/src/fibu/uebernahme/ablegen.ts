// =============================================================================
// Dateien eines Übernahmepakets aus fibu als Dokumente der Konsole ablegen
// (Übernahme der Bestände F7, Phase 2 von 3; ADR 0016 Entscheidung 4;
// Fachkatalog: FIBU-NACHWEIS-001, DOC-UPLOAD-JOURNAL-001, DOC-OBJECT-LOCK-001,
// ungeprüfte Entwürfe).
//
// Ablauf (Phasen: README von `@fibu/migration` im Repository TaxTronik/fibu):
//   1. fibu schreibt die Buchhaltung, die Dateiliste und das Paket.
//   2. Diese Operator-Funktion legt jede Datei ab und schreibt die Quittung.
//   3. Das Werkzeug von fibu trägt die Quittung in seine Dateiliste ein.
//
// Je Dokument der Liste (Versionen in ihrer Reihenfolge) und je Version derselbe
// Upload-Weg wie im Betrieb (@taxtronik/db/journaled-upload, Speicher aus
// ../ablage.ts): Größe, ClamAV-Scan, SHA-256, Stufe GOBD mit Object Lock,
// Journal vor dem PUT, bedingter PUT, dann EINE Tenant-Transaktion mit
// Dokument und Version unter genau den IDs der Liste. fibu führt Belege seit dem
// alten fibu unter diesen IDs (`fibu_document`, `fibu_document_version_meta`);
// gleiche IDs halten jede Referenz gültig, ohne fibu umzuschreiben. Mit der
// letzten Version entsteht die Bindung `fibu_document_reference` (Bezug BELEG,
// Zweck der Liste); sie gilt als von fibu angenommen, weil die Liste fibus eigene
// Aufstellung der Referenzen ist. Ein in fibu entferntes Dokument wird abgelegt
// und ausgeblendet, ohne Bindung (die Bindung sperrte das Ausblenden).
//
// Dokument und Versionen entstehen über den gemeinsamen Weg aller Uploads
// (`createDocumentWithVersion` und `createDocumentVersion` in
// @taxtronik/db/journaled-upload, eine Quelle für die Felder), mit den IDs und
// Versionsnummern der Liste; Frist und Scanstand kommen aus dem Speicher.
//
// Bedingungen der Koordination vom 17.12.2026:
//   1. Wiederholbar: Eine Version, die schon mit derselben ID, demselben
//      Dokument und demselben SHA-256 beim selben Mandanten besteht, ist
//      „schon da“; die Quittung nennt sie wieder. Ist eine ID der Liste in der
//      Konsole anders belegt (anderer Inhalt, anderes Dokument, anderer
//      Mandant oder Tenant), bricht der Lauf vor dem ersten Schreiben ab;
//      überschrieben wird nie. Die Vorabprüfung sieht alle Tenants (Owner mit
//      BYPASSRLS). Entscheidung A: Belege der GbR behalten die UUIDs des alten
//      fibu; der Prüfeintrag je Dokument nennt die Herkunft der IDs.
//   4. Schadsoftware, Scanfehler, Größe, fehlende Datei oder Hash-Abweichung
//      weisen nur diesen Eintrag ab (Grund in der Quittung); fibu führt ihn als
//      offenen Beleg. Bricht der Lauf aus einem anderen Grund ab (Speicher,
//      Datenbank), schreibt er vorher eine Teilquittung über das bis dahin
//      Erledigte.
//   7. Das Paket liegt außerhalb jedes Git-Arbeitsbaums.
// Probelauf: IDs prüfen, Dateien lesen, SHA-256 prüfen und scannen, nichts
// schreiben, keine Quittung.
// =============================================================================

import type { Prisma } from '@prisma/client';
import {
  createDocumentVersion,
  createDocumentWithVersion,
  runJournaledUpload,
  uploadFailureCause,
} from '@taxtronik/db/journaled-upload';
import {
  gobdRetentionYears,
  retentionUntilForYears,
  UploadRejectedError,
  type CommitDocumentResult,
} from '@taxtronik/storage';
import { mandantMangel, type AbholSpeicher } from '../ablage';
import {
  liesPaketDatei,
  liesPaketListe,
  pruefeAusserhalbRepo,
  QUITTUNG_FORMAT,
  schreibeQuittung,
  type Abweisungsgrund,
  type PaketDatei,
  type PaketListe,
  type Quittung,
  type QuittungAbgelegt,
  type QuittungAbgewiesen,
} from './paket';

type Db = Prisma.TransactionClient;

/** Herkunft im Journal der Speicherabsichten. */
export const UEBERNAHME_QUELLE = 'worker.fibu.uebernahme';
/** Aktion im Audit-Log (je abgelegtem Dokument). */
export const UEBERNAHME_AKTION = 'fibu.uebernahme.ablegen';
/** Grund im Dokument, wenn fibu den Beleg entfernt hatte. */
export const ENTFERNT_GRUND = 'In fibu entfernt (Übernahme aus fibu)';

export type UebernahmeAudit = (
  tx: Db,
  event: {
    tenantId: string;
    actorType: 'STAFF';
    actorId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    after: Record<string, string | number | boolean | null>;
  },
) => Promise<unknown>;

export interface UebernahmeDeps {
  speicher: AbholSpeicher;
  runAtomic: <T>(tenantId: string, fn: (tx: Db) => Promise<T>) => Promise<T>;
  audit: UebernahmeAudit;
  jetzt?: () => Date;
}

export interface UebernahmeEingabe {
  /** Verzeichnis des Übernahmepakets. */
  verzeichnis: string;
  /** Person der Konsole, die ablegt (aktiv im Tenant). */
  staffId: string;
  probelauf: boolean;
}

export interface UebernahmeErgebnis {
  readonly probelauf: boolean;
  readonly dokumente: number;
  readonly abgelegt: number;
  readonly vorhanden: number;
  readonly abgewiesen: number;
  /** Abgewiesene Einträge mit Grund (auch im Probelauf), für das Protokoll des Operators. */
  readonly abweisungen: readonly QuittungAbgewiesen[];
  readonly quittung: Quittung | null;
  readonly quittungSha256: string | null;
}

export class UebernahmeFehler extends Error {
  constructor(meldung: string, optionen?: { cause: unknown }) {
    super(meldung, optionen);
    this.name = 'UebernahmeFehler';
  }
}

const ERLAUBTE_JAHRE = [5, 6, 8, 10] as const;

/**
 * Jahre für den Speicher: die Frist der Klasse, verlängert bis zur
 * Mindestfrist der Liste, nie verkürzt. Ist keine erlaubte Frist lang genug,
 * bricht der Lauf ab (Operator klärt die Frist).
 */
export function jahreFuer(klasse: string, fristBis: string, jetzt: Date): number {
  const mindestens = gobdRetentionYears(klasse);
  const soll = Date.parse(fristBis);
  const jahre = ERLAUBTE_JAHRE.find(
    (j) => j >= mindestens && retentionUntilForYears(j, jetzt).getTime() >= soll,
  );
  if (jahre === undefined) {
    throw new UebernahmeFehler(`Mindestfrist ${fristBis} ist länger als jede Frist der Ablage`);
  }
  return jahre;
}

function grundVon(fehler: unknown): Abweisungsgrund | null {
  const ursache = uploadFailureCause(fehler);
  if (!(ursache instanceof UploadRejectedError)) return null;
  if (ursache.reason === 'INFECTED') return 'SCHADSOFTWARE';
  if (ursache.reason === 'TOO_LARGE') return 'ZU_GROSS';
  return 'SCAN_FEHLER';
}

/** Versionen der Liste je Dokument, in ihrer Reihenfolge. */
function nachDokument(liste: PaketListe): PaketDatei[][] {
  const gruppen = new Map<string, PaketDatei[]>();
  for (const datei of liste.dateien) {
    const gruppe = gruppen.get(datei.dokumentId) ?? [];
    gruppe.push(datei);
    gruppen.set(datei.dokumentId, gruppe);
  }
  return [...gruppen.values()].map((g) => [...g].sort((a, b) => a.versionNr - b.versionNr));
}

interface Lauf {
  readonly deps: UebernahmeDeps;
  readonly eingabe: UebernahmeEingabe;
  readonly liste: PaketListe;
  readonly jetzt: Date;
  readonly abgelegt: QuittungAbgelegt[];
  readonly abgewiesen: QuittungAbgewiesen[];
  neu: number;
  vorhanden: number;
}

/** Stand eines Dokuments in der Konsole (Versionen und offene Bindung). */
async function bestand(lauf: Lauf, gruppe: readonly PaketDatei[]) {
  const dokumentId = gruppe[0]!.dokumentId;
  return lauf.deps.runAtomic(lauf.liste.tenantId, async (tx) => {
    const dokument = await tx.document.findFirst({
      where: { id: dokumentId },
      select: { tenantId: true, clientId: true, deletedAt: true },
    });
    const versionen = await tx.documentVersion.findMany({
      where: { documentId: dokumentId },
      orderBy: { versionNo: 'asc' },
      select: { id: true, versionNo: true, sha256: true },
    });
    // Versions-IDs der Liste, die schon zu einem anderen Dokument gehören.
    const fremd = await tx.documentVersion.findMany({
      where: { id: { in: gruppe.map((d) => d.id) }, documentId: { not: dokumentId } },
      select: { id: true },
    });
    const bindung = await tx.fibuDocumentReference.findFirst({
      where: { documentId: dokumentId, releasedAt: null, fibuSubject: 'BELEG' },
      select: { id: true },
    });
    return { dokument, versionen, fremd, bindungId: bindung?.id ?? null };
  });
}

type Bestand = Awaited<ReturnType<typeof bestand>>;

/** Warum ist eine ID der Liste in der Konsole anders belegt? `null`, wenn alles passt. */
function abweichung(lauf: Lauf, gruppe: readonly PaketDatei[], b: Bestand): string | null {
  const dokumentId = gruppe[0]!.dokumentId;
  const { tenantId, clientId } = lauf.liste;
  if (b.dokument && (b.dokument.tenantId !== tenantId || b.dokument.clientId !== clientId)) {
    return `Dokument ${dokumentId} gehört einem anderen Mandanten`;
  }
  if (b.fremd.length > 0) {
    return `Version ${b.fremd.map((v) => v.id).join(', ')} gehört zu einem anderen Dokument`;
  }
  for (const v of b.versionen) {
    const eintrag = gruppe.find((e) => e.id === v.id);
    if (!eintrag)
      return `Dokument ${dokumentId} hat die Version ${v.id}, die die Liste nicht nennt`;
    if (
      eintrag.versionNr !== v.versionNo ||
      Buffer.from(v.sha256).toString('hex') !== eintrag.sha256
    ) {
      return `Version ${v.id} hat in der Konsole einen anderen Inhalt`;
    }
  }
  return null;
}

/**
 * Prüft alle IDs der Liste gegen den Bestand der Konsole über alle Mandanten
 * und Tenants, bevor etwas geschrieben wird (Bedingung 1, Entscheidung A):
 * Nur gleiche ID mit gleichem SHA-256 beim selben Mandanten ist „schon da“,
 * jeder andere Treffer bricht den Lauf ab. Global sieht die Prüfung nur mit
 * einer Verbindung ohne RLS (Owner mit BYPASSRLS wie der Worker); sonst bricht
 * sie ab, statt nur den Ziel-Mandanten zu prüfen.
 */
async function pruefeIds(
  lauf: Lauf,
  gruppen: readonly PaketDatei[][],
): Promise<Map<string, Bestand>> {
  const global = await lauf.deps.runAtomic(lauf.liste.tenantId, async (tx) => {
    const [rolle] = await tx.$queryRaw<Array<{ global: boolean }>>`
      SELECT (r.rolbypassrls OR r.rolsuper) AS global
        FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`;
    return rolle?.global === true;
  });
  if (!global) {
    throw new UebernahmeFehler(
      'Die Vorabprüfung der IDs braucht die Owner-Verbindung des Workers (BYPASSRLS); mit RLS sähe sie nur den Ziel-Mandanten.',
    );
  }
  const staende = new Map<string, Bestand>();
  const abweichungen: string[] = [];
  for (const gruppe of gruppen) {
    const b = await bestand(lauf, gruppe);
    const grund = abweichung(lauf, gruppe, b);
    if (grund) abweichungen.push(grund);
    staende.set(gruppe[0]!.dokumentId, b);
  }
  if (abweichungen.length > 0) {
    throw new UebernahmeFehler(
      `IDs der Liste sind in der Konsole anders belegt; nichts abgelegt, keine Quittung: ${abweichungen.join('; ')}`,
    );
  }
  return staende;
}

function weiseAb(lauf: Lauf, dateien: readonly PaketDatei[], grund: Abweisungsgrund): void {
  for (const datei of dateien) {
    lauf.abgewiesen.push({
      id: datei.id,
      dokumentId: datei.dokumentId,
      versionNr: datei.versionNr,
      sha256: datei.sha256,
      grund,
    });
  }
}

/**
 * Version anlegen über den gemeinsamen Weg (`createDocumentWithVersion` bzw.
 * `createDocumentVersion` aus @taxtronik/db/journaled-upload) unter den IDs
 * der Liste; bei der letzten Version Bindung bzw. Ausblenden und Prüfeintrag.
 */
async function versionAnlegen(
  tx: Db,
  lauf: Lauf,
  gruppe: readonly PaketDatei[],
  datei: PaketDatei,
  commit: CommitDocumentResult,
): Promise<string | null> {
  const version = { commit, createdById: lauf.eingabe.staffId, versionId: datei.id };
  const vorhanden = await tx.document.findFirst({
    where: { id: datei.dokumentId },
    select: { id: true },
  });
  if (vorhanden) {
    await createDocumentVersion(tx, {
      ...version,
      documentId: datei.dokumentId,
      versionNo: datei.versionNr,
    });
  } else {
    if (datei.versionNr !== 1) {
      throw new UebernahmeFehler(
        `Dokument ${datei.dokumentId}: erste Version trägt Nummer ${datei.versionNr} statt 1`,
      );
    }
    const mangel = await mandantMangel(tx, lauf.liste.tenantId, lauf.liste.clientId);
    if (mangel) throw new UebernahmeFehler(`Mandant: ${mangel}`);
    await createDocumentWithVersion(tx, {
      ...version,
      documentData: {
        id: datei.dokumentId,
        tenantId: lauf.liste.tenantId,
        clientId: lauf.liste.clientId,
        ownerStaffId: null,
        title: datei.titel,
        classification: datei.klasse,
        mimeType: commit.detectedMime ?? datei.mime,
        // Eingänge der taxone-Mandantin sind ihre eigenen Uploads (Portal).
        sharedWithClientAt: datei.zweck === 'TAXONE_EINGANG' ? lauf.jetzt : null,
      },
    });
  }
  if (datei !== gruppe.at(-1)) return null;
  return abschliessen(tx, lauf, gruppe, datei);
}

async function abschliessen(
  tx: Db,
  lauf: Lauf,
  gruppe: readonly PaketDatei[],
  letzte: PaketDatei,
): Promise<string | null> {
  const { tenantId, clientId } = lauf.liste;
  let referenzId: string | null = null;
  if (letzte.entferntAm === null) {
    const bindung = await tx.fibuDocumentReference.create({
      data: {
        tenantId,
        clientId,
        documentId: letzte.dokumentId,
        documentVersionId: letzte.id,
        sha256: new Uint8Array(Buffer.from(letzte.sha256, 'hex')),
        fibuSubject: 'BELEG',
        fibuBelegZweck: letzte.zweck,
        createdBy: lauf.eingabe.staffId,
      },
      select: { id: true },
    });
    referenzId = bindung.id;
    await tx.fibuDocumentReference.update({
      where: { id: bindung.id },
      data: { fibuAngenommenAm: lauf.jetzt },
    });
  } else {
    await tx.document.update({
      where: { id: letzte.dokumentId },
      data: {
        deletedAt: lauf.jetzt,
        deletedByStaff: lauf.eingabe.staffId,
        deleteReason: ENTFERNT_GRUND,
      },
    });
  }
  await lauf.deps.audit(tx, {
    tenantId,
    actorType: 'STAFF',
    actorId: lauf.eingabe.staffId,
    action: UEBERNAHME_AKTION,
    resourceType: 'document',
    resourceId: letzte.dokumentId,
    after: {
      clientId,
      versionen: gruppe.length,
      sha256: letzte.sha256,
      klasse: letzte.klasse,
      zweck: letzte.zweck,
      ausgeblendet: letzte.entferntAm !== null,
      referenzId,
      listeSha256: lauf.liste.sha256,
      // Herkunft der IDs am Dokument (Entscheidung A der Koordination):
      // QUELLSYSTEM = UUID aus dem alten fibu übernommen, UUIDV5 = abgeleitet.
      quelle: letzte.quelle,
      idHerkunft: letzte.idHerkunft,
      idNamespace: letzte.idHerkunft === 'UUIDV5' ? lauf.liste.idNamespace : null,
    },
  });
  return referenzId;
}

/** Eine Version mit dem gemeinsamen Upload-Weg ablegen (echter Lauf). */
async function legeVersionAb(
  lauf: Lauf,
  gruppe: readonly PaketDatei[],
  datei: PaketDatei,
  bytes: Buffer,
): Promise<string | null> {
  const { tenantId } = lauf.liste;
  const { result } = await runJournaledUpload({
    tenantId,
    source: UEBERNAHME_QUELLE,
    journal: lauf.deps.speicher.journal,
    runTx: (fn) => lauf.deps.runAtomic(tenantId, fn),
    readBytes: async () => bytes,
    prepare: ({ bytes: b }) =>
      lauf.deps.speicher.vorbereiten({
        bytes: b,
        tenantId,
        classification: datei.klasse,
        retentionYears: jahreFuer(datei.klasse, datei.fristBis, lauf.jetzt),
      }),
    commitTx: (tx, { commit }) => versionAnlegen(tx, lauf, gruppe, datei, commit),
  });
  return result;
}

/** Nur prüfen (Probelauf): Bytes, SHA-256, Scan, Frist. */
async function pruefeVersion(lauf: Lauf, datei: PaketDatei, bytes: Buffer): Promise<void> {
  await lauf.deps.speicher.vorbereiten({
    bytes,
    tenantId: lauf.liste.tenantId,
    classification: datei.klasse,
    retentionYears: jahreFuer(datei.klasse, datei.fristBis, lauf.jetzt),
  });
}

/** Legt fehlende Versionen eines Dokuments ab; liefert die Bindung oder `false` bei Abweisung. */
async function fehlendeVersionen(
  lauf: Lauf,
  gruppe: readonly PaketDatei[],
  b: Bestand,
): Promise<string | null | false> {
  let referenzId = b.bindungId;
  const fehlend = gruppe.filter((d) => !b.versionen.some((v) => v.id === d.id));
  for (const [index, datei] of fehlend.entries()) {
    const gelesen = liesPaketDatei(lauf.eingabe.verzeichnis, datei);
    if (!gelesen.ok) {
      weiseAb(lauf, fehlend.slice(index), gelesen.grund);
      return false;
    }
    try {
      if (lauf.eingabe.probelauf) await pruefeVersion(lauf, datei, gelesen.bytes);
      else referenzId = await legeVersionAb(lauf, gruppe, datei, gelesen.bytes);
    } catch (fehler) {
      const grund = grundVon(fehler);
      if (!grund) throw uploadFailureCause(fehler);
      weiseAb(lauf, fehlend.slice(index), grund);
      return false;
    }
  }
  if (fehlend.length > 0) lauf.neu += 1;
  else lauf.vorhanden += 1;
  return referenzId;
}

async function legeDokumentAb(
  lauf: Lauf,
  gruppe: readonly PaketDatei[],
  b: Bestand,
): Promise<void> {
  const referenzId = await fehlendeVersionen(lauf, gruppe, b);
  if (referenzId === false) return;
  for (const datei of gruppe) {
    lauf.abgelegt.push({
      id: datei.id,
      dokumentId: datei.dokumentId,
      versionNr: datei.versionNr,
      sha256: datei.sha256,
      referenzId: datei.entferntAm === null ? referenzId : null,
      ausgeblendet: datei.entferntAm !== null,
    });
  }
}

async function pruefeVorbedingungen(lauf: Lauf): Promise<void> {
  const { tenantId, clientId } = lauf.liste;
  const mangel = await lauf.deps.runAtomic(tenantId, async (tx) => {
    const person = await tx.staffUser.findFirst({
      where: { id: lauf.eingabe.staffId, tenantId },
      select: { active: true },
    });
    if (!person?.active) return 'Person der Konsole fehlt oder ist nicht aktiv';
    return mandantMangel(tx, tenantId, clientId);
  });
  if (mangel) throw new UebernahmeFehler(mangel);
}

/** Legt die Dateien des Pakets ab und schreibt die Quittung (siehe Kopf). */
export async function legeUebernahmeAb(
  deps: UebernahmeDeps,
  eingabe: UebernahmeEingabe,
): Promise<UebernahmeErgebnis> {
  pruefeAusserhalbRepo(eingabe.verzeichnis);
  const liste = liesPaketListe(eingabe.verzeichnis);
  if (liste.modus === 'probelauf' && !eingabe.probelauf) {
    throw new UebernahmeFehler(
      'Das Paket stammt aus einem Probelauf von fibu; nur prüfen möglich.',
    );
  }
  const lauf: Lauf = {
    deps,
    eingabe,
    liste,
    jetzt: deps.jetzt?.() ?? new Date(),
    abgelegt: [],
    abgewiesen: [],
    neu: 0,
    vorhanden: 0,
  };
  await pruefeVorbedingungen(lauf);
  const gruppen = nachDokument(liste);
  const staende = await pruefeIds(lauf, gruppen);
  const quittungAus = (): Quittung => ({
    format: QUITTUNG_FORMAT,
    listeSha256: liste.sha256,
    tenantId: liste.tenantId,
    clientId: liste.clientId,
    erstellt: lauf.jetzt.toISOString(),
    ausfuehrend: eingabe.staffId,
    abgelegt: lauf.abgelegt,
    abgewiesen: lauf.abgewiesen,
  });
  try {
    for (const gruppe of gruppen) {
      await legeDokumentAb(lauf, gruppe, staende.get(gruppe[0]!.dokumentId)!);
    }
  } catch (fehler) {
    const erledigt = lauf.abgelegt.length + lauf.abgewiesen.length;
    if (eingabe.probelauf || erledigt === 0) throw fehler;
    // Teilquittung über das bis hierher Erledigte (Bedingung 4); der Rest
    // bleibt in fibu offen und kommt mit dem nächsten Lauf.
    const sha = schreibeQuittung(eingabe.verzeichnis, quittungAus());
    const meldung = fehler instanceof Error ? fehler.message : String(fehler);
    throw new UebernahmeFehler(
      `Abbruch nach ${erledigt} Einträgen (${meldung}); Teilquittung geschrieben, SHA-256 ${sha}`,
      { cause: fehler },
    );
  }
  const quittung = quittungAus();
  const quittungSha256 = eingabe.probelauf ? null : schreibeQuittung(eingabe.verzeichnis, quittung);
  return {
    probelauf: eingabe.probelauf,
    dokumente: gruppen.length,
    abgelegt: lauf.neu,
    vorhanden: lauf.vorhanden,
    abgewiesen: lauf.abgewiesen.length,
    abweisungen: lauf.abgewiesen,
    quittung: eingabe.probelauf ? null : quittung,
    quittungSha256,
  };
}
