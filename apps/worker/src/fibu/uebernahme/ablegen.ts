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
// Unterschiede zu createDocumentWithVersion (@taxtronik/db): feste IDs und
// Versionsnummern aus der Liste, mehrere Versionen je Dokument. Die Felder
// sind dieselben; Frist und Scanstand kommen wie dort aus dem Speicher.
//
// Wiederholbar: Eine Version, die schon mit derselben ID, demselben Dokument und
// demselben SHA-256 besteht, bleibt; die Quittung nennt sie wieder. Eine ID, die
// in der Konsole anders belegt ist, weist die Datei ab (ID_VERGEBEN).
// Probelauf: Dateien lesen, SHA-256 prüfen und scannen, nichts schreiben, keine
// Quittung.
// =============================================================================

import type { Prisma } from '@prisma/client';
import { runJournaledUpload, uploadFailureCause } from '@taxtronik/db/journaled-upload';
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
  QUITTUNG_FORMAT,
  schreibeQuittung,
  type Abweisungsgrund,
  type PaketDatei,
  type PaketListe,
  type Quittung,
  type QuittungAbgelegt,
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
  readonly quittung: Quittung | null;
  readonly quittungSha256: string | null;
}

export class UebernahmeFehler extends Error {
  constructor(meldung: string) {
    super(meldung);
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
  readonly abgewiesen: Array<{ id: string; grund: Abweisungsgrund }>;
  neu: number;
  vorhanden: number;
}

/** Stand eines Dokuments in der Konsole (Versionen und offene Bindung). */
async function bestand(lauf: Lauf, dokumentId: string) {
  return lauf.deps.runAtomic(lauf.liste.tenantId, async (tx) => {
    const dokument = await tx.document.findFirst({
      where: { id: dokumentId },
      select: { tenantId: true, clientId: true, deletedAt: true },
    });
    const versionen = await tx.documentVersion.findMany({
      where: { documentId: dokumentId },
      select: { id: true, versionNo: true, sha256: true },
    });
    const bindung = await tx.fibuDocumentReference.findFirst({
      where: { documentId: dokumentId, releasedAt: null, fibuSubject: 'BELEG' },
      select: { id: true },
    });
    return { dokument, versionen, bindungId: bindung?.id ?? null };
  });
}

type Bestand = Awaited<ReturnType<typeof bestand>>;

/** Passt der Bestand in der Konsole zur Liste? Sonst ist die ID anders belegt. */
function passt(lauf: Lauf, gruppe: readonly PaketDatei[], b: Bestand): boolean {
  if (b.dokument && b.dokument.clientId !== lauf.liste.clientId) return false;
  return b.versionen.every((v) => {
    const eintrag = gruppe.find((e) => e.id === v.id);
    return (
      eintrag !== undefined &&
      eintrag.versionNr === v.versionNo &&
      Buffer.from(v.sha256).toString('hex') === eintrag.sha256
    );
  });
}

function weiseAb(lauf: Lauf, dateien: readonly PaketDatei[], grund: Abweisungsgrund): void {
  for (const datei of dateien) lauf.abgewiesen.push({ id: datei.id, grund });
}

async function dokumentAnlegen(
  tx: Db,
  lauf: Lauf,
  datei: PaketDatei,
  commit: CommitDocumentResult,
): Promise<void> {
  const vorhanden = await tx.document.findFirst({
    where: { id: datei.dokumentId },
    select: { id: true },
  });
  if (vorhanden) return;
  const mangel = await mandantMangel(tx, lauf.liste.tenantId, lauf.liste.clientId);
  if (mangel) throw new UebernahmeFehler(`Mandant: ${mangel}`);
  await tx.document.create({
    data: {
      id: datei.dokumentId,
      tenantId: lauf.liste.tenantId,
      clientId: lauf.liste.clientId,
      ownerStaffId: null,
      title: datei.titel,
      classification: datei.klasse,
      mimeType: commit.detectedMime ?? datei.mime,
      // Eingänge der taxone-Mandantin sind ihre eigenen Uploads (Portal).
      sharedWithClientAt: datei.zweck === 'TAXONE_EINGANG' ? lauf.jetzt : null,
      retentionUntil: commit.retentionUntil,
    },
  });
}

/** Version anlegen; bei der letzten Version Bindung bzw. Ausblenden und Prüfeintrag. */
async function versionAnlegen(
  tx: Db,
  lauf: Lauf,
  gruppe: readonly PaketDatei[],
  datei: PaketDatei,
  commit: CommitDocumentResult,
): Promise<string | null> {
  await dokumentAnlegen(tx, lauf, datei, commit);
  await tx.documentVersion.create({
    data: {
      id: datei.id,
      documentId: datei.dokumentId,
      versionNo: datei.versionNr,
      storageBucket: commit.targetBucket,
      storageKey: commit.targetKey,
      storageVersionId: commit.storageVersionId,
      sha256: new Uint8Array(commit.sha256),
      sizeBytes: commit.sizeBytes,
      immutable: commit.immutable,
      scanStatus: 'CLEAN',
      scanCompletedAt: lauf.jetzt,
      createdById: lauf.eingabe.staffId,
    },
  });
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

async function legeDokumentAb(lauf: Lauf, gruppe: readonly PaketDatei[]): Promise<void> {
  const b = await bestand(lauf, gruppe[0]!.dokumentId);
  if (!passt(lauf, gruppe, b)) {
    weiseAb(lauf, gruppe, 'ID_VERGEBEN');
    return;
  }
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
  for (const gruppe of gruppen) await legeDokumentAb(lauf, gruppe);
  const quittung: Quittung = {
    format: QUITTUNG_FORMAT,
    listeSha256: liste.sha256,
    tenantId: liste.tenantId,
    clientId: liste.clientId,
    erstellt: lauf.jetzt.toISOString(),
    ausfuehrend: eingabe.staffId,
    abgelegt: lauf.abgelegt,
    abgewiesen: lauf.abgewiesen,
  };
  const quittungSha256 = eingabe.probelauf ? null : schreibeQuittung(eingabe.verzeichnis, quittung);
  return {
    probelauf: eingabe.probelauf,
    dokumente: gruppen.length,
    abgelegt: lauf.neu,
    vorhanden: lauf.vorhanden,
    abgewiesen: lauf.abgewiesen.length,
    quittung: eingabe.probelauf ? null : quittung,
    quittungSha256,
  };
}
