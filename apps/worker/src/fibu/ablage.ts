// =============================================================================
// Ablage einer abgeholten fibu-Datei als Dokument der Konsole (fibu-Anbindung
// F5; Fachkatalog: FIBU-NACHWEIS-001 ungeprüfter Entwurf, DOC-UPLOAD-JOURNAL-001,
// DOC-OBJECT-LOCK-001, DOC-RETENTION-CLASS-001).
//
// Derselbe Upload-Weg wie in der Web-App, aus derselben Quelle
// (@taxtronik/db/journaled-upload und @taxtronik/db/storage-intent):
//   1. vorbereiten  prepareBytesCommitWithTier: Größe, ClamAV-Scan, SHA-256,
//                   fester Schlüssel, Stufe GOBD, Frist in Jahren der Klasse
//                   (Object-Lock COMPLIANCE); noch kein Object-Write
//   2. journal      Speicherabsicht vor dem PUT im Storage-Orphan-Journal
//                   (storage_orphan.intent, Owner, eigene Transaktion)
//   3. schreiben    bedingter PUT genau dieser Absicht (commitPreparedBytes)
//   4. commit       EINE Tenant-Transaktion: Abholstand sperren (eine Ablage
//                   je Abhol-ID), Mandant erneut prüfen, Dokument und Version
//                   (CLEAN, Frist der Storage-Schicht), Bindung
//                   fibu_document_reference, Abholstand ABGELEGT, Prüfeintrag
//                   `fibu.abholung.ablegen` (SYSTEM, Systemakteur) und zuletzt
//                   app.settle_storage_intent
// Scheitert 4 oder hat ein paralleler Lauf gewonnen, bleibt die Absicht offen
// (Objektversion gebunden) und der Cleanup-Worker räumt das Objekt nach der
// Sicherheitsfrist versionsgenau auf (Object-Lock: nach dem Fristende); ist sie
// nicht mehr offen, journalisiert die gemeinsame Kompensation das Objekt.
//
// Hier bleibt nur das fibu-Spezifische: Stufe und Frist aus der Ablageklasse,
// Abholstand, Bindung, Prüfeintrag und die Einordnung der Ergebnisse. Logs
// tragen nach der Regel des Jobs keine Fehlermeldungen, nur die Fehlerklasse.
// =============================================================================

import type { Prisma } from '@prisma/client';
import {
  createDocumentWithVersion,
  runJournaledUpload,
  uploadFailureCause,
} from '@taxtronik/db/journaled-upload';
import {
  createStorageIntentJournal,
  type StorageIntentJournal,
  type StorageJournalLog,
  type StorageJournalOwner,
} from '@taxtronik/db/storage-intent';
import {
  commitPreparedBytes,
  prepareBytesCommitWithTier,
  type CommitDocumentResult,
  type PreparedBytesCommit,
} from '@taxtronik/storage';
import { ABLAGE_JE_KLASSE, ablageklasseVon, type Ablageklasse } from './ablageklasse';
import type { AbholDatei } from './dienst';

type Db = Prisma.TransactionClient;

/** Herkunft im Journal der Speicherabsichten. */
export const FIBU_ABHOL_QUELLE = 'worker.fibu.abholung';
/** Aktionen im Audit-Log. */
export const FIBU_ABHOL_AKTIONEN = {
  ablegen: 'fibu.abholung.ablegen',
  freigeben: 'fibu.abholung.freigeben',
} as const;

/** Object Store und Journal (für Tests austauschbar). */
export interface AbholSpeicher {
  /** Scan, Hash, Schlüssel und Frist; wirft UploadRejectedError (INFECTED, SCAN_ERROR, TOO_LARGE). */
  vorbereiten(input: {
    bytes: Buffer;
    tenantId: string;
    classification: string;
    retentionYears: number;
  }): Promise<PreparedBytesCommit>;
  /** Gemeinsames Journal der Speicherabsichten (Journal, PUT, Abschluss, Freigabe). */
  journal: StorageIntentJournal<PreparedBytesCommit, CommitDocumentResult>;
}

/** Fehlerklasse statt Meldung im Log (Meldungen können Mandanten-IDs tragen). */
function fehlerklasse(fehler: unknown): string {
  return fehler instanceof Error ? fehler.name : 'unbekannt';
}

/**
 * Speicher der Konsole: @taxtronik/storage und das gemeinsame Journal über
 * den Owner-Client. `schreibe` ist nur für Tests austauschbar (Object Store).
 */
export function konsolenSpeicher(
  owner: StorageJournalOwner,
  log: StorageJournalLog,
  schreibe: typeof commitPreparedBytes = commitPreparedBytes,
): AbholSpeicher {
  return {
    vorbereiten: ({ bytes, tenantId, classification, retentionYears }) =>
      prepareBytesCommitWithTier({
        fileData: bytes,
        tier: 'GOBD',
        tenantId,
        classification,
        retentionYears,
      }),
    journal: createStorageIntentJournal<PreparedBytesCommit, CommitDocumentResult>({
      owner,
      log,
      put: schreibe,
      logText: fehlerklasse,
    }),
  };
}

/** Prüfeintrag über den bestehenden Audit-Weg (EvidenceService.record). */
export type AbholAudit = (
  tx: Db,
  event: {
    tenantId: string;
    actorType: 'SYSTEM';
    actorId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    after: Record<string, string | number | boolean | null>;
  },
) => Promise<unknown>;

/** Referenz, mit der der Worker bei fibu bestätigt. */
export interface AbholReferenz {
  referenzId: string;
  dokumentId: string;
  versionId: string;
  /** SHA-256 hex der abgelegten Version. */
  sha256: string;
  /** Ablageklasse der Bindung (Pflicht in der Bestätigung an fibu). */
  klasse: Ablageklasse;
}

export type AblageErgebnis =
  | { art: 'abgelegt'; referenz: AbholReferenz }
  /** Ein anderer Lauf hat diese Abholung schon abgelegt (kein zweites Dokument). */
  | { art: 'vorhanden'; referenz: AbholReferenz }
  /** Mandant zwischen Vorprüfung und Commit unbekannt oder nicht mehr aktiv. */
  | { art: 'mandant'; grund: 'MANDANT_UNBEKANNT' | 'MANDANT_INAKTIV' };

export interface AblageEingabe {
  tenantId: string;
  /** Feste ID des Systemakteurs: created_by, Akteur im Prüfeintrag. */
  akteurId: string;
  eintrag: AbholDatei;
  klasse: Ablageklasse;
  bytes: Buffer;
}

export interface AblageDeps {
  speicher: AbholSpeicher;
  runAtomic: <T>(tenantId: string, fn: (tx: Db) => Promise<T>) => Promise<T>;
  audit: AbholAudit;
}

/** Mandant für eine Ablage: im Tenant vorhanden, zugelassen, nicht anonymisiert. */
export async function mandantMangel(
  tx: Pick<Db, 'client'>,
  tenantId: string,
  mandantId: string,
): Promise<'MANDANT_UNBEKANNT' | 'MANDANT_INAKTIV' | null> {
  const mandant = await tx.client.findFirst({
    where: { id: mandantId, tenantId },
    select: { allowActive: true, anonymizedAt: true },
  });
  if (!mandant) return 'MANDANT_UNBEKANNT';
  // Dieselbe Schranke wie app.enforce_client_active_for_document (allow_active).
  if (!mandant.allowActive || mandant.anonymizedAt) return 'MANDANT_INAKTIV';
  return null;
}

/** Referenz einer bestehenden Bindung (für die Bestätigung). */
export async function referenzVon(
  tx: Pick<Db, 'fibuDocumentReference'>,
  referenzId: string,
): Promise<AbholReferenz> {
  const r = await tx.fibuDocumentReference.findUniqueOrThrow({
    where: { id: referenzId },
    select: {
      id: true,
      documentId: true,
      documentVersionId: true,
      sha256: true,
      fibuAblageklasse: true,
    },
  });
  const klasse =
    r.fibuAblageklasse === null
      ? null
      : ablageklasseVon({ klasse: r.fibuAblageklasse as Ablageklasse });
  if (!klasse) throw new Error('fibu-abholung: Bindung ohne bekannte Ablageklasse');
  return {
    referenzId: r.id,
    dokumentId: r.documentId,
    versionId: r.documentVersionId,
    sha256: Buffer.from(r.sha256).toString('hex'),
    klasse,
  };
}

class ParallelAbgelegt extends Error {
  constructor(readonly referenzId: string) {
    super('fibu-abholung: Abholung bereits abgelegt');
  }
}
class MandantNichtAktiv extends Error {
  constructor(readonly grund: 'MANDANT_UNBEKANNT' | 'MANDANT_INAKTIV') {
    super(`fibu-abholung: ${grund}`);
  }
}

async function commitTx(
  deps: AblageDeps,
  tx: Db,
  e: AblageEingabe,
  commit: CommitDocumentResult,
): Promise<AbholReferenz> {
  const { tenantId, eintrag, klasse, akteurId } = e;
  const ablage = ABLAGE_JE_KLASSE[klasse];
  // Eine Ablage je Abhol-ID: Transaktionssperre auf (Tenant, Abhol-ID), auch
  // wenn es noch keine Zeile gibt; ein paralleler Lauf wartet und sieht danach
  // (neues Statement, READ COMMITTED) die committete Bindung.
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`fibu-abholung:${tenantId}:${eintrag.id}`}, 0))`;
  const stand = await tx.$queryRaw<Array<{ referenzId: string | null }>>`
    SELECT document_reference_id::text AS "referenzId"
      FROM fibu_abholung
     WHERE tenant_id = ${tenantId}::uuid AND abholung_id = ${eintrag.id}::uuid
       FOR UPDATE`;
  const vorhanden = stand[0]?.referenzId;
  if (vorhanden) throw new ParallelAbgelegt(vorhanden);
  const mangel = await mandantMangel(tx, tenantId, eintrag.mandantId);
  if (mangel) throw new MandantNichtAktiv(mangel);

  const { document, version } = await createDocumentWithVersion(tx, {
    documentData: {
      tenantId,
      clientId: eintrag.mandantId,
      ownerStaffId: null,
      title: eintrag.dateiname,
      classification: ablage.classification,
      // Wie der Upload (M-2): erkannte MIME vor der gemeldeten.
      mimeType: commit.detectedMime ?? eintrag.mime,
      sharedWithClientAt: ablage.imPortal ? new Date() : null,
      // E3 (K-T02): Eingangsweg Abholung aus fibu.
      origin: 'FIBU_PICKUP',
    },
    commit,
    createdById: akteurId,
  });
  const referenz = await tx.fibuDocumentReference.create({
    data: {
      tenantId,
      clientId: eintrag.mandantId,
      documentId: document.id,
      documentVersionId: version.id,
      sha256: new Uint8Array(commit.sha256),
      fibuSubject: 'ABHOLUNG',
      fibuAbholungId: eintrag.id,
      fibuAblageklasse: klasse,
      fibuQuelle: eintrag.quelle,
      fibuBezugArt: eintrag.bezug.art,
      fibuBezugId: eintrag.bezug.id,
      createdBy: akteurId,
    },
    select: { id: true },
  });
  await tx.$executeRaw`
    INSERT INTO fibu_abholung (tenant_id, abholung_id, art, status, document_reference_id)
    VALUES (${tenantId}::uuid, ${eintrag.id}::uuid, 'DATEI', 'ABGELEGT', ${referenz.id}::uuid)
    ON CONFLICT (tenant_id, abholung_id) DO UPDATE
      SET status = 'ABGELEGT', grund = NULL,
          document_reference_id = EXCLUDED.document_reference_id,
          versuche = fibu_abholung.versuche + 1, geprueft_am = clock_timestamp()`;
  const sha256 = commit.sha256.toString('hex');
  await deps.audit(tx, {
    tenantId,
    actorType: 'SYSTEM',
    actorId: akteurId,
    action: FIBU_ABHOL_AKTIONEN.ablegen,
    resourceType: 'document',
    resourceId: document.id,
    after: {
      abholungId: eintrag.id,
      ablageklasse: klasse,
      quelle: eintrag.quelle,
      classification: ablage.classification,
      retentionYears: ablage.retentionYears,
      clientId: eintrag.mandantId,
      sha256,
      immutable: commit.immutable,
      imPortal: ablage.imPortal,
    },
  });
  return {
    referenzId: referenz.id,
    dokumentId: document.id,
    versionId: version.id,
    sha256,
    klasse,
  };
}

/**
 * Legt eine geprüfte, abgeholte Datei als Dokument ab (Schritte 1–4 oben,
 * gemeinsamer Ablauf `runJournaledUpload`; die Vorprüfung ohne Download macht
 * der Job, die Nachprüfung `commitTx`). Wirft die Fehler der Vorbereitung
 * (UploadRejectedError) und des Speichers unverändert; der Aufrufer ordnet sie
 * ein.
 */
export async function legeDateiAb(deps: AblageDeps, e: AblageEingabe): Promise<AblageErgebnis> {
  const ablage = ABLAGE_JE_KLASSE[e.klasse];
  try {
    const { result } = await runJournaledUpload({
      tenantId: e.tenantId,
      source: FIBU_ABHOL_QUELLE,
      journal: deps.speicher.journal,
      runTx: (fn) => deps.runAtomic(e.tenantId, fn),
      readBytes: async () => e.bytes,
      prepare: ({ bytes }) =>
        deps.speicher.vorbereiten({
          bytes,
          tenantId: e.tenantId,
          classification: ablage.classification,
          retentionYears: ablage.retentionYears,
        }),
      commitTx: (tx, { commit }) => commitTx(deps, tx, e, commit),
    });
    return { art: 'abgelegt', referenz: result };
  } catch (fehler) {
    const ursache = uploadFailureCause(fehler);
    if (ursache instanceof ParallelAbgelegt) {
      const referenz = await deps.runAtomic(e.tenantId, (tx) =>
        referenzVon(tx, ursache.referenzId),
      );
      return { art: 'vorhanden', referenz };
    }
    if (ursache instanceof MandantNichtAktiv) return { art: 'mandant', grund: ursache.grund };
    throw ursache;
  }
}
