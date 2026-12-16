// =============================================================================
// Ablage einer abgeholten fibu-Datei als Dokument der Konsole (fibu-Anbindung
// F5; Fachkatalog: FIBU-NACHWEIS-001 ungeprüfter Entwurf, DOC-UPLOAD-JOURNAL-001,
// DOC-OBJECT-LOCK-001, DOC-RETENTION-CLASS-001).
//
// Derselbe Ablauf wie der Upload der Web-App (apps/web/src/server/documents/
// journaled-upload.ts, storage-intent.ts, upload-helpers.ts), mit denselben
// Bausteinen aus @taxtronik/storage und der Datenbank – die Web-Module selbst
// kann der Worker nicht importieren (Next-Pfade, eigener Logger):
//   1. vorbereiten  prepareBytesCommitWithTier: Größe, ClamAV-Scan, SHA-256,
//                   fester Schlüssel, Stufe GOBD, Frist in Jahren der Klasse
//                   (Object-Lock COMPLIANCE); noch kein Object-Write
//   2. journal      Speicherabsicht vor dem PUT im Storage-Orphan-Journal
//                   (storage_orphan.intent, Owner, eigene Transaktion)
//   3. schreiben    commitPreparedBytes: bedingter PUT genau dieser Absicht
//   4. commit       EINE Tenant-Transaktion: Abholstand sperren (eine Ablage
//                   je Abhol-ID), Mandant erneut prüfen, Dokument und Version
//                   (CLEAN, Frist der Storage-Schicht), app.settle_storage_intent,
//                   Bindung fibu_document_reference, Abholstand ABGELEGT und
//                   Prüfeintrag `fibu.abholung.ablegen` (SYSTEM, Systemakteur)
// Scheitert 4 oder hat ein paralleler Lauf gewonnen, bleibt die Absicht offen
// (Objektversion gebunden) und der Cleanup-Worker räumt das Objekt nach der
// Sicherheitsfrist versionsgenau auf (Object-Lock: nach dem Fristende).
// =============================================================================

import type { Prisma } from '@prisma/client';
import {
  commitPreparedBytes,
  prepareBytesCommitWithTier,
  type CommitDocumentResult,
  type PreparedBytesCommit,
} from '@taxtronik/storage';
import { ABLAGE_JE_KLASSE, type Ablageklasse } from './ablageklasse';
import type { AbholDatei } from './dienst';

type Db = Prisma.TransactionClient;

/** Herkunft im Journal der Speicherabsichten. */
export const FIBU_ABHOL_QUELLE = 'worker.fibu.abholung';
/** Aktionen im Audit-Log. */
export const FIBU_ABHOL_AKTIONEN = {
  ablegen: 'fibu.abholung.ablegen',
  freigeben: 'fibu.abholung.freigeben',
} as const;

export interface Speicherabsicht {
  id: string;
  tenantId: string;
  prepared: PreparedBytesCommit;
}

/** Object Store und Journal (für Tests austauschbar). */
export interface AbholSpeicher {
  /** Scan, Hash, Schlüssel und Frist; wirft UploadRejectedError (INFECTED, SCAN_ERROR, TOO_LARGE). */
  vorbereiten(input: {
    bytes: Buffer;
    tenantId: string;
    classification: string;
    retentionYears: number;
  }): Promise<PreparedBytesCommit>;
  journalisieren(tenantId: string, prepared: PreparedBytesCommit): Promise<Speicherabsicht>;
  schreiben(absicht: Speicherabsicht, bytes: Buffer): Promise<CommitDocumentResult>;
  /** Absicht offen lassen und die Objektversion binden (Cleanup-Worker räumt auf). */
  offenLassen(
    absicht: Speicherabsicht,
    commit: CommitDocumentResult,
    ursache: unknown,
  ): Promise<void>;
}

function fehlertext(fehler: unknown): string {
  return (fehler instanceof Error ? fehler.message : String(fehler)).slice(0, 2000);
}

/**
 * Speicher der Konsole: @taxtronik/storage und das Journal über den
 * Owner-Client. `schreibe` ist nur für Tests austauschbar (Object Store).
 */
export function konsolenSpeicher(
  owner: Pick<Db, 'storageOrphan'>,
  log: { error(obj: Record<string, unknown>, msg: string): void },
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
    journalisieren: async (tenantId, prepared) => {
      // Wie journalStorageIntents (Web): nur der eigene Tenant-Präfix.
      if (
        prepared.tenantId !== tenantId ||
        !prepared.targetKey.startsWith(`tenants/${tenantId}/`)
      ) {
        throw new Error(
          'STORAGE_INTENT_TENANT_MISMATCH: Speicherabsicht passt nicht zum Mandanten.',
        );
      }
      const zeile = await owner.storageOrphan.create({
        data: {
          tenantId,
          source: FIBU_ABHOL_QUELLE,
          intent: true,
          storageBucket: prepared.targetBucket,
          storageKey: prepared.targetKey,
          storageVersionId: '',
          sha256: new Uint8Array(prepared.sha256),
          sizeBytes: prepared.sizeBytes,
          immutable: prepared.immutable,
          retentionUntil: prepared.retentionUntil,
        },
        select: { id: true },
      });
      return { id: zeile.id, tenantId, prepared };
    },
    schreiben: async (absicht, bytes) => {
      try {
        return await schreibe({ fileData: bytes, prepared: absicht.prepared });
      } catch (fehler) {
        // Wie storeStorageIntent: Absicht offen lassen, Fehler vermerken.
        await owner.storageOrphan
          .updateMany({
            where: { id: absicht.id, intent: true, cleanedAt: null, storageVersionId: '' },
            data: { failure: fehlertext(fehler) },
          })
          .catch(() => undefined);
        throw fehler;
      }
    },
    offenLassen: async (absicht, commit, ursache) => {
      const storageVersionId = commit.storageVersionId ?? '';
      const { count } = await owner.storageOrphan.updateMany({
        where: {
          id: absicht.id,
          intent: true,
          cleanedAt: null,
          storageBucket: commit.targetBucket,
          storageKey: commit.targetKey,
          storageVersionId: { in: ['', storageVersionId] },
        },
        data: { storageVersionId, failure: fehlertext(ursache) },
      });
      if (count !== 1) {
        // Absicht nicht mehr offen (Cleanup nach extrem verzögertem Commit):
        // vollständiger, geheimnisfreier Betriebsnachweis zur Klärung.
        log.error(
          {
            component: 'fibu-abholung',
            intentId: absicht.id,
            tenantId: absicht.tenantId,
            storageBucket: commit.targetBucket,
            storageKey: commit.targetKey,
            storageVersionId: commit.storageVersionId,
          },
          'fibu-abholung: Speicherabsicht nicht mehr offen; Objekt manuell klären',
        );
      }
    },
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
    select: { id: true, documentId: true, documentVersionId: true, sha256: true },
  });
  return {
    referenzId: r.id,
    dokumentId: r.documentId,
    versionId: r.documentVersionId,
    sha256: Buffer.from(r.sha256).toString('hex'),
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
  absicht: Speicherabsicht,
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

  const jetzt = new Date();
  const document = await tx.document.create({
    data: {
      tenantId,
      clientId: eintrag.mandantId,
      ownerStaffId: null,
      title: eintrag.dateiname,
      classification: ablage.classification,
      // Wie der Upload (M-2): erkannte MIME vor der gemeldeten.
      mimeType: commit.detectedMime ?? eintrag.mime,
      // Die Storage-Schicht ist die einzige Quelle der gesetzten Frist.
      retentionUntil: commit.retentionUntil,
      sharedWithClientAt: ablage.imPortal ? jetzt : null,
    },
    select: { id: true },
  });
  const version = await tx.documentVersion.create({
    data: {
      documentId: document.id,
      versionNo: 1,
      storageBucket: commit.targetBucket,
      storageKey: commit.targetKey,
      storageVersionId: commit.storageVersionId,
      sha256: new Uint8Array(commit.sha256),
      sizeBytes: commit.sizeBytes,
      immutable: commit.immutable,
      scanStatus: 'CLEAN',
      scanCompletedAt: jetzt,
      createdById: akteurId,
    },
    select: { id: true },
  });
  await tx.$executeRaw`
    SELECT app.settle_storage_intent(
      ${absicht.id}::uuid, ${commit.targetBucket}, ${commit.targetKey},
      ${commit.storageVersionId ?? ''}
    )`;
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
  return { referenzId: referenz.id, dokumentId: document.id, versionId: version.id, sha256 };
}

/**
 * Legt eine geprüfte, abgeholte Datei als Dokument ab (Schritte 1–4 oben).
 * Wirft die Fehler der Vorbereitung (UploadRejectedError) und des Speichers
 * unverändert; der Aufrufer ordnet sie ein.
 */
export async function legeDateiAb(deps: AblageDeps, e: AblageEingabe): Promise<AblageErgebnis> {
  const ablage = ABLAGE_JE_KLASSE[e.klasse];
  const prepared = await deps.speicher.vorbereiten({
    bytes: e.bytes,
    tenantId: e.tenantId,
    classification: ablage.classification,
    retentionYears: ablage.retentionYears,
  });
  const absicht = await deps.speicher.journalisieren(e.tenantId, prepared);
  const commit = await deps.speicher.schreiben(absicht, e.bytes);
  try {
    const referenz = await deps.runAtomic(e.tenantId, (tx) =>
      commitTx(deps, tx, e, absicht, commit),
    );
    return { art: 'abgelegt', referenz };
  } catch (fehler) {
    await deps.speicher.offenLassen(absicht, commit, fehler);
    if (fehler instanceof ParallelAbgelegt) {
      const referenz = await deps.runAtomic(e.tenantId, (tx) => referenzVon(tx, fehler.referenzId));
      return { art: 'vorhanden', referenz };
    }
    if (fehler instanceof MandantNichtAktiv) return { art: 'mandant', grund: fehler.grund };
    throw fehler;
  }
}
